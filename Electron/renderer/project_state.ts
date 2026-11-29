import { emptyWorkspace, type WorkspaceDocument } from './workspace_model.ts';

export const layoutDomain = 'layout:default';

// What the renderer knows about one project. Its workspace document is the runtime truth; the Engine keeps the history.
export interface ProjectState {
  id: string;
  path: string;
  document: WorkspaceDocument;
  /** The revision on screen. */
  revision: number;
  /** The highest revision ever recorded, since revisions are never reused. */
  latest: number;
  /** This session's documents by revision, kept so the Engine can ask for ones it missed. */
  saved: Map<number, string>;
  /** An undo or redo has been sent and not yet answered. */
  pending: boolean;
}

export function newProjectState(id: string, path: string): ProjectState {
  return { id, path, document: emptyWorkspace(), revision: 0, latest: 0, saved: new Map(), pending: false };
}

// Records a finished gesture. The next revision follows the latest ever recorded, not the one being shown.
export function recordRevision(state: ProjectState, document: WorkspaceDocument, json: string): number {
  state.latest += 1;
  state.revision = state.latest;
  state.document = document;
  state.saved.set(state.revision, json);
  return state.revision;
}

// Applies the Engine's answer to an undo or redo. Returns the document to show, or null when the answer changes
// nothing or the user has moved on since asking.
export function applyRestored(
  state: ProjectState,
  restored: { domain: string; fromRevision: number; changed: boolean; revision: number; payload: string },
  parse: (json: string) => WorkspaceDocument,
): WorkspaceDocument | null {
  state.pending = false;
  if (!restored.changed || restored.domain !== layoutDomain || state.revision !== restored.fromRevision) return null;
  const document = parse(restored.payload);
  state.revision = restored.revision;
  state.saved.set(restored.revision, restored.payload);
  state.document = document;
  return document;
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
