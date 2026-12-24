/**
 * Presents mutually exclusive choices as adjacent, always-visible segments.
 * @module
 */
import React from 'react';
import { segmentedControlVariantHub } from './component_variant_hub';
import * as log from './log_functions';

/** One independently selectable segment. */
export interface SegmentedControlOption {
  /** Stable value reported when selected. */
  value: string;
  /** Visible segment text. */
  label: string;
  /** Whether this choice is unavailable. */
  disabled?: boolean;
}

/** Controlled selection, accessible labeling, and registered appearance. */
export interface NativeSegmentedControlProps {
  /** Accessible name of the group. */
  label: string;
  /** Current option value; unmatched values leave every segment unchecked. */
  value: string;
  /** Ordered choices, with unique values. */
  options: readonly SegmentedControlOption[];
  /** Receives the selected value, including explicit reselection. */
  onChange: (value: string) => void;
  /** Whether every segment is unavailable. */
  disabled?: boolean;
  /** Whether to fit the labels or fill the available width. */
  widthMode?: 'options' | 'fill';
  /** Registered built-in or custom appearance. */
  variant?: 'fray-segmented-control-default' | (string & {});
  /** Additional caller or preview class. */
  className?: string;
  /** Simulated interaction states used by the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
}

/**
 * Renders any number of single-selection choices without hiding them in a menu.
 * A controlled radio group keeps pointer and keyboard selection consistent, like a row of preset keys.
 * Arrow keys wrap through enabled options; Home and End reach the first and last.
 * See {@link segmentedControlVariantHub} for independently editable appearance.
 * @param props Options, selected value, callback, and appearance.
 * @returns The accessible segmented control.
 */
export function NativeSegmentedControl({ label, value, options, onChange, disabled = false, widthMode = 'options',
  variant = 'fray-segmented-control-default', className, previewState }: NativeSegmentedControlProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(segmentedControlVariantHub.subscribe, segmentedControlVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found)
      log.electronError(`Unknown segmented control variant: ${variant}. Using Fray Segmented Control Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-segmented-control-default';
  const enabled = options.filter((option) => !option.disabled);
  const tabValue = enabled.find((option) => option.value === value)?.value ?? enabled[0]?.value;
  return <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}
    className={className ? `fray-native-segmented-control ${className}` : 'fray-native-segmented-control'}
    data-width-mode={widthMode} data-fray-variant={resolved}
    data-fray-custom={resolved.startsWith('custom-') ? '' : undefined}
    data-preview-hover={previewState?.hover ? '' : undefined}
    data-preview-pressed={previewState?.pressed ? '' : undefined}
    data-preview-focused={previewState?.focused ? '' : undefined}
    data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}>
    {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
      disabled={disabled || option.disabled} tabIndex={!disabled && !option.disabled && option.value === tabValue ? 0 : -1}
      onClick={() => onChange(option.value)}
      onKeyDown={(event) => {
        const index = enabled.findIndex((candidate) => candidate.value === option.value);
        const next = event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled[enabled.length - 1] :
          event.key === 'ArrowRight' || event.key === 'ArrowDown' ? enabled[(index + 1) % enabled.length] :
          event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? enabled[(index + enabled.length - 1) % enabled.length] : undefined;
        if (!next || disabled) return;
        event.preventDefault();
        const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
        buttons?.[options.findIndex((candidate) => candidate.value === next.value)]?.focus();
        onChange(next.value);
      }}>{option.label}</button>)}
  </div>;
}
