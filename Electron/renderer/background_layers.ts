/**
 * Reads and edits CSS background layers without replacing authored state styles.
 * Background lists need to travel with their images when reordered, while unrelated CSS stays intact.
 * Browser shorthand expansion and PostCSS list splitting keep the model CSS-aware.
 * Each layer is a card in a front-to-back stack; see {@link updateVariantDeclaration} for persistence.
 * @module
 */
import postcss from 'postcss';
import { updateVariantDeclaration } from './component_variants';
import { stylePropertyDefault } from './style_property_defaults';

/** Longhands whose comma-separated lists follow background image layers. */
export const backgroundLayerProperties = [
  'background-image', 'background-position-x', 'background-position-y', 'background-size',
  'background-repeat', 'background-attachment', 'background-origin', 'background-clip', 'background-blend-mode',
] as const;

/** One longhand belonging to the background image stack, excluding background color. */
export type BackgroundLayerProperty = typeof backgroundLayerProperties[number];

/** Values belonging to one image, including an explicit CSS none image. */
export type BackgroundLayer = Readonly<Record<BackgroundLayerProperty, string>>;

/**
 * A CSS background stack with its complete winning longhand lists.
 * Full lists retain unused trailing values; resolved layer cards apply CSS list repetition.
 * Context-dependent declarations stay unresolved rather than becoming invented layers.
 * Like a deck and its original instructions, both views are needed; see {@link readBackgroundLayers}.
 */
export interface BackgroundLayerStack {
  /** Frontmost layer first, or null when the stack cannot safely be resolved. */
  layers: readonly BackgroundLayer[] | null;
  /** Complete lists, including values beyond the image count. */
  lists: Readonly<Record<BackgroundLayerProperty, readonly string[]>>;
  /** Longhands requiring variables, inheritance, or stylesheet cascade context. */
  unresolved: readonly BackgroundLayerProperty[];
}

/** Winning declaration state while processing packaged styles and later overrides. */
interface LayerDeclaration {
  value: string;
  important: boolean;
}

/**
 * Identifies substitutions outside CSS strings and comments.
 * URL strings containing the text var( are images, not pending substitutions.
 * This checks the instruction rather than its quoted label; see {@link readBackgroundLayers}.
 * @param value Browser-serialized or authored CSS value.
 * @returns Whether a variable or environment substitution needs runtime context.
 */
function hasSubstitution(value: string): boolean {
  const unquoted = value.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\//g, '');
  const decoded = unquoted.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|([^\n\r\f]))/gi,
    (_escape, hex: string | undefined, character: string | undefined) => {
      if (!hex) return character ?? '';
      const code = Number.parseInt(hex, 16);
      return String.fromCodePoint(!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code);
    });
  return /\b(?:var|env)\s*\(/i.test(decoded);
}

/**
 * Resolves local CSS-wide resets and detects values needing external cascade context.
 * Initial and unset use these non-inherited properties' initial values.
 * Inherit and revert cannot be expanded without the real element's cascade.
 * See {@link stylePropertyDefault} for browser-supported defaults.
 * @param property Background longhand.
 * @param value Winning value, or empty when absent.
 * @returns Locally resolved CSS, or null when context is required.
 */
function resolveValue(property: BackgroundLayerProperty, value: string): string | null {
  if (hasSubstitution(value) || /^(?:inherit|revert|revert-layer)$/i.test(value)) return null;
  if (!value || /^(?:initial|unset)$/i.test(value)) return stylePropertyDefault(property);
  return value;
}

/**
 * Reads one state's background stack, respecting declaration order and importance.
 * Short lists repeat to match image count; surplus values stay in the original lists.
 * Empty editor slots are not represented here, while an explicitly authored none is a real CSS layer.
 * Packaged declarations precede overrides, without importing values from another interaction state.
 * The browser expands shorthands like unpacking a card set; see {@link replaceBackgroundLayers}.
 * @param declarations Authored declarations for the selected state.
 * @param baseDeclarations Packaged declarations beneath a built-in override.
 * @returns Layer cards, retained lists, and any unresolved longhands.
 */
export function readBackgroundLayers(declarations: string, baseDeclarations = ''): BackgroundLayerStack {
  const winners = new Map<BackgroundLayerProperty, LayerDeclaration>();
  for (const text of [baseDeclarations, declarations]) {
    const root = postcss.parse(`x {${text}}`);
    const rule = root.nodes[0];
    if (root.nodes.length !== 1 || !rule || rule.type !== 'rule' || rule.selector !== 'x')
      throw new Error('Background styles must contain only CSS declarations.');
    for (const node of rule.nodes) {
      if (node.type === 'comment') continue;
      if (node.type !== 'decl') throw new Error('Background styles must contain only CSS declarations.');
      if (!CSS.supports(node.prop, node.value))
        throw new Error(`Invalid component variant declaration: ${node.toString()}`);
      const name = node.prop.startsWith('--') ? node.prop : node.prop.toLowerCase();
      const style = document.createElement('span').style;
      const applicability = document.createElement('span').style;
      style.setProperty(name, node.value);
      applicability.setProperty(name, 'initial');
      const serialized = style.getPropertyValue(name) || node.value;
      for (const property of backgroundLayerProperties) {
        if (name !== 'all' && !applicability.getPropertyValue(property)) continue;
        const previous = winners.get(property);
        if (previous?.important && !node.important) continue;
        winners.set(property, {
          value: hasSubstitution(serialized) ? serialized : style.getPropertyValue(property) || serialized,
          important: !!node.important,
        });
      }
    }
  }
  const lists: Record<BackgroundLayerProperty, readonly string[]> = {
    'background-image': [], 'background-position-x': [], 'background-position-y': [], 'background-size': [],
    'background-repeat': [], 'background-attachment': [], 'background-origin': [], 'background-clip': [], 'background-blend-mode': [],
  };
  const unresolved: BackgroundLayerProperty[] = [];
  for (const property of backgroundLayerProperties) {
    const value = resolveValue(property, winners.get(property)?.value ?? '');
    if (value === null) { unresolved.push(property); continue; }
    const parts = postcss.list.comma(value);
    if (!parts.length || parts.some((part) => !part))
      throw new Error(`Cannot split ${property} into background layers.`);
    lists[property] = parts.map((part) => layerValue(property, part));
  }
  if (unresolved.length) return { layers: null, lists, unresolved };
  const layers = winners.has('background-image') ? lists['background-image'].map((image, index): BackgroundLayer => ({
    'background-image': image,
    'background-position-x': lists['background-position-x'][index % lists['background-position-x'].length],
    'background-position-y': lists['background-position-y'][index % lists['background-position-y'].length],
    'background-size': lists['background-size'][index % lists['background-size'].length],
    'background-repeat': lists['background-repeat'][index % lists['background-repeat'].length],
    'background-attachment': lists['background-attachment'][index % lists['background-attachment'].length],
    'background-origin': lists['background-origin'][index % lists['background-origin'].length],
    'background-clip': lists['background-clip'][index % lists['background-clip'].length],
    'background-blend-mode': lists['background-blend-mode'][index % lists['background-blend-mode'].length],
  })) : [];
  return { layers, lists, unresolved };
}

/**
 * Requires concrete layer cards before changing a stack.
 * Guessing variable expansion could erase layers that the editor cannot see.
 * This locks an unreadable deck rather than replacing it; see {@link readBackgroundLayers}.
 * @param stack Parsed CSS stack.
 * @returns Concrete layers.
 */
function resolvedLayers(stack: BackgroundLayerStack): readonly BackgroundLayer[] {
  if (!stack.layers) throw new Error(`Resolve background values before editing layers: ${stack.unresolved.join(', ')}.`);
  return stack.layers;
}

/**
 * Validates one independently editable layer value.
 * A field must not introduce a second image layer or a context-dependent global keyword.
 * Initial and unset become concrete defaults instead of invalid keywords inside a list.
 * See {@link updateBackgroundLayer} for the targeted edit.
 * @param property Edited background longhand.
 * @param value User-supplied CSS value.
 * @returns Browser-normalized value for one layer.
 */
function layerValue(property: BackgroundLayerProperty, value: string): string {
  if (!value.trim() || !CSS.supports(property, value))
    throw new Error(`Enter a valid ${property} value.`);
  const style = document.createElement('span').style;
  style.setProperty(property, value);
  const resolved = resolveValue(property, style.getPropertyValue(property));
  if (resolved === null || postcss.list.comma(resolved).length !== 1)
    throw new Error(`Enter one resolved ${property} value for this layer.`);
  return resolved;
}

/**
 * Edits one longhand in one image layer without discarding unused list values.
 * Repeated values are materialized only for the edited longhand; other declarations stay untouched.
 * The selected card changes without shuffling the deck; see {@link replaceBackgroundLayers} for structural edits.
 * @param declarations Authored state declarations.
 * @param index Zero-based CSS layer index.
 * @param property Edited longhand.
 * @param value New value for this layer.
 * @param baseDeclarations Packaged declarations beneath an override.
 * @returns Updated declaration text, unchanged for an equivalent edit.
 */
export function updateBackgroundLayer(declarations: string, index: number, property: BackgroundLayerProperty,
  value: string, baseDeclarations = ''): string {
  const stack = readBackgroundLayers(declarations, baseDeclarations);
  const layers = resolvedLayers(stack);
  if (!Number.isInteger(index) || index < 0 || index >= layers.length) throw new Error('The background layer no longer exists.');
  const next = layerValue(property, value);
  if (layers[index][property] === next) return declarations;
  const values = Array.from({ length: Math.max(layers.length, stack.lists[property].length) },
    (_, position) => position === index ? next : stack.lists[property][position % stack.lists[property].length]);
  return updateVariantDeclaration(declarations, property, values.join(', '), baseDeclarations);
}

/**
 * Writes a created, deleted, or reordered stack with each image's companion values.
 * Unused trailing list entries survive; comments, priority, color, and unrelated declarations are preserved.
 * An empty stack writes image none to hide packaged images without inventing empty editor slots.
 * All updates are prepared as one declaration block, like filing the whole shuffled deck.
 * See {@link updateBackgroundLayer} for an individual edit.
 * @param declarations Authored state declarations.
 * @param layers Replacement stack, frontmost first.
 * @param baseDeclarations Packaged declarations beneath an override.
 * @returns Updated declaration text, ready for one registry save.
 */
export function replaceBackgroundLayers(declarations: string, layers: readonly BackgroundLayer[], baseDeclarations = ''): string {
  const stack = readBackgroundLayers(declarations, baseDeclarations);
  const before = resolvedLayers(stack);
  const next = layers.map((layer): BackgroundLayer => ({
    'background-image': layerValue('background-image', layer['background-image']),
    'background-position-x': layerValue('background-position-x', layer['background-position-x']),
    'background-position-y': layerValue('background-position-y', layer['background-position-y']),
    'background-size': layerValue('background-size', layer['background-size']),
    'background-repeat': layerValue('background-repeat', layer['background-repeat']),
    'background-attachment': layerValue('background-attachment', layer['background-attachment']),
    'background-origin': layerValue('background-origin', layer['background-origin']),
    'background-clip': layerValue('background-clip', layer['background-clip']),
    'background-blend-mode': layerValue('background-blend-mode', layer['background-blend-mode']),
  }));
  if (before.length === next.length && before.every((layer, index) =>
    backgroundLayerProperties.every((property) => layer[property] === next[index][property]))) return declarations;
  if (!next.length) return updateVariantDeclaration(declarations, 'background-image', 'none', baseDeclarations);
  let result = declarations;
  for (const property of backgroundLayerProperties) {
    const trailing = property === 'background-image' ? [] : stack.lists[property].slice(before.length);
    const value = [...next.map((layer) => layer[property]), ...trailing].join(', ');
    result = updateVariantDeclaration(result, property, value, baseDeclarations);
  }
  return result;
}
