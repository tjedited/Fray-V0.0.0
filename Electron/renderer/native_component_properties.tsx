/**
 * Presents shared native component state declarations as categorized property controls.
 * @module
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NativeButton } from './native_button';
import { NativeContainer } from './native_container';
import { NativeTextField } from './native_text_field';
import postcss from 'postcss';
import cssProperties from 'mdn-data/css/properties.json';
import { parseColor, parseGradient } from '@orshot/colorshot';
import { FraySlider } from './basic_components';
import { NativeColorField } from './native_color_field';
import { NativeDropdown, type DropdownOption } from './native_dropdown';
import { NativeAutocomplete } from './native_autocomplete';
import { NativeSegmentedControl } from './native_segmented_control';
import { NativeAccordion } from './native_accordion';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import { useSystemFonts } from './system_fonts_hub';
import { buttonVariantHub, finishComponentPropertyGesture, updateComponentProperties, type ComponentKind, type ComponentPropertyUpdate } from './component_variant_hub';
import { NativeText } from './native_text';
import { updateVariantDeclaration, variantDeclarationValue, type ButtonVariant, type ButtonVariantState } from './component_variants';
import { constrainScrubbingNumber, formatScrubbingParts, normalizeScrubbingText, parseScrubbingText, splitScrubbingText, type ScrubbingRules } from './scrubbing_value';
import { usePrompts } from './prompts';
import { cssWideKeywords, getStylePropertyKeywords } from './style_property_keywords';
import { stylePropertyDefault } from './style_property_defaults';
import { clickSelection } from './console_selection';
import { clipboardValues, pasteAssignments } from './style_clipboard';

/** One property shown in the native editor's catalog. */
interface Property {
  /** CSS property name. */
  name: string;
  /** Readable label. */
  label: string;
  /** Optional numeric scrubbing rules. */
  rules?: ScrubbingRules;
}

/** A property and comparison column that can be selected independently. */
interface PropertyTarget {
  key: string;
  column: ComponentPropertyColumn;
  property: Property;
  parent?: Property;
}

/**
 * Groups compatible property controls so selected edits cannot cross numeric and color values.
 * Numeric rules identify scrollable numbers; color and background properties share picker edits.
 * This keeps unlike controls on separate tracks; see {@link NativeComparisonProperties}.
 * @param property Property represented by the control.
 * @returns Its editing kind.
 */
function propertyEditKind(property: Property): 'number' | 'color' | 'other' {
  if (property.rules) return 'number';
  if (property.name === 'color' || property.name.endsWith('-color') ||
      property.name === 'background' || property.name === 'background-image') return 'color';
  return 'other';
}

/**
 * Identifies a property in one comparison column and interaction state.
 * The key distinguishes duplicate variants and preserves their independent selection.
 * Drawer prefixes distinguish layer properties without inventing new preview identities.
 * It labels a single cell, like an address on a grid; see {@link NativeComparisonProperties}.
 * @param column Comparison column.
 * @param property CSS property name.
 * @returns Stable serialized cell identity.
 */
function propertyKey(column: ComponentPropertyColumn, property: string): string {
  return JSON.stringify([column.id, column.component, column.variant.id, column.state,
    column.propertyKeyPrefix ? JSON.stringify([column.propertyKeyPrefix, property]) : property]);
}

/**
 * Addresses a remembered custom color independently of comparison columns.
 * The variant and state identify the underlying property even when it appears in several columns.
 * A drawer prefix keeps each slot's remembered image separate from its neighboring layers.
 * This labels the same color card from each view; see {@link propertyKey}.
 * @param column Component variant and interaction state.
 * @param property CSS property name.
 * @returns Stable Engine scratchpad identity.
 */
function colorMemoryKey(column: ComponentPropertyColumn, property: string): string {
  return JSON.stringify([column.component, column.variant.id, column.state,
    column.propertyKeyPrefix ? JSON.stringify([column.propertyKeyPrefix, property]) : property]);
}

const lengths: ScrubbingRules = {
  units: ['px', '%', 'em', 'ex', 'cap', 'ch', 'ic', 'rem', 'rex', 'rcap', 'rch', 'ric', 'lh', 'rlh',
    'vw', 'vh', 'vi', 'vb', 'vmin', 'vmax', 'svw', 'svh', 'svi', 'svb', 'svmin', 'svmax',
    'lvw', 'lvh', 'lvi', 'lvb', 'lvmin', 'lvmax', 'dvw', 'dvh', 'dvi', 'dvb', 'dvmin', 'dvmax',
    'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax', 'cm', 'mm', 'q', 'in', 'pc', 'pt'],
  min: 0, step: 1, decimals: 2,
};
const blurLengths: ScrubbingRules = { ...lengths, units: lengths.units.filter((unit) => unit !== '%') };
const margins: ScrubbingRules = { ...lengths, min: undefined };
const numbers: ScrubbingRules = { units: [''], step: 0.1, decimals: 3, strictUnits: true };
const integers: ScrubbingRules = { ...numbers, step: 1, decimals: 0 };
const nonnegativeNumbers: ScrubbingRules = { ...numbers, min: 0 };
const times: ScrubbingRules = { units: ['s', 'ms'], min: 0, step: 0.1, decimals: 3 };
const gridTracks: ScrubbingRules = { ...lengths, units: [...lengths.units, 'fr'] };
const shorthandComponents: Readonly<Record<string, readonly string[]>> = {
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  inset: ['top', 'right', 'bottom', 'left'],
  overflow: ['overflow-x', 'overflow-y'],
  'overscroll-behavior': ['overscroll-behavior-x', 'overscroll-behavior-y'],
  'text-wrap': ['text-wrap-mode', 'text-wrap-style'],
  'white-space': ['white-space-collapse', 'text-wrap-mode', 'white-space-trim'],
};
const multiValueProperties = new Set(['background-repeat', 'mask-position']);
const cssPropertyMetadata: Readonly<Record<string, { initial: string | string[] }>> = cssProperties;
const shorthandPartsCache = new Map<string, readonly string[]>();
const declarationStateCache = new Map<string, Map<string, { declared: boolean; unresolved: boolean }>>();

/**
 * Finds the browser-supported constituent properties for a shorthand.
 * The browser exposes its shorthand expansion; metadata supplies additional supported relationships.
 * Explicit ordering keeps physical sides clockwise.
 * See {@link ShorthandControls} for presentation.
 * @param property CSS shorthand name.
 * @returns Supported constituent names, or an empty list for a longhand.
 */
function shorthandParts(property: string): readonly string[] {
  const cached = shorthandPartsCache.get(property);
  if (cached) return cached;
  if (multiValueProperties.has(property)) {
    shorthandPartsCache.set(property, []);
    return [];
  }
  const seen = new Set<string>();
  const result = new Set<string>();
  /**
   * Walks nested shorthand metadata until each editable leaf is reached.
   * Browser checks prevent unsupported or unrelated metadata from becoming controls.
   * The visited set stops cycles like a marked route on a map; see {@link shorthandParts}.
   * @param name Property to expand.
   */
  function visit(name: string): void {
    if (seen.has(name)) return;
    seen.add(name);
    const style = document.createElement('span').style;
    style.setProperty(name, 'initial');
    const initial = cssPropertyMetadata[name]?.initial;
    const candidates = shorthandComponents[name] ?? (style.length > 1
      ? Array.from(style) : Array.isArray(initial) ? initial : []);
    const parts = candidates.filter((part) => part !== name && CSS.supports(part, 'initial') && style.getPropertyValue(part) !== '');
    if (!parts.length) {
      if (name !== property) result.add(name);
      return;
    }
    for (const part of parts) visit(part);
  }
  visit(property);
  const parts = [...result];
  shorthandPartsCache.set(property, parts);
  return parts;
}

/**
 * Chooses the numeric dial rules for an individual shorthand component.
 * The same unit and range rules as the standalone rows keep the two views consistent.
 * Unknown components remain editable as CSS; see {@link ShorthandControls}.
 * @param name Component property name.
 * @returns Numeric rules when the component supports a dial.
 */
function shorthandRules(name: string): ScrubbingRules | undefined {
  if (name.startsWith('margin') || ['top', 'right', 'bottom', 'left'].includes(name)) return margins;
  if (name.startsWith('padding') || /^(?:border.*(?:width|radius)|row-gap|column-gap)$/.test(name)) return lengths;
  if (/^grid-(?:row|column)-(?:start|end)$/.test(name)) return integers;
  return numericProperties[name];
}

/**
 * Detects a component whose winning declaration contains an unresolved substitution.
 * CSSOM omits pending shorthand substitutions, especially after a partial longhand override.
 * Tracking applicable declarations and priority recovers that missing label without resolving variables.
 * See {@link ShorthandControls} for the resulting editable placeholder.
 * @param declarations Authored state declarations.
 * @param property Component longhand.
 * @returns Whether a declaration applies and whether its value is unresolved.
 */
function componentDeclarationState(declarations: string, property: string): { declared: boolean; unresolved: boolean } {
  let properties = declarationStateCache.get(declarations);
  if (!properties) {
    properties = new Map();
    declarationStateCache.set(declarations, properties);
    if (declarationStateCache.size > 32)
      declarationStateCache.delete(declarationStateCache.keys().next().value!);
  }
  const cached = properties.get(property);
  if (cached) return cached;
  let declared = false;
  let unresolved = false;
  let important = false;
  const root = postcss.parse(`x {${declarations}}`);
  root.walkDecls((declaration) => {
    if (important && !declaration.important) return;
    const style = document.createElement('span').style;
    style.setProperty(declaration.prop, 'initial');
    if (declaration.prop.toLowerCase() !== 'all' && !style.getPropertyValue(property)) return;
    declared = true;
    important = !!declaration.important;
    unresolved = /\b(?:var|env)\(/i.test(declaration.value);
  });
  const result = { declared, unresolved };
  properties.set(property, result);
  return result;
}

/**
 * Addresses a component draft within its parent property cell.
 * The existing five-field draft key format also supports copied comparison columns.
 * The separator keeps the child note distinct from its parent; see {@link copyComponentPropertyDrafts}.
 * @param key Serialized parent cell key.
 * @param part Component property name.
 * @returns Serialized component draft key.
 */
function componentDraftKey(key: string, part: string): string {
  const fields: string[] = JSON.parse(key);
  fields[4] = `${fields[4]}\u0000${part}`;
  return JSON.stringify(fields);
}

/**
 * Finds pending component drafts belonging to a shorthand cell.
 * Component notes must block unrelated linked edits and be cleared by a parent reset.
 * This checks the cell's children like separate notes in one folder; see {@link componentDraftKey}.
 * @param drafts Current property drafts.
 * @param key Parent cell key.
 * @returns Matching draft keys.
 */
function componentDraftKeys(drafts: ReadonlyMap<string, string>, key: string): string[] {
  const fields: string[] = JSON.parse(key);
  return [...drafts.keys()].filter((candidate) => {
    const parts: string[] = JSON.parse(candidate);
    return parts.length === 5 && parts.slice(0, 4).every((part, index) => part === fields[index]) &&
      parts[4].startsWith(`${fields[4]}\u0000`);
  });
}
const numericProperties: Readonly<Record<string, ScrubbingRules>> = {
  'background-position': margins, 'background-position-x': margins, 'background-position-y': margins,
  'background-size': lengths, 'border-width': lengths, 'outline-width': lengths, 'outline-offset': margins,
  ...Object.fromEntries(['top', 'right', 'bottom', 'left', 'inline-start', 'inline-end', 'block-start', 'block-end']
    .map((side) => [`border-${side}-width`, lengths])),
  'font-size': lengths, 'font-weight': { ...numbers, min: 1, max: 1000, step: 1, decimals: 2 },
  'font-stretch': { units: ['%'], min: 0, step: 1, decimals: 2 },
  'font-size-adjust': nonnegativeNumbers,
  'line-height': { ...lengths, units: ['', ...lengths.units], step: 0.05, decimals: 2 },
  'letter-spacing': margins, 'word-spacing': margins, 'text-decoration-thickness': lengths, 'text-indent': margins,
  opacity: { units: ['%', ''], min: 0, max: 100, step: 1, decimals: 2, plainScale: 100 },
  inset: margins, top: margins, right: margins, bottom: margins, left: margins, 'z-index': integers,
  gap: lengths, 'row-gap': lengths, 'column-gap': lengths,
  perspective: lengths, 'transform-origin': margins, 'perspective-origin': margins,
  'mask-position': margins, 'mask-size': lengths, 'object-position': margins,
  'transition-duration': times, 'transition-delay': { ...times, min: undefined },
  'animation-duration': times, 'animation-delay': { ...times, min: undefined },
  'animation-iteration-count': nonnegativeNumbers, 'contain-intrinsic-size': lengths,
  'contain-intrinsic-width': lengths, 'contain-intrinsic-height': lengths,
  ...Object.fromEntries(['grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end']
    .map((name) => [name, integers])),
  'grid-template-rows': gridTracks, 'grid-template-columns': gridTracks, 'grid-auto-rows': gridTracks, 'grid-auto-columns': gridTracks,
  'grid-area': integers, 'grid-row': integers, 'grid-column': integers, 'flex-basis': lengths,
  'flex-grow': nonnegativeNumbers, 'flex-shrink': nonnegativeNumbers, order: integers,
  'column-count': { ...integers, min: 1 }, 'column-width': lengths,
};
interface ScrollableValueAxis {
  label: string;
  name: string;
  rules: ScrubbingRules;
  keywords: readonly string[];
}
interface ScrollableValueGroup {
  axes: readonly ScrollableValueAxis[];
  defaults: readonly string[];
}
const scrollableValueGroups: Readonly<Record<string, ScrollableValueGroup>> = {
  'background-size': {
    axes: [{ label: 'W', name: 'width', rules: lengths, keywords: ['auto'] },
      { label: 'H', name: 'height', rules: lengths, keywords: ['auto'] }],
    defaults: ['auto', 'auto'],
  },
  'mask-size': {
    axes: [{ label: 'W', name: 'width', rules: lengths, keywords: ['auto'] },
      { label: 'H', name: 'height', rules: lengths, keywords: ['auto'] }],
    defaults: ['auto', 'auto'],
  },
  'mask-position': {
    axes: [{ label: 'X', name: 'x position', rules: margins, keywords: ['left', 'center', 'right'] },
      { label: 'Y', name: 'y position', rules: margins, keywords: ['top', 'center', 'bottom'] }],
    defaults: ['0%', '0%'],
  },
  'object-position': {
    axes: [{ label: 'X', name: 'x position', rules: margins, keywords: ['left', 'center', 'right'] },
      { label: 'Y', name: 'y position', rules: margins, keywords: ['top', 'center', 'bottom'] }],
    defaults: ['50%', '50%'],
  },
  'perspective-origin': {
    axes: [{ label: 'X', name: 'x origin', rules: margins, keywords: ['left', 'center', 'right'] },
      { label: 'Y', name: 'y origin', rules: margins, keywords: ['top', 'center', 'bottom'] }],
    defaults: ['50%', '50%'],
  },
  'transform-origin': {
    axes: [{ label: 'X', name: 'x origin', rules: margins, keywords: ['left', 'center', 'right'] },
      { label: 'Y', name: 'y origin', rules: margins, keywords: ['top', 'center', 'bottom'] },
    { label: 'Z', name: 'z origin', rules: margins, keywords: [] }],
    defaults: ['50%', '50%', '0px'],
  },
};

/**
 * Identifies keywords that cannot represent a single axis of a grouped property.
 * Whole-property keywords must stay as one CSS declaration while appearing on each axis.
 * See {@link scrollableValueParts} for the displayed representation.
 * @param property CSS property name.
 * @param value Candidate keyword.
 * @returns Whether the keyword applies to the complete property.
 */
function isWholeScrollableKeyword(property: string, value: string): boolean {
  const group = scrollableValueGroups[property];
  const keyword = value.trim().toLowerCase();
  return !!group && (cssWideKeywords.includes(keyword) ||
    !group.axes.some((axis) => axis.keywords.includes(keyword)) &&
      propertyKeywordOptions(property).some((option) => option.value === keyword));
}

/**
 * Splits top-level CSS value components while leaving function arguments intact.
 * Comma-separated layers remain in CSS mode rather than being represented incompletely.
 * @param value CSS value to split.
 * @returns Whitespace-separated top-level components, or undefined when it cannot be split safely.
 */
function splitScrollableValue(value: string): string[] | undefined {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character === '\\') { index++; continue; }
    if (quote) {
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '[' || character === '{') { depth++; continue; }
    if (character === ')' || character === ']' || character === '}') {
      if (--depth < 0) return undefined;
      continue;
    }
    if (depth === 0 && character === ',') return undefined;
    if (depth === 0 && /\s/.test(character)) {
      const part = value.slice(start, index).trim();
      if (part) parts.push(part);
      start = index + 1;
    }
  }
  if (quote || depth !== 0) return undefined;
  const last = value.slice(start).trim();
  if (last) parts.push(last);
  return parts.length ? parts : undefined;
}

/**
 * Resolves a supported property's editable axes from its authored CSS value.
 * Implicit trailing axes use the CSS property's specified default.
 * @param property CSS property name.
 * @param value Current CSS value.
 * @returns Complete axis values, or undefined when this value needs CSS-mode editing.
 */
function scrollableValueParts(property: string, value: string): string[] | undefined {
  const group = scrollableValueGroups[property];
  const parts = splitScrollableValue(value);
  if (!group || !parts || parts.length > group.axes.length) return undefined;
  if (parts.length === 1 && isWholeScrollableKeyword(property, parts[0]))
    return group.axes.map(() => parts[0]);
  const values = [...parts];
  if (values.length === 1 && group.axes[1]?.keywords.includes(values[0]) &&
      !group.axes[0].keywords.includes(values[0]))
    values.unshift(group.defaults[0]);
  else if (values.length > 1 && group.axes[1]?.keywords.includes(values[0]) &&
      group.axes[0].keywords.includes(values[1]))
    [values[0], values[1]] = [values[1], values[0]];
  values.push(...group.defaults.slice(values.length));
  return CSS.supports(property, values.join(' ')) ? values : undefined;
}

/**
 * Replaces one or all components and returns the complete value only when the browser accepts it.
 * @param property CSS property name.
 * @param parts Current axis values.
 * @param index Axis being changed.
 * @param value New component value.
 * @param linked Whether all axes should match the edited value.
 * @returns Valid combined CSS value, or undefined.
 */
function replaceScrollableValuePart(property: string, parts: readonly string[], index: number, value: string,
  linked: boolean): string | undefined {
  if (isWholeScrollableKeyword(property, value)) return CSS.supports(property, value) ? value : undefined;
  const next = linked ? parts.map(() => value) : [...parts];
  next[index] = value;
  const combined = next.join(' ');
  return CSS.supports(property, combined) ? combined : undefined;
}
const dimensionGroups = [
  { title: 'Size', properties: [
    { name: 'width', label: 'Width', rules: lengths },
    { name: 'height', label: 'Height', rules: lengths },
    { name: 'aspect-ratio', label: 'Width-to-height ratio', rules: { units: [''], min: 0, step: 0.01, decimals: 3, strictUnits: true } },
    { name: 'box-sizing', label: 'Dimension calculation method' },
  ] },
  { title: 'Size limits', properties: [
    { name: 'min-width', label: 'Minimum width', rules: lengths },
    { name: 'max-width', label: 'Maximum width', rules: lengths },
    { name: 'min-height', label: 'Minimum height', rules: lengths },
    { name: 'max-height', label: 'Maximum height', rules: lengths },
  ] },
  { title: 'Logical dimensions', properties: [
    { name: 'inline-size', label: 'Logical width', rules: lengths },
    { name: 'block-size', label: 'Logical height', rules: lengths },
    { name: 'min-inline-size', label: 'Minimum logical width', rules: lengths },
    { name: 'max-inline-size', label: 'Maximum logical width', rules: lengths },
    { name: 'min-block-size', label: 'Minimum logical height', rules: lengths },
    { name: 'max-block-size', label: 'Maximum logical height', rules: lengths },
  ] },
] satisfies readonly { title: string; properties: readonly Property[] }[];
const dimensions: readonly Property[] = dimensionGroups.flatMap((group) => group.properties);
const sides = ['', '-top', '-right', '-bottom', '-left', '-inline', '-inline-start', '-inline-end',
  '-block', '-block-start', '-block-end'];
const spacingGroups = (['padding', 'margin'] as const).map((base) => ({
  title: base === 'padding' ? 'Padding' : 'Margin',
  properties: sides.map((suffix) => ({ name: `${base}${suffix}`, label: `${base}${suffix}`, rules: base === 'margin' ? margins : lengths })),
}));
const spacing: readonly Property[] = spacingGroups.flatMap((group) => group.properties);
const background: readonly Property[] = [
  'background', 'background-image', 'background-position', 'background-position-x',
  'background-position-y', 'background-size', 'background-repeat', 'background-attachment', 'background-origin',
  'background-clip', 'background-blend-mode', 'background-color',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const borderGroups = [
  { title: 'Physical borders', properties: [
    'border', 'border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left',
    ...['top', 'right', 'bottom', 'left'].flatMap((side) => ['width', 'style', 'color'].map((part) => `border-${side}-${part}`)),
  ] },
  { title: 'Logical borders', properties: [
    'border-inline', 'border-block',
    ...['inline-start', 'inline-end', 'block-start', 'block-end']
      .flatMap((side) => ['width', 'style', 'color'].map((part) => `border-${side}-${part}`)),
  ] },
  { title: 'Border image', properties: [
    'border-image', 'border-image-source', 'border-image-slice', 'border-image-width', 'border-image-outset', 'border-image-repeat',
  ] },
  { title: 'Table borders', properties: ['border-collapse'] },
].map((group) => ({
  ...group, properties: group.properties.map((name) => ({ name, label: name, rules: numericProperties[name] })),
}));
const borders: readonly Property[] = borderGroups.flatMap((group) => group.properties);
const cornerRadius: Property[] = [
  'border-radius', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius',
  'border-bottom-left-radius', 'border-start-start-radius', 'border-start-end-radius',
  'border-end-start-radius', 'border-end-end-radius',
].map((name) => ({ name, label: name, rules: lengths }));
const outline: Property[] = [
  'outline', 'outline-width', 'outline-style', 'outline-color', 'outline-offset',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const typography: Property[] = [
  'font', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-size-adjust',
  'font-feature-settings', 'font-kerning', 'font-variant', 'font-variant-caps', 'font-variant-alternates',
  'font-variant-east-asian', 'font-variant-emoji', 'font-variant-ligatures', 'font-variant-numeric',
  'font-variant-position', 'line-height',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const textFormatting: Property[] = [
  'color', 'letter-spacing', 'word-spacing', 'text-align', 'text-decoration', 'text-decoration-color',
  'text-decoration-line', 'text-decoration-style', 'text-decoration-thickness', 'text-indent',
  'text-overflow', 'text-transform', 'text-wrap', 'text-wrap-mode', 'text-wrap-style',
  'white-space', 'white-space-collapse', 'white-space-trim', 'word-break', 'word-wrap',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const effects: Property[] = [
  'box-shadow', 'text-shadow', 'filter', 'backdrop-filter', 'opacity', 'mix-blend-mode', 'isolation',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const positioning: Property[] = [
  'position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'clear',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const alignment: Property[] = [
  'display', 'align-content', 'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self',
  'place-content', 'place-items', 'place-self', 'gap', 'row-gap', 'column-gap',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const transforms: Property[] = [
  'transform', 'transform-origin', 'transform-style', 'perspective', 'perspective-origin', 'backface-visibility',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const masking: Property[] = [
  'clip', 'clip-path', 'mask', 'mask-image', 'mask-mode', 'mask-position', 'mask-repeat',
  'mask-size', 'mask-origin', 'mask-clip', 'mask-composite', 'object-fit', 'object-position',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const transitions: Property[] = [
  'transition', 'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
  'transition-behavior',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const animation: Property[] = [
  'animation', 'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay',
  'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const interaction: Property[] = [
  'cursor', 'pointer-events', 'user-select', 'touch-action', 'caret-color', 'accent-color',
].map((name) => ({ name, label: name }));
const overflow: Property[] = [
  'overflow', 'overflow-x', 'overflow-y', 'overscroll-behavior', 'overscroll-behavior-x',
  'overscroll-behavior-y', 'resize', 'scroll-behavior',
  'scrollbar-color', 'scrollbar-width',
].map((name) => ({ name, label: name }));
const generated: Property[] = [
  'content', 'quotes', 'counter-reset', 'counter-increment', 'counter-set',
].map((name) => ({ name, label: name }));
const rendering: Property[] = [
  'appearance', 'contain', 'contain-intrinsic-size', 'contain-intrinsic-width', 'contain-intrinsic-height',
  'content-visibility', 'will-change', 'visibility',
  'writing-mode', 'direction', 'unicode-bidi', 'forced-color-adjust',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const specialized: Property[] = [
  'grid', 'grid-template', 'grid-template-rows', 'grid-template-columns', 'grid-template-areas',
  'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns', 'grid-area', 'grid-row', 'grid-column',
  'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end',
  'flex', 'flex-flow', 'flex-direction', 'flex-wrap', 'flex-basis', 'flex-grow', 'flex-shrink',
  'order', 'columns', 'column-count', 'column-width', 'column-rule', 'break-before', 'break-after', 'break-inside',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const categories = [
  'Dimensions', 'Padding and margin', 'Background', 'Borders', 'Corner radius', 'Outline',
  'Typography', 'Text formatting', 'Shadows and effects', 'Positioning', 'Layout and alignment',
  'Transforms', 'Clipping and masking', 'Transitions', 'Animation', 'Cursor and interaction',
  'Overflow and scrolling', 'Generated content', 'Rendering and performance',
  'Specialized layout properties', 'Custom',
] as const;
type Category = typeof categories[number];
const keywordOptions = new Map<string, readonly DropdownOption[]>();

/**
 * Presents the components of a shorthand without replacing its authored declaration.
 * Each control writes its own longhand, allowing unknown variables and other components to survive edits.
 * Each component is its own selectable value container, wrapping when space is limited.
 * Native Text surfaces share editable typography while specialized field styles remain independent.
 * See {@link shorthandParts} for the supported component list.
 * @param props.label Accessible shorthand label.
 * @param props.property Shorthand property name.
 * @param props.parts Supported component property names.
 * @param props.variant Selected variant.
 * @param props.state Selected interaction state.
 * @param props.disabled Whether editing is unavailable.
 * @param props.active Whether this comparison column is active.
 * @param props.visible Whether the comparison column fits.
 * @param props.cellKey Parent property identity.
 * @param props.savedDrafts Persisted unfinished property drafts.
 * @param props.setSavedDrafts Updates persisted drafts.
 * @param props.preserveDraft Retains an unfinished numeric draft when its control unmounts.
 * @param props.selected Selected property cells.
 * @param props.modes Per-cell graphical and CSS modes.
 * @param props.controlResets Per-cell reset revisions.
 * @param props.onSelect Selects a component with pointer or keyboard modifiers.
 * @param props.onSelectionDrag Begins a component selection drag.
 * @param props.onPreview Activates the comparison preview.
 * @param props.onChange Saves an individual component.
 * @param props.rememberedColor Retrieves a component's retained custom color.
 * @param props.onRememberColor Persists a component's custom color.
 * @returns Linked shorthand component controls.
 */
function ShorthandControls({ label, property, parts, variant, state, disabled, active, visible, cellKey, savedDrafts, setSavedDrafts, preserveDraft,
  selected, modes, controlResets, onSelect, onSelectionDrag, onPreview, onChange, rememberedColor, onRememberColor }: {
  label: string;
  property: string;
  parts: readonly string[];
  variant: ButtonVariant;
  state: ButtonVariantState;
  disabled: boolean;
  active: boolean;
  visible?: boolean;
  cellKey: string;
  savedDrafts: ReadonlyMap<string, string>;
  setSavedDrafts: React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>>;
  preserveDraft: (part: string, value: string) => void;
  selected: ReadonlySet<string>;
  modes: ReadonlyMap<string, 'css' | 'graphical'>;
  controlResets: ReadonlyMap<string, number>;
  onSelect: (key: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => boolean;
  onSelectionDrag: (key: string, pointerId: number) => void;
  onPreview: () => void;
  onChange: (name: string, value: string, gesture?: symbol) => boolean;
  rememberedColor: (name: string) => string | undefined;
  onRememberColor: (name: string, value: string) => void;
}): React.JSX.Element {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const gesture = useRef<symbol | null>(null);
  const previousResets = useRef(controlResets);
  useEffect(() => {
    const changed = parts.filter((name) =>
      previousResets.current.get(componentDraftKey(cellKey, name)) !== controlResets.get(componentDraftKey(cellKey, name)));
    previousResets.current = controlResets;
    if (changed.length) setDrafts((previous) => {
      const next = { ...previous };
      for (const name of changed) delete next[name];
      return next;
    });
  }, [cellKey, controlResets, parts]);
  /**
   * Completes the current component scrub as one history revision.
   * The token groups pointer movements like one dial turn; see {@link onChange}.
   */
  const finish = (): void => {
    if (gesture.current) finishComponentPropertyGesture(gesture.current);
    gesture.current = null;
  };
  useEffect(() => () => finish(), []);
  const controls = <div className="style-editor-shorthand-components">
    {parts.map((name) => {
      const current = variantDeclarationValue(variant.styles[state], name);
      const currentState = componentDeclarationState(variant.styles[state], name);
      const unresolved = currentState.unresolved;
      const value = unresolved ? '' : current || stylePropertyDefault(name);
      const rules = shorthandRules(name);
      const choices = [...propertyKeywordOptions(name)];
      for (const option of propertyKeywordOptions(property)) {
        if (CSS.supports(name, option.value) && !choices.some((existing) => existing.value === option.value))
          choices.push(option);
      }
      if (value && CSS.supports(name, value) && !choices.some((option) => option.value === value) &&
          /^[a-z][a-z-]*$/i.test(value)) choices.push({ value, label: value });
      const numeric = !!rules && !!value && (!!parseScrubbingText(value, rules, true) ||
        choices.some((option) => option.value === value));
      const color = !unresolved && (name === 'color' || name.endsWith('-color')) && !!value && parseColor(value) !== null;
      const gradient = !unresolved && name === 'background-image' &&
        (value === 'none' || parseGradient(value) !== null);
      const keyword = choices.some((option) => option.value === value);
      const colorField = !unresolved && ((name === 'color' || name.endsWith('-color')) && (color || keyword) ||
        name === 'background-image' && (gradient || keyword));
      const componentLabel = `${label} ${name}`;
      const draftKey = componentDraftKey(cellKey, name);
      const draft = drafts[name] ?? savedDrafts.get(draftKey);
      const cssMode = modes.get(draftKey) === 'css';
      /**
       * Applies a valid component edit or retains an unfinished CSS draft.
       * Color keywords preserve the custom color like a bookmark; see {@link onRememberColor}.
       * @param next Typed or selected CSS value.
       */
      function updateDraft(next: string): void {
        setDrafts((previous) => ({ ...previous, [name]: next }));
        if (next && CSS.supports(name, next)) {
          if (colorField && choices.some((option) => option.value === next)) onRememberColor(name, value);
          if (onChange(name, next)) {
            setSavedDrafts((previous) => { const updated = new Map(previous); updated.delete(draftKey); return updated; });
            return;
          }
        }
        setSavedDrafts((previous) => new Map(previous).set(draftKey, next));
      }
      /** Discards the local component draft when editing ends. */
      function blurDraft(): void {
        setDrafts((previous) => { const updated = { ...previous }; delete updated[name]; return updated; });
        setSavedDrafts((previous) => { const updated = new Map(previous); updated.delete(draftKey); return updated; });
      }
      return <NativeContainer className={`style-editor-property-value style-editor-shorthand-component${!currentState.declared && draft === undefined ? ' is-inherited' : ''}`}
        key={`${name}:${controlResets.get(draftKey) ?? 0}`}
        data-active={active} data-comparison-visible={visible}
        data-property-key={draftKey} data-selected={selected.has(draftKey)} data-property-mode={cssMode ? 'css' : 'graphical'}
        data-property-draft={savedDrafts.has(draftKey)}
        data-color-fill={!cssMode && colorField && draft === undefined ? '' : undefined}
        data-autocomplete-fill={cssMode ? '' : undefined}
        role="group" tabIndex={0} aria-label={`${componentLabel} property${selected.has(draftKey) ? ', selected' : ''}`}
        onFocusCapture={(event) => {
          onPreview();
          if (event.target instanceof HTMLInputElement && event.currentTarget.contains(event.target) && !selected.has(draftKey))
            onSelect(draftKey, { shiftKey: false, metaKey: false, ctrlKey: false });
        }} onMouseEnter={onPreview}
        onPointerDownCapture={(event) => {
          if (event.button !== 0 || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
          gesture.current = Symbol('shorthand-component');
          if ((event.metaKey || event.ctrlKey || event.shiftKey) && event.target.closest('button, input, textarea, [role="combobox"]')) {
            event.preventDefault();
            event.stopPropagation();
            const remainsSelected = onSelect(draftKey, event);
            if (remainsSelected) event.currentTarget.focus({ preventScroll: true });
          } else if ((event.target.closest('input') || event.target.closest('.fray-native-dropdown[data-width-mode="fill"]') ||
              event.target.closest('.fray-native-color-field')) && !selected.has(draftKey)) {
            onSelect(draftKey, event);
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
          if (event.target.closest('button, input, textarea, [role="combobox"]') &&
              !event.metaKey && !event.ctrlKey && !event.shiftKey) return;
          event.preventDefault();
          const remainsSelected = onSelect(draftKey, event);
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) onSelectionDrag(draftKey, event.pointerId);
          if (remainsSelected) event.currentTarget.focus({ preventScroll: true });
        }}
        onClickCapture={(event) => {
          if ((event.metaKey || event.ctrlKey || event.shiftKey) && event.target instanceof Element &&
              event.target.closest('button, input, textarea, [role="combobox"]')) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            onSelect(draftKey, event);
          }
        }}
        onPointerUpCapture={finish} onPointerCancelCapture={finish} onLostPointerCapture={finish}>
        <NativeText as="div" className="style-editor-property-input">
        {!cssMode && colorField && draft === undefined ? <NativeColorField label={componentLabel}
          value={value} modes={name === 'background-image' ? ['linear', 'radial', 'conic'] : ['solid']} disabled={disabled}
          keywords={choices} showKeywords={false} implicit={!currentState.declared}
          rememberedColor={rememberedColor(name)} onRememberColor={(next) => onRememberColor(name, next)}
          onChange={(next) => { if (!onChange(name, next)) throw new Error('Could not update the color property.'); }} /> :
        !cssMode && numeric && rules && draft === undefined ? <FraySlider variant="value" aria-label={componentLabel}
          value={value} rules={rules} keywords={choices} showKeywordSuggestions={false} disabled={disabled}
          implicit={!currentState.declared || keyword}
          validate={(next) => CSS.supports(name, next)}
          onUncommittedDraft={(next) => preserveDraft(name, next)}
          onValueChange={(next) => {
            if (onChange(name, next, gesture.current ?? undefined))
              setSavedDrafts((previous) => { const updated = new Map(previous); updated.delete(draftKey); return updated; });
          }} /> :
          !cssMode && draft === undefined && !unresolved ? <span className="style-editor-property-graphic-empty"
            role={keyword ? undefined : 'img'} aria-label={keyword ? undefined : `No graphical control available for ${componentLabel}`}>
            {keyword ? value : null}</span> :
          cssMode ? <NativeAutocomplete label={componentLabel} textFieldVariant="fray-text-field-css"
            className="style-editor-property-css-input" widthMode="fill" options={choices.map((option) => option.value)}
            value={draft ?? value} preserveInputWhileFocused placeholder={unresolved ? 'Unresolved' : 'Not available'} disabled={disabled}
            invalid={draft !== undefined && !!draft && !CSS.supports(name, draft)}
            onChange={updateDraft} onSelect={updateDraft} onBlur={blurDraft} /> :
          <NativeTextField variant="fray-text-field-css" className="style-editor-property-css-input" aria-label={componentLabel}
            value={draft ?? value} placeholder={unresolved ? 'Unresolved' : 'Not available'} disabled={disabled}
            aria-invalid={draft !== undefined && !!draft && !CSS.supports(name, draft)}
            onChange={(event) => updateDraft(event.target.value)} onBlur={blurDraft} />}
        </NativeText>
      </NativeContainer>;
    })}
  </div>;
  return controls;
}

/**
 * Builds stable dropdown choices for one property using the current browser's CSS support.
 * Filter properties also offer a starting blur value for the adjustable control.
 * The catalog avoids suggesting unsupported values, like a menu filtered to available dishes.
 * See {@link getStylePropertyKeywords} for the property-specific keyword lists.
 * @param property CSS property name.
 * @returns Dropdown options for that property.
 */
function propertyKeywordOptions(property: string): readonly DropdownOption[] {
  let options = keywordOptions.get(property);
  if (!options) {
    options = getStylePropertyKeywords(property).map((value) => ({
      value, label: property === 'box-sizing' && value === 'content-box' ? 'Content box' :
        property === 'box-sizing' && value === 'border-box' ? 'Border box' : value,
    }));
    if ((property === 'filter' || property === 'backdrop-filter') && CSS.supports(property, 'blur(4px)'))
      options = [...options, { value: 'blur(4px)', label: 'Blur' }];
    keywordOptions.set(property, options);
  }
  return options;
}

/** One independently selected variant in a shared property editor. */
export interface ComponentPropertyColumn {
  /** Stable column identity, including when multiple columns show the same variant. */
  id: string;
  /** Component and variant represented by this column. */
  component: ComponentKind;
  variant: ButtonVariant;
  /** Component registry and its packaged defaults. */
  hub: typeof buttonVariantHub;
  builtins: readonly ButtonVariant[];
  /** Interaction state and whether the registry is ready for edits. */
  state: ButtonVariantState;
  ready: boolean;
  /** Whether raw CSS has an unfinished draft for this variant and state. */
  hasDraft: (variantId: string, state: ButtonVariantState) => boolean;
  /** Whether this column is active. */
  active: boolean;
  /** Whether the comparison column fits in the available width. */
  visible?: boolean;
  /** Selects this column for previews and compact properties. */
  onPreview: () => void;
  /** Namespaces child properties without changing the comparison column or shared variant identity. */
  propertyKeyPrefix?: string;
  /** Leaves a layer's missing value column blank rather than displaying CSS defaults. */
  empty?: boolean;
}

/**
 * Restricts a layer drawer to its own properties and persistence.
 * Ordinary controls still own editing, selection, and menus; the caller interprets their assignments.
 * This is a smaller catalog with its own filing address; see NativeComparisonProperties.
 */
export interface ComponentPropertyScope {
  id: string;
  names: readonly string[];
  selectedColumns: ReadonlySet<string>;
  rowSelected: boolean;
  /** Releases the parent selection and reports whether it changed. */
  onPropertySelection: () => boolean;
  apply: (updates: readonly ComponentPropertyUpdate[], gesture?: symbol, source?: ComponentPropertyUpdate) => void;
}

/**
 * Copies unfinished property drafts to a new comparison column.
 * A copied column must retain scratch values without sharing later edits with its source.
 * It duplicates the source's keyed notes into a new map; see {@link NativeComparisonProperties}.
 * @param drafts Current property drafts.
 * @param source Source column identity.
 * @param destination New column identity.
 * @returns Draft map containing independent copies.
 */
export function copyComponentPropertyDrafts(
  drafts: ReadonlyMap<string, string>, source: string, destination: string,
): ReadonlyMap<string, string> {
  if (!source || !destination || source === destination) throw new Error('Invalid comparison column identity.');
  const entries = [...drafts].map(([key, value]) => {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 5 || parts.some((part) => typeof part !== 'string'))
      throw new Error('Invalid comparison property draft key.');
    return { parts, value };
  });
  if (entries.some(({ parts }) => parts[0] === destination))
    throw new Error('Comparison destination already has property drafts.');
  const copy = new Map(drafts);
  for (const { parts, value } of entries)
    if (parts[0] === source) copy.set(JSON.stringify([destination, ...parts.slice(1)]), value);
  return copy;
}

/**
 * Finds declarations belonging entirely to a selected shorthand.
 * Whole-row reset must remove its longhands and nested shorthands without erasing unrelated CSS.
 * Individual values still remove only their own declarations; see {@link updateVariantDeclaration}.
 * @param declarations One state's authored CSS.
 * @param property Selected shorthand or longhand.
 * @returns Exact declaration names to remove.
 */
function resetDeclarationNames(declarations: string, property: string): string[] {
  const parts = new Set(shorthandParts(property));
  const names = new Set<string>();
  const root = postcss.parse(`x {${declarations}}`);
  root.walkDecls((declaration) => {
    const name = declaration.prop.startsWith('--') ? declaration.prop : declaration.prop.toLowerCase();
    const nested = parts.size && !name.startsWith('--') ? shorthandParts(name) : [];
    if (name === property || parts.has(name) ||
        (nested.length > 0 && nested.every((part) => parts.has(part)))) names.add(name);
  });
  return [...names];
}

/**
 * Collects custom property names from all registered variants and states.
 * Existing variables should remain discoverable without a separate registry.
 * This reads the names on the current style cards; see {@link NativeComponentProperties}.
 * @param variants Registered variants.
 * @returns Unique custom property names.
 */
function customProperties(variants: readonly ButtonVariant[]): string[] {
  const names = new Set<string>();
  for (const variant of variants) {
    for (const text of Object.values(variant.styles)) {
      postcss.parse(`x {${text}}`).walkDecls((declaration) => {
        if (declaration.prop.startsWith('--')) names.add(declaration.prop);
      });
    }
  }
  return [...names].sort();
}

/**
 * Serializes an installed family as one CSS string, including unusual names.
 * Font names may contain quotes or controls that cannot be inserted verbatim.
 * Escaping keeps the selected name one family; see {@link NativeComponentProperties}.
 * @param family Installed font family name.
 * @returns A quoted CSS family.
 */
function cssFontFamily(family: string): string {
  return `"${family.replace(/[\\"\u0000-\u001f\u007f]/g, (character) => {
    if (character === '\\' || character === '"') return `\\${character}`;
    return `\\${character.codePointAt(0)!.toString(16)} `;
  })}"`;
}

/**
 * Displays one quoted CSS font family as its readable name without changing the saved value.
 * Font stacks and unfinished CSS must remain intact, so only a complete single string is decoded.
 * This removes the wrapping from one label, not a list of labels; see {@link cssFontFamily}.
 * @param value Valid or unfinished font-family CSS.
 * @returns A readable single family or the unchanged CSS value.
 */
function displayFontFamily(value: string): string {
  const text = value.trim();
  if (!CSS.supports('font-family', text) || !/^(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')$/.test(text))
    return value;
  return text.slice(1, -1).replace(
    /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\n\r\f])|([^\n\r\f]))/gi,
    (_escape, hex: string | undefined, newline: string | undefined, character: string | undefined) => {
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return String.fromCodePoint(!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code);
      }
      return newline ? '' : character ?? '';
    },
  );
}

/**
 * Renders categorized controls without replacing the state CSS escape hatch.
 * CSS shorthand, priority, and duplicate declarations must remain intact when a property is edited.
 * The controls add targeted overrides like notes on a style card; see {@link updateVariantDeclaration}.
 * @param props.variants Visible variant columns.
 * @param props.hub Component-specific registry view.
 * @param props.builtins Packaged variants for this component.
 * @param props.component Component name used in labels.
 * @param props.state Selected interaction state.
 * @param props.ready Whether the registry is loaded.
 * @param props.hasDraft Whether a variant has unfinished raw CSS in this state.
 * @param props.hasAnyDraft Whether any raw CSS draft is unfinished.
 * @param props.resetSignal Identifies a built-in variant and optional state whose drafts should be discarded.
 * @param props.previewId Currently previewed variant.
 * @param props.onPreviewVariant Changes the preview without changing edited variants.
 * @returns Native property editor.
 */
export function NativeComponentProperties({ variants, hub, builtins, component, state, ready, hasDraft, hasAnyDraft, resetSignal, previewId, onPreviewVariant }: {
  variants: readonly ButtonVariant[];
  hub: typeof buttonVariantHub;
  builtins: readonly ButtonVariant[];
  component: ComponentKind;
  state: ButtonVariantState;
  ready: boolean;
  hasDraft: (variantId: string, state: ButtonVariantState) => boolean;
  hasAnyDraft: boolean;
  resetSignal: { id: string; state?: ButtonVariantState; revision: number } | null;
  previewId: string;
  onPreviewVariant: (variantId: string) => void;
}): React.JSX.Element {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const columns = variants.map((variant): ComponentPropertyColumn => ({
    id: variant.id, variant, hub, builtins, component, state, ready, hasDraft,
    active: variant.id === previewId, onPreview: () => onPreviewVariant(variant.id),
  }));
  return <NativeComparisonProperties columns={columns} hasAnyDraft={hasAnyDraft}
    drafts={drafts} setDrafts={setDrafts} resetSignal={resetSignal} component={component} hub={hub} builtins={builtins} ready={ready} />;
}

/**
 * Renders one shared property catalog for independently selected component columns.
 * Comparison columns need the same rows while reading and editing their own registries and states.
 * It keeps drafts keyed by column and selection, like separate notes alongside a common property list.
 * Editing an input selects its value while preserving any selection that already includes it.
 * Value editors inherit native Text typography so changing the Text card also updates the editing surface.
 * See {@link NativeComponentProperties} for the single-component adapter.
 * @param props.columns Independent component and variation selections.
 * @param props.hasAnyDraft Whether raw CSS contains an unfinished draft.
 * @param props.drafts Unfinished property values owned by the workbench.
 * @param props.setDrafts Updates the workbench's unfinished property values.
 * @param props.resetSignal Built-in variant and optional state whose drafts should be discarded.
 * @param props.component Component for custom-property management.
 * @param props.hub Registry for custom-property management.
 * @param props.builtins Packaged variants for custom-property management.
 * @param props.ready Whether custom-property management is available.
 * @param props.comparison Whether the columns belong to the comparison workbench.
 * @param props.shortWide Whether to show the short-wide scrolling catalog.
 * @param props.rememberedColors Persisted custom colors shared across comparison columns.
 * @param props.onRememberColor Persists a custom color before a keyword replaces it.
 * @param props.backgroundEditor Saved layer board replacing flat image-list controls.
 * @param props.propertyScope Restricts a child layer catalog and routes edits to that layer.
 * @returns Shared property catalog and column values.
 */
export function NativeComparisonProperties({ columns, hasAnyDraft, drafts, setDrafts, resetSignal, component, hub, builtins, ready,
  comparison = false, shortWide = false, rememberedColors, onRememberColor, backgroundEditor, propertyScope }: {
  columns: readonly ComponentPropertyColumn[];
  hasAnyDraft: boolean;
  drafts: ReadonlyMap<string, string>;
  setDrafts: React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>>;
  resetSignal: { id: string; state?: ButtonVariantState; revision: number } | null;
  component: ComponentKind;
  hub: typeof buttonVariantHub;
  builtins: readonly ButtonVariant[];
  ready: boolean;
  comparison?: boolean;
  shortWide?: boolean;
  rememberedColors?: ReadonlyMap<string, string>;
  onRememberColor?: (key: string, value: string) => void;
  backgroundEditor?: React.ReactNode;
  propertyScope?: ComponentPropertyScope;
}): React.JSX.Element {
  const showPrompt = usePrompts();
  const fonts = useSystemFonts();
  const [category, setCategory] = useState<Category>(propertyScope ? 'Background' : 'Dimensions');
  const [activeProperties, setActiveProperties] = useState<Partial<Record<Category, string>>>({});
  const [customNames, setCustomNames] = useState<readonly string[]>([]);
  const [customName, setCustomName] = useState('');
  const [nameError, setNameError] = useState('');
  const [modes, setModes] = useState<ReadonlyMap<string, 'css' | 'graphical'>>(new Map());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const explicitRows = useRef<ReadonlySet<string>>(new Set());
  const preservePropertySelection = useRef(false);
  const scopeSelection = propertyScope ? JSON.stringify([propertyScope.id, propertyScope.rowSelected, [...propertyScope.selectedColumns].sort(),
    columns.map((column) => [column.id, column.component, column.variant.id, column.state, column.empty])]) : '';
  useLayoutEffect(() => {
    if (propertyScope) {
      if (preservePropertySelection.current) {
        preservePropertySelection.current = false;
        return;
      }
      explicitRows.current = new Set(propertyScope.rowSelected ? propertyScope.names : []);
      setSelected(new Set(columns.flatMap((column) => !column.empty && propertyScope.selectedColumns.has(column.id)
        ? propertyScope.names.map((name) => propertyKey(column, name)) : [])));
    }
  }, [scopeSelection]);
  const [selectedRows, setSelectedRows] = useState<ReadonlySet<string>>(new Set());
  const [linked, setLinked] = useState<ReadonlySet<string>>(new Set());
  const [linkedAxes, setLinkedAxes] = useState<ReadonlySet<string>>(new Set());
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    new Set(['Size', 'Padding', 'Physical borders']));
  const [localColors, setLocalColors] = useState<ReadonlyMap<string, string>>(new Map());
  /**
   * Retains a property's custom color before selecting a keyword.
   * The shared workbench persists it, while isolated editor previews retain local values.
   * This files the color under the underlying property rather than its column; see {@link colorMemoryKey}.
   * @param column Component variant and state.
   * @param property CSS property name.
   * @param value Last custom color.
   * @param parent Parent shorthand, when editing one of its components.
   */
  function rememberColor(column: ComponentPropertyColumn, property: string, value: string, parent?: string): void {
    const key = parent ? componentDraftKey(propertyKey(column, parent), property) : propertyKey(column, property);
    const displayed = displayedKeys();
    const peers = targets.filter((target) => target.key === key || displayed.has(target.key) && (
      selected.has(key) && selected.has(target.key) ||
      linked.has(parent ?? property) && (parent
        ? target.parent?.name === parent && target.property.name === property
        : !target.parent && target.property.name === property)));
    const colors = peers.flatMap((target): [string, string][] => {
      const current = target.key === key ? value : targetValue(target);
      if (propertyKeywordOptions(target.property.name).some((option) => option.value === current) ||
          (!parseColor(current) && !parseGradient(current))) return [];
      return [[colorMemoryKey(target.column, target.property.name), current]];
    });
    if (onRememberColor) for (const [identity, color] of colors) onRememberColor(identity, color);
    else setLocalColors((previous) => new Map([...previous, ...colors]));
  }
  const [shortLayout, setShortLayout] = useState(false);
  const selectionAnchor = useRef<string | undefined>(undefined);
  const selectionDrag = useRef<
    { kind: 'cell'; pointerId: number; anchor: string; target: string } |
    { kind: 'row'; pointerId: number; anchor: string; target: string; baseline: ReadonlySet<string>;
      baselineRows: ReadonlySet<string> } | null>(null);
  const suppressRowClick = useRef(false);
  const propertyPointerEvents = useRef(new WeakSet<PointerEvent>());
  const propertiesRef = useRef<HTMLElement>(null);
  const propertyMenu = useRef<{ id: string; keys: ReadonlySet<string>; targets: readonly PropertyTarget[];
    resetTargets: readonly PropertyTarget[];
    canReset: boolean; mode: 'css' | 'graphical' } | null>(null);
  const menuAction = useRef<(id: string, action: 'paste' | 'select-all' | 'toggle-css' | 'reset', text: string) => void>(() => {});
  useEffect(() => window.frayBridge?.onStylePropertyMenuAction((id, action, text) =>
    menuAction.current(id, action, text)), []);
  const scrubStart = useRef<{ key: string; values: ReadonlyMap<string, string>; token: symbol; pointerId: number } | null>(null);
  const shorthandScrub = useRef<{ token: symbol; values: ReadonlyMap<string, string> } | null>(null);
  const [controlResets, setControlResets] = useState<ReadonlyMap<string, number>>(new Map());
  const controlResetsRef = useRef(controlResets);
  controlResetsRef.current = controlResets;
  const [error, setError] = useState('');
  const unfinishedDrafts = useRef(false);
  unfinishedDrafts.current = hasAnyDraft || drafts.size > 0;
  /** Saves an interrupted scrub and clears its local baseline. */
  function finishScrub(): void {
    if (scrubStart.current) finishComponentPropertyGesture(scrubStart.current.token);
    scrubStart.current = null;
  }
  useEffect(() => {
    let pendingOutside: number | undefined;
    /**
     * Clears the property selection without disturbing an active editing gesture.
     * Outside presses should dismiss selection like clicking an empty part of a canvas; see {@link clearOutsideSelection}.
     */
    function clearSelection(): void {
      setSelected((previous) => previous.size ? new Set() : previous);
      explicitRows.current = new Set();
      selectionAnchor.current = undefined;
      selectionDrag.current = null;
    }
    /** Clears selection when a primary press is outside the property rows and their portaled controls. @param event Pointer press. */
    function clearOutsideSelection(event: PointerEvent): void {
      if (event.button !== 0) return;
      if (pendingOutside !== undefined) window.clearTimeout(pendingOutside);
      if (event.target instanceof Element && propertiesRef.current?.contains(event.target)) {
        if (event.target.closest('.style-editor-property-row')?.closest('.style-editor-native-properties') === propertiesRef.current) return;
      }
      if (propertyScope && event.target instanceof Element &&
          event.target.closest('.fray-drag-list-row > .fray-drag-list-line')?.closest('.style-editor-background-list') ===
            propertiesRef.current?.closest('.style-editor-background-list')) return;
      pendingOutside = window.setTimeout(() => {
        pendingOutside = undefined;
        if (propertyPointerEvents.current.has(event)) return;
        clearSelection();
      }, 0);
    }
    /** Ends a property gesture released outside the property list. @param event Pointer release or cancellation. */
    function endDrag(event: PointerEvent): void {
      if (selectionDrag.current?.pointerId === event.pointerId) selectionDrag.current = null;
      if (scrubStart.current?.pointerId === event.pointerId) finishScrub();
    }
    /** Cancels a selection gesture when the window loses focus. */
    function cancelDrag(): void { selectionDrag.current = null; finishScrub(); }
    document.addEventListener('pointerdown', clearOutsideSelection, true);
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    window.addEventListener('blur', cancelDrag);
    return () => {
      finishScrub();
      if (pendingOutside !== undefined) window.clearTimeout(pendingOutside);
      document.removeEventListener('pointerdown', clearOutsideSelection, true);
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      window.removeEventListener('blur', cancelDrag);
    };
  }, []);
  useEffect(() => {
    if (!resetSignal) return;
    /** Checks whether a draft belongs to the reset component, variant, and optional state. @param key Serialized draft key. @returns Whether to discard it. */
    const matchesReset = (key: string): boolean => {
      const parts: unknown = JSON.parse(key);
      return Array.isArray(parts) && parts[1] === component && parts[2] === resetSignal.id &&
        (resetSignal.state === undefined || parts[3] === resetSignal.state);
    };
    setDrafts((previous) => new Map([...previous].filter(([key]) => !matchesReset(key))));
    setModes((previous) => new Map([...previous].filter(([key]) => !matchesReset(key))));
    setControlResets((previous) => {
      const next = new Map(previous);
      for (const { key } of targets) if (matchesReset(key)) next.set(key, (next.get(key) ?? 0) + 1);
      return next;
    });
  }, [component, resetSignal, setDrafts]);
  /**
   * Derives whole-property selections from the currently displayed cells.
   * Empty layer slots prevent automatic promotion unless the user selected the row itself.
   * This counts visible squares after layout; see {@link displayedKeys}.
   */
  function reconcileRows(): void {
    const rows = propertiesRef.current?.querySelectorAll<HTMLElement>('.style-editor-property-row[data-property-name]') ?? [];
    const complete = new Set<string>();
    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll<HTMLElement>('[data-property-key]'))
        .filter((cell) => cell.getClientRects().length > 0 && !cell.closest('[inert]'));
      const empty = Array.from(row.querySelectorAll<HTMLElement>('[aria-label="Empty background slot"]'))
        .some((slot) => slot.getClientRects().length > 0 && !slot.closest('[inert]'));
      if (cells.length && cells.every((cell) => cell.dataset.selected === 'true') && row.dataset.propertyName &&
          (!empty || explicitRows.current.has(row.dataset.propertyName)))
        complete.add(row.dataset.propertyName);
    }
    setSelectedRows((previous) => previous.size === complete.size && [...previous].every((name) => complete.has(name))
      ? previous : complete);
  }
  useLayoutEffect(() => { reconcileRows(); }, [selected, columns, category, activeProperties, expandedGroups, shortLayout]);
  useLayoutEffect(() => {
    const list = propertiesRef.current;
    if (!list) return;
    const container = list.closest<HTMLElement>('.style-editor-comparison, .style-editor-native');
    /** Tracks compact layout and the selection presentation when the editor resizes. */
    const measure = (): void => {
      setShortLayout(!!container && container.clientHeight <= 240);
      reconcileRows();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container ?? list);
    return () => observer.disconnect();
  }, []);
  const propertyGroups: Partial<Record<Category, readonly Property[]>> = {
    Dimensions: dimensions,
    'Padding and margin': spacing,
    Background: backgroundEditor ? background.filter((property) => property.name === 'background-color' ||
      columns.some((column) => drafts.has(propertyKey(column, property.name)))) : background,
    Borders: borders,
    'Corner radius': cornerRadius,
    Outline: outline,
    Typography: typography,
    'Text formatting': textFormatting,
    'Shadows and effects': effects,
    Positioning: positioning,
    'Layout and alignment': alignment,
    Transforms: transforms,
    'Clipping and masking': masking,
    Transitions: transitions,
    Animation: animation,
    'Cursor and interaction': interaction,
    'Overflow and scrolling': overflow,
    'Generated content': generated,
    'Rendering and performance': rendering,
    'Specialized layout properties': specialized,
  };
  const visiblePropertyGroups = Object.fromEntries(Object.entries(propertyGroups)
    .map(([name, group]) => [name, group?.filter((property) => shorthandParts(property.name).length === 0) ?? []])) as
    Partial<Record<Category, readonly Property[]>>;
  const packagedCustomProperties = new Set(customProperties(builtins));
  const properties: readonly Property[] = category === 'Custom'
    ? [...new Set([...customProperties(hub.current().variants),
      ...columns.flatMap((column) => customProperties(column.hub.current().variants)), ...customNames])]
      .sort().map((name) => ({ name, label: name }))
    : (visiblePropertyGroups[category] ?? []).filter((property) => !propertyScope || propertyScope.names.includes(property.name));
  const activeProperty = properties.find((property) => property.name === activeProperties[category]) ?? properties[0];
  const allProperties = [...Object.values(visiblePropertyGroups).flatMap((group) => group ?? []),
    ...[...new Set([...customProperties(hub.current().variants),
      ...columns.flatMap((column) => customProperties(column.hub.current().variants)), ...customNames])]
      .sort().map((name) => ({ name, label: name }))];
  const targets: PropertyTarget[] = allProperties.flatMap((property) =>
    columns.filter((column) => !column.empty).map((column) => ({ property, column, key: propertyKey(column, property.name) })));
  const visibleTargets = properties.flatMap((property) =>
    columns.filter((column) => !column.empty).map((column) => propertyKey(column, property.name)));

  /**
   * Lists property cells currently displayed by this grid.
   * Hidden comparison columns must not be included by Select All or rectangular ranges.
   * This checks the visible squares on the board; see {@link propertyRange}.
   * @returns Visible cell identities.
   */
  function displayedKeys(): Set<string> {
    return new Set(Array.from(propertiesRef.current?.querySelectorAll<HTMLElement>('[data-property-key]') ?? [])
      .filter((cell) => cell.getClientRects().length > 0 && !cell.closest('[inert]'))
      .flatMap((cell) => cell.dataset.propertyKey ? [cell.dataset.propertyKey] : []));
  }

  /**
   * Selects the visible rectangle between two property cells.
   * Row-major list ranges spill into unrelated columns, so use grid coordinates instead.
   * Hidden cells are skipped, like covered squares on a board; see {@link selectCell}.
   * @param from Starting cell.
   * @param to Ending cell.
   * @returns Visible cell keys inside the rectangle.
   */
  function propertyRange(from: string, to: string): Set<string> {
    const elements = Array.from(propertiesRef.current?.querySelectorAll<HTMLElement>('[data-property-key]') ?? [])
      .filter((cell) => cell.getClientRects().length > 0 && !cell.closest('[inert]'));
    const start = elements.find((cell) => cell.dataset.propertyKey === from);
    const end = elements.find((cell) => cell.dataset.propertyKey === to);
    const visible = displayedKeys();
    if (!end || !visible.has(to)) return new Set();
    if (!start || !visible.has(from)) return new Set([to]);
    const rows = Array.from(propertiesRef.current?.querySelectorAll<HTMLElement>('.style-editor-property-row[data-property-name]') ?? []);
    const startRow = rows.indexOf(start.closest<HTMLElement>('.style-editor-property-row')!);
    const endRow = rows.indexOf(end.closest<HTMLElement>('.style-editor-property-row')!);
    const a = start.getBoundingClientRect();
    const b = end.getBoundingClientRect();
    const left = Math.min(a.left, b.left);
    const right = Math.max(a.right, b.right);
    const top = Math.min(a.top, b.top);
    const bottom = Math.max(a.bottom, b.bottom);
    return new Set(elements.flatMap((cell) => {
      const row = rows.indexOf(cell.closest<HTMLElement>('.style-editor-property-row')!);
      const rect = cell.getBoundingClientRect();
      const center = (rect.left + rect.right) / 2;
      const verticalCenter = (rect.top + rect.bottom) / 2;
      return row >= Math.min(startRow, endRow) && row <= Math.max(startRow, endRow) &&
        center >= left && center <= right && verticalCenter >= top && verticalCenter <= bottom && cell.dataset.propertyKey
        ? [cell.dataset.propertyKey] : [];
    }));
  }

  /**
   * Selects all displayed values between two property rows.
   * Whole-property gestures must not leave only part of a row selected.
   * This spans the rows like a selection ruler; see {@link propertyRange}.
   * @param from Starting property name.
   * @param to Current property name.
   * @returns Visible cell keys in the inclusive row range.
   */
  function propertyRowRange(from: string, to: string): Set<string> {
    const start = properties.findIndex((property) => property.name === from);
    const end = properties.findIndex((property) => property.name === to);
    if (start < 0 || end < 0) return new Set();
    const visible = displayedKeys();
    const names = new Set(properties.slice(Math.min(start, end), Math.max(start, end) + 1).map((property) => property.name));
    return new Set(targets.filter((target) => names.has(target.parent?.name ?? target.property.name) && visible.has(target.key))
      .map((target) => target.key));
  }

  /**
   * Lists property names covered by a whole-row gesture.
   * This retains explicit row intent when some comparison slots are empty; see {@link propertyRowRange}.
   * @param from Starting property name.
   * @param to Ending property name.
   * @returns Property names in the inclusive range.
   */
  function propertyRowsBetween(from: string, to: string): Set<string> {
    const start = properties.findIndex((property) => property.name === from);
    const end = properties.findIndex((property) => property.name === to);
    if (start < 0 || end < 0) return new Set();
    return new Set(properties.slice(Math.min(start, end), Math.max(start, end) + 1)
      .map((property) => property.name));
  }

  /**
   * Reads the selected state's latest authored value or the property's context-independent CSS default.
   * Other states do not supply editing values, even when they affect the preview through the cascade.
   * Current registry snapshots avoid stale edits during successive linked changes.
   * This reads the latest card rather than an old photograph; see {@link apply}.
   * @param target Property cell.
   * @returns Value shown by the cell.
   */
  function targetValue(target: PropertyTarget): string {
    const { column, property, key } = target;
    const current = column.hub.current().variants.find((variant) => variant.id === column.variant.id);
    if (!current) throw new Error('The selected variant is no longer available.');
    return drafts.get(key) ?? (variantDeclarationValue(current.styles[column.state], property.name) || stylePropertyDefault(property.name));
  }

  /**
   * Releases the parent layer selection when a child property is selected directly.
   * The new child selection must survive the resulting parent update; see {@link selectCell}.
   */
  function beginPropertySelection(): void {
    if (propertyScope?.onPropertySelection()) preservePropertySelection.current = true;
  }

  /**
   * Selects a cell using the same single, toggle, and range gestures as the Console.
   * Editing an unselected input selects its cell; an already selected input preserves its peers.
   * This moves a selection marker on the grid; see {@link clickSelection}.
   * @param key Cell identity.
   * @param event Pointer or keyboard modifiers.
   * @returns Whether the target cell remains selected.
   */
  function selectCell(key: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
    beginPropertySelection();
    if (event.metaKey || event.ctrlKey) {
      const target = targets.find((item) => item.key === key);
      const next = new Set(explicitRows.current);
      if (target) next.delete(target.parent?.name ?? target.property.name);
      explicitRows.current = next;
    } else explicitRows.current = new Set();
    if (event.shiftKey && selectionAnchor.current !== undefined) {
      const range = propertyRange(selectionAnchor.current, key);
      setSelected(range);
      return range.has(key);
    }
    const result = clickSelection(visibleTargets, selected, selectionAnchor.current, key,
      { shift: event.shiftKey, toggle: event.metaKey || event.ctrlKey });
    selectionAnchor.current = result.anchor;
    setSelected(result.selected);
    return result.selected.has(key);
  }

  /**
   * Selects or toggles a property's values, replacing unrelated selections on a plain click.
   * Shift selects a row range; Command or Control toggles the property without changing other rows.
   * The property surface selects its values like one group; see {@link selectCell}.
   * @param property CSS property name.
   * @param event Pointer or keyboard modifiers.
   * @returns Whether the target property remains selected.
   */
  function selectRow(property: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
    const visible = displayedKeys();
    const allKeys = targets.filter((target) => (target.parent?.name ?? target.property.name) === property).map((target) => target.key);
    const keys = allKeys.filter((key) => visible.has(key));
    if (!keys.length) return false;
    beginPropertySelection();
    const anchorTarget = targets.find((target) => target.key === selectionAnchor.current);
    const anchor = properties.find((candidate) => candidate.name === (anchorTarget?.parent?.name ?? anchorTarget?.property.name));
    if (event.shiftKey && anchor) {
      explicitRows.current = propertyRowsBetween(anchor.name, property);
      setSelected(propertyRowRange(anchor.name, property));
      return true;
    }
    const toggle = event.metaKey || event.ctrlKey;
    const remove = toggle && allKeys.some((key) => selected.has(key));
    const nextRows = toggle ? new Set(explicitRows.current) : new Set<string>();
    if (remove) nextRows.delete(property); else nextRows.add(property);
    explicitRows.current = nextRows;
    setSelected((previous) => {
      const next = toggle ? new Set(previous) : new Set<string>();
      if (remove) for (const key of allKeys) next.delete(key);
      else for (const key of keys) next.add(key);
      return next;
    });
    selectionAnchor.current = keys[0];
    return !remove;
  }

  /**
   * Saves chosen cells together after checking that no raw draft would be overwritten.
   * A shared registry revision keeps cross-component edits together in history.
   * The batch is filed as one operation; see {@link updateComponentProperties}.
   * @param assignments Values and cells to update.
   * @param sourceDraft An actively edited cell whose draft may be replaced.
   * @param gesture Optional scrubbing gesture to group into one history revision.
   * @returns Whether the batch was accepted.
   */
  function applyBatch(assignments: readonly { target: PropertyTarget; value: string }[], sourceDraft?: string, gesture?: symbol): boolean {
    try {
      const updates: ComponentPropertyUpdate[] = [];
      const seen = new Set<string>();
      for (const { target, value } of assignments) {
        const { column, property } = target;
        if (!column.ready || column.hasDraft(column.variant.id, column.state) ||
            ((drafts.has(target.key) || componentDraftKeys(drafts, target.key).length > 0) && target.key !== sourceDraft))
          throw new Error('Finish or discard drafts before editing selected properties.');
        if (!CSS.supports(property.name, value)) throw new Error(`Invalid value for ${property.name}: ${value}`);
        const identity = JSON.stringify([column.component, column.variant.id, column.state, property.name]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        updates.push({ component: column.component, variantId: column.variant.id, state: column.state, property: property.name, value });
      }
      if (propertyScope) {
        const source = assignments.find(({ target }) => target.key === sourceDraft);
        propertyScope.apply(updates, gesture, source ? {
          component: source.target.column.component, variantId: source.target.column.variant.id,
          state: source.target.column.state, property: source.target.property.name, value: source.value,
        } : undefined);
      }
      else updateComponentProperties(updates, gesture);
      setError('');
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return false;
    }
  }

  /**
   * Applies an edit to its cell and any displayed linked or selected peers.
   * Numeric drags add the same delta from the gesture baseline; typed numbers keep proportions.
   * Selected peers must use the same editing kind, so numeric and color controls stay independent.
   * Like linked dials, changing one moves the rest; see {@link applyBatch}.
   * @param column Edited column.
   * @param property Edited property.
   * @param value New valid value.
   * @returns Whether the edit was accepted.
   */
  function applyLinked(column: ComponentPropertyColumn, property: string, value: string): boolean {
    const key = propertyKey(column, property);
    const source = targets.find((target) => target.key === key);
    if (!source) return apply(column, property, value);
    const displayed = displayedKeys();
    const peers = targets.filter((target) => target.key !== key && displayed.has(target.key) &&
      ((selected.has(key) && selected.has(target.key) &&
        propertyEditKind(source.property) === propertyEditKind(target.property)) ||
        (linked.has(property) && !target.parent && target.property.name === property)));
    const gesture = scrubStart.current?.key === key ? scrubStart.current.token : undefined;
    if (!peers.length && !gesture) return apply(column, property, value);
    try {
      const baseline = scrubStart.current?.key === key ? scrubStart.current.values : undefined;
      const before = baseline?.get(key) ?? targetValue(source);
      const afterParts = splitScrubbingText(source.property.rules ? normalizeScrubbingText(value, source.property.rules) : value);
      const beforeParts = splitScrubbingText(source.property.rules ? normalizeScrubbingText(before, source.property.rules) : before) ??
        (gesture && source.property.rules && afterParts ? { number: 0, unit: afterParts.unit } : null);
      const assignments = [{ target: source, value }];
      for (const target of peers) {
        const targetBefore = baseline?.get(target.key) ?? targetValue(target);
        const parts = splitScrubbingText(target.property.rules ? normalizeScrubbingText(targetBefore, target.property.rules) : targetBefore);
        let next = value;
        if (gesture && source.property.rules) {
          if (!beforeParts || !afterParts || beforeParts.unit !== afterParts.unit || !target.property.rules) continue;
          const start = parts ?? (propertyKeywordOptions(target.property.name).some((option) => option.value === targetBefore) ||
            targetBefore === stylePropertyDefault(target.property.name)
            ? { number: 0, unit: target.property.rules.units[0] ?? '' } : null);
          if (!start) continue;
          const number = constrainScrubbingNumber(start.number + afterParts.number - beforeParts.number, target.property.rules);
          next = formatScrubbingParts({ number, unit: start.unit });
        } else if (beforeParts && afterParts && parts && beforeParts.number !== 0 && beforeParts.unit === afterParts.unit) {
          const number = parts.number * afterParts.number / beforeParts.number;
          next = formatScrubbingParts({ number: target.property.rules ? constrainScrubbingNumber(number, target.property.rules) : number, unit: parts.unit });
        }

        if (CSS.supports(target.property.name, next)) assignments.push({ target, value: next });
      }
      return applyBatch(assignments, key, gesture);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return false;
    }
  }
  /**
   * Saves a shorthand component in the edited column and its linked comparison peers.
   * Individual longhand updates preserve the authored shorthand and share the existing history batch.
   * Linked columns behave like matching dials; see {@link applyBatch}.
   * @param column Edited comparison column.
   * @param property Edited shorthand.
   * @param part Component longhand.
   * @param value New component value.
   * @param gesture Optional scrub history token.
   * @returns Whether the batch was accepted.
   */
  function applyShorthandPart(column: ComponentPropertyColumn, property: Property, part: string, value: string, gesture?: symbol): boolean {
    const key = componentDraftKey(propertyKey(column, property.name), part);
    const displayed = displayedKeys();
    const matching = targets.filter((target) => target.key === key || (displayed.has(target.key) &&
      ((selected.has(key) && selected.has(target.key)) ||
        (linked.has(property.name) && target.parent?.name === property.name && target.property.name === part))));
    try {
      const source = matching.find((target) => target.key === key);
      if (!source) throw new Error('The selected property is no longer available.');
      if (gesture && shorthandScrub.current?.token !== gesture) {
        shorthandScrub.current = { token: gesture, values: new Map(matching.map((target) => [target.key, targetValue(target)])) };
      }
      const baseline = gesture && shorthandScrub.current?.token === gesture ? shorthandScrub.current.values : undefined;
      const before = baseline?.get(key) ?? targetValue(source);
      const beforeParts = splitScrubbingText(source.property.rules ? normalizeScrubbingText(before, source.property.rules) : before);
      const afterParts = splitScrubbingText(source.property.rules ? normalizeScrubbingText(value, source.property.rules) : value);
      const assignments = [{ target: source, value }];
      for (const target of matching) {
        if (target.key === key) continue;
        const beforePeer = baseline?.get(target.key) ?? targetValue(target);
        const rules = target.property.rules;
        const peerParts = splitScrubbingText(rules ? normalizeScrubbingText(beforePeer, rules) : beforePeer);
        let next = value;
        if (beforeParts && afterParts && peerParts && beforeParts.number !== 0 && beforeParts.unit === afterParts.unit) {
          const number = peerParts.number * afterParts.number / beforeParts.number;
          next = formatScrubbingParts({ number: rules ? constrainScrubbingNumber(number, rules) : number, unit: peerParts.unit });
        }
        if (CSS.supports(target.property.name, next)) assignments.push({ target, value: next });
      }
      return applyBatch(assignments, key, gesture);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return false;
    }
  }
  /**
   * Applies an individual value against the latest registry, keeping raw drafts untouched.
   * A concurrent registry update must not be overwritten by a stale rendered variant.
   * The current card is fetched before adding the note; see {@link buttonVariantHub.update}.
   * @param column Column and registry being changed.
   * @param property CSS property name.
   * @param value Valid value, or an empty string to remove exact declarations.
   * @returns Whether the update was accepted.
   */
  function apply(column: ComponentPropertyColumn, property: string, value: string): boolean {
    try {
      const { variant, state, hub, builtins, component } = column;
      const variantId = variant.id;
      if (!column.ready) throw new Error('The component or comparison workbench is not ready for edits.');
      if (column.hasDraft(variantId, state)) throw new Error('Finish or discard the raw CSS draft before editing properties.');
      if (propertyScope) {
        const update = { component, variantId, state, property, value };
        propertyScope.apply([update], undefined, update);
        setError('');
        return true;
      }
      const current = hub.current().variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error('The selected variant is no longer available.');
      if (current.id.startsWith('custom-')) {
        const next = updateVariantDeclaration(current.styles[state], property, value);
        if (next !== current.styles[state]) hub.update(current.id, current.name, { ...current.styles, [state]: next });
      } else {
        const previous = hub.current().builtInOverrides.find((item) => item.id === variantId)?.styles[state] ?? '';
        const base = builtins.find((item) => item.id === variantId);
        if (!base) throw new Error(`The packaged ${component} variant is no longer available.`);
        const next = updateVariantDeclaration(previous, property, value, base.styles[state]);
        if (next !== previous) hub.updateBuiltInState(variantId, state, next);
      }
      setError('');
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return false;
    }
  }

  /**
   * Adds a custom property to the visible catalog without saving an empty declaration.
   * CSS validates the name before it can become a declaration.
   * This adds a blank row to the notebook; see {@link customProperties}.
   * @param event Form submission.
   */
  function addCustom(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const name = customName.trim();
    if (!name.startsWith('--') || !CSS.supports(name, 'initial')) {
      setNameError('Enter a valid custom property name beginning with --.');
      return;
    }
    setCustomNames((previous) => [...new Set([...previous, name])]);
    setActiveProperties((previous) => ({ ...previous, Custom: name }));
    setCustomName('');
    setNameError('');
  }

  /**
   * Confirms removal of user declarations for a custom property in the selected component registry.
   * Unfinished drafts must be resolved first so they cannot restore removed declarations later.
   * Packaged defaults remain like printed text beneath erased notes; see {@link buttonVariantHub.removeProperty}.
   * @param property Custom property name.
   */
  function confirmRemoveCustom(property: string): void {
    if (hasAnyDraft || drafts.size) {
      setError('Finish or discard property and state CSS drafts before removing a custom property.');
      return;
    }
    showPrompt({
      title: 'Remove user values?',
      description: `Remove user declarations for ${property} from every ${component} variant and state? Built-in defaults, other components, and CSS references will remain.`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Remove', value: 'remove' }],
      onResponse: (response) => {
        if (response !== 'remove') return;
        if (unfinishedDrafts.current) {
          setError('Finish or discard property and state CSS drafts before removing a custom property.');
          return;
        }
        try {
          hub.removeProperty(property);
          setCustomNames((previous) => previous.filter((name) => name !== property));
          setError('');
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : String(problem));
        }
      },
    });
  }

  /**
   * Saves valid typed values and keeps incomplete input local to its property and state.
   * Invalid text must not replace the last valid registry or a separate raw CSS draft.
   * The local draft is a pencil note until it is valid; see {@link apply}.
   * @param key Variant, state and property key.
   * @param column Edited column.
   * @param property Edited property.
   * @param value Current input.
   * @param cssMode Whether the edit came from the CSS input rather than a graphical control.
   */
  function editText(key: string, column: ComponentPropertyColumn, property: string, value: string, cssMode = true): void {
    if (cssMode) setModes((previous) => new Map(previous).set(key, 'css'));
    if (value && CSS.supports(property, value) && applyLinked(column, property, value)) {
      setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
    } else {
      setDrafts((previous) => new Map(previous).set(key, value));
    }
  }

  /**
   * Assigns pasted values to displayed cells through the same validation and batch path as keyboard paste.
   * Hidden cells and invalid values are skipped without propagating through row links.
   * This deals values in display order; see {@link pasteAssignments}.
   * @param text Clipboard contents.
   * @param keys Destination selection.
   */
  function pasteProperties(text: string, keys: ReadonlySet<string>): void {
    const displayed = displayedKeys();
    const chosen = targets.filter((target) => keys.has(target.key) && displayed.has(target.key));
    const assignments = pasteAssignments(chosen.map((target) => ({
      name: target.key, accepts: (value: string) => CSS.supports(target.property.name, value),
    })), clipboardValues(text));
    const changes = assignments.flatMap(({ name, value }) => {
      const target = chosen.find((item) => item.key === name);
      return target ? [{ target, value }] : [];
    });
    if (changes.length) applyBatch(changes);
  }

  /**
   * Resets the original menu selection in one registry revision, discarding its property drafts.
   * Rechecking each current column prevents stale menus or raw CSS drafts from overwriting edits.
   * This erases the selected notes together; see {@link updateComponentProperties}.
   * @param original Property targets captured when the menu opened.
   */
  function resetProperties(original: readonly PropertyTarget[]): void {
    try {
      const keys = new Set(original.map((target) => target.key));
      const chosen = targets.filter((target) => keys.has(target.key));
      if (!chosen.length || chosen.length !== keys.size) throw new Error('The selected properties are no longer available.');
      for (const target of chosen) {
        const prior = original.find((item) => item.key === target.key);
        if (!prior || prior.column.component !== target.column.component || prior.column.variant.id !== target.column.variant.id ||
            prior.column.state !== target.column.state || prior.property.name !== target.property.name)
          throw new Error('The selected properties changed while the menu was open.');
      }
      const updates: ComponentPropertyUpdate[] = [];
      const seen = new Set<string>();
      for (const { column, property } of chosen) {
        if (!column.ready || column.hasDraft(column.variant.id, column.state))
          throw new Error('Finish or discard raw CSS drafts before resetting selected properties.');
        const identity = JSON.stringify([column.component, column.variant.id, column.state, property.name]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        if (propertyScope) {
          updates.push({ component: column.component, variantId: column.variant.id, state: column.state,
            property: property.name, value: '' });
          continue;
        }
        const snapshot = column.hub.current();
        const css = column.variant.id.startsWith('custom-')
          ? snapshot.variants.find((variant) => variant.id === column.variant.id)?.styles[column.state] ?? ''
          : snapshot.builtInOverrides.find((item) => item.id === column.variant.id)?.styles[column.state] ?? '';
        for (const name of resetDeclarationNames(css, property.name)) {
          updates.push({ component: column.component, variantId: column.variant.id, state: column.state, property: name, value: '' });
        }
      }
      if (propertyScope) propertyScope.apply(updates);
      else updateComponentProperties(updates);
      setControlResets((previous) => {
        const next = new Map(previous);
        for (const { key } of chosen) next.set(key, (next.get(key) ?? 0) + 1);
        return next;
      });
      setDrafts((previous) => {
        const next = new Map(previous);
        for (const { key } of chosen) {
          next.delete(key);
          for (const child of componentDraftKeys(previous, key)) next.delete(child);
        }
        return next;
      });
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  menuAction.current = (id, action, text) => {
    const menu = propertyMenu.current;
    if (!menu || menu.id !== id) return;
    propertyMenu.current = null;
    if (action === 'select-all') {
      beginPropertySelection();
      explicitRows.current = new Set(properties.map((property) => property.name));
      setSelected(displayedKeys());
    }
    else if (action === 'paste') pasteProperties(text, menu.keys);
    else if (action === 'reset') {
      if (menu.canReset) resetProperties(menu.resetTargets);
      else setError('The selected properties cannot be reset.');
    }
    else if (action === 'toggle-css') {
      if (menu.mode === 'graphical') {
        const invalid = menu.targets.filter(({ key, property }) => {
          const draft = drafts.get(key);
          return draft !== undefined && !CSS.supports(property.name, draft);
        });
        if (invalid.length) {
          setDrafts((previous) => {
            const next = new Map(previous);
            for (const { key } of invalid) next.delete(key);
            return next;
          });
          setControlResets((previous) => {
            const next = new Map(previous);
            for (const { key } of invalid) next.set(key, (next.get(key) ?? 0) + 1);
            return next;
          });
        }
      }
      setModes((previous) => {
        const next = new Map(previous);
        for (const key of menu.keys) next.set(key, menu.mode);
        return next;
      });
      setSelected((previous) => {
        const next = new Set(previous);
        for (const target of menu.targets) {
          if (target.parent || !shorthandParts(target.property.name).length) continue;
          const children = shorthandParts(target.property.name).map((part) => componentDraftKey(target.key, part));
          if (menu.mode === 'css') {
            for (const child of children) next.delete(child);
            next.add(target.key);
          } else if (next.delete(target.key)) {
            for (const child of children) next.add(child);
          }
        }
        return next;
      });
    }
  };

  /**
   * Toggles linked edits for a property across displayed comparison values.
   * Both layouts share the same link state; see {@link applyLinked}.
   * @param name Property to link or unlink.
   */
  function togglePropertyLink(name: string): void {
    setLinked((previous) => {
      const next = new Set(previous);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  return (
    <section ref={propertiesRef} className={`style-editor-native-properties${propertyScope ? ' style-editor-layer-properties' : ''}`}
      data-short-wide={shortWide || undefined} tabIndex={-1}
      aria-label={`${component[0].toUpperCase()}${component.slice(1)} properties`}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          setSelected((previous) => previous.size ? new Set() : previous);
          explicitRows.current = new Set();
          selectionAnchor.current = undefined;
        }
      }}
      onPointerMove={(event) => {
        const drag = selectionDrag.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if ((event.buttons & 1) === 0) { selectionDrag.current = null; return; }
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        if (drag.kind === 'row') {
          const row = hit?.closest<HTMLElement>('.style-editor-property-row[data-property-name]');
          const property = row && event.currentTarget.contains(row) ? row.dataset.propertyName : undefined;
          if (!property || property === drag.target) return;
          drag.target = property;
          explicitRows.current = new Set([...drag.baselineRows, ...propertyRowsBetween(drag.anchor, property)]);
          setSelected(new Set([...drag.baseline, ...propertyRowRange(drag.anchor, property)]));
        } else {
          const cell = hit?.closest<HTMLElement>('[data-property-key]');
          const key = cell && event.currentTarget.contains(cell) ? cell.dataset.propertyKey : undefined;
          if (!key || key === drag.target || !visibleTargets.includes(key)) return;
          drag.target = key;
          explicitRows.current = new Set();
          setSelected(propertyRange(drag.anchor, key));
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented &&
            !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) {
          setSelected(new Set());
          explicitRows.current = new Set();
          selectionAnchor.current = undefined;
          selectionDrag.current = null;
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      onCopy={(event) => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || !selected.size) return;
        try {
          const displayed = displayedKeys();
          const chosen = targets.filter((target) => selected.has(target.key) && displayed.has(target.key));
          if (!chosen.length) return;
          event.clipboardData.setData('text/plain', chosen.map(targetValue).join('\n'));
          event.preventDefault();
          event.stopPropagation();
        } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
      }}
      onContextMenu={(event) => {
        if (!(event.target instanceof Element)) return;
        const cell = event.target.closest<HTMLElement>('[data-property-key]');
        const textEditing = !!cell && !!event.target.closest('input, textarea, [contenteditable="true"]');
        if (!cell && event.target.closest('input, textarea, [contenteditable="true"]')) return;
        const row = event.target.closest<HTMLElement>('.style-editor-property-row');
        const title = row?.querySelector<HTMLElement>('.style-editor-property-title');
        const property = row?.dataset.propertyName;
        const visible = displayedKeys();
        const rowKeys = property ? targets.filter((target) =>
          (target.parent?.name ?? target.property.name) === property && visible.has(target.key)).map((target) => target.key) : [];
        const key = cell?.dataset.propertyKey ?? rowKeys[0];
        if (!key || (cell ? !event.currentTarget.contains(cell) : !row || !event.currentTarget.contains(row))) return;
        event.preventDefault();
        event.stopPropagation();
        try {
          if (!window.frayBridge) throw new Error('Native property menu is unavailable: renderer bridge is missing.');
          const preserve = cell ? selected.has(key) : rowKeys.every((rowKey) => selected.has(rowKey));
          const chosen = preserve ? selected : new Set(cell ? [key] : rowKeys);
          if (!preserve) beginPropertySelection();
          if (!preserve) explicitRows.current = new Set(!cell && property ? [property] : []);
          setSelected(chosen);
          if (!preserve) {
            selectionAnchor.current = key;
          }
          if (!textEditing)
            (cell ?? title?.querySelector<HTMLElement>('.style-editor-property-name'))?.focus({ preventScroll: true });
          const wholeShorthand = !cell && property && shorthandParts(property).length > 0;
          const valueKeys = new Set([...chosen].filter((selectedKey) => visible.has(selectedKey)));
          if (wholeShorthand) {
            for (const rowKey of rowKeys) {
              const child = targets.find((candidate) => candidate.key === rowKey);
              valueKeys.delete(rowKey);
              if (child) valueKeys.add(propertyKey(child.column, property));
            }
          }
          const values = targets.filter((target) => valueKeys.has(target.key));
          const resetKeys = new Set(valueKeys);
          for (const target of targets) {
            if (target.parent) continue;
            const parts = shorthandParts(target.property.name);
            if (!parts.length) continue;
            const children = parts.map((part) => componentDraftKey(target.key, part));
            if (resetKeys.has(target.key) || children.every((child) => chosen.has(child) && visible.has(child))) {
              resetKeys.add(target.key);
              for (const child of children) resetKeys.add(child);
            }
          }
          const resetTargets = targets.filter((target) => resetKeys.has(target.key));
          const id = crypto.randomUUID();
          const editCss = values.some((target) => modes.get(target.key) !== 'css');
          const canReset = resetTargets.length > 0 && resetTargets.every(({ column }) =>
            column.ready && !column.hasDraft(column.variant.id, column.state)) &&
            (propertyScope !== undefined || resetTargets.some(({ column, property, key }) => {
              const snapshot = column.hub.current();
              const css = column.variant.id.startsWith('custom-')
                ? snapshot.variants.find((variant) => variant.id === column.variant.id)?.styles[column.state] ?? ''
                : snapshot.builtInOverrides.find((item) => item.id === column.variant.id)?.styles[column.state] ?? '';
              return drafts.has(key) || componentDraftKeys(drafts, key).length > 0 ||
                resetDeclarationNames(css, property.name).length > 0;
            }));
          propertyMenu.current = { id, keys: new Set(values.map((target) => target.key)), targets: values,
            resetTargets, canReset, mode: editCss ? 'css' : 'graphical' };
          const colorField = event.target.closest<HTMLElement>('[data-color-menu-id]');
          const format = colorField?.dataset.colorFormat;
          const colorMenu: { id: string; format: 'rgb' | 'hsl' } | undefined =
            colorField?.dataset.colorMenuId && (format === 'rgb' || format === 'hsl')
            ? { id: colorField.dataset.colorMenuId, format } : undefined;
          window.frayBridge.showStylePropertyMenu(id, values.map(targetValue).join('\n'), values.length > 0 &&
            values.every(({ column, key }) => column.ready && !column.hasDraft(column.variant.id, column.state) &&
              !drafts.has(key) && componentDraftKeys(drafts, key).length === 0),
          editCss, textEditing, canReset, colorMenu);
        } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
      }}
      onPaste={(event) => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || !selected.size) return;
        event.preventDefault();
        event.stopPropagation();
        pasteProperties(event.clipboardData.getData('text/plain'), selected);
      }}>
      {!propertyScope && <nav className="style-editor-property-categories" aria-label="Property categories">
        {categories.map((name) => (
          <NativeButton variant="fray-button-small" key={name} aria-pressed={category === name}
            onClick={() => setCategory(name)}><NativeText>{name}</NativeText></NativeButton>
        ))}
      </nav>}
      {!propertyScope && <div className="style-editor-property-compact">
        <label><NativeText>Category</NativeText>
          <NativeDropdown label="Compact property category" value={category}
            options={categories.map((name) => ({ value: name, label: name }))}
            onChange={(value) => {
              const next = categories.find((name) => name === value);
              if (!next) throw new Error('Unknown property category.');
              setCategory(next);
            }} />
        </label>
        <label><NativeText>Property</NativeText>
          <NativeDropdown label="Compact property" value={activeProperty?.name ?? ''} disabled={!activeProperty}
            options={activeProperty ? properties.map((property) => ({ value: property.name, label: property.label })) :
              [{ value: '', label: 'No properties' }]}
            onChange={(value) => setActiveProperties((previous) => ({ ...previous, [category]: value }))} />
        </label>
        {(!comparison || columns.filter((column) => column.visible !== false).length > 1) &&
        <label className="style-editor-compact-variant"><NativeText>Variant</NativeText>
          <NativeDropdown label="Compact variant" value={columns.find((column) => column.active)?.id ?? ''} disabled={!columns.length}
            options={columns.length ? columns.flatMap((column, index) => !comparison || column.visible !== false ? [{
              value: column.id, label: comparison ? `${index + 1}: ${column.variant.name}` : column.variant.name,
            }] : []) :
              [{ value: '', label: 'No variants' }]}
            onChange={(value) => columns.find((column) => column.id === value)?.onPreview()} />
        </label>}
      </div>}
      {category === 'Custom' && (
        <form className="style-editor-custom-property" onSubmit={addCustom}>
          <NativeText>Remove user values from {component} variants. Built-in defaults are part of the application and cannot be removed; other components are unchanged.</NativeText>
          <label><NativeText>Custom property name</NativeText>
            <input aria-label="Custom property name" value={customName} onChange={(event) => setCustomName(event.target.value)} />
          </label>
          <button type="submit">Add property</button>
          {nameError && <span className="style-editor-error" role="alert">{nameError}</span>}
        </form>
      )}
      {error && <p className="style-editor-error" role="alert">{error}</p>}
      {category === 'Background' && backgroundEditor}
      {(category === 'Dimensions' ? dimensionGroups :
        category === 'Padding and margin' || category === 'Borders'
        ? (category === 'Borders' ? borderGroups : spacingGroups).map((group) => ({ ...group,
          properties: group.properties.filter((property) => shorthandParts(property.name).length === 0) }))
        : [{ title: '', properties }]).map((group) => {
        const rows = group.properties.map((property) => (
        <div className="style-editor-property-row" key={property.name} data-property-name={property.name}
          data-current={propertyScope ? true : property.name === activeProperty?.name}
          onPointerDownCapture={(event) => {
            propertyPointerEvents.current.add(event.nativeEvent);
            if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey ||
                targets.some((target) => (target.parent?.name ?? target.property.name) === property.name && selected.has(target.key))) return;
            setSelected((previous) => previous.size ? new Set() : previous);
            selectionAnchor.current = undefined;
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !(event.target instanceof Element) || !event.currentTarget.contains(event.target) ||
                event.target.closest('[data-property-key], input, textarea, [role="combobox"]')) return;
            const button = event.target.closest('button');
            if (button && !button.classList.contains('style-editor-property-name')) return;
            event.preventDefault();
            suppressRowClick.current = !!button;
            const additive = event.shiftKey || event.metaKey || event.ctrlKey;
            const preserve = additive || (!propertyScope?.selectedColumns.size && targets.some((target) =>
              (target.parent?.name ?? target.property.name) === property.name && selected.has(target.key)));
            const baseline = preserve ? new Set(selected) : new Set<string>();
            const baselineRows = preserve ? new Set(explicitRows.current) : new Set<string>();
            const remainsSelected = selectRow(property.name, event);
            selectionDrag.current = event.shiftKey || event.metaKey || event.ctrlKey ? null :
              { kind: 'row', pointerId: event.pointerId, anchor: property.name, target: property.name, baseline, baselineRows };
            (remainsSelected ? event.currentTarget.querySelector<HTMLElement>('.style-editor-property-name') :
              propertiesRef.current)?.focus({ preventScroll: true });
          }}
          onFocusCapture={(event) => {
            setActiveProperties((previous) =>
              previous[category] === property.name ? previous : { ...previous, [category]: property.name });
          }}>
          <div className="style-editor-property-line"
            data-row-selected={selectedRows.has(property.name)}
            data-has-selection={targets.some((target) =>
              (target.parent?.name ?? target.property.name) === property.name && selected.has(target.key))}
            style={{ gridTemplateColumns: `minmax(0, 1fr) minmax(0, ${Math.max(1, columns.filter((column) => column.visible !== false).length)}fr)` }}>
            <div className="style-editor-property-title">
              <button type="button" className="style-editor-property-name"
                aria-label={`Select all ${property.label} properties`}
                aria-pressed={selectedRows.has(property.name)}
                onClick={(event) => {
                  const suppressed = event.detail > 0 && suppressRowClick.current;
                  suppressRowClick.current = false;
                  if (!suppressed) selectRow(property.name, event);
                }}><NativeText>{property.label}</NativeText></button>
              {columns.filter((column) => column.visible !== false).length > 1 && <button type="button" className="style-editor-property-link"
                aria-label={`${linked.has(property.name) ? 'Unlink' : 'Link'} ${property.label} values`}
                aria-pressed={linked.has(property.name)} onClick={() => togglePropertyLink(property.name)}>
                {linked.has(property.name) ? <LinkIcon /> : <LinkOffIcon />}</button>}
            </div>
          <div className="style-editor-property-values"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, columns.filter((column) => column.visible !== false).length)}, minmax(0, 1fr))` }}>
            {columns.map((column) => {
              if (column.empty) return <div key={column.id} className="style-editor-short-wide-row style-editor-empty-background-slot"
                data-active={column.active} data-comparison-visible={column.visible} data-column-id={column.id}
                aria-label="Empty background slot" />;
              const { variant, state, hub } = column;
              const key = propertyKey(column, property.name);
              const explicitValue = variantDeclarationValue(variant.styles[state], property.name);
              const declarationState = componentDeclarationState(variant.styles[state], property.name);
              const unresolved = !drafts.has(key) && declarationState.unresolved;
              const implicit = !drafts.has(key) && !declarationState.declared;
              const value = drafts.get(key) ?? (explicitValue || (unresolved ? '' : stylePropertyDefault(property.name)));
              const invalid = drafts.has(key) && !!value && !CSS.supports(property.name, value);
              const disabled = !column.ready || column.hasDraft(variant.id, state);
              const numericValue = property.name === 'aspect-ratio'
                ? value.replace(/^\s*([+]?(?:\d+\.?\d*|\.\d+))\s*\/\s*1(?:\.0*)?\s*$/, '$1')
                : value;
              const numeric = property.rules && CSS.supports(property.name, value) && parseScrubbingText(numericValue, property.rules, true);
              const scrollableGroup = scrollableValueGroups[property.name];
              const scrollableParts = !drafts.has(key) && scrollableGroup
                ? scrollableValueParts(property.name, value) : undefined;
              const isSolidColorProperty = property.name === 'color' || property.name.endsWith('-color');
              const isColorProperty = isSolidColorProperty || property.name === 'background' || property.name === 'background-image';
              const emptyBackground = !value || (!isSolidColorProperty && ['none', 'initial', 'unset'].includes(value));
              const color = !unresolved && isColorProperty && (
                emptyBackground ||
                (CSS.supports(property.name, value) &&
                  ((property.name !== 'background-image' && parseColor(value) !== null) ||
                    (!isSolidColorProperty && parseGradient(value) !== null)))
              );
              const choices = propertyKeywordOptions(property.name);
              const keyword = choices.some((option) => option.value === value);
              const colorField = isColorProperty && (color || keyword);
              const blur = (property.name === 'filter' || property.name === 'backdrop-filter') && !drafts.has(key) &&
                CSS.supports(property.name, value) ? value.match(/^\s*blur\(\s*([^()]*)\s*\)\s*$/i)?.[1]?.trim() : undefined;
              const blurRadius = blur && parseScrubbingText(blur, blurLengths, true) ? blur : undefined;
              const mode = modes.get(key);
              const graphical = mode !== 'css';
              const segmentedControl = graphical && property.name === 'box-sizing' && !drafts.has(key);
              const parts = shorthandParts(property.name);
              const shorthandControl = graphical && !drafts.has(key) && parts.length > 0;
              if (shorthandControl) {
                return <div className="style-editor-short-wide-row" key={column.id} data-comparison-visible={column.visible}
                  data-column-id={column.id}>
                  <div className="style-editor-shorthand-group" data-shorthand data-active={column.active} data-comparison-visible={column.visible}
                    role="group" aria-label={`${variant.name} ${property.name} property`}>
                    <ShorthandControls key={controlResets.get(key) ?? 0}
                      label={`${variant.name} ${property.name}`} property={property.name} parts={parts} variant={variant} state={state} disabled={disabled}
                      active={column.active} visible={column.visible}
                      cellKey={key} savedDrafts={drafts} setSavedDrafts={setDrafts} selected={selected} modes={modes} controlResets={controlResets}
                      onPreview={column.onPreview} onSelect={selectCell}
                      rememberedColor={(part) => (rememberedColors ?? localColors).get(colorMemoryKey(column, part))}
                      onRememberColor={(part, next) => rememberColor(column, part, next, property.name)}
                      onSelectionDrag={(cellKey, pointerId) => {
                        selectionDrag.current = { kind: 'cell', pointerId, anchor: cellKey, target: cellKey };
                      }}
                      preserveDraft={(part, next) => {
                        if (controlResetsRef.current.get(key) === controlResets.get(key) &&
                            controlResetsRef.current.get(componentDraftKey(key, part)) === controlResets.get(componentDraftKey(key, part)))
                          setDrafts((previous) => new Map(previous).set(componentDraftKey(key, part), next));
                      }}
                      onChange={(part, next, gesture) => applyShorthandPart(column, property, part, next, gesture)} />
                  </div>
                </div>;
              }
              const fontDisplay = property.name === 'font-family' ? displayFontFamily(value) : value;
              const emptyNumeric = !!property.rules && !value && !unresolved;
              const canVisualize = !drafts.has(key) && !!(numeric || scrollableParts || colorField ||
                (property.rules && (keyword || implicit || unresolved)) || emptyNumeric);
              const label = `${variant.name} ${property.name}`;
              const installedFonts = property.name === 'font-family' ? fonts : [];
              const fontDraft = drafts.get(key);
              const invalidFont = fontDraft !== undefined && !installedFonts.some((font) =>
                font.toLocaleLowerCase() === fontDraft.trim().toLocaleLowerCase());
              /**
               * Applies CSS text or a chosen keyword while preserving a custom color.
               * Linked cells share the existing edit path like neighboring cards; see {@link editText}.
               * @param next Typed or selected CSS value.
               */
              function updateCss(next: string): void {
                if (isColorProperty && choices.some((option) => option.value === next))
                  rememberColor(column, property.name, explicitValue || stylePropertyDefault(property.name));
                editText(key, column, property.name, next);
              }
              const cell = (
                <NativeContainer className={`style-editor-property-value${implicit ? ' is-inherited' : ''}`} key={column.id}
                  data-active={column.active} data-comparison-visible={column.visible} onMouseEnter={column.onPreview}
                  data-color-fill={graphical && canVisualize && colorField ? '' : undefined}
                  data-autocomplete-fill={!graphical || unresolved || property.name === 'font-family' ? '' : undefined}
                  data-segmented-fill={segmentedControl ? '' : undefined}
                  data-unresolved={unresolved || undefined}
                  data-selected={selected.has(key)} data-property-key={key} data-property-mode={graphical ? 'graphical' : 'css'}
                  data-property-draft={drafts.has(key) || componentDraftKeys(drafts, key).length > 0} role="group" tabIndex={0}
                  aria-label={`${label} property${selected.has(key) ? ', selected' : ''}`}
                  onFocusCapture={(event) => {
                    column.onPreview();
                    if ((event.target instanceof HTMLInputElement || event.target instanceof Element && event.target.matches('[role="radio"]')) &&
                        event.currentTarget.contains(event.target) && !selected.has(key))
                      selectCell(key, { shiftKey: false, metaKey: false, ctrlKey: false });
                  }}
                  onPointerDownCapture={(event) => {
                    if (event.button !== 0 || !(event.target instanceof Element)) return;
                    if ((event.metaKey || event.ctrlKey || event.shiftKey) &&
                        event.target.closest('.style-editor-property-input') &&
                        event.target.closest('button, input, textarea, [role="combobox"]')) {
                      event.preventDefault();
                      event.stopPropagation();
                      selectionDrag.current = null;
                      const remainsSelected = selectCell(key, event);
                      (remainsSelected ? event.currentTarget : propertiesRef.current)?.focus({ preventScroll: true });
                      return;
                    }
                    if (event.target.closest('input') && event.currentTarget.contains(event.target) && !selected.has(key))
                      selectCell(key, event);
                    if (colorField && event.target.closest('.fray-native-color-field') && !selected.has(key))
                      selectCell(key, event);
                    if (segmentedControl && event.target.closest('.fray-native-segmented-control') && !selected.has(key))
                      selectCell(key, event);
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.target.closest('.style-editor-shorthand-components') ||
                        !event.target.closest('button.fray-scrubbing-value')) return;
                    finishScrub();
                    try {
                      const displayed = displayedKeys();
                      const peers = targets.filter((target) => displayed.has(target.key) && (target.key === key ||
                        (selected.has(key) && selected.has(target.key) &&
                          propertyEditKind(property) === propertyEditKind(target.property)) ||
                        (linked.has(property.name) && !target.parent && target.property.name === property.name)));
                      scrubStart.current = { key, values: new Map(peers.map((target) => [target.key, targetValue(target)])),
                        token: Symbol(), pointerId: event.pointerId };
                    } catch (problem) {
                      scrubStart.current = null;
                      setError(problem instanceof Error ? problem.message : String(problem));
                    }
                  }}
                  onLostPointerCapture={(event) => {
                    if (scrubStart.current?.pointerId === event.pointerId) finishScrub();
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
                    const control = event.target.closest('button, input, textarea, [role="combobox"]');
                    if (control && !event.metaKey && !event.ctrlKey && !event.shiftKey) return;
                    event.preventDefault();
                    const remainsSelected = selectCell(key, event);
                    selectionDrag.current = event.shiftKey || event.metaKey || event.ctrlKey ? null :
                      { kind: 'cell', pointerId: event.pointerId, anchor: key, target: key };
                    (remainsSelected ? event.currentTarget : propertiesRef.current)?.focus({ preventScroll: true });
                  }}
                  onClickCapture={(event) => {
                    if ((event.metaKey || event.ctrlKey || event.shiftKey) &&
                        event.target instanceof Element && event.target.closest('.style-editor-property-input')) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                      selectCell(key, event);
                    }
                  }}>
                    <NativeText as="div" className="style-editor-property-input">
                      {segmentedControl ? (
                        <NativeSegmentedControl label={label} value={value} widthMode="fill" disabled={disabled}
                          options={[{ value: 'border-box', label: 'border-box' }, { value: 'content-box', label: 'content-box' }]}
                          onChange={(next) => { applyLinked(column, property.name, next); }} />
                      ) : unresolved ? (
                        <NativeAutocomplete textFieldVariant="fray-text-field-css" className="style-editor-property-css-input"
                          label={label} value={value} options={choices.map((option) => option.value)} widthMode="fill"
                          preserveInputWhileFocused placeholder="Unresolved" disabled={disabled} invalid={invalid}
                          onChange={updateCss} onSelect={updateCss} />
                      ) : graphical && scrollableParts && scrollableGroup ? (
                        <div className="style-editor-multi-value-input" role="group" aria-label={`${label} components`}
                          data-value-count={scrollableGroup.axes.length}>
                          {scrollableGroup.axes.map((axis, index) => {
                            const axisValues = scrollableParts;
                            const axisValue = axisValues[index];
                            const wholeKeyword = isWholeScrollableKeyword(property.name, value);
                            const axesLinked = wholeKeyword || linkedAxes.has(key);
                            const keywords = [...axis.keywords, ...choices.map((option) => option.value)
                              .filter((option) => isWholeScrollableKeyword(property.name, option))]
                              .map((keywordValue) => ({ value: keywordValue, label: keywordValue }));
                            /**
                             * Combines one edited axis with its current sibling values.
                             * The full CSS property remains the declaration being edited.
                             * @param next New axis value.
                             * @returns Valid complete property value.
                             */
                            function combinedValue(next: string): string | undefined {
                              return replaceScrollableValuePart(property.name, axisValues, index, next, axesLinked);
                            }
                            return <React.Fragment key={axis.label}>
                              {index === 1 && <button type="button" className="style-editor-axis-link"
                                aria-label={`${axesLinked ? 'Unlink' : 'Link'} ${label} components`}
                                aria-pressed={axesLinked} disabled={disabled || wholeKeyword}
                                onClick={() => setLinkedAxes((previous) => {
                                  const next = new Set(previous);
                                  if (next.has(key)) next.delete(key); else next.add(key);
                                  return next;
                                })}>{axesLinked ? <LinkIcon /> : <LinkOffIcon />}</button>}
                              <div className="style-editor-multi-value-part">
                              <span aria-hidden="true">{axis.label}</span>
                              <FraySlider variant="value" aria-label={`${label} ${axis.name}`} value={axisValue}
                                rules={axis.rules} keywords={keywords} showKeywordSuggestions={false} disabled={disabled}
                                validate={(next) => !!combinedValue(next)}
                                onUncommittedDraft={(draft) => {
                                  const combined = combinedValue(draft);
                                  if (combined && controlResetsRef.current.get(key) === controlResets.get(key))
                                    setDrafts((previous) => new Map(previous).set(key, combined));
                                }}
                                onValueChange={(next) => {
                                  const combined = combinedValue(next);
                                  if (!combined) throw new Error(`Invalid ${axis.name} value for ${property.name}: ${next}`);
                                  if (applyLinked(column, property.name, combined) && wholeKeyword)
                                    setLinkedAxes((previous) => new Set(previous).add(key));
                                }} />
                              </div>
                            </React.Fragment>;
                          })}
                        </div>
                      ) : graphical && blurRadius ? (
                          <FraySlider key={controlResets.get(key) ?? 0}
                            variant="value" aria-label={`${label} blur radius`} value={blurRadius} rules={blurLengths} disabled={disabled}
                            validate={(next) => CSS.supports(property.name, `blur(${next})`)}
                            onUncommittedDraft={(draft) => {
                              if (controlResetsRef.current.get(key) === controlResets.get(key))
                                setDrafts((previous) => new Map(previous).set(key, `blur(${normalizeScrubbingText(draft, blurLengths)})`));
                            }}
                            onValueChange={(next) => { applyLinked(column, property.name, `blur(${next})`); }} />
                      ) : graphical && property.name === 'font-family' ? (
                        <NativeAutocomplete label={label} widthMode="fill"
                          value={drafts.has(key) ? value : fontDisplay}
                          options={installedFonts} disabled={disabled} preserveInputWhileFocused
                          className="style-editor-property-font-input"
                          invalid={invalidFont} placeholder={unresolved ? 'Unresolved' : 'No value shown'}
                          onChange={(next) => {
                            const match = installedFonts.find((font) =>
                              font.toLocaleLowerCase() === next.trim().toLocaleLowerCase());
                            if (match && applyLinked(column, property.name, cssFontFamily(match)))
                              setDrafts((previous) => { const updated = new Map(previous); updated.delete(key); return updated; });
                            else setDrafts((previous) => new Map(previous).set(key, next));
                          }}
                          onSelect={(family) => {
                            if (applyLinked(column, property.name, cssFontFamily(family)))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }}
                          onBlur={() => {
                            if (fontDraft === undefined) return;
                            const match = installedFonts.find((font) =>
                              font.toLocaleLowerCase() === fontDraft.trim().toLocaleLowerCase());
                            if (!match || applyLinked(column, property.name, cssFontFamily(match)))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }} />
                      ) : graphical && canVisualize && property.rules ? (
                        <FraySlider key={controlResets.get(key) ?? 0}
                          variant="value" aria-label={label} value={numericValue} rules={property.rules}
                          keywords={choices} showKeywordSuggestions={false} disabled={disabled}
                          placeholder={unresolved ? 'Unresolved' : emptyNumeric ? 'Not available' : undefined}
                          validate={(next) => CSS.supports(property.name, next)}
                          implicit={implicit || keyword}
                          onUncommittedDraft={(draft) => {
                            if (controlResetsRef.current.get(key) === controlResets.get(key))
                              setDrafts((previous) => new Map(previous).set(key, draft));
                          }}
                          onValueChange={(next) => { applyLinked(column, property.name, next); }} />
                      ) : graphical && canVisualize && colorField ? (
                        <NativeColorField label={label} value={value}
                          modes={isSolidColorProperty ? ['solid'] :
                            property.name === 'background-image' ? ['linear', 'radial', 'conic'] : undefined}
                          disabled={disabled}
                          keywords={choices} showKeywords={false} implicit={implicit}
                          opaqueTransparentDefault={!variant.id.startsWith('custom-') &&
                            !componentDeclarationState(column.hub.current().builtInOverrides
                              .find((override) => override.id === variant.id)?.styles[state] ?? '', property.name).declared}
                          rememberedColor={(rememberedColors ?? localColors).get(colorMemoryKey(column, property.name))}
                          onRememberColor={(next) => rememberColor(column, property.name, next)}
                          onChange={(next) => { if (!applyLinked(column, property.name, next)) throw new Error('Could not update the color property.'); }} />
                      ) : graphical ? (
                        <span className="style-editor-property-graphic-empty" role={keyword ? undefined : 'img'}
                          aria-label={keyword ? undefined : `No graphical control available for ${label}`}>{keyword ? value : null}</span>
                      ) : (
                        <NativeAutocomplete textFieldVariant="fray-text-field-css" className="style-editor-property-css-input"
                          label={label} value={value} options={choices.map((option) => option.value)} widthMode="fill"
                          preserveInputWhileFocused
                          placeholder={unresolved ? 'Unresolved' : 'No value shown'} disabled={disabled} invalid={invalid}
                          onChange={updateCss} onSelect={updateCss}
                          onBlur={() => {
                            if (drafts.get(key) === '' && apply(column, property.name, ''))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }} />
                      )}
                    </NativeText>
                </NativeContainer>
              );
              return <div className="style-editor-short-wide-row" key={column.id} data-comparison-visible={column.visible}
                data-column-id={column.id}>
                {cell}
              </div>;
            })}
          </div>
          </div>
          {category === 'Custom' && <>
            <button type="button" className="style-editor-property-remove" disabled={!ready}
              aria-label={`Remove user values for ${property.name}`} onClick={() => confirmRemoveCustom(property.name)}>Remove user values</button>
            {packagedCustomProperties.has(property.name) && <NativeText> Built-in default (cannot be removed)</NativeText>}
          </>}
        </div>
        ));
        return group.title ? <NativeAccordion key={group.title} className="style-editor-property-group" title={group.title}
          expanded={(shortLayout && !shortWide) || expandedGroups.has(group.title)}
          onExpandedChange={(expanded) => setExpandedGroups((previous) => {
            const next = new Set(previous);
            if (expanded) next.add(group.title);
            else next.delete(group.title);
            return next;
          })}>{rows}</NativeAccordion> : rows;
      })}
    </section>
  );
}
