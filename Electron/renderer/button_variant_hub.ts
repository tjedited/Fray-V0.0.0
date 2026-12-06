/**
 * Manages native button variants and independently exchanges registry operations with the Engine.
 * @module
 */
import { buttonVariantCss, builtInButtonVariants, parseButtonVariants, type ButtonVariant, type ButtonVariantStyles } from './button_variants';
import * as log from './log_manager';

/** Registry state exposed to native buttons and the future Style Editor. */
export interface ButtonVariantSnapshot {
  /** Built-in and saved custom variants. */
  readonly variants: readonly ButtonVariant[];
  /** Whether the Engine supplied the registry. */
  readonly ready: boolean;
  /** Load, validation, or save failure, if any. */
  readonly error: string;
}

/** Independent Engine operation for the variant registry. */
export interface ButtonVariantOperation {
  contents: string;
  save: boolean;
  edit: number;
}

const initialContents = JSON.stringify({ version: 1, variants: [] });
let snapshot: ButtonVariantSnapshot = { variants: builtInButtonVariants, ready: false, error: '' };
let sender: ((operation: ButtonVariantOperation) => void) | null = null;
let styleElement: HTMLStyleElement | null = null;
let edit = 0;
let dirty = false;
let contents = initialContents;
const listeners = new Set<() => void>();

/** Publishes a new registry snapshot. @param next Current registry state. */
function publish(next: ButtonVariantSnapshot): void {
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/** Applies a validated registry and publishes its variants. @param variants Validated custom variants. @param error Storage error, if any. */
function apply(variants: ButtonVariant[], error = ''): void {
  if (!styleElement) throw new Error('Button variant registry is not initialized.');
  styleElement.textContent = buttonVariantCss(variants);
  publish({ variants: Object.freeze([...builtInButtonVariants, ...variants]), ready: true, error });
}

/**
 * Validates, applies, and independently sends a complete custom variant catalog.
 * The Engine owns the saved copy, while local state keeps changes visible without waiting for a response.
 * A revision identifies each filing attempt; see {@link buttonVariantHub.receive} for its result.
 * @param variants Proposed custom variants.
 */
function save(variants: readonly ButtonVariant[]): void {
  const next = JSON.stringify({ version: 1, variants });
  const checked = parseButtonVariants(next);
  contents = next;
  dirty = true;
  const nextEdit = ++edit;
  apply(checked);
  if (!sender) {
    const error = 'Button variant messaging is unavailable. Your changes have not been saved.';
    publish({ ...snapshot, error });
    log.electronError(error);
    return;
  }
  try {
    sender({ contents, save: true, edit: nextEdit });
  } catch (error) {
    const message = `Could not send button variants: ${error instanceof Error ? error.message : String(error)}`;
    publish({ ...snapshot, error: message });
    log.electronError(message);
  }
}

/** Renderer-local view of the Engine-owned application-wide native button registry. */
export const buttonVariantHub = {
  /** Installs the custom-variant stylesheet without changing the existing MUI stylesheet. */
  initialize(): void {
    if (styleElement) return;
    styleElement = document.createElement('style');
    styleElement.id = 'fray-native-button-variants';
    document.head.append(styleElement);
  },
  /** Reads the current registry snapshot. @returns Immutable current snapshot. */
  current(): ButtonVariantSnapshot { return snapshot; },
  /** Subscribes to registry changes. @param listener Change listener. @returns Unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Installs the independent Engine sender. @param next Sender, or null during teardown. */
  setSender(next: ((operation: ButtonVariantOperation) => void) | null): void { sender = next; },
  /** Builds the initial load operation. @returns Empty registry and current edit generation. */
  loadOperation(): ButtonVariantOperation { return { contents: initialContents, save: false, edit }; },
  /**
   * Registers an independent copy of a built-in or custom variant.
   * Copying all state declarations prevents later edits to the source from changing the copy.
   * It saves a new catalog entry like making a personal recipe card; see {@link receive} for Engine results.
   * @param sourceId Variant to copy.
   * @param name Unique display name.
   * @returns Stable identifier of the new variant.
   */
  copy(sourceId: string, name: string): string {
    if (!snapshot.ready) throw new Error('Button variants have not loaded.');
    const source = snapshot.variants.find((variant) => variant.id === sourceId);
    if (!source) throw new Error(`Unknown button variant: ${sourceId}`);
    const id = `custom-${crypto.randomUUID()}`;
    const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
    save([...variants, { id, name: name.trim(), styles: { ...source.styles } }]);
    return id;
  },
  /**
   * Replaces the name and state declarations of an existing custom variant.
   * Built-ins remain unchanged so users always have their original defaults.
   * The updated entry replaces one catalog card; see {@link copy} to create one.
   * @param id Custom variant identifier.
   * @param name Unique display name.
   * @param styles Complete state declarations.
   */
  update(id: string, name: string, styles: ButtonVariantStyles): void {
    if (!snapshot.ready) throw new Error('Button variants have not loaded.');
    const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
    if (!variants.some((variant) => variant.id === id)) throw new Error(`Unknown or built-in button variant: ${id}`);
    save(variants.map((variant) => variant.id === id ? { id, name: name.trim(), styles } : variant));
  },
  /**
   * Removes a custom variant after its deletion has been confirmed by the caller.
   * Built-ins must remain available, and missing references are handled by the button's fallback.
   * Removing the catalog entry leaves existing references intact, like retiring a named template.
   * See the native button's missing-variant behavior.
   * @param id Custom variant identifier.
   */
  remove(id: string): void {
    if (!snapshot.ready) throw new Error('Button variants have not loaded.');
    const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
    if (!variants.some((variant) => variant.id === id)) throw new Error(`Unknown or built-in button variant: ${id}`);
    save(variants.filter((variant) => variant.id !== id));
  },
  /**
   * Handles an Engine result without replacing newer local edits.
   * Independent responses can arrive after newer changes, so edit generations guard the local catalog.
   * This works like comparing a returned filing receipt with the latest revision.
   * See {@link copy} for issuing a save.
   * @param result Independent load or save result.
   */
  receive(result: ButtonVariantOperation & { error: string }): void {
    if (result.error) {
      if (result.edit >= edit) publish({ ...snapshot, error: result.error });
      return;
    }
    if (result.save) {
      if (result.edit === edit) {
        dirty = false;
        if (snapshot.error) publish({ ...snapshot, error: '' });
      }
      return;
    }
    if (result.edit !== edit) return;
    if (dirty) {
      if (result.contents !== contents)
        publish({ ...snapshot, error: 'Saved button variants differ from unsaved changes. Your changes have been preserved.' });
      return;
    }
    try {
      const variants = parseButtonVariants(result.contents);
      contents = result.contents;
      apply(variants);
    } catch (error) {
      publish({ ...snapshot, ready: false, error: `Invalid saved button variants: ${error instanceof Error ? error.message : String(error)}` });
    }
  },
};
