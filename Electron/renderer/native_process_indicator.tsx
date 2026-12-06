/**
 * Renders the five-bar native Process Indicator without an MUI dependency.
 * @module
 */
import React from 'react';
import { processIndicatorVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Process kinds in their fixed visual order, matching the Console. */
export const PROCESS_INDICATOR_PROCESSES = [2, 1, 3, 4, 5] as const;

/** Native element attributes, selected process, and registered indicator appearance. */
export type NativeProcessIndicatorProps = Omit<React.ComponentPropsWithRef<'div'>, 'children'> & {
  /** Process kind to highlight; unknown kinds leave all bars inactive. */
  selectedProcess: number;
  /** Accessible description of the represented process. */
  label: string;
  /** Additional class for each bar. */
  barClassName?: string;
  /** Registered built-in or custom variant. */
  variant?: 'fray-process-indicator-default' | (string & {});
};

/**
 * Renders five bars with at most one highlighted process.
 * Process identities need a compact, editable display that also exposes a readable label.
 * The selected kind lights one bar like a marker on a map; unknown kinds leave the map unmarked.
 * See {@link processIndicatorVariantHub} for the independently persisted catalog.
 * @param props Process selection, accessible label, native attributes, and appearance.
 * @returns A styled native process indicator.
 */
export function NativeProcessIndicator({ selectedProcess, label, variant = 'fray-process-indicator-default',
  className, barClassName, ...rest }: NativeProcessIndicatorProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(processIndicatorVariantHub.subscribe, processIndicatorVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown process indicator variant: ${variant}. Using Fray Process Indicator Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-process-indicator-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  return <div {...rest} className={className ? `fray-native-process-indicator ${className}` : 'fray-native-process-indicator'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined} role="img" aria-label={label}>
    {PROCESS_INDICATOR_PROCESSES.map((process) => <span key={process}
      className={barClassName ? `fray-native-process-indicator-bar ${barClassName}` : 'fray-native-process-indicator-bar'}
      data-active={process === selectedProcess} />)}
  </div>;
}
