/* log_hub.ts */

export interface LogLine {
  /** Microseconds since the Unix epoch, assigned by the Engine and never repeated. */
  arrivedUs: bigint;
  process: number;
  level: string;
  thread: number;
  /** The project's id. Empty means the application. */
  project: string;
  text: string;
}

export interface LogPageRequest {
  requestId: number;
  beforeUs: bigint;
  limit: number;
}

type Listener = () => void;
type PageSender = (request: LogPageRequest) => void;

// How many lines come back at a time, and the most the renderer keeps before dropping the oldest it loaded.
export const LOG_CHUNK = 200;
const MAX_LINES = 20000;
// A page request that was never answered, for instance because the Engine restarted, stops blocking after this.
const REQUEST_EXPIRY_MS = 10000;

// Connects the message handler and the console without either waiting on the other. The Engine writes every line to
// disk and sends it back; this keeps what has been shown so far, sorted by arrival, and asks for older chunks on demand.
let lines: LogLine[] = [];
let exhausted = false;
let nextRequest = 1;
let pending: { id: number; sentAt: number } | null = null;
let sender: PageSender | null = null;
let state: { lines: readonly LogLine[]; exhausted: boolean } = { lines, exhausted };
const listeners = new Set<Listener>();

function notify(): void {
  state = { lines, exhausted };
  for (const listener of listeners) listener();
}

function merge(incoming: LogLine[]): void {
  const known = new Set(lines.map((line) => line.arrivedUs));
  const fresh = incoming.filter((line) => !known.has(line.arrivedUs));
  if (!fresh.length) return;
  lines = [...lines, ...fresh].sort((a, b) => (a.arrivedUs < b.arrivedUs ? -1 : a.arrivedUs > b.arrivedUs ? 1 : 0));
  if (lines.length > MAX_LINES) lines = lines.slice(lines.length - MAX_LINES);
}

export const logHub = {
  setSender(next: PageSender | null): void {
    sender = next;
    if (next) this.requestOlder();
  },
  /** One line arriving live. */
  add(line: LogLine): void {
    merge([line]);
    notify();
  },
  /** The answer to requestOlder; answers to anything else are ignored. */
  addPage(requestId: number, page: LogLine[], isExhausted: boolean): void {
    if (!pending || pending.id !== requestId) return;
    pending = null;
    exhausted = isExhausted;
    merge(page);
    notify();
  },
  /** Asks for the chunk before the oldest line held; the first call asks for the newest chunk. */
  requestOlder(): void {
    if (!sender || exhausted) return;
    if (pending && Date.now() - pending.sentAt < REQUEST_EXPIRY_MS) return;
    pending = { id: nextRequest++, sentAt: Date.now() };
    sender({ requestId: pending.id, beforeUs: lines.length ? lines[0].arrivedUs : 0n, limit: LOG_CHUNK });
  },
  snapshot(): { lines: readonly LogLine[]; exhausted: boolean } {
    return state;
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Forgets everything, for tests. */
  reset(): void {
    lines = [];
    exhausted = false;
    pending = null;
    sender = null;
    nextRequest = 1;
    listeners.clear();
    state = { lines, exhausted };
  },
};
