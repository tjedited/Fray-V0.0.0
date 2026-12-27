/**
 * Provides native Fray buttons with editable variants.
 * @module
 */
import React from 'react';
import { buttonVariantHub } from './component_variant_hub';
import { NativeText } from './native_text';
import * as log from './log_functions';

/** Built-in complete button styles available before custom variant registration. */
export type NativeButtonVariant = 'fray-button-small' | 'fray-button-medium' | 'fray-button-large'
  | `fray-button-${'text' | 'contained'}-${'small' | 'medium' | 'large'}`;

/** Native button attributes and the complete Fray style to apply. */
export type NativeButtonProps = React.ComponentPropsWithRef<'button'> & {
  /** Registered built-in or custom variant; defaults to Fray Button Medium. */
  variant?: NativeButtonVariant | (string & {});
};

/**
 * Renders a native button without relying on MUI.
 * Shared variants give application buttons editable styles without an MUI dependency.
 * The variant selects a complete registered style, like choosing a named preset. The button defaults to
 * type="button" so placing it in a form does not submit unexpectedly; callers can explicitly request submission.
 * Plain text labels use Native Text; supplied elements such as icons or explicit Text variants stay intact.
 * See {@link NativeButtonVariant} for the currently available presets.
 * @param props Native button attributes, ref, and Fray variant.
 * @returns A styled HTML button.
 */
export function NativeButton({
  variant = 'fray-button-medium', type = 'button', className, children, ...props
}: NativeButtonProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown button variant: ${variant}. Using Fray Button Medium.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-button-medium';
  const customized = resolved.startsWith('custom-');
  return <button {...props} type={type} className={className ? `fray-native-button ${className}` : 'fray-native-button'}
    data-fray-custom={customized ? '' : undefined} data-fray-variant={resolved}>
    {React.Children.map(children, (child) => typeof child === 'string' || typeof child === 'number'
      ? <NativeText style={{ color: 'inherit' }}>{child}</NativeText> : child)}
  </button>;
}
