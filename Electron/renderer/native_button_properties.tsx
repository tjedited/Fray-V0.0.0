/**
 * Presents native button state declarations as categorized property controls.
 * @module
 */
import React, { useState } from 'react';
import postcss from 'postcss';
import { parseColor } from '@orshot/colorshot';
import { FrayColorField, FraySlider } from './basic_components';
import { buttonVariantHub } from './button_variant_hub';
import { updateVariantDeclaration, variantDeclarationValue, type ButtonVariant, type ButtonVariantState } from './button_variants';
import { parseScrubbingText, type ScrubbingRules } from './scrubbing_value';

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
  units: ['px', '%', 'em', 'rem', 'vw', 'vh', 'vmin', 'vmax', 'ch', 'ex'], min: 0, step: 1, decimals: 2,
};
const margins: ScrubbingRules = { ...lengths, min: undefined };
const dimensions: Property[] = [
  { name: 'width', label: 'Width', rules: lengths },
  { name: 'height', label: 'Height', rules: lengths },
  { name: 'min-width', label: 'Minimum width', rules: lengths },
  { name: 'max-width', label: 'Maximum width', rules: lengths },
  { name: 'min-height', label: 'Minimum height', rules: lengths },
  { name: 'max-height', label: 'Maximum height', rules: lengths },
  { name: 'aspect-ratio', label: 'Width-to-height ratio' },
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
].map((name) => ({ name, label: name }));
const categories = ['Dimensions', 'Padding and margin', 'Background', 'Custom'] as const;
type Category = typeof categories[number];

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
 * Collects custom property names from the visible variants and their default and selected states.
 * Existing variables should remain discoverable without a separate registry.
 * This reads the names on the current style cards; see {@link NativeButtonProperties}.
 * @param variants Visible variants.
 * @param state Selected interaction state.
 * @returns Unique custom property names.
 */
function customProperties(variants: readonly ButtonVariant[], state: ButtonVariantState): string[] {
  const names = new Set<string>();
  for (const variant of variants) {
    for (const text of [variant.styles.default, variant.styles[state]]) {
      postcss.parse(`x {${text}}`).walkDecls((declaration) => {
        if (declaration.prop.startsWith('--')) names.add(declaration.prop);
      });
    }
  }
  return [...names].sort();
}

/**
 * Renders categorized controls without replacing the state CSS escape hatch.
 * CSS shorthand, priority, and duplicate declarations must remain intact when a property is edited.
 * The controls add targeted overrides like notes on a style card; see {@link updateVariantDeclaration}.
 * @param props.variants Visible variant columns.
 * @param props.state Selected interaction state.
 * @param props.ready Whether the registry is loaded.
 * @param props.hasDraft Whether a variant has unfinished raw CSS in this state.
 * @param props.previewId Currently previewed variant.
 * @param props.onPreviewVariant Changes the preview without changing edited variants.
 * @returns Native property editor.
 */
export function NativeButtonProperties({ variants, state, ready, hasDraft, previewId, onPreviewVariant }: {
  variants: readonly ButtonVariant[];
  state: ButtonVariantState;
  ready: boolean;
  hasDraft: (variantId: string, state: ButtonVariantState) => boolean;
  previewId: string;
  onPreviewVariant: (variantId: string) => void;
}): React.JSX.Element {
  const [category, setCategory] = useState<Category>('Dimensions');
  const [activeProperties, setActiveProperties] = useState<Partial<Record<Category, string>>>({});
  const [customNames, setCustomNames] = useState<readonly string[]>([]);
  const [customName, setCustomName] = useState('');
  const [nameError, setNameError] = useState('');
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const [textMode, setTextMode] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');
  const properties: readonly Property[] = category === 'Dimensions' ? dimensions : category === 'Padding and margin' ? spacing
    : category === 'Background' ? background
      : [...new Set([...customProperties(variants, state), ...customNames])].sort().map((name) => ({ name, label: name }));
  const activeProperty = properties.find((property) => property.name === activeProperties[category]) ?? properties[0];

  /**
   * Applies an individual value against the latest registry, keeping raw drafts untouched.
   * A concurrent registry update must not be overwritten by a stale rendered variant.
   * The current card is fetched before adding the note; see {@link buttonVariantHub.update}.
   * @param variantId Variant being changed.
   * @param property CSS property name.
   * @param value Valid value, or an empty string to remove exact declarations.
   * @returns Whether the update was accepted.
   */
  function apply(variantId: string, property: string, value: string): boolean {
    try {
      if (hasDraft(variantId, state)) throw new Error('Finish or discard the raw CSS draft before editing properties.');
      const current = buttonVariantHub.current().variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error('The selected variant is no longer available.');
      const next = updateVariantDeclaration(current.styles[state], property, value);
      if (next !== current.styles[state]) buttonVariantHub.update(current.id, current.name, { ...current.styles, [state]: next });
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
   * Saves valid typed values and keeps incomplete input local to its property and state.
   * Invalid text must not replace the last valid registry or a separate raw CSS draft.
   * The local draft is a pencil note until it is valid; see {@link apply}.
   * @param key Variant, state and property key.
   * @param variantId Edited variant.
   * @param property Edited property.
   * @param value Current input.
   */
  function editText(key: string, variantId: string, property: string, value: string): void {
    setTextMode((previous) => new Set(previous).add(key));
    if (value && CSS.supports(property, value) && apply(variantId, property, value)) {
      setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
    } else {
      setDrafts((previous) => new Map(previous).set(key, value));
    }
  }

  return (
    <section className="style-editor-native-properties" aria-label="Button properties">
      <nav className="style-editor-property-categories" aria-label="Property categories">
        {categories.map((name) => (
          <button type="button" key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>
        ))}
      </nav>
      <div className="style-editor-property-compact">
        <label>Category
          <select aria-label="Compact property category" value={category} onChange={(event) => {
            const next = categories.find((name) => name === event.target.value);
            if (!next) throw new Error('Unknown property category.');
            setCategory(next);
          }}>
            {categories.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label>Property
          <select aria-label="Compact property" value={activeProperty?.name ?? ''} disabled={!activeProperty}
            onChange={(event) => setActiveProperties((previous) => ({ ...previous, [category]: event.target.value }))}>
            {!activeProperty && <option value="">No properties</option>}
            {properties.map((property) => <option key={property.name} value={property.name}>{property.label}</option>)}
          </select>
        </label>
        <label className="style-editor-compact-variant">Variant
          <select aria-label="Compact variant" value={previewId} disabled={!variants.length}
            onChange={(event) => onPreviewVariant(event.target.value)}>
            {!variants.length && <option value="">No variants</option>}
            {variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
          </select>
        </label>
      </div>
      {category === 'Custom' && (
        <form className="style-editor-custom-property" onSubmit={addCustom}>
          <label>Custom property name
            <input aria-label="Custom property name" value={customName} onChange={(event) => setCustomName(event.target.value)} />
          </label>
          <button type="submit">Add property</button>
          {nameError && <span className="style-editor-error" role="alert">{nameError}</span>}
        </form>
      )}
      <p className="style-editor-native-hint">
        Values come from these state declarations, not the computed CSS cascade. Dimmed values come from Default.
        Shorthands, logical properties, other declarations, or active states may affect the final value.
      </p>
      {error && <p className="style-editor-error" role="alert">{error}</p>}
      {properties.map((property) => (
        <div className="style-editor-property-row" key={property.name} data-current={property.name === activeProperty?.name}
          onFocusCapture={() => setActiveProperties((previous) =>
            previous[category] === property.name ? previous : { ...previous, [category]: property.name })}>
          <div className="style-editor-property-title">{property.label} {property.label !== property.name && <small>{property.name}</small>}</div>
          <div className="style-editor-property-values">
            {variants.map((variant) => {
              const key = `${variant.id}:${state}:${property.name}`;
              const explicitValue = variantDeclarationValue(variant.styles[state], property.name);
              const defaultValue = state === 'default' ? '' : variantDeclarationValue(variant.styles.default, property.name);
              const inherited = !explicitValue && !!defaultValue && !drafts.has(key);
              const value = drafts.get(key) ?? (explicitValue || defaultValue);
              const invalid = drafts.has(key) && !!value && !CSS.supports(property.name, value);
              const disabled = !ready || !variant.id.startsWith('custom-') || hasDraft(variant.id, state);
              const numeric = property.rules && parseScrubbingText(value, property.rules, true);
              const color = property.name === 'background-color' && parseColor(value) !== null;
              const box = property.name === 'box-sizing' && ['border-box', 'content-box'].includes(value);
              const graphical = !drafts.has(key) && !textMode.has(key) && (numeric || color || box);
              const label = `${variant.name} ${property.name}`;
              return (
                <div className={`style-editor-property-value${inherited ? ' is-inherited' : ''}`} key={variant.id}
                  data-active={variant.id === previewId} onMouseEnter={() => onPreviewVariant(variant.id)}
                  onFocusCapture={() => onPreviewVariant(variant.id)}>
                  <span className="style-editor-property-variant-label">{variant.name}{inherited && ' (Default)'}</span>
                  <button type="button" className="style-editor-property-preview"
                    aria-label={`Preview ${variant.name} for ${property.label}`}
                    onFocus={() => onPreviewVariant(variant.id)} onClick={() => onPreviewVariant(variant.id)}>
                    {variant.name}{inherited && ' (Default)'}
                  </button>
                  <div className="style-editor-property-input">
                    {graphical && property.rules ? (
                      <FraySlider variant="value" aria-label={label} value={value} rules={property.rules} disabled={disabled}
                        onValueChange={(next) => { apply(variant.id, property.name, next); }} />
                    ) : graphical && color ? (
                      <FrayColorField label={label} value={value} modes={['solid']} disabled={disabled}
                        onChange={(next) => { apply(variant.id, property.name, next); }} />
                    ) : graphical && box ? (
                      <select aria-label={label} value={value} disabled={disabled}
                        onChange={(event) => { apply(variant.id, property.name, event.target.value); }}>
                        <option value="content-box">Content box</option>
                        <option value="border-box">Border box</option>
                      </select>
                    ) : (
                      <input aria-label={label} value={value} placeholder="No value shown" disabled={disabled}
                        aria-invalid={invalid}
                        onChange={(event) => editText(key, variant.id, property.name, event.target.value)}
                        onBlur={() => {
                          if (drafts.get(key) === '' && apply(variant.id, property.name, ''))
                            setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                        }} />
                    )}
                    {(property.rules || property.name === 'background-color' || property.name === 'box-sizing') && (
                      <button type="button" disabled={disabled || (!graphical && !numeric && !color && !box)}
                        aria-label={`${graphical ? 'Edit CSS for' : 'Use graphical control for'} ${label}`}
                        onClick={() => setTextMode((previous) => {
                          const next = new Set(previous);
                          if (graphical) next.add(key); else next.delete(key);
                          return next;
                        })}>{graphical ? 'CSS' : 'Graphical'}</button>
                    )}
                    {hasExactDeclaration(variant.styles[state], property.name) && (
                      <button type="button" disabled={disabled} aria-label={`Remove ${label} declarations`}
                        onClick={() => {
                          if (apply(variant.id, property.name, ''))
                            setDrafts((previous) => { const next = new Map(previous); next.delete(key); return next; });
                        }}>Reset</button>
                    )}
                  </div>
                  {invalid && <span className="style-editor-error" role="alert">Invalid CSS value.</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
