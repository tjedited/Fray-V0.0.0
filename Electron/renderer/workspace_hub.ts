import type { WorkspaceMode } from './workspace_model.ts';

export interface WorkspaceStatus {
  mode: WorkspaceMode;
  /** Whether a project is open, so the mode can be changed. */
  enabled: boolean;
  /** Whether a panel is fullscreen, when the mode cannot be changed. */
  fullscreen: boolean;
}

type StatusListener = (status: WorkspaceStatus) => void;
type ModeListener = (mode: WorkspaceMode) => void;

// Connects the title bar and the workspace in this process; neither waits on the other.
// The latest status is replayed to late subscribers because components mount in any order.
let latest: WorkspaceStatus | undefined;
const statusListeners = new Set<StatusListener>();
const modeListeners = new Set<ModeListener>();

export const workspaceHub = {
  announceStatus(status: WorkspaceStatus): void {
    latest = status;
    for (const listener of [...statusListeners]) listener(status);
  },
  subscribeStatus(listener: StatusListener): () => void {
    statusListeners.add(listener);
    if (latest) listener(latest);
    return () => statusListeners.delete(listener);
  },
  requestMode(mode: WorkspaceMode): void {
    for (const listener of [...modeListeners]) listener(mode);
  },
  subscribeModeRequests(listener: ModeListener): () => void {
    modeListeners.add(listener);
    return () => modeListeners.delete(listener);
  },
};
