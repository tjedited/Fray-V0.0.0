/**
 * Renders Fray color fields using the shared color editing engine.
 * @module
 */
import React from 'react';
import ColorizeIcon from '@mui/icons-material/Colorize';
import { parseColor, parseGradient, type PickerMode } from '@orshot/colorshot';
import { colorFieldVariantHub } from './component_variant_hub';
import { NativeDropdown, type DropdownOption } from './native_dropdown';
import { NativeColorPicker } from './native_color_picker';
import * as log from './log_functions';

/** Channel representations available alongside the hexadecimal field. */
export type ColorInputFormat = 'rgb' | 'hsl';

/** Color fields awaiting independently addressed format choices. */
const formatFields = new Map<string, (format: ColorInputFormat) => void>();
/** Releases the shared preload subscription when no fields remain. */
let unsubscribeFormat: (() => void) | undefined;

/**
 * Shares one IPC subscription among mounted fields and routes choices by field ID.
 * A single dispatcher avoids an EventEmitter listener per field, like a shared switchboard.
 * The last unmount releases the subscription; see {@link NativeColorField}.
 * @param id Identity used by the native menu.
 * @param handler Receives this field's chosen format.
 * @returns A function that unregisters the field.
 */
function subscribeColorFormat(id: string, handler: (format: ColorInputFormat) => void): () => void {
  if (!formatFields.size) {
    unsubscribeFormat = window.frayBridge?.onColorFieldFormat?.((fieldId, format) => {
      formatFields.get(fieldId)?.(format);
    });
  }
  formatFields.set(id, handler);
  return () => {
    formatFields.delete(id);
    if (!formatFields.size) {
      unsubscribeFormat?.();
      unsubscribeFormat = undefined;
    }
  };
}

/** Fray picker options and its independently editable trigger appearance. */
export type NativeColorFieldProps = {
  /** Accessible control name. */
  label: string;
  /** Whether the field is disabled. */
  disabled?: boolean;
  /** Whether opacity can be edited. */
  alpha?: boolean;
  /** Allowed solid and gradient types. */
  modes?: readonly PickerMode[];
  /** Fallback solid color. */
  defaultColor?: string;
  /** Fallback gradient. */
  defaultGradient?: string;
  /** Whether completed colors are saved in the shared recent palette. */
  recentEnabled?: boolean;
  /** Optional trigger class. */
  className?: string;
  /** Reports when the picker opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Current CSS color or gradient. */
  value: string;
  /** Receives a finished change, suitable for persistence. */
  onChange: (value: string) => void;
  /** Receives changes while the picker is being manipulated. */
  onLiveChange?: (value: string) => void;
  /** Registered Fray trigger variant. */
  variant?: 'fray-color-field-default' | (string & {});
  /** Simulated interaction states used by the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
  /** Keywords supported by the edited property. */
  keywords?: readonly DropdownOption[];
  /** Whether to show the keyword dropdown alongside the picker. */
  showKeywords?: boolean;
  /** Last custom value retained for a selected keyword. */
  rememberedColor?: string;
  /** Persists the custom value before a keyword replaces it. */
  onRememberColor?: (value: string) => void;
  /** Whether the displayed value is inherited or implicit rather than explicitly selected. */
  implicit?: boolean;
  /** Whether a transparent packaged default should start the picker with an opaque color. */
  opaqueTransparentDefault?: boolean;
};

/**
 * Renders a variant-styled trigger and Fray's accessible picker.
 * The picker needs live values without saving every drag, so changes are staged locally until committed.
 * Keywords retain an independent custom value while channels live in the expanded picker.
 * The portaled picker uses the same Container variant and inherited font as dropdown menus.
 * The wrapper addresses the field like a style card; see {@link colorFieldVariantHub}.
 * @param props Picker options, CSS value, callbacks, and trigger variant.
 * @returns A color field and its picker.
 */
export function NativeColorField({
  value, onChange, onLiveChange, variant = 'fray-color-field-default',
  className, previewState, keywords = [], showKeywords = true, rememberedColor, onRememberColor, implicit = false,
  opaqueTransparentDefault = false,
  ...props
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
  const [format, setFormat] = React.useState<ColorInputFormat>('rgb');
  const [error, setError] = React.useState('');
  const [recentError, setRecentError] = React.useState('');
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const field = React.useRef<HTMLSpanElement>(null);
  const pickerTrigger = React.useRef<HTMLButtonElement>(null);
  const eyedropper = React.useRef<(() => void) | null>(null);
  const menuId = React.useRef(crypto.randomUUID());
  if (!dragged && live !== value) setLive(value);
  const matchingKeyword = keywords.find((option) => option.value.toLowerCase() === value.trim().toLowerCase());
  const transparentDefault = (implicit || opaqueTransparentDefault) && parseColor(value)?.color.alpha === 0;
  const selectedKeyword = implicit || transparentDefault ? undefined : matchingKeyword;
  const fallback = rememberedColor || localColor || (props.modes && !props.modes.includes('solid')
    ? props.defaultGradient || 'linear-gradient(#000000, #ffffff)' : props.defaultColor || '#ffffff');
  const displayed = selectedKeyword || (!parseColor(live) && !parseGradient(live)) ? fallback : live;
  const pickerValue = pickerOpen && transparentDefault
    ? (parseColor(fallback)?.color.alpha === 0 ? '#ffffff' : fallback) : displayed;
  const alphaEnabled = props.alpha !== false;
  React.useEffect(() => subscribeColorFormat(menuId.current, setFormat), []);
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
    {showKeywords && keywords.length > 0 && <NativeDropdown label={`${props.label ?? 'Color'} keywords`} iconOnly={!selectedKeyword}
      value={matchingKeyword?.value ?? ''} notifyOnReselect={implicit} options={keywords} disabled={props.disabled}
      onChange={(next) => {
        try {
          onRememberColor?.(value);
          if (!selectedKeyword && (parseColor(value) || parseGradient(value))) setLocalColor(value);
          commit(next);
        } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
      }} />}
    <button ref={pickerTrigger} type="button" className="fray-color-picker-trigger" disabled={props.disabled}
      aria-label={`${props.label ?? 'Color'}: ${displayed}`} aria-haspopup="dialog" aria-expanded={pickerOpen}
      onClick={() => {
        const open = !pickerOpen;
        if (open && selectedKeyword && !commit(fallback)) return;
        setPickerOpen(open);
        props.onOpenChange?.(open);
      }}><span className="fray-native-menu-indicator" aria-hidden="true" />
      <span className="fray-native-color-field-swatch" style={{ background: displayed }} /></button>
    <button type="button" className="fray-color-picker-eyedropper" disabled={props.disabled}
      aria-label={`${props.label ?? 'Color'} pick screen color`} onClick={() => {
        if (selectedKeyword && !commit(fallback)) return;
        if (!pickerOpen) { setPickerOpen(true); props.onOpenChange?.(true); }
        eyedropper.current?.();
      }}><ColorizeIcon aria-hidden="true" fontSize="inherit" /></button>
    <NativeColorPicker label={props.label ?? 'Color'} value={pickerValue}
      modes={props.modes ?? ['solid', 'linear', 'radial', 'conic']} alpha={alphaEnabled}
      open={pickerOpen} anchor={field} trigger={pickerTrigger} recentEnabled={props.recentEnabled !== false} eyedropper={eyedropper}
      format={format} onFormatChange={setFormat}
      onClose={() => { setPickerOpen(false); props.onOpenChange?.(false); }}
      onChange={(next) => { setDragged(true); setLive(next); onLiveChange?.(next); }}
      onComplete={(next) => { setDragged(false); setLive(next); commit(next); }}
      onInteractionEnd={(next) => { setDragged(false); setLive(value); if (onLiveChange) commit(next); }}
      onRecentError={setRecentError} />
    {(error || recentError) && <span role="alert" className="fray-native-color-field-error">{error || recentError}</span>}
  </span>;
}
