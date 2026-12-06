/**
 * Renders native Text variants without an MUI typography dependency.
 * @module
 */
import React from 'react';
import { textVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Packaged Text variants available before the saved registry loads. */
export type NativeTextVariant = 'fray-text-default' | 'fray-text-panel-title' | 'fray-text-notification-title' |
  'fray-text-notification-description' | 'fray-text-notification-copy-error';

/** Native element attributes and the complete Text style to apply. */
export type NativeTextProps = (
  | ({ /** Render block text. */ as: 'div' } & React.ComponentPropsWithRef<'div'>)
  | ({ /** Render a semantic timestamp. */ as: 'time' } & React.ComponentPropsWithRef<'time'>)
  | ({ /** Render inline text. */ as?: 'span' } & React.ComponentPropsWithRef<'span'>)
) & {
  /** Registered built-in or custom variant. */
  variant?: NativeTextVariant | (string & {});
};

/**
 * Renders inline, block, or timestamp text using an application-wide native variant.
 * Text can share editable styles without depending on MUI or overwriting its caller's layout.
 * The variant selects a style card, while a missing card falls back and is reported.
 * See {@link textVariantHub} for the independently persisted catalog.
 * @param props Native element attributes, element type, and Text variant.
 * @returns A styled native text element.
 */
export function NativeText(props: NativeTextProps): React.JSX.Element {
  const { variant = 'fray-text-default', className } = props;
  const snapshot = React.useSyncExternalStore(textVariantHub.subscribe, textVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown text variant: ${variant}. Using Fray Text Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-text-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const attributes = {
    className: className ? `fray-native-text ${className}` : 'fray-native-text',
    'data-fray-custom': customized ? '' : undefined,
    'data-fray-variant': resolved,
  };
  if (props.as === 'div') {
    const { as: _as, variant: _variant, ...rest } = props;
    return <div {...rest} {...attributes} />;
  }
  if (props.as === 'time') {
    const { as: _as, variant: _variant, ...rest } = props;
    return <time {...rest} {...attributes} />;
  }
  const { as: _as, variant: _variant, ...rest } = props;
  return <span {...rest} {...attributes} />;
}
