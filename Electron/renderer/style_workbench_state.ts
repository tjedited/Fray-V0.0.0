/**
 * Reconciles optimistic comparison documents with the Engine's independent workbench results.
 * @module
 */
import type { StyleWorkbenchEdit, StyleWorkbenchSnapshot } from './style_workbench_hub';

/** Initial column used before the application database has a workbench history. */
export const initialStyleWorkbenchColumns = JSON.stringify({
  version: 1,
  columns: [{ id: 'initial', component: 'button', variant: 'fray-button-medium', state: 'default' }],
});

/** A delayed update can still be confirmed by its independently delivered result. */
export const styleWorkbenchDelayedError =
  'The Engine has not reported the style workbench update. Your changes have not been discarded.';

/** Empty serialized scratchpad for a workbench with no unfinished property values. */
export const initialStyleWorkbenchDrafts = JSON.stringify({ version: 1, properties: [] });

/** Local workbench documents and pending Engine operations. */
export interface StyleWorkbenchState {
  /** Latest coordinated registry retained until its save is confirmed or explicitly recovered. */
  styles?: { contents: string; edit: number };
  /** Current optimistic column document. */
  columns: string;
  /** Default columns for a database with no saved workbench. */
  fallback: string;
  /** Current scratchpad, or empty before its first save. */
  drafts: string;
  /** Selected Engine database generation, or zero when disconnected. */
  epoch: number;
  /** Local document generation, used to reject stale history results. */
  version: number;
  /** Last allocated edit identity. */
  nextEdit: number;
  /** Edits awaiting independent Engine results. */
  pending: StyleWorkbenchEdit[];
  /** A synchronization failure that requires explicit recovery. */
  error: string;
  /** Outstanding recovery snapshot identity, or zero. */
  recovery: number;
  /** Last allocated recovery snapshot identity. */
  nextRecovery: number;
}

/**
 * Creates unsynchronized state for one comparison workbench.
 * The default is kept separately so a database without a journal has a usable initial document.
 * It prepares an empty desk and its initial layout; see {@link reconcileStyleWorkbench}.
 * @param fallback Default serialized column document.
 * @returns Fresh local synchronization state.
 */
export function newStyleWorkbenchState(fallback: string): StyleWorkbenchState {
  if (!fallback) throw new Error('Style workbench defaults are missing.');
  const identity = crypto.getRandomValues(new Uint32Array(2));
  const nextRecovery = (identity[0] & 0xfffff) * 0x100000000 + identity[1];
  return { columns: fallback, fallback, drafts: '', epoch: 0, version: 0, nextEdit: 0,
    pending: [], error: '', recovery: 0, nextRecovery };
}

/**
 * Starts an explicit retry without discarding local columns or drafts.
 * A numbered snapshot distinguishes the requested baseline from unrelated updates.
 * It asks for a fresh filing-cabinet inventory; see {@link completeStyleWorkbenchRecovery}.
 * @param state Local workbench synchronization state.
 * @returns Snapshot request identity.
 */
export function beginStyleWorkbenchRecovery(state: StyleWorkbenchState): number {
  if (!state.error) throw new Error('The style workbench does not need recovery.');
  if (state.recovery) throw new Error('Style workbench recovery is already in progress.');
  state.recovery = ++state.nextRecovery;
  return state.recovery;
}

/**
 * Rebases retained local documents onto a specifically requested Engine snapshot.
 * A guarded save prevents a later database or document change from being overwritten.
 * This prepares a new work order without throwing away the notes; see {@link beginStyleWorkbenchRecovery}.
 * @param state Local workbench synchronization state.
 * @param result Independently delivered Engine snapshot.
 * @returns Whether this result matched and an edit to send, if required.
 */
export function completeStyleWorkbenchRecovery(
  state: StyleWorkbenchState, result: StyleWorkbenchSnapshot,
): { matched: boolean; edit: StyleWorkbenchEdit | null } {
  if (!result.snapshotId || result.snapshotId !== state.recovery)
    return { matched: false, edit: null };
  state.recovery = 0;
  if (result.error || !result.epoch || (state.epoch && state.epoch !== result.epoch)) {
    if (result.epoch && state.epoch && state.epoch !== result.epoch) {
      state.epoch = 0;
      state.pending = [];
      state.version++;
    }
    state.error = `${result.error || 'The application database changed during workbench recovery.'} Your changes have not been discarded.`;
    return { matched: true, edit: null };
  }
  const before = result.columns || state.fallback;
  const drafts = state.drafts || initialStyleWorkbenchDrafts;
  state.epoch = result.epoch;
  state.pending = [];
  state.error = '';
  state.version++;
  if (state.styles && !result.styles) {
    state.error = 'The recovery snapshot did not include shared styles. Your changes have not been discarded.';
    return { matched: true, edit: null };
  }
  if (state.columns === before && drafts === result.drafts && !state.styles) {
    state.drafts = drafts;
    return { matched: true, edit: null };
  }
  const edit = { before, columns: state.columns, draftsBefore: result.drafts, drafts,
    epoch: result.epoch, edit: ++state.nextEdit, ...(state.styles ? {
      stylesBefore: result.styles, styles: state.styles.contents, styleEdit: state.styles.edit,
    } : {}) };
  state.drafts = drafts;
  state.pending.push(edit);
  return { matched: true, edit };
}

/**
 * Records an optimistic columns and scratchpad update without waiting for the Engine.
 * Each update must be based on the latest local documents and selected database.
 * This attaches a numbered work order to the current desk; see {@link reconcileStyleWorkbench}.
 * @param state Local workbench synchronization state.
 * @param columns Updated serialized columns.
 * @param drafts Updated serialized scratchpad.
 * @param styles Optional coordinated registry revision.
 * @returns Guarded edit to send, or null when neither document changed.
 */
export function recordStyleWorkbench(
  state: StyleWorkbenchState, columns: string, drafts: string,
  styles?: { before: string; contents: string; edit: number },
): StyleWorkbenchEdit | null {
  if (!state.epoch || state.error) throw new Error(state.error || 'Style workbench is still synchronizing.');
  if (!columns || !drafts) throw new Error('Style workbench documents cannot be empty.');
  if (styles && (!styles.before || !styles.contents || !Number.isSafeInteger(styles.edit) || styles.edit <= 0))
    throw new Error('Invalid coordinated registry edit.');
  if (state.columns === columns && state.drafts === drafts && !styles) return null;
  const edit = { before: state.columns, columns, draftsBefore: state.drafts, drafts,
    epoch: state.epoch, edit: ++state.nextEdit, ...(styles ? {
      stylesBefore: styles.before, styles: styles.contents, styleEdit: styles.edit,
    } : {}) };
  if (styles) state.styles = { contents: styles.contents, edit: styles.edit };
  state.columns = columns;
  state.drafts = drafts;
  state.version++;
  state.pending.push(edit);
  return edit;
}

/**
 * Reconciles an independently delivered Engine snapshot or update result.
 * Delayed replies and database changes must not replace newer or unconfirmed scratch text.
 * Failed edits remain on the desk with an explicit error instead of being silently discarded.
 * See {@link recordStyleWorkbench} for guarded outgoing updates.
 * @param state Local workbench synchronization state.
 * @param result Engine snapshot or edit result.
 * @returns Whether the visible synchronization state changed.
 */
export function reconcileStyleWorkbench(state: StyleWorkbenchState, result: StyleWorkbenchSnapshot): boolean {
  if (!result.epoch) {
    const recovering = !!state.recovery;
    state.recovery = 0;
    if (result.error) {
      state.error = result.error;
      return true;
    }
    if (result.snapshotId) return false;
    if (!state.epoch) return recovering;
    if (state.pending.length) state.error = 'Style workbench edits were interrupted. Your changes have not been discarded.';
    state.epoch = 0;
    state.pending = [];
    state.version++;
    return true;
  }
  if (result.edit && !state.pending.some((edit) => edit.edit === result.edit && edit.epoch === result.epoch))
    return false;
  if (state.epoch && result.epoch < state.epoch) return false;
  if (state.recovery && !result.edit && result.epoch !== state.epoch) {
    state.recovery = 0;
    state.epoch = 0;
    state.pending = [];
    state.version++;
    state.error = 'The application database changed during workbench recovery. Your changes have not been discarded.';
    return true;
  }
  if (result.epoch !== state.epoch) {
    if (state.error || state.pending.length) {
      state.epoch = 0;
      state.pending = [];
      state.error = state.error || 'The application database changed before workbench edits were confirmed. Your changes have not been discarded.';
      state.version++;
      return true;
    }
    if (result.error) {
      state.epoch = 0;
      state.version++;
      state.error = result.error;
      return true;
    }
    state.epoch = result.epoch;
    state.columns = result.columns || state.fallback;
    state.drafts = result.drafts;
    state.version++;
    return true;
  }
  if (!result.edit) {
    if (result.error) {
      state.error = result.error;
      return true;
    }
    if (state.pending.length || state.error) return false;
    const columns = result.columns || state.fallback;
    if (state.columns === columns && state.drafts === result.drafts) return false;
    state.columns = columns;
    state.drafts = result.drafts;
    state.version++;
    return true;
  }
  state.pending = state.pending.filter((edit) => edit.edit !== result.edit);
  if (!result.error && result.styleEdit && state.styles?.edit === result.styleEdit &&
      !state.pending.some((edit) => edit.styleEdit)) state.styles = undefined;
  if (result.error) state.error = `${result.error} Your workbench changes have not been discarded.`;
  else if (!state.pending.length && !state.recovery && state.error === styleWorkbenchDelayedError) state.error = '';
  return true;
}

/**
 * Applies an Engine history result only if no local document changed since the request.
 * Undo changes columns but must leave the latest unfinished drafts untouched.
 * It moves the bookmark without erasing the notes; if newer edits prevent a same-database
 * restore, it stops further updates until the divergent documents can be recovered.
 * See {@link recordStyleWorkbench}.
 * @param state Local workbench synchronization state.
 * @param epoch Database generation captured at request time.
 * @param version Local document generation captured at request time.
 * @param columns Restored serialized column document.
 * @returns Whether the result was accepted.
 */
export function restoreStyleWorkbench(
  state: StyleWorkbenchState, epoch: number, version: number, columns: string,
): boolean {
  if (!columns || !epoch || state.epoch !== epoch) return false;
  if (state.version !== version || state.pending.length || state.error) {
    state.error = state.error || 'Workbench history changed while local edits were pending. Your changes have not been discarded.';
    return false;
  }
  state.columns = columns;
  state.version++;
  return true;
}
