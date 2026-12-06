/**
 * Manages native component variants and independently exchanges registry operations with the Engine.
 * @module
 */
import {
  buttonVariantCss, buttonVariantStates, builtInButtonVariants, builtInTextVariants,
  parseBuiltInButtonOverrides, parseButtonVariants, textVariantCss, updateVariantDeclaration,
  type BuiltInButtonOverride, type ButtonVariant, type ButtonVariantState, type ButtonVariantStyles,
} from './button_variants';
import * as log from './log_manager';

/** Registry state exposed to native components and the Style Editor. */
export interface ButtonVariantSnapshot {
  /** Built-in and saved custom variants. */
  readonly variants: readonly ButtonVariant[];
  /** User-authored built-in state declarations, separate from packaged defaults. */
  readonly builtInOverrides: readonly BuiltInButtonOverride[];
  /** Whether the Engine supplied the registry. */
  readonly ready: boolean;
  /** Load, validation, or save failure, if any. */
  readonly error: string;
}

/** Independent Engine operation for the component variant registry. */
export interface ButtonVariantOperation {
  /** Complete registry to load or save. */
  contents: string;
  /** Whether this operation saves the registry. */
  save: boolean;
  /** Local edit generation echoed by the Engine. */
  edit: number;
}

type ComponentKind = 'button' | 'text';
interface Catalog {
  variants: readonly ButtonVariant[];
  overrides: readonly BuiltInButtonOverride[];
}

const initialContents = JSON.stringify({ version: 1, variants: [] });
const packaged: Record<ComponentKind, readonly ButtonVariant[]> = {
  button: builtInButtonVariants, text: builtInTextVariants,
};
const listeners = new Set<() => void>();
let snapshots: Record<ComponentKind, ButtonVariantSnapshot> = {
  button: { variants: builtInButtonVariants, builtInOverrides: [], ready: false, error: '' },
  text: { variants: builtInTextVariants, builtInOverrides: [], ready: false, error: '' },
};
let sender: ((operation: ButtonVariantOperation) => void) | null = null;
let buttonStyle: HTMLStyleElement | null = null;
let textStyle: HTMLStyleElement | null = null;
let edit = 0;
let dirty = false;
let contents = initialContents;

/**
 * Publishes both component catalogs together so a save cannot lose another component's changes.
 * Each built-in is assembled from current packaged defaults and only its saved overrides.
 * This updates two shelves from one filing operation; see {@link save}.
 * @param catalogs Validated custom variants and overrides by component.
 * @param error Storage error, if any.
 */
function apply(catalogs: Record<ComponentKind, Catalog>, error = ''): void {
  if (!buttonStyle || !textStyle) throw new Error('Component variant registry is not initialized.');
  const next = {} as Record<ComponentKind, ButtonVariantSnapshot>;
  for (const kind of ['button', 'text'] as const) {
    const { variants, overrides } = catalogs[kind];
    const builtins = packaged[kind].map((variant) => {
      const override = overrides.find((item) => item.id === variant.id);
      if (!override) return variant;
      const styles = { ...variant.styles };
      for (const state of buttonVariantStates)
        styles[state] = [variant.styles[state], override.styles[state]].filter(Boolean).join(';\n');
      return Object.freeze({ ...variant, styles: Object.freeze(styles) });
    });
    const styled = [...variants, ...builtins.filter((variant) => overrides.some((item) => item.id === variant.id))];
    if (kind === 'button') buttonStyle.textContent = buttonVariantCss(styled);
    else textStyle.textContent = textVariantCss(styled);
    next[kind] = {
      variants: Object.freeze([...builtins, ...variants]),
      builtInOverrides: Object.freeze([...overrides]), ready: true, error,
    };
  }
  snapshots = next;
  for (const listener of [...listeners]) listener();
}

/**
 * Reports an operation error without discarding either component's current catalog.
 * Both editors share a file, so both need to show failures from that file.
 * This marks the shared filing cabinet rather than altering its contents; see {@link apply}.
 * @param error Visible error message.
 * @param ready Whether the catalogs are usable.
 */
function publishError(error: string, ready = true): void {
  snapshots = {
    button: { ...snapshots.button, ready, error },
    text: { ...snapshots.text, ready, error },
  };
  for (const listener of [...listeners]) listener();
}

/**
 * Parses both component catalogs, accepting older files that contain only buttons.
 * A malformed Text section must not be silently lost by the next button save.
 * This checks each shelf before opening the cabinet; see {@link save}.
 * @param value Persisted registry JSON.
 * @returns Validated catalogs.
 */
function parseCatalogs(value: string): Record<ComponentKind, Catalog> {
  const button = {
    variants: parseButtonVariants(value),
    overrides: parseBuiltInButtonOverrides(value),
  };
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid component variant registry.');
  const textContents = 'text' in parsed ? JSON.stringify(parsed.text) : initialContents;
  if (typeof textContents !== 'string') throw new Error('Invalid Text variant registry.');
  const text = {
    variants: parseButtonVariants(textContents, builtInTextVariants),
    overrides: parseBuiltInButtonOverrides(textContents, builtInTextVariants),
  };
  return { button, text };
}

/**
 * Saves both catalogs in one independently sent operation.
 * Combining them prevents edits to one component from overwriting the other.
 * One revision labels the shared cabinet; see {@link parseCatalogs}.
 * @param kind Component being changed.
 * @param catalog Proposed custom variants and overrides.
 */
function save(kind: ComponentKind, catalog: Catalog): void {
  /**
   * Selects the proposed catalog or the latest unchanged component catalog.
   * @param component Component whose catalog is needed.
   * @returns Custom variants and built-in overrides.
   */
  const current = (component: ComponentKind): Catalog => component === kind ? catalog : {
    variants: snapshots[component].variants.filter((variant) => variant.id.startsWith('custom-')),
    overrides: snapshots[component].builtInOverrides,
  };
  const button = current('button');
  const text = current('text');
  const next = JSON.stringify({
    version: 1, variants: button.variants, builtins: button.overrides,
    text: { version: 1, variants: text.variants, builtins: text.overrides },
  });
  const checked = parseCatalogs(next);
  contents = next;
  dirty = true;
  const nextEdit = ++edit;
  apply(checked);
  if (!sender) {
    const error = 'Component variant messaging is unavailable. Your changes have not been saved.';
    publishError(error);
    log.electronError(error);
    return;
  }
  try {
    sender({ contents, save: true, edit: nextEdit });
  } catch (error) {
    const message = `Could not send component variants: ${error instanceof Error ? error.message : String(error)}`;
    publishError(message);
    log.electronError(message);
  }
}

/**
 * Creates a component-specific view over the shared Engine-backed catalog.
 * The same operations enforce identical copy, reset, validation and persistence behavior.
 * Each view is a labeled shelf in the shared cabinet; see {@link save}.
 * @param kind Component whose variants the view exposes.
 * @returns Registry operations for that component.
 */
function createVariantHub(kind: ComponentKind) {
  const label = kind === 'button' ? 'Button' : 'Text';
  return {
    /** Installs variant stylesheets without changing existing MUI styles. */
    initialize(): void {
      if (buttonStyle && textStyle) return;
      buttonStyle = document.createElement('style');
      buttonStyle.id = 'fray-native-button-variants';
      textStyle = document.createElement('style');
      textStyle.id = 'fray-native-text-variants';
      document.head.append(buttonStyle, textStyle);
    },
    /** Reads the current component snapshot. @returns Immutable current snapshot. */
    current(): ButtonVariantSnapshot { return snapshots[kind]; },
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
     * Copies do not inherit later source changes, preserving the user's chosen snapshot.
     * This makes another style card; see {@link update}.
     * @param sourceId Variant to copy.
     * @param name Unique display name.
     * @returns Stable identifier of the new variant.
     */
    copy(sourceId: string, name: string): string {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const source = snapshot.variants.find((variant) => variant.id === sourceId);
      if (!source) throw new Error(`Unknown ${kind} variant: ${sourceId}`);
      if (snapshot.variants.some((variant) => variant.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))
        throw new Error(`A ${kind} variant named "${name.trim()}" already exists.`);
      const id = `custom-${crypto.randomUUID()}`;
      save(kind, {
        variants: [...snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
          { id, name: name.trim(), styles: { ...source.styles } }],
        overrides: snapshot.builtInOverrides,
      });
      return id;
    },
    /**
     * Replaces the name and state declarations of an existing custom variant.
     * The stable ID keeps existing references intact while validation protects the catalog.
     * This revises a style card; see {@link copy}.
     * @param id Custom variant identifier.
     * @param name Unique display name.
     * @param styles Complete state declarations.
     */
    update(id: string, name: string, styles: ButtonVariantStyles): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
      const current = variants.find((variant) => variant.id === id);
      if (!current) throw new Error(`Unknown or built-in ${kind} variant: ${id}`);
      if (name.trim().toLocaleLowerCase() !== current.name.toLocaleLowerCase() &&
          snapshot.variants.some((variant) => variant.id !== id && variant.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))
        throw new Error(`A ${kind} variant named "${name.trim()}" already exists.`);
      save(kind, {
        variants: variants.map((variant) => variant.id === id ? { id, name: name.trim(), styles } : variant),
        overrides: snapshot.builtInOverrides,
      });
    },
    /**
     * Replaces one built-in state's user-authored declarations.
     * Untouched properties continue to receive future packaged defaults.
     * This changes notes without rewriting the printed original; see {@link resetBuiltIn}.
     * @param id Built-in variant identifier.
     * @param state Edited interaction state.
     * @param declarations User-authored state declarations.
     */
    updateBuiltInState(id: string, state: ButtonVariantState, declarations: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!packaged[kind].some((variant) => variant.id === id)) throw new Error(`Unknown built-in ${kind} variant: ${id}`);
      const current = snapshot.builtInOverrides.find((item) => item.id === id);
      const styles = current ? { ...current.styles } : {
        default: '', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
      };
      styles[state] = declarations;
      const overrides = snapshot.builtInOverrides.filter((item) => item.id !== id);
      if (buttonVariantStates.some((key) => styles[key].trim())) overrides.push({ id, styles });
      save(kind, { variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')), overrides });
    },
    /**
     * Removes all user-authored declarations for one packaged variant.
     * The packaged defaults stay separate and become active again.
     * This clears the annotations from a card; see {@link updateBuiltInState}.
     * @param id Built-in variant identifier.
     */
    resetBuiltIn(id: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!packaged[kind].some((variant) => variant.id === id)) throw new Error(`Unknown built-in ${kind} variant: ${id}`);
      save(kind, {
        variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
        overrides: snapshot.builtInOverrides.filter((item) => item.id !== id),
      });
    },
    /**
     * Removes a confirmed custom variant without removing existing references.
     * Missing references fall back in the component, while packaged variants cannot be deleted.
     * This retires a named card; see {@link copy}.
     * @param id Custom variant identifier.
     */
    remove(id: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
      if (!variants.some((variant) => variant.id === id)) throw new Error(`Unknown or built-in ${kind} variant: ${id}`);
      save(kind, { variants: variants.filter((variant) => variant.id !== id), overrides: snapshot.builtInOverrides });
    },
    /**
     * Removes a custom property from every variant and state of this component.
     * One save prevents a partly updated catalog if other operations overlap.
     * This erases a named note from all cards; see {@link updateVariantDeclaration}.
     * @param property Custom property name.
     */
    removeProperty(property: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!property.startsWith('--') || !CSS.supports(property, 'initial')) throw new Error('Invalid custom property name.');
      let changed = false;
      /**
       * Removes one property across state declaration blocks.
       * @param styles State declaration blocks.
       * @returns Updated declaration blocks.
       */
      const removeStyles = (styles: ButtonVariantStyles): ButtonVariantStyles => {
        const nextStyles = { ...styles };
        for (const state of buttonVariantStates) {
          const next = updateVariantDeclaration(nextStyles[state], property, '');
          if (next !== nextStyles[state]) changed = true;
          nextStyles[state] = next;
        }
        return nextStyles;
      };
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'))
        .map((variant) => ({ ...variant, styles: removeStyles(variant.styles) }));
      const overrides = snapshot.builtInOverrides.map((override) => ({ ...override, styles: removeStyles(override.styles) }))
        .filter((override) => buttonVariantStates.some((state) => override.styles[state].trim()));
      if (changed) save(kind, { variants, overrides });
    },
    /**
     * Handles an Engine result without replacing newer local edits.
     * Revision checks protect both catalogs from delayed independent responses.
     * This compares a returned receipt with the latest filing; see {@link loadOperation}.
     * @param result Independent load or save result.
     */
    receive(result: ButtonVariantOperation & { error: string }): void {
      if (result.error) {
        if (result.edit >= edit) publishError(result.error, snapshots[kind].ready);
        return;
      }
      if (result.save) {
        if (result.edit === edit) {
          dirty = false;
          if (snapshots[kind].error) publishError('');
        }
        return;
      }
      if (result.edit !== edit) return;
      if (dirty) {
        if (result.contents !== contents)
          publishError('Saved component variants differ from unsaved changes. Your changes have been preserved.');
        return;
      }
      try {
        const catalogs = parseCatalogs(result.contents);
        contents = result.contents;
        apply(catalogs);
      } catch (error) {
        publishError(`Invalid saved component variants: ${error instanceof Error ? error.message : String(error)}`, false);
      }
    },
  };
}

/** Button view of the shared component-variant registry. */
export const buttonVariantHub = createVariantHub('button');
/** Text view of the shared component-variant registry. */
export const textVariantHub = createVariantHub('text');
