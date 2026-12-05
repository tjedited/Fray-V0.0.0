/**
 * Describes editable button settings and parses, validates, and updates their stylesheet values.
 * @module
 */
import postcss, { type Declaration, type Root } from 'postcss';

/** A CSS-backed button setting exposed by the Style Editor. */
export interface ButtonStyleSetting {
  /** CSS custom property storing the setting. */
  name: string;
  /** Display label. */
  title: string;
  /** CSS property used to validate the value. */
  property: string;
  /** Group of settings in the editor. */
  group: string;
}

/** Persistent Style Editor metadata stored alongside the button stylesheet. */
export const buttonMinWidthLinkSetting: ButtonStyleSetting = {
  name: '--fray-style-editor-button-min-width-linked', title: 'Minimum width link',
  property: '--fray-style-editor-button-min-width-linked', group: 'Editor state',
};

/** Button properties exposed by the first Style Editor page. */
export const buttonStyleSettings: readonly ButtonStyleSetting[] = [
  { name: '--fray-button-min-width', title: 'Minimum width', property: 'min-width', group: 'General' },
  ...(['small', 'medium', 'large', 'disabled'] as const).map((column) => ({
    name: `--fray-button-${column}-min-width`, title: `${column} minimum width`,
    property: 'min-width', group: 'Column minimum widths',
  })),
  { name: '--fray-button-border-radius', title: 'Corner radius', property: 'border-radius', group: 'General' },
  { name: '--fray-button-border-width', title: 'Border width', property: 'border-width', group: 'General' },
  { name: '--fray-button-disabled-opacity', title: 'Disabled opacity', property: 'opacity', group: 'General' },
  { name: '--fray-button-border-color', title: 'Outlined border color', property: 'border-color', group: 'Colors' },
  { name: '--fray-button-background', title: 'Outlined background', property: 'background', group: 'Colors' },
  { name: '--fray-button-color', title: 'Text and outlined color', property: 'color', group: 'Colors' },
  { name: '--fray-button-hover-border-color', title: 'Outlined hover border color', property: 'border-color', group: 'Colors' },
  { name: '--fray-button-hover-color', title: 'Text and outlined hover color', property: 'color', group: 'Colors' },
  { name: '--fray-button-text-hover-background', title: 'Text hover background', property: 'background', group: 'Colors' },
  { name: '--fray-button-contained-background', title: 'Contained background', property: 'background', group: 'Colors' },
  { name: '--fray-button-contained-color', title: 'Contained text color', property: 'color', group: 'Colors' },
  { name: '--fray-button-contained-hover-background', title: 'Contained hover background', property: 'background', group: 'Colors' },
  { name: '--fray-button-font-family', title: 'Font family', property: 'font-family', group: 'Typography' },
  { name: '--fray-button-font-weight', title: 'Font weight', property: 'font-weight', group: 'Typography' },
  { name: '--fray-button-line-height', title: 'Line height', property: 'line-height', group: 'Typography' },
  { name: '--fray-button-letter-spacing', title: 'Letter spacing', property: 'letter-spacing', group: 'Typography' },
  { name: '--fray-button-text-transform', title: 'Text transform', property: 'text-transform', group: 'Typography' },
  ...(['small', 'medium', 'large'] as const).map((size) => ({
    name: `--fray-button-${size}-font-size`, title: `${size} font size`, property: 'font-size', group: 'Sizes',
  })),
  ...(['text', 'outlined', 'contained'] as const).flatMap((variant) =>
    (['small', 'medium', 'large'] as const).map((size) => ({
      name: `--fray-button-${variant}-${size}-padding`, title: `${variant} ${size} padding`,
      property: 'padding', group: 'Padding',
    }))),
];

/** Result of checking a stylesheet. */
export type ButtonStyleValidation =
  | { root: Root; error?: never }
  | { root?: never; error: string };

/**
 * Parses CSS without discarding comments or unrelated declarations, and validates exposed values.
 * @param css Complete stylesheet text.
 * @returns Parsed CSS, or a user-visible error.
 */
export function parseButtonStyle(css: string): ButtonStyleValidation {
  if (new TextEncoder().encode(css).length > 1024 * 1024 || css.includes('\0'))
    return { error: 'The stylesheet must be at most 1 MiB and cannot contain NUL characters.' };
  let root: Root;
  try {
    root = postcss.parse(css, { map: false });
  } catch (error) {
    if (error instanceof postcss.CssSyntaxError) return { error: error.message };
    throw error;
  }
  const properties = new Map(buttonStyleSettings.map((setting) => [setting.name, setting.property]));
  let invalid = '';
  root.walkDecls((declaration) => {
    const property = properties.get(declaration.prop);
    if (declaration.prop === buttonMinWidthLinkSetting.name && !['0', '1'].includes(declaration.value.trim()))
      invalid ||= `${declaration.prop} must be 0 or 1.`;
    else if (property && !CSS.supports(property, declaration.value))
      invalid ||= `${declaration.prop}: ${declaration.value} is not valid for ${property}.`;
    else if (!declaration.prop.startsWith('--') && CSS.supports(declaration.prop, 'initial') &&
             !CSS.supports(declaration.prop, declaration.value))
      invalid ||= `${declaration.prop}: ${declaration.value} is not a supported value.`;
  });
  return invalid ? { error: invalid } : { root };
}

/**
 * Finds the winning top-level :root declaration for a button setting.
 * @param root Parsed stylesheet.
 * @param name Custom property name.
 * @returns The declaration, if one exists.
 */
function rootDeclaration(root: Root, name: string): Declaration | undefined {
  let found: Declaration | undefined;
  for (const node of root.nodes) {
    if (node.type !== 'rule' || node.selector.trim() !== ':root') continue;
    for (const declaration of node.nodes) {
      if (declaration.type === 'decl' && declaration.prop === name &&
          (!found?.important || declaration.important)) found = declaration;
    }
  }
  return found;
}

/**
 * Reads a setting from the stylesheet's top-level :root rules.
 * @param root Parsed stylesheet.
 * @param name Custom property name.
 * @returns The value, or an empty string when it is not declared.
 */
export function buttonStyleValue(root: Root, name: string): string {
  return rootDeclaration(root, name)?.value ?? '';
}

/**
 * Updates one top-level :root declaration while preserving the rest of the stylesheet.
 * @param root Parsed stylesheet.
 * @param setting Setting to update.
 * @param value Valid CSS value.
 * @returns Updated stylesheet text.
 */
export function updateButtonStyle(root: Root, setting: ButtonStyleSetting, value: string): string {
  if (!CSS.supports(setting.property, value)) throw new Error(`Invalid ${setting.title.toLowerCase()} value.`);
  const copy = root.clone();
  const declaration = rootDeclaration(copy, setting.name);
  if (declaration) declaration.value = value;
  else {
    let rule = copy.nodes.find((node) => node.type === 'rule' && node.selector.trim() === ':root');
    if (!rule || rule.type !== 'rule') {
      rule = postcss.rule({ selector: ':root' });
      copy.prepend(rule);
    }
    rule.append({ prop: setting.name, value });
  }
  return copy.toString();
}
