/**
 * Renders an editable native slider with an optional filled track.
 * @module
 */
import React from 'react';
import { sliderVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Native range attributes and the slider's registered appearance. */
export type NativeSliderProps = Omit<React.ComponentPropsWithRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  /** Current numeric value. */
  value: number;
  /** Receives each native range change. */
  onValueChange: (value: number) => void;
  /** Whether the rail to the left of the thumb is highlighted. */
  strip?: boolean;
  /** Registered built-in or custom appearance. */
  variant?: 'fray-slider-default' | (string & {});
};

/**
 * Renders a native range input with an independently editable rail and thumb.
 * Numeric properties need keyboard-accessible adjustment without an MUI dependency.
 * The native input moves the thumb like a dial; CSS variables style its parts.
 * See {@link sliderVariantHub} for the shared variant registry.
 * @param props Range attributes, current value, and appearance.
 * @returns The interactive slider.
 */
export function NativeSlider({ value, onValueChange, strip = true, variant = 'fray-slider-default',
  min = 0, max = 100, className, style, ...props }: NativeSliderProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(sliderVariantHub.subscribe, sliderVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown slider variant: ${variant}. Using Fray Slider Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-slider-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const minimum = Number(min);
  const maximum = Number(max);
  const progress = maximum > minimum ? Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum))) * 100 : 0;
  const inputStyle: React.CSSProperties & { '--fray-slider-progress': string } = {
    ...style, '--fray-slider-progress': `${progress}%`,
  };
  return <input {...props} type="range" min={min} max={max} value={value}
    onChange={(event) => onValueChange(event.currentTarget.valueAsNumber)}
    className={className ? `fray-native-slider ${className}` : 'fray-native-slider'} style={inputStyle}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined} data-strip={strip} />;
}
