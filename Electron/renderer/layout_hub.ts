export interface ActiveProject {
  /** Stable across renames; the path is only the project's current address. */
  id: string;
  path: string;
  name: string;
  /** The layout the Engine has saved for the project, or null when it has none. */
  layout: string | null;
  /** The revision of `layout`. */
  headRevision: number;
  latestRevision: number;
}

type ActiveListener = (project: ActiveProject | null) => void;
type RenameListener = (id: string, path: string) => void;
type LayoutSender = (project: string, revision: number, layout: string) => void;
type StepSender = (project: string, direction: 'undo' | 'redo', fromRevision: number) => void;

export interface HistoryRestored {
  id: string;
  domain: string;
  fromRevision: number;
  changed: boolean;
  revision: number;
  payload: string;
}
export interface HistoryRequested {
  id: string;
  domain: string;
  afterRevision: number;
  throughRevision: number;
}
type RestoredListener = (restored: HistoryRestored) => void;
type RequestedListener = (requested: HistoryRequested) => void;

// Connects the message handler and the workspace without either waiting on the other.
// The latest announcement is replayed to late subscribers because peers start in any order.
let active: ActiveProject | null | undefined;
let sender: LayoutSender | null = null;
let stepSender: StepSender | null = null;
const listeners = new Set<ActiveListener>();
const renameListeners = new Set<RenameListener>();
const restoredListeners = new Set<RestoredListener>();
const requestedListeners = new Set<RequestedListener>();

export const layoutHub = {
  announceActive(project: ActiveProject | null): void {
    active = project;
    for (const listener of [...listeners]) listener(project);
  },
  subscribe(listener: ActiveListener): () => void {
    listeners.add(listener);
    if (active !== undefined) listener(active);
    return () => listeners.delete(listener);
  },
  announceRenamed(id: string, path: string): void {
    // A later replay of the active project should carry the new address too.
    if (active && active.id === id) active = { ...active, path };
    for (const listener of [...renameListeners]) listener(id, path);
  },
  subscribeRenamed(listener: RenameListener): () => void {
    renameListeners.add(listener);
    return () => renameListeners.delete(listener);
  },
  announceRestored(restored: HistoryRestored): void {
    for (const listener of [...restoredListeners]) listener(restored);
  },
  subscribeRestored(listener: RestoredListener): () => void {
    restoredListeners.add(listener);
    return () => restoredListeners.delete(listener);
  },
  announceRequested(requested: HistoryRequested): void {
    for (const listener of [...requestedListeners]) listener(requested);
  },
  subscribeRequested(listener: RequestedListener): () => void {
    requestedListeners.add(listener);
    return () => requestedListeners.delete(listener);
  },
  setStepSender(next: StepSender | null): void {
    stepSender = next;
  },
  sendStep(project: string, direction: 'undo' | 'redo', fromRevision: number): void {
    stepSender?.(project, direction, fromRevision);
  },
  setSender(next: LayoutSender | null): void {
    sender = next;
  },
  sendLayout(project: string, revision: number, layout: string): void {
    sender?.(project, revision, layout);
  },
};
