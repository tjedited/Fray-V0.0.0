/**
 * Publishes the Engine-reported installed font families to renderer subscribers.
 * @module
 */
import { useSyncExternalStore } from 'react';

let families: readonly string[] = [];
const listeners = new Set<() => void>();

/** Renderer-local copy of the font families the Engine reports as installed. */
export const systemFontsHub = {
  /** Replaces the family list and notifies subscribers. @param next Family names from the Engine. */
  receive(next: readonly string[]): void {
    families = Object.freeze([...next]);
    for (const listener of [...listeners]) listener();
  },
  /** Reads the family list. @returns Immutable list; empty until the Engine has reported. */
  current(): readonly string[] {
    return families;
  },
  /** Subscribes to list changes. @param listener Change listener. @returns Unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** React hook for the installed font families. @returns Immutable family list, empty until reported. */
export function useSystemFonts(): readonly string[] {
  return useSyncExternalStore(systemFontsHub.subscribe, systemFontsHub.current);
}
