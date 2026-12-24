/**
 * Renders shared native Container variants without an MUI dependency.
 * @module
 */
import React from 'react';
import { containerVariantHub } from './component_variant_hub';
import { hasContainerArrivalFlash, variantDeclarationValue } from './component_variants';
import * as log from './log_functions';

/** Native element attributes and the complete Container style to apply. */
export type NativeContainerProps = (
  | ({ /** Render a semantic article. */ as: 'article' } & React.ComponentPropsWithRef<'article'>)
  | ({ /** Render a generic block. */ as?: 'div' } & React.ComponentPropsWithRef<'div'>)
) & {
  /** Registered built-in or custom variant. */
  variant?: 'fray-container-default' | 'fray-container-info' | 'fray-container-success' | 'fray-container-warning' |
    'fray-container-error' | 'fray-container-notification' | 'fray-container-prompt' |
    'fray-container-autocomplete-list' | 'fray-container-autocomplete-option' | (string & {});
};

/**
 * Renders a block or article using an application-wide Container variant.
 * Shared surfaces need editable styles without changing their caller's layout or semantics.
 * A variant selects a style card; missing cards fall back and are reported.
 * See {@link containerVariantHub} for the independently persisted catalog.
 * @param props Native element attributes, element type, and Container variant.
 * @returns A styled native container.
 */
export function NativeContainer(props: NativeContainerProps): React.JSX.Element {
  const { variant = 'fray-container-default', className } = props;
  const snapshot = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown container variant: ${variant}. Using Fray Container Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-container-default';
  const customized = resolved.startsWith('custom-');
  const arrival = found && hasContainerArrivalFlash(found);
  const attributes = {
    className: className ? `fray-native-container ${className}` : 'fray-native-container',
    'data-fray-custom': customized ? '' : undefined,
    'data-fray-variant': resolved,
    'data-fray-arrival': arrival ? '' : undefined,
    'data-fray-monochrome': arrival && (resolved === 'fray-container-default' ||
      !variantDeclarationValue(found.styles.default, 'color')) ? '' : undefined,
  };
  if (props.as === 'article') {
    const { as: _as, variant: _variant, ...rest } = props;
    return <article {...rest} {...attributes} />;
  }
  const { as: _as, variant: _variant, ...rest } = props;
  return <div {...rest} {...attributes} />;
}
