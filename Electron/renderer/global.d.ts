import type { FrayBridge } from '../shared/types';

declare global {
  interface Window {
    /** Exposed by the preload script; absent when the page runs outside Electron. */
    frayBridge?: FrayBridge;
    /** Host platform identifier supplied by Electron preload. */
    platform: string;
    /** Native window appearance features supported by this operating system. */
    windowCapabilities?: { backgroundMaterial: boolean };
    /** Node.js, Chromium, and Electron runtime version strings. */
    versions: { /** Node.js version. */ node(): string; /** Chromium version. */ chrome(): string; /** Electron version. */ electron(): string };
  }
}

export {};
