/**
 * Describes native button variants and translates their state declarations into CSS.
 * @module
 */
import postcss from 'postcss';
import builtInCss from './Fray Styles/01 Basic Components/fray_native_button.css?raw';

/** CSS states in stylesheet order; ordinary CSS specificity and cascade decide overlapping states. */
export const buttonVariantStates = ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const;
/** A state which may hold declarations in a button variant. */
export type ButtonVariantState = typeof buttonVariantStates[number];
/** Complete declarations for every button state. */
export type ButtonVariantStyles = Readonly<Record<ButtonVariantState, string>>;
/** An application-wide, independently editable button variant. */
export interface ButtonVariant {
  /** Stable identifier used by buttons. */
  readonly id: string;
  /** Name shown in the Style Editor. */
  readonly name: string;
  /** CSS declarations for each state. */
  readonly styles: ButtonVariantStyles;
}

const selectors: Record<ButtonVariantState, string> = {
  default: '', enabled: ':enabled', hover: ':hover:not(:disabled)', pressed: ':active', focused: ':focus',
  keyboardFocus: ':focus-visible', disabled: ':disabled',
};
const previewSelectors: Record<ButtonVariantState, string> = {
  default: '', enabled: ':enabled', hover: '[data-preview-hover]:not(:disabled)', pressed: '[data-preview-pressed]',
  focused: '[data-preview-focused]', keyboardFocus: '[data-preview-keyboard-focus]', disabled: ':disabled',
};

/**
 * Extracts declarations from one built-in stylesheet rule.
 * Keeping packaged CSS as the source prevents a copy from drifting from its built-in source.
 * The parser reads the matching rule like a recipe card; see {@link builtInButtonVariants}.
 * @param selector Exact packaged selector.
 * @returns Its declaration text.
 */
function builtInDeclarations(selector: string): string {
  const rule = postcss.parse(builtInCss).nodes.find((node) => node.type === 'rule' && node.selector === selector);
  if (!rule || rule.type !== 'rule') throw new Error(`Missing built-in button rule: ${selector}`);
  return rule.nodes.map((node) => node.toString()).join(';\n');
}

const builtInSelector = '.fray-native-button:where(:not([data-fray-custom]))';
const base = builtInDeclarations(builtInSelector);
const builtInStates = {
  enabled: '', hover: builtInDeclarations(`${builtInSelector}:hover:not(:disabled)`), pressed: '', focused: '',
  keyboardFocus: builtInDeclarations(`${builtInSelector}:focus-visible`),
  disabled: builtInDeclarations(`${builtInSelector}:disabled`),
};

/** Immutable packaged variants; user-created variants are stored separately. */
export const builtInButtonVariants: readonly ButtonVariant[] = Object.freeze((['small', 'medium', 'large'] as const).map((size) => Object.freeze({
  id: `fray-button-${size}`,
  name: `Fray Button ${size[0].toUpperCase()}${size.slice(1)}`,
  styles: Object.freeze({
    default: `${base};\n${builtInDeclarations(`${builtInSelector}[data-fray-variant="fray-button-${size}"]`)}`,
    ...builtInStates,
  }),
})));

/**
 * Validates declaration text without allowing extra selectors or rules to escape the variant.
 * Variant CSS must remain scoped even when imported from persisted data.
 * PostCSS checks its structure and the browser validates values, like checking each entry before filing it.
 * See {@link parseButtonVariants} for the surrounding registry validation.
 * @param text State declaration text.
 */
function validateDeclarations(text: string): void {
  const root = postcss.parse(`x { ${text} }`);
  const rule = root.nodes[0];
  if (root.nodes.length !== 1 || !rule || rule.type !== 'rule' || rule.selector !== 'x')
    throw new Error('Variant styles must contain only CSS declarations.');
  for (const node of rule.nodes) {
    if (node.type === 'comment') continue;
    if (node.type !== 'decl' || !CSS.supports(node.prop, node.value))
      throw new Error(`Invalid button variant declaration: ${node.toString()}`);
  }
}

/**
 * Parses and validates a persisted registry without changing any saved data.
 * Validation prevents invalid or unscoped CSS from being applied.
 * It checks the complete catalog before accepting it, like inspecting a shipment as a unit.
 * See {@link buttonVariantCss} for stylesheet generation.
 * @param contents JSON registry.
 * @returns Validated custom variants.
 */
export function parseButtonVariants(contents: string): ButtonVariant[] {
  if (new TextEncoder().encode(contents).length > 1024 * 1024 || contents.includes('\0'))
    throw new Error('Button variant registry must be at most 1 MiB and cannot contain NUL characters.');
  const parsed: unknown = JSON.parse(contents);
  if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 ||
      !('variants' in parsed) || !Array.isArray(parsed.variants))
    throw new Error('Invalid button variant registry.');
  const ids = new Set<string>();
  const names = new Set<string>(builtInButtonVariants.map((variant) => variant.name.toLocaleLowerCase()));
  return parsed.variants.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' ||
        !/^custom-[a-z0-9-]+$/.test(item.id) || ids.has(item.id) ||
        !('name' in item) || typeof item.name !== 'string' || !item.name.trim() ||
        item.name !== item.name.trim() || names.has(item.name.toLocaleLowerCase()) ||
        !('styles' in item) || !item.styles || typeof item.styles !== 'object')
      throw new Error('Invalid or duplicate button variant.');
    const styles = {} as Record<ButtonVariantState, string>;
    if (Object.keys(item.styles).length !== buttonVariantStates.length)
      throw new Error(`Invalid states for button variant ${item.name}.`);
    for (const state of buttonVariantStates) {
      const value: unknown = Reflect.get(item.styles, state);
      if (typeof value !== 'string')
        throw new Error(`Missing ${state} styles for button variant ${item.name}.`);
      validateDeclarations(value);
      styles[state] = value;
    }
    ids.add(item.id);
    names.add(item.name.toLocaleLowerCase());
    return Object.freeze({ id: item.id, name: item.name, styles: Object.freeze(styles) });
  });
}

/**
 * Writes variant rules in a shared state order for real buttons and their previews.
 * Both surfaces need identical declaration order and equivalent selector specificity.
 * This lays out each style card in the same sequence; see {@link buttonVariantCss}.
 * @param variants Validated variants.
 * @param className Target button class.
 * @param stateSelectors Selectors for each state.
 * @returns Stylesheet text.
 */
function variantCss(variants: readonly ButtonVariant[], className: string,
  stateSelectors: Readonly<Record<ButtonVariantState, string>>): string {
  return variants.flatMap((variant) => buttonVariantStates.map((state) =>
    `.${className}[data-fray-variant="${variant.id}"]${stateSelectors[state]} {\n${variant.styles[state]}\n}`)).join('\n');
}

/**
 * Generates scoped CSS for custom button variants.
 * A distinct selector prevents one variant from styling another and leaves state conflicts to CSS.
 * Rules are emitted in state order like consecutive stylesheet entries; see {@link parseButtonVariants}.
 * @param variants Validated custom variants.
 * @returns Stylesheet text.
 */
export function buttonVariantCss(variants: readonly ButtonVariant[]): string {
  return variantCss(variants, 'fray-native-button', selectors);
}

/**
 * Generates preview-only state rules with the same ordering and specificity as custom buttons.
 * The editor must show a chosen state without changing the application's real button selectors.
 * Data attributes stand in for interaction pseudo-classes, like placing a sample in a controlled display case.
 * See {@link buttonVariantCss} for the actual button rules.
 * @param variants Validated variants to preview.
 * @returns Scoped preview stylesheet text.
 */
export function buttonVariantPreviewCss(variants: readonly ButtonVariant[]): string {
  return variantCss(variants, 'fray-native-button-preview', previewSelectors);
}

/**
 * Reads a property's value from one state declaration block, including shorthand expansion.
 * The editor must distinguish an authored value from an absent value without flattening the stylesheet.
 * The browser interprets the declarations like a CSS reference sheet; see {@link updateVariantDeclaration} for edits.
 * @param declarations CSS declarations in one state.
 * @param property CSS property name.
 * @returns The declared value, or an empty string when the block does not specify it.
 */
export function variantDeclarationValue(declarations: string, property: string): string {
  const style = document.createElement('span').style;
  style.cssText = declarations;
  return style.getPropertyValue(property);
}

/**
 * Edits one property while preserving other declarations, comments, ordering, and importance.
 * An appended override keeps later shorthand declarations from hiding the edit.
 * This adds a note at the end of the state rather than rewriting the whole style card.
 * See {@link variantDeclarationValue} for reading the result.
 * @param declarations CSS declarations in one state.
 * @param property Property being changed.
 * @param value Valid CSS value, or an empty string to remove exact declarations.
 * @returns Updated declaration text.
 */
export function updateVariantDeclaration(declarations: string, property: string, value: string): string {
  if (!CSS.supports(property, 'initial')) throw new Error(`Unknown CSS property: ${property}`);
  if (value && !CSS.supports(property, value)) throw new Error(`Enter a valid ${property} value.`);
  const root = postcss.parse(`x {${declarations}}`);
  const rule = root.nodes[0];
  if (root.nodes.length !== 1 || !rule || rule.type !== 'rule') throw new Error('Invalid state declarations.');
  const sameProperty = (name: string) => property.startsWith('--') ? name === property : name.toLowerCase() === property;
  if (!value) {
    rule.walkDecls((declaration) => { if (sameProperty(declaration.prop)) declaration.remove(); });
  } else {
    const important = rule.nodes.some((node) => {
      if (node.type !== 'decl' || !node.important) return false;
      if (node.prop.toLowerCase() === 'all') return !property.startsWith('--');
      const style = document.createElement('span').style;
      style.setProperty(node.prop, node.value, 'important');
      return style.getPropertyValue(property) !== '';
    });
    const last = rule.nodes.at(-1);
    if (last?.type === 'decl' && sameProperty(last.prop) && !!last.important === important) {
      last.value = value;
      last.important = important;
    } else {
      rule.append({ prop: property, value, important });
    }
  }
  const result = rule.toString().slice(3, -1);
  validateDeclarations(result);
  return result;
}
