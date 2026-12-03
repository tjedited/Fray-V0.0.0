/**
 * Coordinates pending Console scroll requests with the mounted panel.
 * @module
 */
/** Scroll control for the Console. Callers say where to go; the Console panel does it once it is mounted and visible. */

/** A notification as it was shown, used to find its Console entry. */
export interface NotificationTarget {
  /** Severity name: info, success, warning or error. */
  type: 'info' | 'success' | 'warning' | 'error';
  /** Notification title. */
  title: string;
  /** Optional detail text. */
  description?: string;
}

/** Where the Console should scroll. */
export type ConsoleScrollRequest =
  | { kind: 'entry'; uid: string; flash: boolean; requestedAt: number }
  | { kind: 'notification'; target: NotificationTarget; flash: boolean; requestedAt: number }
  | { kind: 'top' | 'bottom'; flash: false; requestedAt: number };

/** Callback notified when the pending request changes. */
type Listener = () => void;

let pending: ConsoleScrollRequest | null = null;
const listeners = new Set<Listener>();

/** Replaces the pending request and tells the Console. @param request New request, or null to clear. @sideEffects Notifies subscribers. */
function set(request: ConsoleScrollRequest | null): void {
  pending = request;
  listeners.forEach((listener) => listener());
}

/**
 * Console scrolling API. Requests are kept until a visible Console handles them, so they work
 * even when the Console panel is only just being revealed. Nothing here waits for the Console.
 */
export const consoleScroll = {
  /** Subscribes to request changes. @param listener Called after each change. @returns Unsubscribe function. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  /** Returns the pending request for useSyncExternalStore. @returns The pending request or null. */
  snapshot(): ConsoleScrollRequest | null {
    return pending;
  },
  /** Scrolls to an entry by uid. @param uid Entry uid. @param options flash: play the arrival flash when the scroll ends (default true). @sideEffects Queues a request for the Console. */
  toEntry(uid: string, options: { flash?: boolean } = {}): void {
    set({ kind: 'entry', uid, flash: options.flash ?? true, requestedAt: Date.now() });
  },
  /** Scrolls to the newest Console entry matching a shown notification, waiting briefly for it to arrive. @param target The notification's content. @param options flash: play the arrival flash when the scroll ends (default true). @sideEffects Queues a request for the Console. */
  toNotification(target: NotificationTarget, options: { flash?: boolean } = {}): void {
    set({ kind: 'notification', target, flash: options.flash ?? true, requestedAt: Date.now() });
  },
  /** Scrolls to the oldest loaded entry. @sideEffects Queues a request for the Console. */
  toTop(): void {
    set({ kind: 'top', flash: false, requestedAt: Date.now() });
  },
  /** Scrolls to the newest entry. @sideEffects Queues a request for the Console. */
  toBottom(): void {
    set({ kind: 'bottom', flash: false, requestedAt: Date.now() });
  },
  /** Drops a request once it is handled or has expired. @param request The request being finished; a newer request is left alone. @sideEffects Notifies subscribers. */
  finish(request: ConsoleScrollRequest): void {
    if (pending === request) set(null);
  },
};

/** How long a request waits for its entry to arrive before it is dropped. */
export const SCROLL_REQUEST_TTL_MS = 5000;
