/**
 * Shares workspace status and presentation-mode requests between renderer components.
 * @module
 */
import type { WorkspaceMode } from './workspace_model.ts';

/** Current title-bar/workspace mode and whether mode changes are allowed. */
export interface WorkspaceStatus {
  mode: WorkspaceMode;
  /** Whether workspace mode controls are available. */
  enabled: boolean;
  /** Whether a panel is fullscreen, when the mode cannot be changed. */
  fullscreen: boolean;
}

/** Receives a workspace status announcement synchronously. */
type StatusListener = (status: WorkspaceStatus) => void;
/** Receives a request to change the workspace presentation mode. */
type ModeListener = (mode: WorkspaceMode) => void;

/** Most recent status, replayed to late subscribers; undefined means no status was announced. */
let latest: WorkspaceStatus | undefined;
/** Subscribers receiving workspace enabled/fullscreen/mode state. */
const statusListeners = new Set<StatusListener>();
/** Subscribers handling requested presentation-mode changes. */
const modeListeners = new Set<ModeListener>();

/** Synchronous in-renderer event hub connecting title-bar controls with workspace state. */
export const workspaceHub = {
  /** Publishes and stores the latest workspace status. @param status Current status snapshot. @sideEffects Synchronously invokes current listeners; no process waits for delivery. */
  announceStatus(status: WorkspaceStatus): void {
    latest = status;
    for (const listener of [...statusListeners]) listener(status);
  },
  /** Subscribes to status updates and immediately replays the latest one when available. @param listener Status callback. @returns Unsubscribe function. */
  subscribeStatus(listener: StatusListener): () => void {
    statusListeners.add(listener);
    if (latest) listener(latest);
    return () => statusListeners.delete(listener);
  },
  /** Publishes a request for the workspace to switch mode. @param mode Requested presentation mode. @sideEffects Synchronously invokes request listeners; does not itself change mode or wait for completion. */
  requestMode(mode: WorkspaceMode): void {
    for (const listener of [...modeListeners]) listener(mode);
  },
  /** Subscribes to title-bar mode-change requests. @param listener Request callback. @returns Unsubscribe function. */
  subscribeModeRequests(listener: ModeListener): () => void {
    modeListeners.add(listener);
    return () => modeListeners.delete(listener);
  },
};
