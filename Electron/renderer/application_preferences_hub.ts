/**
 * Holds the latest Engine-authoritative application preferences and forwards changes asynchronously.
 * @module
 */
/** An Engine-authoritative application preferences snapshot. */
export interface ApplicationPreferences {
  /** Default folder offered when creating a project. */
  defaultSaveLocation: string;
  /** Whether projects from the last session are reopened on launch. */
  reopenProjectsOnLaunch: boolean;
  /** Default packaging choice when closing a project. */
  packageOnClose: boolean;
  /** Path of the selected application database. */
  databasePath: string;
}

/** One independent application preferences operation. */
export type ApplicationPreferenceChange =
  | { defaultSaveLocation: string }
  | { reopenProjectsOnLaunch: boolean }
  | { packageOnClose: boolean }
  | { databasePath: string }
  | { reset: true };

let current: ApplicationPreferences | null = null;
let sender: ((change: ApplicationPreferenceChange) => void) | null = null;
const listeners = new Set<(preferences: ApplicationPreferences) => void>();

/** Renderer-local bridge for asynchronous Engine preference updates. */
export const applicationPreferencesHub = {
  /** Publishes an authoritative snapshot. @param preferences Current Engine values. */
  announce(preferences: ApplicationPreferences): void {
    current = preferences;
    for (const listener of [...listeners]) listener(preferences);
  },
  /** Reads the latest snapshot. @returns Current values, or null until synchronized. */
  current(): ApplicationPreferences | null {
    return current;
  },
  /** Subscribes to snapshots. @param listener Snapshot consumer. @returns Unsubscribe function. */
  subscribe(listener: (preferences: ApplicationPreferences) => void): () => void {
    listeners.add(listener);
    if (current) listener(current);
    return () => listeners.delete(listener);
  },
  /** Installs the message sender. @param next Sender, or null when unavailable. */
  setSender(next: ((change: ApplicationPreferenceChange) => void) | null): void {
    sender = next;
    if (!next) current = null;
  },
  /** Sends one change without waiting for a response. @param change Requested operation. */
  change(change: ApplicationPreferenceChange): void {
    if (!sender) throw new Error('Application preferences messaging is unavailable.');
    sender(change);
  },
};
