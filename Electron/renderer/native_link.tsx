/**
 * Renders native links and link-styled actions with editable variants.
 * @module
 */
import React from 'react';
import { linkVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Native anchor or button attributes and a registered Link appearance. */
export type NativeLinkProps = (
  | ({ /** Render an action. */ as: 'button' } & React.ComponentPropsWithRef<'button'>)
  | ({ /** Render a navigation link. */ as?: 'a' } & React.ComponentPropsWithRef<'a'>)
) & {
  /** Registered built-in or custom variant. */
  variant?: 'fray-link-default' | 'fray-link-notification-description' | 'fray-link-notification-console' | (string & {});
};

/**
 * Renders navigation as an anchor or an action as a button with the same editable appearance.
 * Native semantics preserve keyboard behavior while the variant supplies a shared style card.
 * Missing cards fall back and are reported; see {@link linkVariantHub}.
 * @param props Native attributes, element type, and Link variant.
 * @returns A styled native link or action.
 */
export function NativeLink(props: NativeLinkProps): React.JSX.Element {
  const { variant = 'fray-link-default', className } = props;
  const snapshot = React.useSyncExternalStore(linkVariantHub.subscribe, linkVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown link variant: ${variant}. Using Fray Link Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-link-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const attributes = {
    className: className ? `fray-native-link ${className}` : 'fray-native-link',
    'data-fray-custom': customized ? '' : undefined,
    'data-fray-variant': resolved,
  };
  if (props.as === 'button') {
    const { as: _as, variant: _variant, ...rest } = props;
    return <button type="button" {...rest} {...attributes} aria-disabled={props.disabled || props['aria-disabled'] || undefined} />;
  }
  const { as: _as, variant: _variant, ...rest } = props;
  return <a {...rest} {...attributes} />;
}
