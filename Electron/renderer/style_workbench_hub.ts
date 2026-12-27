/**
 * Exchanges Style Editor comparison documents with the Engine without waiting for replies.
 * @module
 */
import { beginStyleWorkbenchRecovery, completeStyleWorkbenchRecovery, newStyleWorkbenchState, recordStyleWorkbench,
  reconcileStyleWorkbench, restoreStyleWorkbench, styleWorkbenchDelayedError,
  type StyleWorkbenchState } from './style_workbench_state';
import { nativeMenuPreviewToken, registerNativeMenuCommit } from './native_menu_edit';
import * as log from './log_functions';

/** Authoritative workbench documents or an independently delivered operation result. */
export interface StyleWorkbenchSnapshot {
  /** Recovered registry for a coordinated edit or recovery snapshot. */
  styles?: string;
  /** Echoed registry edit identity for a coordinated save. */
  styleEdit?: number;
  /** Saved column selections, or empty before the first column edit. */
  columns: string;
  /** Retained unfinished drafts, or empty before the first draft edit. */
  drafts: string;
  /** Selected application database generation. */
  epoch: number;
  /** Echoed edit identity, or zero for a fresh snapshot. */
  edit: number;
  /** Echoed recovery snapshot identity, or zero for other messages. */
  snapshotId?: number;
  /** Error explaining a failed operation, if any. */
  error: string;
}

/** One guarded workbench update. */
export interface StyleWorkbenchEdit {
  /** Expected registry for a coordinated operation. */
  stylesBefore?: string;
  /** Desired registry for that same operation. */
  styles?: string;
  /** Registry-local edit identity. */
  styleEdit?: number;
  /** Previous serialized columns. */
  before: string;
  /** Updated serialized columns. */
  columns: string;
  /** Previous serialized drafts, or empty before the first save. */
  draftsBefore: string;
  /** Updated serialized drafts. */
  drafts: string;
  /** Application database generation observed by the editor. */
  epoch: number;
  /** Renderer-local edit identity. */
  edit: number;
}

let sender: ((edit: StyleWorkbenchEdit) => void) | null = null;
let requester: ((snapshotId?: number) => void) | null = null;
let snapshot: StyleWorkbenchSnapshot | undefined;
const listeners = new Set<(value: StyleWorkbenchSnapshot) => void>();
let local: StyleWorkbenchState | undefined;
let view: Readonly<StyleWorkbenchState> | undefined;
const stateListeners = new Set<() => void>();
const operationTimeoutMs = 5000;
const menuEdits = new Map<symbol, StyleWorkbenchEdit>();

/**
 * Publishes an immutable local synchronization snapshot to renderer subscribers.
 * React subscribers need a stable snapshot between changes.
 * This replaces the visible desk card without changing the Engine's journal.
 * See {@link styleWorkbenchHub.subscribeState}.
 */
function publishState(): void {
  if (!local) return;
  view = { ...local, pending: local.pending.map((edit) => ({ ...edit })) };
  for (const listener of [...stateListeners]) listener();
}

/**
 * Dispatches a locally recorded workbench edit and reports lost delivery.
 * Both ordinary and recovery saves retain their local notes until confirmed.
 * This posts the same guarded work order in either case; see {@link recordStyleWorkbench}.
 * @param edit Guarded update to send.
 */
function dispatchEdit(edit: StyleWorkbenchEdit): void {
  if (!local) throw new Error('Style workbench is not initialized.');
  try {
    if (!sender) throw new Error('Style workbench messaging is unavailable.');
    sender(edit);
  } catch (problem) {
    local.error = `Could not send style workbench changes: ${problem instanceof Error ? problem.message : String(problem)}. Your changes have not been discarded.`;
    publishState();
    throw problem;
  }
  globalThis.setTimeout(() => {
    if (!local || !local.pending.some((item) => item.epoch === edit.epoch && item.edit === edit.edit)) return;
    if (!local.error) local.error = styleWorkbenchDelayedError;
    publishState();
  }, operationTimeoutMs);
}

/** Renderer-local dispatch desk for the Engine-authoritative workbench documents. */
export const styleWorkbenchHub = {
  /** Clears a previous Engine connection and informs subscribers. */
  reset(): void {
    snapshot = undefined;
    const reset = { columns: '', drafts: '', epoch: 0, edit: 0, error: '' };
    if (local && reconcileStyleWorkbench(local, reset)) publishState();
    for (const listener of [...listeners]) listener(reset);
  },
  /** Publishes a received Engine snapshot. @param value Authoritative documents and result. */
  announce(value: StyleWorkbenchSnapshot): void {
    if (value.snapshotId) {
      if (!local) return;
      const result = completeStyleWorkbenchRecovery(local, value);
      if (!result.matched) return;
      publishState();
      if (result.edit) dispatchEdit(result.edit);
      return;
    }
    snapshot = value;
    if (local && reconcileStyleWorkbench(local, value)) publishState();
    for (const listener of [...listeners]) listener(value);
  },
  /**
   * Initializes the shared local workbench without replacing an existing one.
   * Panel remounts must retain local changes and use a cached Engine snapshot only when it is authoritative.
   * This opens one shared desk; see {@link styleWorkbenchHub.update}.
   * @param fallback Default serialized column document.
   */
  initialize(fallback: string): void {
    if (local) return;
    local = newStyleWorkbenchState(fallback);
    if (snapshot && !snapshot.edit) reconcileStyleWorkbench(local, snapshot);
    publishState();
    if (snapshot?.edit) requester?.();
  },
  /** Reads the current local workbench snapshot. @returns Current synchronization state. */
  current(): Readonly<StyleWorkbenchState> {
    if (!view) throw new Error('Style workbench is not initialized.');
    return view;
  },
  /** Reads the current state if the renderer has initialized it. @returns State, or undefined during startup. */
  currentIfInitialized(): Readonly<StyleWorkbenchState> | undefined {
    return view;
  },
  /** Subscribes to local workbench state. @param listener Change listener. @returns Unsubscribe function. */
  subscribeState(listener: () => void): () => void {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
  },
  /**
   * Sends a guarded optimistic workbench update without awaiting its result.
   * Lost transport or Engine failures must leave unfinished edits available and visible.
   * Menu previews coalesce under their original guard and dispatch only when the menu closes.
   * This retains one draft work order; see {@link styleWorkbenchHub.announce} and {@link nativeMenuPreviewToken}.
   * @param columns Updated serialized column document.
   * @param drafts Updated serialized scratchpad.
   * @param styles Optional registry revision saved in the same operation.
   */
  update(columns: string, drafts: string, styles?: { before: string; contents: string; edit: number; epoch: number }): void {
    if (!local) throw new Error('Style workbench is not initialized.');
    if (styles && styles.epoch !== local.epoch) throw new Error('Styles and workbench belong to different database generations.');
    const edit = recordStyleWorkbench(local, columns, drafts, styles);
    if (!edit) return;
    const ticket = nativeMenuPreviewToken();
    if (ticket) {
      const previous = menuEdits.get(ticket);
      if (previous) {
        if (previous.epoch !== edit.epoch)
          throw new Error('The application database changed during the menu edit.');
        local.pending = local.pending.filter((pending) => pending !== previous);
        edit.before = previous.before;
        edit.draftsBefore = previous.draftsBefore;
        if (previous.stylesBefore) edit.stylesBefore = previous.stylesBefore;
        if (previous.styles && !edit.styles) {
          edit.styles = previous.styles;
          edit.styleEdit = previous.styleEdit;
        }
      }
      menuEdits.set(ticket, edit);
      registerNativeMenuCommit(ticket, menuEdits, () => {
        const final = menuEdits.get(ticket);
        menuEdits.delete(ticket);
        if (!final || !local) return;
        if (local.epoch !== final.epoch || !local.pending.includes(final)) {
          local.error = 'The application database changed during the menu edit. Your changes have not been discarded.';
          publishState();
          log.electronError(local.error);
          return;
        }
        if (final.columns === final.before && final.drafts === final.draftsBefore && !final.styles) {
          local.pending = local.pending.filter((pending) => pending !== final);
          publishState();
        } else {
          try { dispatchEdit(final); }
          catch (problem) {
            log.electronError(`Could not save the menu edit: ${problem instanceof Error ? problem.message : String(problem)}`);
          }
        }
      });
      publishState();
      return;
    }
    publishState();
    dispatchEdit(edit);
  },
  /** Checks both restore guards before a linked history action changes either local document. @param epoch Captured database generation. @param version Captured document version. @returns Whether restoration is safe. */
  canRestoreHistory(epoch: number, version: number): boolean {
    return !!local && !!epoch && local.epoch === epoch && local.version === version && !local.error && !local.pending.length;
  },
  /**
   * Retries saving retained local documents against a fresh Engine snapshot.
   * Call only after the user agrees to replace the selected database's workbench.
   * A numbered inventory request precedes the guarded work order; see {@link completeStyleWorkbenchRecovery}.
   * Coordinated recovery retains the registry alongside its slot-layout document.
   * @param styles Latest retained registry and its edit identity, if this recovery includes styles.
   */
  retry(styles?: { contents: string; edit: number }): void {
    if (!local) throw new Error('Style workbench is not initialized.');
    if (!sender || !requester) throw new Error('Style workbench messaging is unavailable.');
    if (local.styles && styles) local.styles = styles;
    const id = beginStyleWorkbenchRecovery(local);
    publishState();
    try {
      requester(id);
    } catch (problem) {
      local.recovery = 0;
      local.error = `Could not request workbench recovery: ${problem instanceof Error ? problem.message : String(problem)}. Your changes have not been discarded.`;
      publishState();
      throw problem;
    }
    globalThis.setTimeout(() => {
      if (!local || local.recovery !== id) return;
      local.recovery = 0;
      local.error = 'The Engine has not reported the workbench recovery snapshot. Your changes have not been discarded.';
      publishState();
    }, operationTimeoutMs);
  },
  /** Captures the workbench generation for a combined history request. @returns Synchronization and document state. */
  historyState(): { epoch: number; version: number; dirty: boolean; columns: string } {
    return { epoch: local?.epoch ?? 0, version: local?.version ?? 0,
      dirty: !local || !!local.error || local.pending.length > 0, columns: local?.columns ?? '' };
  },
  /**
   * Applies a guarded workbench history result without replacing newer local drafts.
   * A late result must not overwrite edits made after the request.
   * This moves the local bookmark only if its desk is unchanged; see {@link styleWorkbenchHub.historyState}.
   * @param columns Restored serialized column document.
   * @param epoch Captured database generation.
   * @param version Captured local document version.
   * @returns Whether the restored document was applied.
   */
  restoreHistory(columns: string, epoch: number, version: number): boolean {
    if (!local) return false;
    if (!restoreStyleWorkbench(local, epoch, version, columns)) {
      publishState();
      return false;
    }
    publishState();
    return true;
  },
  /** Subscribes to snapshots, requesting a fresh one if only an edit response is cached. @param listener Result consumer. @returns Unsubscribe function. */
  subscribe(listener: (value: StyleWorkbenchSnapshot) => void): () => void {
    listeners.add(listener);
    if (snapshot?.edit) requester?.();
    else if (snapshot) listener(snapshot);
    return () => listeners.delete(listener);
  },
  /** Installs or clears the update sender. @param next Sender, or null when unavailable. */
  setSender(next: ((edit: StyleWorkbenchEdit) => void) | null): void {
    sender = next;
  },
  /** Installs or clears the snapshot requester. @param next Requester, or null when unavailable. */
  setRequester(next: ((snapshotId?: number) => void) | null): void {
    requester = next;
    if (next && snapshot?.edit && listeners.size) next();
  },
  /** Requests an authoritative snapshot. */
  request(): void {
    if (!requester) throw new Error('Style workbench messaging is unavailable.');
    requester();
  },
  /** Sends a guarded update without waiting. @param edit Documents and database generation. */
  send(edit: StyleWorkbenchEdit): void {
    if (!sender) throw new Error('Style workbench messaging is unavailable.');
    sender(edit);
  },
};
