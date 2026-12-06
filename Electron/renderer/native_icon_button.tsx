/**
 * Provides native icon buttons with editable Fray variants.
 * @module
 */
import React from 'react';
import { iconButtonVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Native button attributes and the registered icon button style. */
export type NativeIconButtonProps = React.ComponentPropsWithRef<'button'> & {
  /** Registered built-in or custom variant. */
  variant?: string;
};

/**
 * Renders an icon button without an MUI button dependency.
 * Named variants keep the existing contexts independently editable, like separate style cards.
 * See {@link iconButtonVariantHub} for the shared registry.
 * @param props Native button attributes and variant.
 * @returns A styled native button.
 */
export function NativeIconButton({
  variant = 'fray-icon-button-default', type = 'button', className, ...props
}: NativeIconButtonProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(iconButtonVariantHub.subscribe, iconButtonVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown icon button variant: ${variant}. Using Fray Icon Button Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-icon-button-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  return <button {...props} type={type}
    className={className ? `fray-native-icon-button ${className}` : 'fray-native-icon-button'}
    data-fray-custom={customized ? '' : undefined} data-fray-variant={resolved} />;
}
