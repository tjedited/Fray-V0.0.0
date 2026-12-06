/**
 * Reconciles optimistic projectless workspace edits with Engine-authoritative snapshots.
 * @module
 */

/** One queued projectless workspace edit. */
export interface ApplicationWorkspaceEdit {
  /** Previous serialized document. */
  before: string;
  /** Serialized document after the edit. */
  layout: string;
  /** Engine database generation, or zero until the initial snapshot arrives. */
  epoch: number;
  /** Renderer-local edit identity. */
  edit: number;
  /** Local document version when the edit was made. */
  version: number;
}

/** Local synchronization state; the Engine remains authoritative. */
export interface ApplicationWorkspaceState {
  /** Current optimistic serialized document. */
  layout: string;
  /** Default document for a database with no saved workspace. */
  fallback: string;
  /** Current Engine database generation, or zero before synchronization. */
  epoch: number;
  /** Monotonic local document version used to reject stale history results. */
  version: number;
  /** Last allocated edit identity. */
  nextEdit: number;
  /** Edits awaiting a snapshot or Engine result. */
  pending: ApplicationWorkspaceEdit[];
  /** Latest Engine result in a group containing an unconfirmed edit. */
  latestResult: { edit: number; version: number; layout: string } | null;
  /** Whether any edit in the current group failed. */
  failed: boolean;
}

/** Engine snapshot or edit result. */
export interface ApplicationWorkspaceResult {
  layout: string;
  epoch: number;
  edit: number;
  error: string;
}

/** Reconciliation outcome for the workspace component. */
export interface ApplicationWorkspaceUpdate {
  /** Document to show, or null when the displayed document did not change. */
  layout: string | null;
  /** Previously queued edits that can now be sent. */
  send: ApplicationWorkspaceEdit[];
  /** User-visible synchronization error, if any. */
  error: string;
  /** Whether a fresh snapshot is needed after a stale failure. */
  refresh: boolean;
}

/** Creates unsynchronized workspace state. @param initial Default serialized document. @returns Fresh local state. */
export function newApplicationWorkspaceState(initial: string): ApplicationWorkspaceState {
  return { layout: initial, fallback: initial, epoch: 0, version: 0, nextEdit: 0, pending: [], latestResult: null, failed: false };
}

/** Records an optimistic edit. @param state Local state. @param layout Edited serialized document. @returns Edit to send, or null when unchanged or awaiting the initial snapshot. */
export function recordApplicationWorkspace(state: ApplicationWorkspaceState, layout: string): ApplicationWorkspaceEdit | null {
  if (state.layout === layout) return null;
  const edit = { before: state.layout, layout, epoch: state.epoch, edit: ++state.nextEdit, version: ++state.version };
  state.layout = layout;
  state.pending.push(edit);
  return edit.epoch ? edit : null;
}

/** Reconciles an Engine snapshot without overwriting newer optimistic edits. @param state Local state. @param result Engine snapshot or edit result. @returns Document to display, queued edits to send, and any error. */
export function reconcileApplicationWorkspace(
  state: ApplicationWorkspaceState,
  result: ApplicationWorkspaceResult,
): ApplicationWorkspaceUpdate {
  const unchanged = { layout: null, send: [], error: '', refresh: false };
  if (!result.epoch) {
    if (result.error) return { ...unchanged, error: result.error };
    if (!state.epoch) return unchanged;
    const hadPending = state.pending.length > 0;
    state.epoch = 0;
    state.pending = [];
    state.latestResult = null;
    state.failed = false;
    state.version++;
    return { ...unchanged, error: hadPending ? 'Workspace edits were interrupted by an Engine reconnection.' : '' };
  }
  if (result.edit && !state.pending.some((edit) => edit.edit === result.edit))
    return { ...unchanged, error: result.error };
  if (result.epoch < state.epoch) return unchanged;
  if (result.epoch !== state.epoch) {
    const queued = state.epoch === 0 ? state.pending.filter((edit) => edit.epoch === 0) : [];
    const interrupted = state.epoch !== 0 && state.pending.length > 0;
    const baseline = result.layout || queued[0]?.before || state.fallback;
    state.epoch = result.epoch;
    state.pending = [];
    state.latestResult = null;
    state.failed = false;
    if (queued.length && (!result.layout || result.layout === queued[0].before) && !result.error) {
      for (const edit of queued) edit.epoch = result.epoch;
      state.pending = queued;
      return { ...unchanged, send: queued };
    }
    state.layout = baseline;
    state.version++;
    return { layout: baseline, send: [], refresh: false, error: result.error ||
      (queued.length ? 'The saved workspace changed while edits were being made; those edits were not saved.' :
        interrupted ? 'The database changed before workspace edits were confirmed.' : '') };
  }
  if (!result.edit) {
    if (result.error) return { ...unchanged, error: result.error };
    if (state.pending.length) return unchanged;
    const layout = result.layout || state.fallback;
    if (layout === state.layout) return unchanged;
    state.layout = layout;
    state.version++;
    return { layout, send: [], error: '', refresh: false };
  }
  const index = state.pending.findIndex((edit) => edit.edit === result.edit && edit.epoch === result.epoch);
  if (index < 0) return unchanged;
  const [edit] = state.pending.splice(index, 1);
  if (!state.latestResult || result.edit > state.latestResult.edit)
    state.latestResult = { edit: result.edit, version: edit.version, layout: result.layout || edit.before };
  if (result.error) state.failed = true;
  if (state.pending.length)
    return { ...unchanged, error: result.error };
  const latest = state.latestResult;
  const failed = state.failed;
  state.latestResult = null;
  state.failed = false;
  if (!failed) return { ...unchanged, error: result.error };
  if (state.version !== latest.version) return { ...unchanged, error: result.error, refresh: true };
  const layout = latest.layout;
  state.layout = layout;
  state.version++;
  return { layout, send: [], error: result.error, refresh: false };
}

/** Applies an Engine history result only if the database and local document have not changed. @param state Local state. @param epoch Captured Engine database generation. @param version Local version at request time. @param layout Restored serialized document. @returns Whether the result was accepted. */
export function restoreApplicationWorkspace(
  state: ApplicationWorkspaceState,
  epoch: number,
  version: number,
  layout: string,
): boolean {
  if (state.epoch !== epoch || state.version !== version) return false;
  state.layout = layout;
  state.version++;
  return true;
}
