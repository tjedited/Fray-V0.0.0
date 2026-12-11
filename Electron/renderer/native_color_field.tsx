/**
 * Renders Fray color fields backed by the Colorshot picker.
 * @module
 */
import React from 'react';
import { convert, formatColor, parseColor, parseGradient, toHexDigits, toSrgb, type Color } from '@orshot/colorshot';
import { ColorField, type ColorFieldProps } from '@orshot/colorshot/react';
import { colorFieldVariantHub } from './component_variant_hub';
import { NativeDropdown, type DropdownOption } from './native_dropdown';
import { nativeMenuFont } from './native_menu_placement';
import * as log from './log_manager';

/** Inline representations available for a solid color. */
export type ColorInputFormat = 'hex' | 'rgb' | 'hsl';

/** Colorshot options and Fray's independently editable trigger appearance. */
export type NativeColorFieldProps = Omit<ColorFieldProps, 'onChange' | 'onChangeComplete' | 'value' | 'defaultValue' | 'variant'> & {
  /** Current CSS color or gradient. */
  value: string;
  /** Receives a finished change, suitable for persistence. */
  onChange: (value: string) => void;
  /** Receives changes while the picker is being manipulated. */
  onLiveChange?: (value: string) => void;
  /** Registered Fray trigger variant. */
  variant?: 'fray-color-field-default' | (string & {});
  /** Colorshot picker layout, independent of the Fray trigger variant. */
  pickerVariant?: ColorFieldProps['variant'];
  /** Simulated interaction states used by the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
  /** Keywords supported by the edited property. */
  keywords?: readonly DropdownOption[];
  /** Last custom value retained for a selected keyword. */
  rememberedColor?: string;
  /** Persists the custom value before a keyword replaces it. */
  onRememberColor?: (value: string) => void;
  /** Whether the displayed value is inherited or implicit rather than explicitly selected. */
  implicit?: boolean;
};

/**
 * Presents one inline channel while retaining incomplete text until it is committed or cancelled.
 * A draft is a pencil note, not a saved color; see {@link NativeColorField} for validation.
 * @param props Channel label, displayed value, disabled state, and commit callback.
 * @returns Editable color channel.
 */
function ColorChannel({ label, value, disabled, onCommit }: {
  label: string;
  value: string;
  disabled?: boolean;
  onCommit: (value: string) => boolean;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState(value);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const skipBlur = React.useRef(false);
  if (!editing && draft !== value) setDraft(value);
  return <input aria-label={label} value={draft} disabled={disabled} aria-invalid={invalid || undefined}
    onFocus={() => setEditing(true)}
    onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
    onBlur={() => {
      if (!skipBlur.current && draft !== value && !onCommit(draft)) setDraft(value);
      skipBlur.current = false;
      setEditing(false);
      setInvalid(false);
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (draft === value || onCommit(draft)) { skipBlur.current = true; event.currentTarget.blur(); }
        else setInvalid(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setDraft(value);
        skipBlur.current = true;
        setEditing(false);
        setInvalid(false);
        event.currentTarget.blur();
      }
    }} />;
}

/**
 * Renders a variant-styled trigger and retains Colorshot's accessible picker.
 * The picker needs live values without saving every drag, so changes are staged locally until committed.
 * Inline channels adapt to available space, while keywords retain an independent custom value.
 * The portaled picker uses the same Container variant and inherited font as dropdown menus.
 * The wrapper addresses the field like a style card; see {@link colorFieldVariantHub}.
 * @param props Picker options, CSS value, callbacks, and trigger variant.
 * @returns A color field and its picker.
 */
export function NativeColorField({
  value, onChange, onLiveChange, variant = 'fray-color-field-default', pickerVariant,
  className, previewState, keywords = [], rememberedColor, onRememberColor, implicit = false,
  pickerClassName, pickerStyle, ...props
}: NativeColorFieldProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(colorFieldVariantHub.subscribe, colorFieldVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown color field variant: ${variant}. Using Fray Color Field Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-color-field-default';
  const customized = resolved.startsWith('custom-');
  const [live, setLive] = React.useState(value);
  const [dragged, setDragged] = React.useState(false);
  const [localColor, setLocalColor] = React.useState('');
  const [format, setFormat] = React.useState<ColorInputFormat>('hex');
  const [error, setError] = React.useState('');
  const [pickerFont, setPickerFont] = React.useState('');
  const field = React.useRef<HTMLSpanElement>(null);
  const menuId = React.useRef(crypto.randomUUID());
  if (!dragged && live !== value) setLive(value);
  const matchingKeyword = keywords.find((option) => option.value.toLowerCase() === value.trim().toLowerCase());
  const selectedKeyword = implicit ? undefined : matchingKeyword;
  const fallback = rememberedColor || localColor || (props.modes && !props.modes.includes('solid')
    ? props.defaultGradient || 'linear-gradient(#000000, #ffffff)' : props.defaultColor || '#ffffff');
  const displayed = selectedKeyword || (!parseColor(live) && !parseGradient(live)) ? fallback : live;
  const parsed = parseColor(displayed);
  const gradient = parseGradient(displayed);
  const alphaEnabled = props.alpha !== false;
  React.useEffect(() => window.frayBridge?.onColorFieldFormat?.((id, next) => {
    if (id === menuId.current) setFormat(next);
  }), []);
  /**
   * Saves a valid picker value and clears any prior local failure.
   * Errors remain visible instead of pretending the property was updated; see {@link onChange}.
   * @param next CSS color or gradient.
   * @returns Whether the update was accepted.
   */
  function commit(next: string): boolean {
    try { onChange(next); setError(''); return true; }
    catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); return false; }
  }
  /**
   * Updates one numeric channel without rounding the other channels.
   * Conversion happens only when a user edits a channel, like changing one dial on a mixer.
   * See {@link ColorChannel} for unfinished text handling.
   * @param index Channel index, or three for opacity.
   * @param text User-entered number.
   * @returns Whether the input was accepted.
   */
  function commitChannel(index: number, text: string): boolean {
    if (!parsed) return false;
    if (!/^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.test(text)) return false;
    const number = Number(text.trim().replace(/%$/, '').trim());
    const maximum = index === 3 ? 100 : format === 'rgb' ? 255 : index === 0 ? 360 : 100;
    if (number < 0 || number > maximum) return false;
    const space = format === 'rgb' ? 'srgb' : 'hsl';
    const converted = index === 3 ? parsed.color : convert(parsed.color, space);
    const next: Color = { ...converted, coords: [...converted.coords], alpha: converted.alpha };
    if (index === 3) next.alpha = number / 100;
    else next.coords[index] = format === 'rgb' ? number / 255 : number;
    return commit(index === 3 ? formatColor(next, parsed.format, parsed.style) : formatColor(next, format));
  }
  const rgb = parsed ? toSrgb(parsed.color).map((part) => String(Math.round(part * 255))) : [];
  const hsl = parsed ? convert(parsed.color, 'hsl').coords.map((part) =>
    String(Math.round((Number.isFinite(part) ? part : 0) * 100) / 100)) : [];
  const channels = format === 'hex' ? [parsed ? `#${toHexDigits(parsed.color)}` : ''] : format === 'rgb' ? rgb : hsl;
  const resolvedPickerStyle: React.CSSProperties & { '--fray-color-picker-font': string } = {
    '--fray-color-picker-font': pickerFont || 'inherit', ...pickerStyle,
  };
  return <span ref={field} className={className ? `fray-native-color-field ${className}` : 'fray-native-color-field'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
    data-color-format={format} data-color-menu-id={menuId.current} data-color-keyword={selectedKeyword ? '' : undefined}
    data-color-disabled={props.disabled ? '' : undefined}
    data-preview-hover={previewState?.hover ? '' : undefined}
    data-preview-pressed={previewState?.pressed ? '' : undefined}
    data-preview-focused={previewState?.focused ? '' : undefined}
    data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}
    onContextMenu={(event) => {
      if (event.currentTarget.closest('.style-editor-native-properties')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!window.frayBridge?.showColorFieldFormatMenu) { setError('Color format menu is unavailable.'); return; }
      window.frayBridge.showColorFieldFormatMenu(menuId.current, format);
    }}>
    {keywords.length > 0 && <NativeDropdown label={`${props.label ?? 'Color'} keywords`} iconOnly={!selectedKeyword}
      value={matchingKeyword?.value ?? ''} notifyOnReselect={implicit} options={keywords} disabled={props.disabled}
      onChange={(next) => {
        try {
          onRememberColor?.(value);
          if (!selectedKeyword && (parseColor(value) || parseGradient(value))) setLocalColor(value);
          commit(next);
        } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
      }} />}
    <ColorField {...props} variant={pickerVariant} value={displayed}
      data-fray-variant="fray-container-autocomplete-list"
      pickerClassName={['fray-native-container', 'fray-native-color-picker', pickerClassName].filter(Boolean).join(' ')}
      pickerStyle={resolvedPickerStyle}
      renderTrigger={() => <span className="fray-native-color-field-swatch" style={{ background: displayed }} />}
      onOpenChange={(open) => {
        if (open && selectedKeyword && !commit(fallback)) return;
        if (open && field.current) {
          const font = getComputedStyle(field.current);
          setPickerFont(nativeMenuFont(font));
        }
        props.onOpenChange?.(open);
      }}
      onChange={(next) => { setDragged(true); setLive(next); onLiveChange?.(next); }}
      onChangeComplete={(next) => { setDragged(false); setLive(next); commit(next); }} />
    <span className="fray-native-color-field-channels">
      {gradient ? <span className="fray-native-color-field-gradient">Gradient</span> : channels.map((channel, index) =>
        <ColorChannel key={`${format}:${index}`} label={`${props.label ?? 'Color'} ${format === 'hex' ? 'hex' :
          (format === 'rgb' ? ['red', 'green', 'blue'] : ['hue', 'saturation', 'lightness'])[index]}`}
          value={channel} disabled={props.disabled || !!selectedKeyword} onCommit={(text) => {
            if (format !== 'hex') return commitChannel(index, text);
            const input = text.trim().replace(/^#/, '');
            if (!/^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(input)) return false;
            const next = parseColor(`#${input}`);
            if (!parsed || !next) return false;
            return commit(formatColor({ ...next.color, alpha: input.length === 4 || input.length === 8
              ? next.color.alpha : parsed.color.alpha }, 'hex'));
          }} />)}
    </span>
    {alphaEnabled && parsed && <span className="fray-native-color-field-alpha">
      <ColorChannel label={`${props.label ?? 'Color'} opacity`} value={`${Math.round(parsed.color.alpha * 100)}%`}
        disabled={props.disabled || !!selectedKeyword} onCommit={(text) => commitChannel(3, text)} />
    </span>}
    {error && <span role="alert" className="fray-native-color-field-error">{error}</span>}
  </span>;
}
