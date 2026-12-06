/**
 * Renders shared native Status Icon variants without an MUI dependency.
 * @module
 */
import React from 'react';
import { statusIconVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Native span attributes and the registered Status Icon appearance. */
export type NativeStatusIconProps = React.ComponentPropsWithRef<'span'> & {
  /** Registered built-in or custom variant. */
  variant?: 'fray-status-icon-default' | 'fray-status-icon-notification' | (string & {});
};

/**
 * Renders a native status marker with an application-wide editable appearance.
 * Status indicators need shared styling without owning their callers' status or interaction behavior.
 * A variant selects a style card; missing cards fall back and are reported.
 * See {@link statusIconVariantHub} for the independently persisted catalog.
 * @param props Native span attributes and Status Icon variant.
 * @returns A styled native status marker.
 */
export function NativeStatusIcon({ variant = 'fray-status-icon-default', className, ...rest }: NativeStatusIconProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(statusIconVariantHub.subscribe, statusIconVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown status icon variant: ${variant}. Using Fray Status Icon Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-status-icon-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  return <span {...rest} className={className ? `fray-native-status-icon ${className}` : 'fray-native-status-icon'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined} />;
}
