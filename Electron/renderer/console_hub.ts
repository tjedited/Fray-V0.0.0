/**
 * Maintains the renderer's bounded copy of Engine-owned Console entries and their revisions.
 * @module
 */
/** Renderer-side copy of the Engine-owned Console command entries; it only displays what the Engine reports. */

/** One command entry as shown by the Console. */
export interface ConsoleCommand {
  /** The uid of the command message, shared with the Engine and its disk log. */
  uid: string;
  /** Microseconds since the Unix epoch, on the log's clock; orders entries against log lines. */
  timestampUs: number;
  /** ProcessKind of the sender. */
  sender: number;
  /** ProcessKind of the destination. */
  destination: number;
  /** Project the command belongs to. Empty means the application. */
  project: string;
  /** Short text displayed as the entry's title. */
  title: string;
  /** Additional text displayed with the entry. */
  detail: string;
  /** Whether the destination's receipt has been observed. Pending does not prove the command was never received. */
  status: 'pending' | 'received';
  /** Observed receipts and expected recipients for a multicast command, when known. */
  receiptProgress?: { received: number; total: number };
  /** Counts changes to this entry, so an older message can never undo a newer state. */
  revision: bigint;
  /** A notification entry shows a severity icon instead of a delivery status. Missing means a command. */
  notification?: 'info' | 'success' | 'warning' | 'error';
}

/** Callback notified after the entries change. */
type Listener = () => void;

/** Most entries kept; the oldest are dropped first. */
const MAX_ENTRIES = 5000;
let entries: ConsoleCommand[] = [];
let state: { entries: readonly ConsoleCommand[] } = { entries };
const listeners = new Set<Listener>();

/** Publishes a fresh snapshot to subscribers. @sideEffects Replaces the snapshot and calls listeners synchronously. */
function notify(): void {
  state = { entries };
  for (const listener of listeners) listener();
}

/** Uids whose receipts were read from history, so a command read later on the same or an older page is still shown as received. */
const receivedFromHistory = new Set<string>();

/** Ids of closed projects; late entries for them are dropped until the project opens again. */
const closed = new Set<string>();

/** Shared store of Console command entries. */
export const consoleHub = {
  /**
   * Rebuilds an entry from a persisted command row. Anything the Engine already reported live is kept as it is.
   * @param entry Entry built from the row, at revision 0.
   * @sideEffects Adds the entry and notifies subscribers when the uid is new.
   */
  seed(entry: ConsoleCommand): void {
    if (entries.some((held) => held.uid === entry.uid)) return;
    this.apply(receivedFromHistory.has(entry.uid) ? { ...entry, status: 'received' } : entry);
  },
  /**
   * Records a persisted receipt row. An entry rebuilt from history is marked received; one the Engine reports live is left to its own updates.
   * @param uid Uid of the command the receipt confirms.
   * @sideEffects May replace the entry and notify subscribers.
   */
  seedReceipt(uid: string): void {
    receivedFromHistory.add(uid);
    const held = entries.find((entry) => entry.uid === uid);
    if (held && held.revision === 0n && held.status !== 'received') {
      entries = entries.map((entry) => (entry === held ? { ...held, status: 'received' } : entry));
      notify();
    }
  },
  /**
   * Applies an add or an update from the Engine. An entry that is unknown is added as reported, so a dropped add is recovered
   * by the update that follows. An entry whose revision is not newer than the one held is ignored.
   * @param entry Entry as reported by the Engine.
   * @sideEffects Updates the snapshot and notifies subscribers when something changed.
   */
  apply(entry: ConsoleCommand): void {
    if (closed.has(entry.project)) return;
    const index = entries.findIndex((held) => held.uid === entry.uid);
    if (index >= 0) {
      if (entry.revision <= entries[index].revision) return;
      entries = entries.map((held, at) => (at === index ? entry : held));
    } else {
      entries = [...entries, entry].sort((a, b) => a.timestampUs - b.timestampUs);
      if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES);
    }
    notify();
  },
  /**
   * Drops a closed project's entries from the list; they stay in the disk log.
   * @param project Stable project id.
   * @sideEffects Removes the entries, ignores later ones for the project until it opens again, and notifies subscribers.
   */
  removeProject(project: string): void {
    closed.add(project);
    entries = entries.filter((entry) => entry.project !== project);
    notify();
  },
  /**
   * Accepts entries for a project again once it opens, and relabels entries made while it was opening.
   * @param openingTag Temporary tag the project's entries carried while it opened.
   * @param project Stable project id.
   * @sideEffects May replace entries and notify subscribers.
   */
  reopenProject(openingTag: string, project: string): void {
    closed.delete(project);
    if (!entries.some((entry) => entry.project === openingTag)) return;
    entries = entries.map((entry) => (entry.project === openingTag ? { ...entry, project } : entry));
    notify();
  },
  /** Returns the current snapshot. @returns Entries ordered by time. */
  snapshot(): { entries: readonly ConsoleCommand[] } {
    return state;
  },
  /** Registers a change listener. @param listener Callback invoked after changes. @returns Unsubscribe function. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Clears entries and listeners; used to isolate tests. */
  reset(): void {
    entries = [];
    receivedFromHistory.clear();
    closed.clear();
    listeners.clear();
    state = { entries };
  },
};
