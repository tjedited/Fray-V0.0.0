/**
 * Renders the five-bar native Process Indicator without an MUI dependency.
 * @module
 */
import React from 'react';
import { processIndicatorVariantHub } from './component_variant_hub';
import { processIndicatorPresets } from './component_variants';
import * as log from './log_functions';

/** Process kinds in their fixed visual order, matching the Console. */
export const PROCESS_INDICATOR_PROCESSES = processIndicatorPresets.map(({ process }) => process);

/** Native element attributes, selected process, and registered indicator appearance. */
export type NativeProcessIndicatorProps = Omit<React.ComponentPropsWithRef<'div'>, 'children'> & {
  /** Process kind to highlight; unknown kinds leave all bars inactive. */
  selectedProcess: number;
  /** Accessible description of the represented process. */
  label: string;
  /** Additional class for each bar. */
  barClassName?: string;
  /** Registered variant; omitted to select the preset for the process. */
  variant?: typeof processIndicatorPresets[number]['id'] | (string & {});
};

/**
 * Renders five bars with at most one highlighted process.
 * Process identities need independently editable appearances and a readable label.
 * By default the kind selects its preset and lights one bar like a marker on a map;
 * unknown kinds use the Engine appearance and leave the map unmarked.
 * See {@link processIndicatorVariantHub} for the independently persisted catalog.
 * @param props Process selection, accessible label, native attributes, and appearance.
 * @returns A styled native process indicator.
 */
export function NativeProcessIndicator({ selectedProcess, label, variant,
  className, barClassName, ...rest }: NativeProcessIndicatorProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(processIndicatorVariantHub.subscribe, processIndicatorVariantHub.current);
  const requested = variant ?? processIndicatorPresets.find((preset) => preset.process === selectedProcess)?.id ??
    'fray-process-indicator-engine';
  const found = snapshot.variants.find((candidate) => candidate.id === requested);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown process indicator variant: ${requested}. Using Fray Process Indicator Engine.`);
  }, [found, snapshot.ready, requested]);
  const resolved = found?.id ?? 'fray-process-indicator-engine';
  const customized = resolved.startsWith('custom-');
  return <div {...rest} className={className ? `fray-native-process-indicator ${className}` : 'fray-native-process-indicator'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined} role="img" aria-label={label}>
    {PROCESS_INDICATOR_PROCESSES.map((process) => <span key={process}
      className={barClassName ? `fray-native-process-indicator-bar ${barClassName}` : 'fray-native-process-indicator-bar'}
      data-active={process === selectedProcess} />)}
  </div>;
}
