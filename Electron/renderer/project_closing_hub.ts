/**
 * Caches Engine-reported project closing snapshots for renderer subscribers.
 * @module
 */
/** A project whose close has been accepted but has not finished. */
export interface ClosingProject {
  id: string;
  name: string;
  path: string;
}

/** Latest complete pending-close snapshot from the current Engine. */
interface ClosingSnapshot {
  revision: bigint;
  projects: ClosingProject[];
}

let current: ClosingSnapshot = { revision: -1n, projects: [] };
const listeners = new Set<() => void>();

/** Publishes a new snapshot to subscribed Console components. @param next Engine-reported snapshot. */
function publish(next: ClosingSnapshot): void {
  current = next;
  listeners.forEach((listener) => listener());
}

/** Renderer cache of Engine-owned pending-close status; it never infers completion. */
export const projectClosingHub = {
  /** Subscribes to snapshot changes. @param listener Callback notified after a change. @returns Unsubscribe callback. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  /** Returns the current immutable snapshot. @returns Latest known status. */
  snapshot(): ClosingSnapshot { return current; },
  /** Applies a complete snapshot unless a newer one already arrived. @param revision Engine-local revision. @param projects Pending project records. */
  update(revision: bigint, projects: ClosingProject[]): void {
    if (revision <= current.revision) return;
    publish({ revision, projects: projects.map((project) => ({ ...project })) });
  },
  /** Clears cached state when connecting to a new Engine. */
  reset(): void { publish({ revision: -1n, projects: [] }); },
};
