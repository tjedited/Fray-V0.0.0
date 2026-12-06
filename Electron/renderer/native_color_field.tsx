/**
 * Renders Fray color fields backed by the Colorshot picker.
 * @module
 */
import React from 'react';
import { ColorField, type ColorFieldProps } from '@orshot/colorshot/react';
import { colorFieldVariantHub } from './component_variant_hub';
import * as log from './log_manager';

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
};

/**
 * Renders a variant-styled trigger and retains Colorshot's accessible picker.
 * The picker needs live values without saving every drag, so changes are staged locally until committed.
 * The wrapper addresses the trigger like a style card; see {@link colorFieldVariantHub}.
 * @param props Picker options, CSS value, callbacks, and trigger variant.
 * @returns A color field and its picker.
 */
export function NativeColorField({
  value, onChange, onLiveChange, variant = 'fray-color-field-default', pickerVariant,
  className, previewState, ...props
}: NativeColorFieldProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(colorFieldVariantHub.subscribe, colorFieldVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown color field variant: ${variant}. Using Fray Color Field Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-color-field-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const [live, setLive] = React.useState(value);
  const [dragged, setDragged] = React.useState(false);
  if (!dragged && live !== value) setLive(value);
  return <span className={className ? `fray-native-color-field ${className}` : 'fray-native-color-field'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
    data-preview-hover={previewState?.hover ? '' : undefined}
    data-preview-pressed={previewState?.pressed ? '' : undefined}
    data-preview-focused={previewState?.focused ? '' : undefined}
    data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}>
    <ColorField {...props} variant={pickerVariant} value={live}
      onChange={(next) => { setDragged(true); setLive(next); onLiveChange?.(next); }}
      onChangeComplete={(next) => { setDragged(false); setLive(next); onChange(next); }} />
  </span>;
}
