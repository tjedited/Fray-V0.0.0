/**
 * Manages renderer state for application button styles and exchanges stylesheet operations with the Engine.
 * @module
 */
import defaultButtonCss from './Fray Styles/01 Basic Components/fray_button.css?raw';
import { parseButtonStyle } from './button_style';

/** Snapshot shared by both sides of the built-in Style Editor. */
export interface ButtonStyleSnapshot {
  /** Current raw editor text, including an invalid draft. */
  css: string;
  /** Error in the raw draft, if any; the last valid stylesheet remains applied. */
  validationError: string;
  /** Engine storage error, if any. */
  storageError: string;
  /** Whether the Engine supplied an editable stylesheet. */
  ready: boolean;
}

/** Application stylesheet operation delivered to the Engine without waiting. */
export interface ButtonStyleOperation {
  css: string;
  save: boolean;
  edit: number;
}

let snapshot: ButtonStyleSnapshot = { css: defaultButtonCss, validationError: '', storageError: '', ready: false };
let styleElement: HTMLStyleElement | null = null;
let sender: ((operation: ButtonStyleOperation) => void) | null = null;
let edit = 0;
let dirty = false;
const listeners = new Set<() => void>();

/** Publishes a new immutable snapshot. @param next Editor state. */
function publish(next: ButtonStyleSnapshot): void {
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/** Applies a validated stylesheet at the basic-component position in the cascade. @param css Complete stylesheet. */
function apply(css: string): void {
  if (!styleElement) throw new Error('Button stylesheet is not initialized.');
  styleElement.textContent = css;
}

/** Renderer-local state for the Engine-owned application button stylesheet. */
export const styleHub = {
  /** Installs the packaged default before the application's other stylesheets. */
  initialize(): void {
    if (styleElement) return;
    styleElement = document.createElement('style');
    styleElement.id = 'fray-button-styles';
    styleElement.textContent = defaultButtonCss;
    document.head.prepend(styleElement);
  },
  /** Reads the current editor state. @returns Immutable current snapshot. */
  current(): ButtonStyleSnapshot {
    return snapshot;
  },
  /** Subscribes to editor changes. @param listener Change listener. @returns Unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Installs the asynchronous Engine sender. @param next Sender, or null during teardown. */
  setSender(next: ((operation: ButtonStyleOperation) => void) | null): void {
    sender = next;
  },
  /** Builds an independent load operation. @returns Packaged defaults and the current edit generation. */
  loadOperation(): ButtonStyleOperation {
    return { css: defaultButtonCss, save: false, edit };
  },
  /**
   * Applies valid CSS and independently sends it for Engine persistence.
   * @param css Raw editor text.
   */
  change(css: string): void {
    if (!snapshot.ready) throw new Error('The application stylesheet is not available.');
    const result = parseButtonStyle(css);
    dirty = true;
    const nextEdit = ++edit;
    if (result.error) {
      publish({ ...snapshot, css, validationError: result.error });
      return;
    }
    apply(css);
    publish({ css, validationError: '', storageError: '', ready: true });
    if (!sender) {
      publish({ ...snapshot, storageError: 'Application stylesheet messaging is unavailable. Your draft has been preserved.' });
      return;
    }
    try {
      sender({ css, save: true, edit: nextEdit });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      publish({ ...snapshot, storageError: `Could not send stylesheet: ${message}` });
    }
  },
  /**
   * Handles an Engine stylesheet result without replacing newer local edits.
   * @param result Independent Engine result.
   */
  receive(result: { css: string; save: boolean; edit: number; error: string }): void {
    if (result.error) {
      if (result.edit >= edit) publish({ ...snapshot, storageError: result.error });
      return;
    }
    if (result.save) {
      if (result.edit === edit) {
        dirty = false;
        if (snapshot.storageError) publish({ ...snapshot, storageError: '' });
      }
      return;
    }
    if (result.edit !== edit) return;
    if (dirty) {
      if (result.css !== snapshot.css) {
        publish({ ...snapshot, storageError: 'The saved stylesheet differs from your unsaved draft. Your draft has been preserved.' });
      }
      return;
    }
    const parsed = parseButtonStyle(result.css);
    if (!parsed.error) apply(result.css);
    publish({ css: result.css, validationError: parsed.error ?? '', storageError: '', ready: true });
  },
};
