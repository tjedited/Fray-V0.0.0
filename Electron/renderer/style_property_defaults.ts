/**
 * Provides context-independent CSS defaults for the component property editor.
 * @module
 */
import cssProperties from 'mdn-data/css/properties.json';

const properties: Readonly<Record<string, { inherited: boolean; initial: string | string[] }>> = cssProperties;
const defaults = new Map<string, string>();

/**
 * Finds the implicit CSS value without resolving it against a particular element.
 * Inherited properties use inherit; other properties use their specified initial value.
 * Shorthand components are assembled through CSSOM, like composing a shorthand declaration.
 * If metadata cannot express an initial value, unset preserves the CSS default behavior.
 * See {@link NativeComparisonProperties} for how component declarations take precedence.
 * @param property CSS property name.
 * @returns A CSS value representing the property's implicit default.
 */
export function stylePropertyDefault(property: string): string {
  if (property.startsWith('--')) return 'inherit';
  const cached = defaults.get(property);
  if (cached !== undefined) return cached;
  const metadata = properties[property];
  let value = 'unset';
  if (metadata?.inherited) value = 'inherit';
  else if (typeof metadata?.initial === 'string') {
    if (CSS.supports(property, metadata.initial)) value = metadata.initial;
  } else if (metadata && Array.isArray(metadata.initial)) {
    const style = document.createElement('span').style;
    let complete = true;
    for (const component of metadata.initial) {
      const initial = stylePropertyDefault(component);
      if (initial === 'inherit' || initial === 'unset') { complete = false; break; }
      style.setProperty(component, initial);
    }
    if (complete) value = style.getPropertyValue(property) || 'unset';
  }
  defaults.set(property, value);
  return value;
}
