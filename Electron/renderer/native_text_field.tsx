/**
 * Renders native single-line text fields with editable Fray variants.
 * @module
 */
import React from 'react';
import { textFieldVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Packaged styles for search, Scrollable Text, CSS, and labeled fields. */
export type NativeTextFieldVariant = 'fray-text-field-default' | 'fray-text-field-scrollable-text' | 'fray-text-field-css' | 'fray-text-field-labeled';

/** Native input attributes and the registered Text Field appearance. */
export type NativeTextFieldProps = React.ComponentPropsWithRef<'input'> & {
  /** Registered built-in or custom variant. */
  variant?: NativeTextFieldVariant | (string & {});
};

/**
 * Renders a native single-line input using a shared editable appearance.
 * Search and compact editing need different styles without replacing native input behavior.
 * The variant selects a style card; missing cards are reported and fall back.
 * See {@link textFieldVariantHub} for the independently persisted catalog.
 * @param props Native input attributes and Text Field variant.
 * @returns A styled native input.
 */
export function NativeTextField({ variant = 'fray-text-field-default', className, ...props }: NativeTextFieldProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(textFieldVariantHub.subscribe, textFieldVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown text field variant: ${variant}. Using Fray Text Field Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-text-field-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  return <input {...props} className={className ? `fray-native-text-field ${className}` : 'fray-native-text-field'}
    data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined} />;
}

/** Native input attributes and visible label for an outlined field. */
export type NativeLabeledTextFieldProps = NativeTextFieldProps & {
  /** Visible, accessible field label. */
  label: string;
};

/**
 * Renders an outlined native input with an associated floating label.
 * Preference fields need visible labels while retaining native input and form behavior.
 * The label follows focus and content like a caption that moves out of the way.
 * See {@link NativeTextField} for shared variant styling.
 * @param props Native input attributes, visible label, and Text Field variant.
 * @returns A labeled native input.
 */
export function NativeLabeledTextField({
  label, id, variant = 'fray-text-field-labeled', type = 'text', placeholder = ' ', ...props
}: NativeLabeledTextFieldProps): React.JSX.Element {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  return <div className="fray-native-labeled-text-field">
    <NativeTextField {...props} id={inputId} type={type} variant={variant} placeholder={placeholder} />
    <label htmlFor={inputId}>{label}</label>
  </div>;
}
