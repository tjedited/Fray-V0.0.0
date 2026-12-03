/**
 * Tracks renderer-local workspace revisions and applies Engine history results for a project.
 * @module
 */
import { emptyWorkspace, type WorkspaceDocument } from './workspace_model.ts';

/** History-domain key used for workspace-layout undo and redo records. */
export const layoutDomain = 'layout:default';

/** Renderer runtime state for one project; the Engine remains authoritative for persisted data and history. */
export interface ProjectState {
  /** Stable Engine-assigned project identity, unaffected by rename. */
  id: string;
  /** Current filesystem path. */
  path: string;
  /** Runtime workspace document displayed by the renderer. */
  document: WorkspaceDocument;
  /** The revision on screen. */
  revision: number;
  /** The highest revision ever recorded, since revisions are never reused. */
  latest: number;
  /** This session's serialized documents by revision, retained for Engine history reconstruction. */
  saved: Map<number, string>;
  /** An undo or redo has been sent and not yet answered. */
  pending: boolean;
  /** Direction of the most recent undo or redo request, so an answer with no change can say what ran out. */
  direction: 'undo' | 'redo';
}

/** Creates the initial in-memory workspace state for an opened project. @param id Stable project id. @param path Current project path. @returns Fresh state with empty layout, revision zero, and no pending history request. */
export function newProjectState(id: string, path: string): ProjectState {
  return { id, path, document: emptyWorkspace(), revision: 0, latest: 0, saved: new Map(), pending: false, direction: 'undo' };
}

/** Records a completed workspace edit as the next never-reused revision. @param state Project state to update. @param document New runtime workspace document. @param json Serialized document retained for Engine history reconstruction. @returns Assigned revision number. @sideEffects Mutates state synchronously; does not wait for Engine persistence. */
export function recordRevision(state: ProjectState, document: WorkspaceDocument, json: string): number {
  state.latest += 1;
  state.revision = state.latest;
  state.document = document;
  state.saved.set(state.revision, json);
  return state.revision;
}

/** Applies an Engine history result only if it still matches the revision shown when requested. @param state Project state to update. @param restored Engine restoration metadata and serialized payload. @param parse Workspace-document parser for the payload. @returns Parsed document to display, or null for a no-op, wrong domain, or stale response. @sideEffects Clears pending state and may update the in-memory document and revision. */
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

/** Selects locally retained revisions requested by the Engine, in ascending order. @param state Project history cache. @param requested Requested history domain and inclusive upper/exclusive lower bounds. @returns Revision/payload pairs, or an empty list for another history domain. Does not mutate state or perform IPC. */
export function revisionsToSend(
  state: ProjectState,
  requested: { domain: string; afterRevision: number; throughRevision: number },
): Array<[number, string]> {
  if (requested.domain !== layoutDomain) return [];
  return [...state.saved.entries()]
    .filter(([revision]) => revision > requested.afterRevision && revision <= requested.throughRevision)
    .sort((a, b) => a[0] - b[0]);
}
