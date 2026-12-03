/**
 * Tracks preferences for the active project and forwards changes to the Engine.
 * @module
 */
/** Engine-owned settings for one stable project identity. */
export interface ProjectPreferences {
  /** Stable project identity, unchanged by renames. */
  id: string;
  /** Current project name. */
  name: string;
  /** Whether this project is packaged when closed. */
  packageOnClose: boolean;
}

/** One project preference operation, always addressed to its original project. */
export type ProjectPreferenceChange = { name: string } | { packageOnClose: boolean };
type Sender = (id: string, change?: ProjectPreferenceChange) => void;

let activeId: string | null = null;
let current: ProjectPreferences | null = null;
let sender: Sender | null = null;
const listeners = new Set<(preferences: ProjectPreferences | null) => void>();

/** Renderer-local bridge for active project preferences. */
export const projectPreferencesHub = {
  /** Sets active identity and requests its settings without waiting. @param id Stable project ID, or null. */
  setActive(id: string | null): void {
    if (activeId === id) return;
    activeId = id;
    current = null;
    for (const listener of [...listeners]) listener(null);
    if (id && sender) sender(id);
  },
  /** Installs or clears the Engine sender. @param next Sender, or null when unavailable. */
  setSender(next: Sender | null): void {
    sender = next;
    if (next && activeId) next(activeId);
    if (!next) {
      activeId = null;
      current = null;
      for (const listener of [...listeners]) listener(null);
    }
  },
  /** Requests a fresh snapshot after a rename. @param id Stable renamed project ID. */
  refresh(id: string): void {
    if (activeId === id && sender) sender(id);
  },
  /** Publishes a snapshot only if it still belongs to the active project. @param preferences Engine snapshot. */
  announce(preferences: ProjectPreferences): void {
    if (preferences.id !== activeId) return;
    current = preferences;
    for (const listener of [...listeners]) listener(preferences);
  },
  /** Replays current values after a failed change. @param id Project whose change failed. */
  revert(id: string): void {
    if (activeId === id && current) this.announce({ ...current });
  },
  /** Reads the current snapshot. @returns Values for the active project, if available. */
  current(): ProjectPreferences | null {
    return current;
  },
  /** Subscribes to active snapshots. @param listener Consumer. @returns Unsubscribe function. */
  subscribe(listener: (preferences: ProjectPreferences | null) => void): () => void {
    listeners.add(listener);
    listener(current);
    return () => listeners.delete(listener);
  },
  /** Sends a change for the current identity. @param id Identity that was edited. @param change Requested operation. */
  change(id: string, change: ProjectPreferenceChange): void {
    if (activeId !== id) throw new Error('The active project changed.');
    if (!sender) throw new Error('Project preferences messaging is unavailable.');
    sender(id, change);
  },
};
