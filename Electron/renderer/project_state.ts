import type { Layout } from './layout_model';

export const layoutDomain = 'layout:default';

// What the renderer knows about one project. Its layout is the runtime truth; the Engine keeps the history.
export interface ProjectState {
  id: string;
  path: string;
  layout: Layout;
  /** The revision on screen. */
  revision: number;
  /** The highest revision ever recorded, since revisions are never reused. */
  latest: number;
  /** This session's layouts by revision, kept so the Engine can ask for ones it missed. */
  saved: Map<number, string>;
  /** An undo or redo has been sent and not yet answered. */
  pending: boolean;
}

export function newProjectState(id: string, path: string): ProjectState {
  return { id, path, layout: { version: 1, root: null }, revision: 0, latest: 0, saved: new Map(), pending: false };
}

// Records a finished gesture. The next revision follows the latest ever recorded, not the one being shown.
export function recordRevision(state: ProjectState, layout: Layout, json: string): number {
  state.latest += 1;
  state.revision = state.latest;
  state.layout = layout;
  state.saved.set(state.revision, json);
  return state.revision;
}

// Applies the Engine's answer to an undo or redo. Returns the layout to show, or null when the answer changes
// nothing or the user has moved on since asking.
export function applyRestored(
  state: ProjectState,
  restored: { domain: string; fromRevision: number; changed: boolean; revision: number; payload: string },
  parse: (json: string) => Layout,
): Layout | null {
  state.pending = false;
  if (!restored.changed || restored.domain !== layoutDomain || state.revision !== restored.fromRevision) return null;
  const layout = parse(restored.payload);
  state.revision = restored.revision;
  state.saved.set(restored.revision, restored.payload);
  state.layout = layout;
  return layout;
}

// The revisions the Engine asked for, oldest first.
export function revisionsToSend(
  state: ProjectState,
  requested: { domain: string; afterRevision: number; throughRevision: number },
): Array<[number, string]> {
  if (requested.domain !== layoutDomain) return [];
  return [...state.saved.entries()]
    .filter(([revision]) => revision > requested.afterRevision && revision <= requested.throughRevision)
    .sort((a, b) => a[0] - b[0]);
}
