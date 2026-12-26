/**
 * Maintains the renderer's live and paged log cache for the Console.
 * @module
 */
/** Renderer-side live and historical log cache; page requests are asynchronous and never block the UI. */

/** Source type values from the shared protocol. */
export const LOG_SOURCE_TYPE_APPLICATION = 0;
export const LOG_SOURCE_TYPE_PROJECT = 1;
export const LOG_SOURCE_TYPE_PLUGIN = 2;

/** Identity of the application, a project, or a plug-in that owns a log. */
export interface LogSourceIdentity {
  type: number;
  id: string;
}

/** Returns a stable key for a source identity. @param source Log source. @returns Source key for renderer caches. */
export function logSourceKey(source: LogSourceIdentity): string {
  return `${source.type}:${source.id}`;
}

/** One Engine-stamped log entry shown by the renderer console. */
export interface LogLine {
  /** Stable 128-bit entry identity in lowercase hexadecimal. */
  uid: string;
  /** Arrival timestamp in microseconds since the Unix epoch, assigned by the Engine. */
  arrivedUs: bigint;
  /** ProcessKind value of the process that emitted the line. */
  process: number;
  /** Severity label recorded by the Engine. */
  level: string;
  /** Engine thread identifier that emitted the line. */
  thread: number;
  /** Owner identity, independent of the process that emitted the line. */
  source: LogSourceIdentity;
  text: string;
  /** What the row records. Missing means an ordinary line; commands and receipts are shown as Console entries instead. */
  kind?: 'line' | 'command' | 'receipt' | 'notification' | 'session';
  /** Destination ProcessKind of a command or receipt. */
  destination?: number;
  /** Command id of a command or receipt. */
  operation?: number;
  /** For a receipt, the uid of the command it confirms. */
  refUid?: string;
}

/** Request for an older page of Engine-persisted log entries. */
export interface LogPageRequest {
  /** Correlation id echoed by the page response. */
  requestId: number;
  /** Exclusive upper arrival timestamp in microseconds; zero requests the newest page. */
  beforeUs: bigint;
  /** Maximum number of entries requested. */
  limit: number;
  /** Restrict the request to one source, or omit to include all available logs. */
  source?: LogSourceIdentity;
}

/** Callback notified after the cached log snapshot changes. */
type Listener = () => void;
/** Sends a log-history request to the Engine without waiting for its response. */
type PageSender = (request: LogPageRequest) => void;

/** Maximum number of entries requested per history page. */
export const LOG_CHUNK = 200;
/** Maximum number of log entries retained in the renderer cache. */
const MAX_LINES = 20000;
/** Time in milliseconds before an unanswered history request may be replaced. */
const REQUEST_EXPIRY_MS = 10000;

// Connects the message handler and the console without either waiting on the other. The Engine writes every line to
// disk and sends it back; this keeps what has been shown so far, sorted by arrival, and asks for older chunks on demand.
/** Chronologically ordered deduplicated entries retained by the renderer. */
let lines: LogLine[] = [];
/** Whether the Engine has reported that no older history remains. */
let exhausted = false;
/** Next local history-page correlation id. */
let nextRequest = 1;
/** Current page request and its local send time, used for expiry/retry. */
let pending: { id: number; sentAt: number } | null = null;
/** Exclusive cursor of the oldest global history page, independent of project backfills and live entries. */
let olderBefore = 0n;
/** Source history requests being paged back to the previously loaded global history. */
const backfills = new Map<string, {
  source: LogSourceIdentity; id: number; sentAt: number; beforeUs: bigint; boundary: bigint; loaded: number
}>();
/** Closed source identities; late lines are dropped until the source opens again. */
const closed = new Set<string>();
/** Installed asynchronous sender for Engine log-page requests. */
let sender: PageSender | null = null;
/** Snapshot identity consumed by external-store subscribers. */
let state: { lines: readonly LogLine[]; exhausted: boolean } = { lines, exhausted };
/** Current console subscribers, called synchronously on renderer-thread updates. */
const listeners = new Set<Listener>();

/** Publishes a fresh immutable snapshot to current subscribers. @sideEffects Replaces the cached snapshot and synchronously invokes listeners on the renderer thread. */
function notify(): void {
  state = { lines, exhausted };
  for (const listener of listeners) listener();
}

/** Opening-source to stable-source mappings, retained to relabel current and later-arriving lines. */
const resolved = new Map<string, LogSourceIdentity>();

/** Replaces an opening identity with its resolved source when known. @param line Cached or incoming log line. @returns Original line if unresolved, otherwise a line with its stable source. */
function relabel(line: LogLine): LogLine {
  const source = resolved.get(logSourceKey(line.source));
  return source === undefined ? line : { ...line, source };
}

/** Deduplicates by entry UID, sorts chronologically, and trims oldest cached entries. @param incoming Lines to merge. @sideEffects Updates the renderer cache; does not notify subscribers itself. */
function merge(incoming: LogLine[]): void {
  const known = new Set(lines.map((line) => line.uid));
  const fresh = incoming.map(relabel).filter((line) => {
    if (closed.has(logSourceKey(line.source))) return false;
    if (known.has(line.uid)) return false;
    known.add(line.uid);
    return true;
  });
  if (!fresh.length) return;
  lines = [...lines, ...fresh].sort((a, b) => (a.arrivedUs < b.arrivedUs ? -1 : a.arrivedUs > b.arrivedUs ? 1 : 0));
  if (lines.length > MAX_LINES) lines = lines.slice(lines.length - MAX_LINES);
}

/** Sends the next asynchronous page for a source backfill. @param key Backfill source key. @sideEffects Updates request correlation and sends if a sender is available. */
function sendBackfill(key: string): void {
  const backfill = backfills.get(key);
  if (!sender || !backfill) return;
  backfill.id = nextRequest++;
  backfill.sentAt = Date.now();
  sender({ requestId: backfill.id, beforeUs: backfill.beforeUs, limit: LOG_CHUNK, source: backfill.source });
}

/** Shared renderer log cache, source-label, and history-request interface. */
export const logHub = {
/** Installs or clears the Engine page-request sender; an installed sender immediately requests older lines. @param next Sender function, or null when IPC is unavailable. @sideEffects May send one asynchronous request; never waits for a reply. */
  setSender(next: PageSender | null): void {
    sender = next;
    if (next) {
      for (const project of backfills.keys()) sendBackfill(project);
      this.requestOlder();
    }
  },
  /** Drops a closed source's lines, including session dividers; they stay on disk. @param source Stable source identity. @sideEffects Removes cached lines, ignores later lines until reopening, cancels its backfill, and notifies listeners. */
  removeSource(source: LogSourceIdentity): void {
    const key = logSourceKey(source);
    closed.add(key);
    backfills.delete(key);
    lines = lines.filter((line) => logSourceKey(line.source) !== key);
    notify();
  },
  /** Adds one live Engine line and notifies subscribers. @param line Newly received log entry. @sideEffects Updates cache and synchronously notifies renderer listeners. */
  add(line: LogLine): void {
    merge([line]);
    notify();
  },
  /** Resolves opening lines to their stable source and loads its history into the timeline. @param openingSource Temporary source identity. @param source Stable source identity. @sideEffects Relabels lines, resets global exhaustion and requests source history asynchronously. */
  resolveSource(openingSource: LogSourceIdentity, source: LogSourceIdentity): void {
    const openingKey = logSourceKey(openingSource);
    const key = logSourceKey(source);
    resolved.set(openingKey, source);
    closed.delete(key);
    if (lines.some((line) => logSourceKey(line.source) === openingKey)) lines = lines.map(relabel);
    const hadPending = pending !== null;
    pending = null;
    exhausted = false;
    backfills.set(key, { source, id: 0, sentAt: 0, beforeUs: 0n, boundary: olderBefore, loaded: 0 });
    sendBackfill(key);
    notify();
    if (hadPending) this.requestOlder();
  },
  /** Accepts a matching global or project history-page response and merges its entries. @param requestId Id of the outstanding page request. @param page Entries returned by the Engine. @param isExhausted Whether no still-older entries exist. @sideEffects Advances the appropriate cursor, requests additional project pages if needed, and notifies listeners; stale responses are ignored. */
  addPage(requestId: number, page: LogLine[], isExhausted: boolean): void {
    const key = [...backfills.entries()].find(([, request]) => request.id === requestId)?.[0];
    if (key !== undefined) {
      const backfill = backfills.get(key)!;
      const first = page[0]?.arrivedUs;
      backfill.loaded += page.length;
      if (!isExhausted && first !== undefined && backfill.boundary !== 0n && first > backfill.boundary &&
          backfill.loaded < MAX_LINES) {
        backfill.beforeUs = first;
        sendBackfill(key);
      } else {
        backfills.delete(key);
      }
    } else {
      if (!pending || pending.id !== requestId) return;
      pending = null;
      exhausted = isExhausted;
      if (page.length) olderBefore = page[0].arrivedUs;
    }
    merge(page);
    notify();
  },
  /** Requests the next global history page and retries expired project backfills. @sideEffects Sends asynchronous Engine requests without waiting for responses. */
  requestOlder(): void {
    if (!sender) return;
    for (const [key, backfill] of backfills) {
      if (Date.now() - backfill.sentAt >= REQUEST_EXPIRY_MS) sendBackfill(key);
    }
    if (exhausted) return;
    if (pending && Date.now() - pending.sentAt < REQUEST_EXPIRY_MS) return;
    pending = { id: nextRequest++, sentAt: Date.now() };
    sender({ requestId: pending.id, beforeUs: olderBefore, limit: LOG_CHUNK });
  },
  /** Returns the current immutable-by-convention cache snapshot. @returns Cached lines and whether older history is exhausted. */
  snapshot(): { lines: readonly LogLine[]; exhausted: boolean } {
    return state;
  },
  /** Registers a synchronous change listener. @param listener Callback invoked after cache updates. @returns Unsubscribe function. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Clears cached state, sender, and subscribers; primarily used to isolate tests. @sideEffects Resets all module-level log-hub state. */
  reset(): void {
    lines = [];
    resolved.clear();
    exhausted = false;
    pending = null;
    olderBefore = 0n;
    backfills.clear();
    closed.clear();
    sender = null;
    nextRequest = 1;
    listeners.clear();
    state = { lines, exhausted };
  },
};
