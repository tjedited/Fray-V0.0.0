/**
 * Presents shared native component state declarations as categorized property controls.
 * @module
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NativeButton } from './native_button';
import postcss from 'postcss';
import { parseColor, parseGradient } from '@orshot/colorshot';
import { FraySlider } from './basic_components';
import { NativeColorField } from './native_color_field';
import { NativeDropdown, type DropdownOption } from './native_dropdown';
import { NativeAutocomplete } from './native_autocomplete';
import { NativeIconButton } from './native_icon_button';
import { NativeStatusIconMenu } from './native_status_icon_menu';
import CssIcon from '@mui/icons-material/Css';
import CssOutlinedIcon from '@mui/icons-material/CssOutlined';
import { useSystemFonts } from './system_fonts_hub';
import { buttonVariantHub, type ComponentKind } from './component_variant_hub';
import { NativeText } from './native_text';
import { updateVariantDeclaration, variantDeclarationValue, type ButtonVariant, type ButtonVariantState } from './component_variants';
import { parseScrubbingText, type ScrubbingRules } from './scrubbing_value';
import { usePrompts } from './prompts';
import { getStylePropertyKeywords } from './style_property_keywords';

/** One property shown in the native editor's catalog. */
interface Property {
  /** CSS property name. */
  name: string;
  /** Readable label. */
  label: string;
  /** Optional numeric scrubbing rules. */
  rules?: ScrubbingRules;
}

const lengths: ScrubbingRules = {
  units: ['px', '%', 'em', 'ex', 'cap', 'ch', 'ic', 'rem', 'rex', 'rcap', 'rch', 'ric', 'lh', 'rlh',
    'vw', 'vh', 'vi', 'vb', 'vmin', 'vmax', 'svw', 'svh', 'svi', 'svb', 'svmin', 'svmax',
    'lvw', 'lvh', 'lvi', 'lvb', 'lvmin', 'lvmax', 'dvw', 'dvh', 'dvi', 'dvb', 'dvmin', 'dvmax',
    'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax', 'cm', 'mm', 'q', 'in', 'pc', 'pt'],
  min: 0, step: 1, decimals: 2,
};
const margins: ScrubbingRules = { ...lengths, min: undefined };
const numbers: ScrubbingRules = { units: [''], step: 0.1, decimals: 3, strictUnits: true };
const integers: ScrubbingRules = { ...numbers, step: 1, decimals: 0 };
const nonnegativeNumbers: ScrubbingRules = { ...numbers, min: 0 };
const times: ScrubbingRules = { units: ['s', 'ms'], min: 0, step: 0.1, decimals: 3 };
const gridTracks: ScrubbingRules = { ...lengths, units: [...lengths.units, 'fr'] };
const numericProperties: Readonly<Record<string, ScrubbingRules>> = {
  'background-position': margins, 'background-position-x': margins, 'background-position-y': margins,
  'background-size': lengths, 'border-width': lengths, 'outline-width': lengths, 'outline-offset': margins,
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
  'grid-template-rows': gridTracks, 'grid-template-columns': gridTracks, 'grid-auto-rows': gridTracks, 'grid-auto-columns': gridTracks,
  'grid-area': integers, 'grid-row': integers, 'grid-column': integers, 'flex-basis': lengths,
  'flex-grow': nonnegativeNumbers, 'flex-shrink': nonnegativeNumbers, order: integers,
  'column-count': { ...integers, min: 1 }, 'column-width': lengths,
};
const dimensions: Property[] = [
  { name: 'width', label: 'Width', rules: lengths },
  { name: 'height', label: 'Height', rules: lengths },
  { name: 'min-width', label: 'Minimum width', rules: lengths },
  { name: 'max-width', label: 'Maximum width', rules: lengths },
  { name: 'min-height', label: 'Minimum height', rules: lengths },
  { name: 'max-height', label: 'Maximum height', rules: lengths },
  { name: 'aspect-ratio', label: 'Width-to-height ratio', rules: { units: [''], min: 0, step: 0.01, decimals: 3, strictUnits: true } },
  { name: 'box-sizing', label: 'Dimension calculation method' },
  { name: 'inline-size', label: 'Logical width', rules: lengths },
  { name: 'block-size', label: 'Logical height', rules: lengths },
  { name: 'min-inline-size', label: 'Minimum logical width', rules: lengths },
  { name: 'max-inline-size', label: 'Maximum logical width', rules: lengths },
  { name: 'min-block-size', label: 'Minimum logical height', rules: lengths },
  { name: 'max-block-size', label: 'Maximum logical height', rules: lengths },
];
const sides = ['', '-top', '-right', '-bottom', '-left', '-inline', '-inline-start', '-inline-end',
  '-block', '-block-start', '-block-end'];
const spacing: Property[] = ['padding', 'margin'].flatMap((base) =>
  sides.map((suffix) => ({ name: `${base}${suffix}`, label: `${base}${suffix}`, rules: base === 'margin' ? margins : lengths })));
const background: Property[] = [
  'background', 'background-color', 'background-image', 'background-position', 'background-position-x',
  'background-position-y', 'background-size', 'background-repeat', 'background-attachment', 'background-origin',
  'background-clip', 'background-blend-mode',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const borders: Property[] = [
  'border', 'border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-inline', 'border-block', 'border-image', 'border-collapse',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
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
  'font-feature-settings', 'font-kerning', 'font-variant', 'line-height',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const textFormatting: Property[] = [
  'color', 'letter-spacing', 'word-spacing', 'text-align', 'text-decoration', 'text-decoration-color',
  'text-decoration-line', 'text-decoration-style', 'text-decoration-thickness', 'text-indent',
  'text-overflow', 'text-transform', 'text-wrap', 'white-space', 'word-break', 'word-wrap',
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
  'overflow', 'overflow-x', 'overflow-y', 'overscroll-behavior', 'resize', 'scroll-behavior',
  'scrollbar-color', 'scrollbar-width',
].map((name) => ({ name, label: name }));
const generated: Property[] = [
  'content', 'quotes', 'counter-reset', 'counter-increment', 'counter-set',
].map((name) => ({ name, label: name }));
const rendering: Property[] = [
  'appearance', 'contain', 'contain-intrinsic-size', 'content-visibility', 'will-change', 'visibility',
  'writing-mode', 'direction', 'unicode-bidi', 'forced-color-adjust',
].map((name) => ({ name, label: name, rules: numericProperties[name] }));
const specialized: Property[] = [
  'grid', 'grid-template', 'grid-template-rows', 'grid-template-columns', 'grid-template-areas',
  'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns', 'grid-area', 'grid-row', 'grid-column',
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
 * Builds stable dropdown choices for one property using the current browser's CSS support.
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
  /** Whether this column is the active compact preview. */
  active: boolean;
  /** Whether the comparison column fits in the wide layout. */
  visible?: boolean;
  /** Selects this column for compact previews. */
  onPreview: () => void;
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
 * Finds exact declarations without treating an expanded shorthand as an independently removable property.
 * Resetting a longhand must not remove a user's shorthand or unrelated styles.
 * This checks the labels on individual notes, not their combined effect; see {@link updateVariantDeclaration}.
 * @param declarations One state's CSS.
 * @param property Property to find.
 * @returns Whether an exact declaration exists.
 */
function hasExactDeclaration(declarations: string, property: string): boolean {
  const root = postcss.parse(`x {${declarations}}`);
  let found = false;
  root.walkDecls((declaration) => {
    if (property.startsWith('--') ? declaration.prop === property : declaration.prop.toLowerCase() === property) found = true;
  });
  return found;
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
 * @param props.resetSignal Identifies a built-in variant whose drafts should be discarded.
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
  resetSignal: { id: string; revision: number } | null;
  previewId: string;
  onPreviewVariant: (variantId: string) => void;
}): React.JSX.Element {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const columns = variants.map((variant): ComponentPropertyColumn => ({
    id: variant.id, variant, hub, builtins, component, state, ready, hasDraft,
    active: variant.id === previewId, onPreview: () => onPreviewVariant(variant.id),
  }));
  return <NativeComparisonProperties columns={columns} hasAnyDraft={hasAnyDraft}
    drafts={drafts} setDrafts={setDrafts} resetSignal={resetSignal} component={component} hub={hub} ready={ready} />;
}

/**
 * Renders one shared property catalog for independently selected component columns.
 * Comparison columns need the same rows while reading and editing their own registries and states.
 * It keeps drafts keyed by column and selection, like separate notes alongside a common property list.
 * See {@link NativeComponentProperties} for the single-component adapter.
 * @param props.columns Independent component and variation selections.
 * @param props.hasAnyDraft Whether raw CSS contains an unfinished draft.
 * @param props.drafts Unfinished property values owned by the workbench.
 * @param props.setDrafts Updates the workbench's unfinished property values.
 * @param props.resetSignal Built-in variant whose drafts should be discarded.
 * @param props.component Component for custom-property management.
 * @param props.hub Registry for custom-property management.
 * @param props.ready Whether custom-property management is available.
 * @param props.columnsTemplate Optional fixed grid shared with comparison headers.
 * @returns Shared property catalog and column values.
 */
export function NativeComparisonProperties({ columns, hasAnyDraft, drafts, setDrafts, resetSignal, component, hub, ready, columnsTemplate }: {
  columns: readonly ComponentPropertyColumn[];
  hasAnyDraft: boolean;
  drafts: ReadonlyMap<string, string>;
  setDrafts: React.Dispatch<React.SetStateAction<ReadonlyMap<string, string>>>;
  resetSignal: { id: string; revision: number } | null;
  component: ComponentKind;
  hub: typeof buttonVariantHub;
  ready: boolean;
  columnsTemplate?: string;
}): React.JSX.Element {
  const showPrompt = usePrompts();
  const fonts = useSystemFonts();
  const [category, setCategory] = useState<Category>('Dimensions');
  const [activeProperties, setActiveProperties] = useState<Partial<Record<Category, string>>>({});
  const [customNames, setCustomNames] = useState<readonly string[]>([]);
  const [customName, setCustomName] = useState('');
  const [nameError, setNameError] = useState('');
  const [modes, setModes] = useState<ReadonlyMap<string, 'css' | 'graphical'>>(new Map());
  const [controlResets, setControlResets] = useState<ReadonlyMap<string, number>>(new Map());
  const controlResetsRef = useRef(controlResets);
  controlResetsRef.current = controlResets;
  const resetSignalRef = useRef(resetSignal);
  resetSignalRef.current = resetSignal;
  const [error, setError] = useState('');
  const unfinishedDrafts = useRef(false);
  unfinishedDrafts.current = hasAnyDraft || drafts.size > 0;
  useEffect(() => {
    if (!resetSignal) return;
    /** Checks whether a draft belongs to the reset component and variant. @param key Serialized draft key. @returns Whether to discard it. */
    const matchesReset = (key: string): boolean => {
      const parts: unknown = JSON.parse(key);
      return Array.isArray(parts) && parts[1] === component && parts[2] === resetSignal.id;
    };
    setDrafts((previous) => new Map([...previous].filter(([key]) => !matchesReset(key))));
    setModes((previous) => new Map([...previous].filter(([key]) => !matchesReset(key))));
  }, [component, resetSignal, setDrafts]);
  const propertyGroups: Partial<Record<Category, readonly Property[]>> = {
    Dimensions: dimensions,
    'Padding and margin': spacing,
    Background: background,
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
  const properties: readonly Property[] = category === 'Custom'
    ? [...new Set([...customProperties(hub.current().variants),
      ...columns.flatMap((column) => customProperties(column.hub.current().variants)), ...customNames])]
      .sort().map((name) => ({ name, label: name }))
    : propertyGroups[category] ?? [];
  const activeProperty = properties.find((property) => property.name === activeProperties[category]) ?? properties[0];
  const propertyRoot = useRef<HTMLElement>(null);
  const measurement = useRef({ columns, properties });
  measurement.current = { columns, properties };
  const [computedValues, setComputedValues] = useState<ReadonlyMap<string, string>>(new Map());
  useLayoutEffect(() => {
    let frame = 0;
    /** Reads the current preview cascade without changing any declarations. */
    function measure(): void {
      const root = propertyRoot.current?.closest<HTMLElement>('.style-editor-comparison, .style-editor-native');
      if (!root || root.closest('[hidden]')) return;
      const comparison = root.classList.contains('style-editor-comparison');
      const previewColumns = comparison ? Array.from(root.querySelectorAll<HTMLElement>('.style-editor-comparison-column')) : [];
      const values = new Map<string, string>();
      for (const column of measurement.current.columns) {
        const scope = comparison ? previewColumns.find((item) => item.dataset.columnId === column.id) : root;
        const item = Array.from(scope?.querySelectorAll<HTMLElement>('.style-editor-native-preview-item') ?? [])
          .find((candidate) => candidate.dataset.variantId === column.variant.id);
        const sample = item?.children.item(1);
        if (!(sample instanceof HTMLElement)) continue;
        const preview = sample.dataset.frayVariant === column.variant.id ? sample :
          Array.from(sample.querySelectorAll<HTMLElement>('[data-fray-variant]'))
            .find((candidate) => candidate.dataset.frayVariant === column.variant.id);
        if (!preview || !preview.getClientRects().length) continue;
        const style = getComputedStyle(preview);
        for (const property of measurement.current.properties) {
          const key = JSON.stringify([column.id, column.component, column.variant.id, column.state, property.name]);
          values.set(key, style.getPropertyValue(property.name).trim());
        }
      }
      setComputedValues((previous) => previous.size === values.size &&
        [...values].every(([key, value]) => previous.get(key) === value) ? previous : values);
    }
    /** Keeps computed values current during layout, interaction, and CSS animations. */
    function tick(): void {
      measure();
      frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, []);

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
   * Confirms removal of a custom property throughout the selected component registry.
   * Unfinished drafts must be resolved first so they cannot restore removed declarations later.
   * This removes the label from the whole notebook; see {@link buttonVariantHub.removeProperty}.
   * @param property Custom property name.
   */
  function confirmRemoveCustom(property: string): void {
    if (hasAnyDraft || drafts.size) {
      setError('Finish or discard property and state CSS drafts before removing a custom property.');
      return;
    }
    showPrompt({
      title: 'Remove custom property?',
      description: `Remove ${property} from every ${component} variant and state? CSS references to it will remain.`,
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
    if (value && CSS.supports(property, value) && apply(column, property, value)) {
      setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
    } else {
      setDrafts((previous) => new Map(previous).set(key, value));
    }
  }

  return (
    <section ref={propertyRoot} className="style-editor-native-properties" aria-label={`${component[0].toUpperCase()}${component.slice(1)} properties`}>
      <nav className="style-editor-property-categories" aria-label="Property categories">
        {categories.map((name) => (
          <NativeButton variant="fray-button-small" key={name} aria-pressed={category === name}
            onClick={() => setCategory(name)}><NativeText>{name}</NativeText></NativeButton>
        ))}
      </nav>
      <div className="style-editor-property-compact">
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
        <label className="style-editor-compact-variant"><NativeText>Variant</NativeText>
          <NativeDropdown label="Compact variant" value={columns.find((column) => column.active)?.id ?? ''} disabled={!columns.length}
            options={columns.length ? columns.map((column, index) => ({
              value: column.id, label: columnsTemplate ? `${index + 1}: ${column.variant.name}` : column.variant.name,
            })) :
              [{ value: '', label: 'No variants' }]}
            onChange={(value) => columns.find((column) => column.id === value)?.onPreview()} />
        </label>
      </div>
      {category === 'Custom' && (
        <form className="style-editor-custom-property" onSubmit={addCustom}>
          <NativeText>Custom property removal applies to {component} variants.</NativeText>
          <label><NativeText>Custom property name</NativeText>
            <input aria-label="Custom property name" value={customName} onChange={(event) => setCustomName(event.target.value)} />
          </label>
          <button type="submit">Add property</button>
          {nameError && <span className="style-editor-error" role="alert">{nameError}</span>}
        </form>
      )}
      <p className="style-editor-native-hint">
        Explicit values come from the selected state. Dimmed values reflect the preview's CSS cascade when available.
        Shorthands, inheritance, other declarations, and active states can affect the rendered result.
      </p>
      {error && <p className="style-editor-error" role="alert">{error}</p>}
      {properties.map((property) => (
        <div className="style-editor-property-row" key={property.name} data-current={property.name === activeProperty?.name}
          onFocusCapture={() => setActiveProperties((previous) =>
            previous[category] === property.name ? previous : { ...previous, [category]: property.name })}>
          <div className="style-editor-property-values" style={{ gridTemplateColumns: columnsTemplate }}>
            {columns.map((column) => {
              const { variant, state, hub } = column;
              const key = JSON.stringify([column.id, column.component, variant.id, state, property.name]);
              const explicitValue = variantDeclarationValue(variant.styles[state], property.name);
              const defaultValue = state === 'default' ? '' : variantDeclarationValue(variant.styles.default, property.name);
              const authoredValue = drafts.get(key) ?? (explicitValue || defaultValue);
              const computed = !drafts.has(key) && !explicitValue;
              const inherited = computed;
              const value = computed ? computedValues.get(key) ?? '' : authoredValue;
              const invalid = drafts.has(key) && !!value && !CSS.supports(property.name, value);
              const disabled = !column.ready || column.hasDraft(variant.id, state);
              const numericValue = property.name === 'aspect-ratio'
                ? value.replace(/^\s*([+]?(?:\d+\.?\d*|\.\d+))\s*\/\s*1(?:\.0*)?\s*$/, '$1')
                : value;
              const numeric = property.rules && CSS.supports(property.name, value) && parseScrubbingText(numericValue, property.rules, true);
              const isColorProperty = property.name === 'background-color' || property.name === 'background' ||
                property.name === 'background-image';
              const emptyBackground = !value || (property.name !== 'background-color' && ['none', 'initial', 'unset'].includes(value));
              const color = isColorProperty && (
                emptyBackground ||
                (CSS.supports(property.name, value) &&
                  ((property.name !== 'background-image' && parseColor(value) !== null) ||
                    (property.name !== 'background-color' && parseGradient(value) !== null)))
              );
              const choices = propertyKeywordOptions(property.name);
              const keyword = choices.some((option) => option.value === value);
              const mode = modes.get(key);
              const graphical = mode !== 'css';
              const emptyNumeric = !!property.rules && !value;
              const canVisualize = !drafts.has(key) && !!(numeric || color || (property.rules && keyword) || emptyNumeric);
              const label = `${variant.name} ${property.name}`;
              const keywordMenu = <NativeDropdown label={`${label} keywords`} value={keyword && !computed ? value : ''}
                options={choices} iconOnly className="style-editor-keyword-menu" disabled={disabled}
                onChange={(next) => {
                  if (apply(column, property.name, next))
                    setDrafts((previous) => { const updated = new Map(previous); updated.delete(key); return updated; });
                }} />;
              return (
                <div className={`style-editor-property-value${inherited ? ' is-inherited' : ''}`} key={column.id}
                  data-active={column.active} data-comparison-visible={column.visible} onMouseEnter={column.onPreview}
                  onFocusCapture={column.onPreview} title={computed ? 'Value from the preview CSS cascade' : inherited ? 'Value from Default state' : undefined}>
                  <div className="style-editor-property-line">
                    <div className="style-editor-property-title" title={property.name}>
                      <NativeText className="style-editor-property-name">{property.label}</NativeText>
                      <button type="button" className="style-editor-property-preview"
                        aria-label={`Preview ${variant.name} for ${property.label}`}
                        onFocus={column.onPreview} onClick={column.onPreview}>
                        <NativeText>{property.label}</NativeText>
                      </button>
                    </div>
                    <div className="style-editor-property-input">
                      {graphical && property.name === 'font-family' ? (
                        <span className="style-editor-keyword-control"><NativeAutocomplete label={label} value={value} options={fonts} disabled={disabled}
                          invalid={invalid} placeholder="No value shown"
                          onChange={(next) => editText(key, column, property.name, next, false)}
                          onSelect={(family) => {
                            if (apply(column, property.name, cssFontFamily(family)))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }}
                          onBlur={() => {
                            if (drafts.get(key) === '' && apply(column, property.name, ''))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                            else if (invalid)
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }} />{keywordMenu}</span>
                      ) : graphical && canVisualize && property.rules ? (
                        <FraySlider key={`${resetSignal?.id === variant.id ? resetSignal.revision : 0}:${controlResets.get(key) ?? 0}`}
                          variant="value" aria-label={label} value={numericValue} rules={property.rules} disabled={disabled}
                          placeholder={emptyNumeric ? 'Not available' : undefined}
                          validate={(next) => CSS.supports(property.name, next)}
                          keywords={choices} implicit={computed}
                          onUncommittedDraft={(draft) => {
                            const currentReset = resetSignalRef.current?.id === variant.id ? resetSignalRef.current.revision : 0;
                            const renderedReset = resetSignal?.id === variant.id ? resetSignal.revision : 0;
                            if (currentReset === renderedReset && controlResetsRef.current.get(key) === controlResets.get(key))
                              setDrafts((previous) => new Map(previous).set(key, draft));
                          }}
                          onValueChange={(next) => { apply(column, property.name, next); }} />
                      ) : graphical && canVisualize && color ? (
                        <span className="style-editor-keyword-control"><NativeColorField label={label} value={emptyBackground ? '' : value}
                          modes={property.name === 'background-color' ? ['solid'] :
                            property.name === 'background-image' ? ['linear', 'radial', 'conic'] : undefined}
                          disabled={disabled}
                          onChange={(next) => { apply(column, property.name, next); }} />{keywordMenu}</span>
                      ) : graphical && !drafts.has(key) && (keyword || computed || !value) ? (
                        <NativeDropdown label={label} value={computed ? '' : value} disabled={disabled}
                          placeholder={computed && value ? choices.find((option) => option.value === value)?.label ?? value : 'Not available'}
                          options={choices} onChange={(next) => {
                            if (apply(column, property.name, next))
                              setDrafts((previous) => { const updated = new Map(previous); updated.delete(key); return updated; });
                          }} />
                      ) : graphical ? (
                        <span className="style-editor-keyword-control"><span className="style-editor-property-graphic-empty" role="img"
                          aria-label={`No graphical control available for ${label}`} />{keywordMenu}</span>
                      ) : (
                        <input aria-label={label} value={authoredValue} placeholder="No value shown" disabled={disabled}
                          aria-invalid={invalid}
                          onChange={(event) => editText(key, column, property.name, event.target.value)}
                          onBlur={() => {
                            if (drafts.get(key) === '' && apply(column, property.name, ''))
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                          }} />
                      )}
                      <NativeStatusIconMenu className="style-editor-property-mode" presentation="replace"
                        active={!graphical} dismissOnAction={!graphical}>
                        <NativeIconButton variant="fray-icon-button-panel" className="style-editor-property-mode-button"
                          aria-label={`${graphical ? 'Edit CSS for' : 'Use graphical control for'} ${label}`}
                          aria-pressed={!graphical}
                          onClick={(event) => {
                            if (!graphical && event.detail > 0) event.currentTarget.blur();
                            setModes((previous) => new Map(previous).set(key, graphical ? 'css' : 'graphical'));
                          }}>
                          {graphical ? <CssOutlinedIcon /> : <CssIcon />}
                        </NativeIconButton>
                      </NativeStatusIconMenu>
                      {hasExactDeclaration(variant.id.startsWith('custom-') ? variant.styles[state] :
                        hub.current().builtInOverrides.find((item) => item.id === variant.id)?.styles[state] ?? '', property.name) && (
                        <button type="button" disabled={disabled} aria-label={`Remove ${label} declarations`}
                          onClick={() => {
                            if (apply(column, property.name, '')) {
                              setControlResets((previous) => new Map(previous).set(key, (previous.get(key) ?? 0) + 1));
                              setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                            }
                          }}>Reset</button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {category === 'Custom' && <button type="button" className="style-editor-property-remove" disabled={!ready}
            aria-label={`Remove custom property ${property.name}`} onClick={() => confirmRemoveCustom(property.name)}>Remove</button>}
        </div>
      ))}
    </section>
  );
}
