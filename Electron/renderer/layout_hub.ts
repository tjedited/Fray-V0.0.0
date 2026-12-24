/**
 * Connects renderer layout and project state to asynchronous Engine history and layout messages.
 * @module
 */
/** Active project identity and the Engine-saved layout revision announced to the renderer. */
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

/** Receives active-project changes, including null when no project is open. */
type ActiveListener = (project: ActiveProject | null) => void;
/** Receives a stable project id and its updated path after a rename. */
type RenameListener = (id: string, path: string) => void;
/** Sends the current serialized layout to the Engine asynchronously. */
type LayoutSender = (project: string, revision: number, layout: string) => void;
/** Sends an undo/redo request to the Engine without waiting for history restoration. */
type StepSender = (projectId: string, direction: 'undo' | 'redo', fromRevision: number, requestId: number,
  styleEpoch: number, styleBefore: string, workbenchEpoch: number, workbenchBefore: string) => void;

/** An authoritative projectless workspace snapshot or the result of an edit. */
export interface ApplicationWorkspaceSnapshot {
  /** Current saved workspace, or empty before the first edit. */
  layout: string;
  /** Current Engine database generation. */
  epoch: number;
  /** Echoed edit identity, or zero for a fresh snapshot. */
  edit: number;
  /** Error explaining a failed operation, if any. */
  error: string;
}
/** Sends a projectless workspace edit without waiting for the Engine. */
type ApplicationWorkspaceSender = (before: string, layout: string, epoch: number, edit: number) => void;

/** Engine response describing an applied or no-op undo/redo restoration. */
export interface HistoryRestored {
  /** Restored registry for a linked style/slot-layout action. */
  styleRegistry?: string;
  /** Restored slot-layout document for that same action. */
  workbenchColumns?: string;
  /** Project identity whose history was restored. */
  id: string;
  /** History domain, such as the workspace layout domain. */
  domain: string;
  /** Revision currently shown when the undo/redo request was made. */
  fromRevision: number;
  /** False when the requested history operation had no effect. */
  changed: boolean;
  /** Revision selected by the Engine after the history step. */
  revision: number;
  /** Serialized document payload for the selected revision. */
  payload: string;
  /** Error explaining why the step could not be completed. */
  error: string;
  /** Identity of the combined request, or zero for a scoped result. */
  requestId: number;
  /** Application database generation for an application-domain result. */
  applicationEpoch: number;
}
/** Engine request for renderer-held layout revisions needed to reconstruct history. */
export interface HistoryRequested {
  /** Project identity whose historical documents are needed. */
  id: string;
  /** History domain requested by the Engine. */
  domain: string;
  /** Exclusive lower revision bound. */
  afterRevision: number;
  /** Inclusive upper revision bound. */
  throughRevision: number;
}
/** Receives a restored history document from the Engine. */
type RestoredListener = (restored: HistoryRestored) => void;
/** Receives a request for historical layout revisions. */
type RequestedListener = (requested: HistoryRequested) => void;

/** Latest active-project announcement; undefined distinguishes startup from an announced closed state. */
let active: ActiveProject | null | undefined;
/** Optional callback for Engine-directed layout snapshots. */
let sender: LayoutSender | null = null;
/** Optional callback for Engine-directed undo/redo requests. */
let stepSender: StepSender | null = null;
/** Optional sender for projectless workspace edits. */
let applicationSender: ApplicationWorkspaceSender | null = null;
/** Optional sender for a fresh projectless workspace snapshot request. */
let applicationRequester: (() => void) | null = null;
/** Latest snapshot, retained until the workspace subscribes. */
let applicationSnapshot: ApplicationWorkspaceSnapshot | undefined;
/** Subscribers to active-project state. */
const listeners = new Set<ActiveListener>();
/** Subscribers to project rename events. */
const renameListeners = new Set<RenameListener>();
/** Subscribers to Engine history-restoration events. */
const restoredListeners = new Set<RestoredListener>();
/** Subscribers to Engine history-revision requests. */
const requestedListeners = new Set<RequestedListener>();
/** Subscribers to projectless workspace synchronization. */
const applicationListeners = new Set<(snapshot: ApplicationWorkspaceSnapshot) => void>();

/** Synchronous renderer-process event hub between message handling and workspace state. */
export const layoutHub = {
  /** Stores and broadcasts the active project, including a null close announcement. @param project Latest Engine-authoritative project state. @sideEffects Synchronously invokes subscribers; no process waits for listeners. */
  announceActive(project: ActiveProject | null): void {
    active = project;
    for (const listener of [...listeners]) listener(project);
  },
  /** Subscribes to active-project updates and replays the latest announcement when available. @param listener Project callback. @returns Unsubscribe function. */
  subscribe(listener: ActiveListener): () => void {
    listeners.add(listener);
    if (active !== undefined) listener(active);
    return () => listeners.delete(listener);
  },
  /** Publishes a project rename and updates the cached active path for future replay. @param id Stable project identity. @param path New project path. @sideEffects Updates in-memory active state and synchronously invokes rename listeners. */
  announceRenamed(id: string, path: string): void {
    // A later replay of the active project should carry the new address too.
    if (active && active.id === id) active = { ...active, path };
    for (const listener of [...renameListeners]) listener(id, path);
  },
  /** Subscribes to project rename notifications. @param listener Rename callback. @returns Unsubscribe function. */
  subscribeRenamed(listener: RenameListener): () => void {
    renameListeners.add(listener);
    return () => renameListeners.delete(listener);
  },
  /** Publishes an Engine history-restoration result. @param restored Restoration metadata and serialized document payload. @sideEffects Synchronously invokes listeners; no wait or IPC occurs here. */
  announceRestored(restored: HistoryRestored): void {
    for (const listener of [...restoredListeners]) listener(restored);
  },
  /** Subscribes to restored-history events. @param listener Restoration callback. @returns Unsubscribe function. */
  subscribeRestored(listener: RestoredListener): () => void {
    restoredListeners.add(listener);
    return () => restoredListeners.delete(listener);
  },
  /** Publishes an Engine request for revisions the renderer has retained. @param requested Revision range and history domain. @sideEffects Synchronously invokes listeners; the Engine response is sent separately. */
  announceRequested(requested: HistoryRequested): void {
    for (const listener of [...requestedListeners]) listener(requested);
  },
  /** Subscribes to Engine history-revision requests. @param listener Request callback. @returns Unsubscribe function. */
  subscribeRequested(listener: RequestedListener): () => void {
    requestedListeners.add(listener);
    return () => requestedListeners.delete(listener);
  },
  /** Clears a previous Engine connection's cached workspace snapshot. */
  resetApplication(): void {
    applicationSnapshot = undefined;
    for (const listener of [...applicationListeners]) listener({ layout: '', epoch: 0, edit: 0, error: '' });
  },
  /** Publishes an Engine workspace result. @param snapshot Current document, generation and operation result. */
  announceApplication(snapshot: ApplicationWorkspaceSnapshot): void {
    applicationSnapshot = snapshot;
    for (const listener of [...applicationListeners]) listener(snapshot);
  },
  /** Subscribes to workspace results, requesting a fresh snapshot if the cache holds an edit reply. @param listener Result consumer. @returns Unsubscribe function. */
  subscribeApplication(listener: (snapshot: ApplicationWorkspaceSnapshot) => void): () => void {
    applicationListeners.add(listener);
    if (applicationSnapshot?.edit) applicationRequester?.();
    else if (applicationSnapshot) listener(applicationSnapshot);
    return () => applicationListeners.delete(listener);
  },
  /** Installs or clears the projectless workspace edit sender. @param next Sender, or null when unavailable. */
  setApplicationSender(next: ApplicationWorkspaceSender | null): void {
    applicationSender = next;
  },
  /** Installs or clears the snapshot requester. @param next Requester, or null when unavailable. */
  setApplicationRequester(next: (() => void) | null): void {
    applicationRequester = next;
    if (next && applicationSnapshot?.edit && applicationListeners.size) next();
  },
  /** Requests an authoritative projectless workspace snapshot. */
  requestApplication(): void {
    if (!applicationRequester) throw new Error('Application workspace messaging is unavailable.');
    applicationRequester();
  },
  /** Sends a projectless workspace edit. @param before Prior document. @param layout Edited document. @param epoch Database generation. @param edit Edit identity. */
  sendApplication(before: string, layout: string, epoch: number, edit: number): void {
    if (!applicationSender) throw new Error('Application workspace messaging is unavailable.');
    applicationSender(before, layout, epoch, edit);
  },
  /** Installs or clears the callback used to send undo/redo requests. @param next Sender, or null when messaging is unavailable. */
  setStepSender(next: StepSender | null): void {
    stepSender = next;
  },
  /** Forwards an undo/redo request if a sender is installed. @param projectId Stable project id, or empty without a project. @param direction Requested history direction. @param fromRevision Current revision the request is based on. @param requestId Renderer-local request identity. @param styleEpoch Saved style generation, or zero when unsynchronized. @param styleBefore Displayed registry, or empty when unsynchronized. @param workbenchEpoch Saved workbench generation, or zero when unsynchronized. @param workbenchBefore Displayed columns, or empty when unsynchronized. @sideEffects Enqueues/sends through the installed callback; this hub does not wait for the Engine. */
  sendStep(projectId: string, direction: 'undo' | 'redo', fromRevision: number, requestId: number,
    styleEpoch: number, styleBefore: string, workbenchEpoch: number, workbenchBefore: string): void {
    stepSender?.(projectId, direction, fromRevision, requestId, styleEpoch, styleBefore, workbenchEpoch, workbenchBefore);
  },
  /** Installs or clears the callback used to send layout snapshots. @param next Sender, or null when messaging is unavailable. */
  setSender(next: LayoutSender | null): void {
    sender = next;
  },
  /** Forwards a serialized layout snapshot when a sender is installed. @param project Stable project id. @param revision Layout revision represented by the payload. @param layout Serialized workspace document. @sideEffects Sends through the callback without waiting for Engine persistence. */
  sendLayout(project: string, revision: number, layout: string): void {
    sender?.(project, revision, layout);
  },
};
