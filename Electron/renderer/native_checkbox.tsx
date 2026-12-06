/**
 * Renders a native checkbox with Fray's preference-control appearance.
 * @module
 */
import React from 'react';

/** Native checkbox attributes; the input retains its ordinary form semantics. */
export type NativeCheckboxProps = Omit<React.ComponentPropsWithRef<'input'>, 'type'>;

/**
 * Renders an accessible native checkbox with a larger click target.
 * Preference toggles need native keyboard and label behavior without an MUI wrapper.
 * The input covers its visual indicator like a transparent switch plate.
 * See {@link NativeTextField} for another native preference control.
 * @param props Native checkbox attributes and ref.
 * @returns A styled checkbox.
 */
export function NativeCheckbox({ className, ...props }: NativeCheckboxProps): React.JSX.Element {
  return <span className={className ? `fray-native-checkbox ${className}` : 'fray-native-checkbox'}>
    <input {...props} type="checkbox" />
    <span className="fray-native-checkbox-mark" aria-hidden="true" />
  </span>;
}
