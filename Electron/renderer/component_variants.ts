/**
 * Describes shared native component variants and translates their state declarations into CSS.
 * @module
 */
import postcss from 'postcss';
import builtInCss from './Fray Styles/01 Basic Components/fray_native_button.css?raw';
import iconButtonCss from './Fray Styles/01 Basic Components/fray_native_icon_button.css?raw';
import textCss from './Fray Styles/01 Basic Components/fray_native_text.css?raw';
import containerCss from './Fray Styles/01 Basic Components/fray_native_container.css?raw';
import panelCss from './Fray Styles/01 Basic Components/fray_native_panel.css?raw';
import statusIconCss from './Fray Styles/01 Basic Components/fray_native_status_icon.css?raw';
import statusIconMenuCss from './Fray Styles/01 Basic Components/fray_native_status_icon_menu.css?raw';
import processIndicatorCss from './Fray Styles/01 Basic Components/fray_native_process_indicator.css?raw';
import linkCss from './Fray Styles/01 Basic Components/fray_native_link.css?raw';
import textFieldCss from './Fray Styles/01 Basic Components/fray_native_text_field.css?raw';
import colorFieldCss from './Fray Styles/01 Basic Components/fray_native_color_field.css?raw';
import dropdownCss from './Fray Styles/01 Basic Components/fray_native_dropdown.css?raw';
import autocompleteCss from './Fray Styles/01 Basic Components/fray_native_autocomplete.css?raw';
import accordionCss from './Fray Styles/01 Basic Components/fray_native_accordion.css?raw';
import scrollableTextCss from './Fray Styles/01 Basic Components/fray_scrubbing_value.css?raw';
import sliderCss from './Fray Styles/01 Basic Components/fray_native_slider.css?raw';
import angleCss from './Fray Styles/01 Basic Components/fray_native_angle.css?raw';
import segmentedControlCss from './Fray Styles/01 Basic Components/fray_native_segmented_control.css?raw';

/** CSS states in stylesheet order; ordinary CSS specificity and cascade decide overlapping states. */
export const buttonVariantStates = ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const;
/** A state which may hold declarations in a component variant. */
export type ButtonVariantState = typeof buttonVariantStates[number];
/** Complete declarations for every component state. */
export type ButtonVariantStyles = Readonly<Record<ButtonVariantState, string>>;
/** An application-wide, independently editable component variant. */
export interface ButtonVariant {
  /** Stable identifier used by component instances. */
  readonly id: string;
  /** Name shown in the Style Editor. */
  readonly name: string;
  /** Process shown in a Process Indicator preview, when this variant represents one. */
  readonly previewProcess?: number;
  /** CSS declarations for each state. */
  readonly styles: ButtonVariantStyles;
}

/** User-authored declarations layered over a packaged variant. */
export interface BuiltInButtonOverride {
  /** Stable packaged variant identifier. */
  readonly id: string;
  /** Additional declarations for each state. */
  readonly styles: ButtonVariantStyles;
}

const selectors: Record<ButtonVariantState, string> = {
  default: '', enabled: ':enabled', hover: ':hover:not(:disabled)', pressed: ':active', focused: ':focus',
  keyboardFocus: ':focus-visible', disabled: ':disabled',
};
const previewSelectors: Record<ButtonVariantState, string> = {
  default: '', enabled: ':enabled', hover: ':is(:hover, [data-preview-hover]):not(:disabled)',
  pressed: ':is(:active, [data-preview-pressed])', focused: ':is(:focus, [data-preview-focused])',
  keyboardFocus: ':is(:focus-visible, [data-preview-keyboard-focus])', disabled: ':disabled',
};

/**
 * Extracts declarations from one built-in stylesheet rule.
 * Keeping packaged CSS as the source prevents a copy from drifting from its built-in source.
 * The parser reads the matching rule like a recipe card; see {@link builtInButtonVariants}.
 * @param selector Exact packaged selector.
 * @param stylesheet Packaged stylesheet containing the rule.
 * @returns Its declaration text.
 */
function builtInDeclarations(selector: string, stylesheet = builtInCss): string {
  const rule = postcss.parse(stylesheet).nodes.find((node) => node.type === 'rule' && node.selector === selector);
  if (!rule || rule.type !== 'rule') throw new Error(`Missing built-in component rule: ${selector}`);
  return rule.nodes.map((node) => node.toString()).join(';\n');
}

const builtInSelector = '.fray-native-button:where(:not([data-fray-custom]))';
const base = builtInDeclarations(builtInSelector);
const sizes = ['small', 'medium', 'large'] as const;
const appearances = ['outlined', 'text', 'contained'] as const;
const sharedHover = builtInDeclarations(`${builtInSelector}[data-fray-variant]:hover:not(:disabled)`);
const sharedKeyboardFocus = builtInDeclarations(`${builtInSelector}[data-fray-variant]:focus-visible`);
const sharedDisabled = builtInDeclarations(`${builtInSelector}[data-fray-variant]:disabled`);

/**
 * Builds the exact selector for a group of packaged presets.
 * The stylesheet and registry must use the same declarations for buttons and copies.
 * This addresses a shelf of style cards by their IDs; see {@link builtInButtonVariants}.
 * @param ids Built-in variant identifiers in stylesheet order.
 * @returns Exact grouped selector.
 */
function builtInGroup(ids: readonly string[]): string {
  return `${builtInSelector}:is(${ids.map((id) => `[data-fray-variant="${id}"]`).join(', ')})`;
}

/** Immutable packaged variants; user-created variants are stored separately. */
export const builtInButtonVariants: readonly ButtonVariant[] = Object.freeze(appearances.flatMap((appearance) =>
  sizes.map((size) => {
    const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
    const outlinedSelector = builtInGroup(sizes.map((item) => `fray-button-${item}`));
    const appearanceSelector = appearance === 'outlined' ? '' : builtInGroup(sizes.map((item) => `fray-button-${appearance}-${item}`));
    const sizeSelector = appearance === 'outlined' ? `${builtInSelector}[data-fray-variant="${id}"]`
      : builtInGroup([`fray-button-text-${size}`, `fray-button-contained-${size}`]);
    const nameSize = `${size[0].toUpperCase()}${size.slice(1)}`;
    return Object.freeze({
      id,
      name: appearance === 'outlined' ? `Fray Button ${nameSize}`
        : `Fray Button ${appearance === 'text' ? 'Text' : 'Contained'} ${nameSize}`,
      styles: Object.freeze({
        default: [base, appearanceSelector && builtInDeclarations(appearanceSelector), builtInDeclarations(sizeSelector)].filter(Boolean).join(';\n'),
        enabled: '',
        hover: [sharedHover, appearanceSelector && builtInDeclarations(`${appearanceSelector}:hover:not(:disabled)`)].filter(Boolean).join(';\n'),
        pressed: appearance === 'outlined' ? builtInDeclarations(`${outlinedSelector}:is(:active, [aria-pressed="true"]):not(:disabled)`)
          : appearance === 'contained' ? builtInDeclarations(`${appearanceSelector}:active:not(:disabled)`) : '',
        focused: '',
        keyboardFocus: [sharedKeyboardFocus,
          appearance === 'outlined' && builtInDeclarations(`${outlinedSelector}:focus-visible`),
          appearance === 'contained' && builtInDeclarations(`${appearanceSelector}:focus-visible`)].filter(Boolean).join(';\n'),
        disabled: sharedDisabled,
      }),
    });
  })));

const iconButtonSelector = '.fray-native-icon-button:where(:not([data-fray-custom]))';
const iconButtonColoredHover = ['panel', 'notification', 'title-bar']
  .map((kind) => `${iconButtonSelector}[data-fray-variant="fray-icon-button-${kind}"]:hover:not(:disabled)`).join(',\n');
const iconButtonColoredFocus = ['panel', 'notification']
  .map((kind) => `${iconButtonSelector}[data-fray-variant="fray-icon-button-${kind}"]:focus-visible`).join(',\n');

/** Packaged Icon Button variants sourced from the live stylesheet. */
export const builtInIconButtonVariants: readonly ButtonVariant[] = Object.freeze([
  ['default', 'Default'], ['panel', 'Panel'], ['notification', 'Notification'],
  ['prompt', 'Prompt'], ['title-bar', 'Title Bar'],
].map(([kind, name]) => {
  const id = `fray-icon-button-${kind}`;
  return Object.freeze({
    id, name: `Fray Icon Button ${name}`,
    styles: Object.freeze({
      default: [builtInDeclarations(iconButtonSelector, iconButtonCss),
        builtInDeclarations(`${iconButtonSelector}[data-fray-variant="${id}"]`, iconButtonCss)].filter(Boolean).join(';\n'),
      enabled: '',
      hover: [builtInDeclarations(`${iconButtonSelector}[data-fray-variant]:hover:not(:disabled)`, iconButtonCss),
        ['panel', 'notification', 'title-bar'].includes(kind) ? builtInDeclarations(iconButtonColoredHover, iconButtonCss) : ''].filter(Boolean).join(';\n'),
      pressed: '', focused: '',
      keyboardFocus: [builtInDeclarations(`${iconButtonSelector}[data-fray-variant]:focus-visible`, iconButtonCss),
        ['panel', 'notification'].includes(kind) ? builtInDeclarations(iconButtonColoredFocus, iconButtonCss) : ''].filter(Boolean).join(';\n'),
      disabled: builtInDeclarations(`${iconButtonSelector}[data-fray-variant]:disabled`, iconButtonCss),
    }),
  });
}));

/** Packaged Text variants; declarations come from the same stylesheet used before registry loading. */
export const builtInTextVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-text-default', 'Fray Text Default'],
  ['fray-text-panel-title', 'Fray Text Panel Titles'],
  ['fray-text-notification-title', 'Fray Text Notification Title'],
  ['fray-text-notification-description', 'Fray Text Notification Description'],
  ['fray-text-notification-copy-error', 'Fray Text Notification Copy Error'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: builtInDeclarations(`.fray-native-text:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, textCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})));

const severityContainerIds = ['fray-container-info', 'fray-container-success', 'fray-container-warning', 'fray-container-error'] as const;
const severityContainerSelector = `.fray-native-container:where(:not([data-fray-custom])):is(${severityContainerIds.map((id) => `[data-fray-variant="${id}"]`).join(', ')})`;

/** Packaged Container variants, sourced from the same stylesheet used before registry loading. */
export const builtInContainerVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-container-default', 'Fray Container Default'],
  ['fray-container-info', 'Fray Container Info'],
  ['fray-container-success', 'Fray Container Success'],
  ['fray-container-warning', 'Fray Container Warning'],
  ['fray-container-error', 'Fray Container Error'],
  ['fray-container-notification', 'Fray Container Notification'],
  ['fray-container-prompt', 'Fray Container Prompt'],
  ['fray-container-autocomplete-list', 'Fray Container Menu List'],
  ['fray-container-autocomplete-option', 'Fray Container Menu Option'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: [
      ...(severityContainerIds.some((severityId) => severityId === id) ? [builtInDeclarations(severityContainerSelector, containerCss)] : []),
      builtInDeclarations(`.fray-native-container:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, containerCss),
    ].filter(Boolean).join(';\n'),
    hover: builtInDeclarations(severityContainerIds.some((severityId) => severityId === id)
      ? `${severityContainerSelector}:hover:not([aria-disabled="true"])`
      : `.fray-native-container:where(:not([data-fray-custom]))[data-fray-variant="${id}"]${id === 'fray-container-autocomplete-option' ? '[data-active]' : ':hover'}:not([aria-disabled="true"])`, containerCss) +
      (severityContainerIds.some((severityId) => severityId === id) ? `;\n${builtInDeclarations(`.fray-native-container:where(:not([data-fray-custom]))[data-fray-variant="${id}"]:hover:not([aria-disabled="true"])`, containerCss)}` : ''),
    enabled: '',
    pressed: id === 'fray-container-autocomplete-option'
      ? builtInDeclarations(`.fray-native-container:where(:not([data-fray-custom]))[data-fray-variant="${id}"][aria-selected="true"]:not([data-active])`, containerCss) : '',
    focused: '', keyboardFocus: '',
    disabled: id === 'fray-container-autocomplete-option'
      ? builtInDeclarations(`.fray-native-container:where(:not([data-fray-custom]))[data-fray-variant="${id}"][aria-disabled="true"]`, containerCss) : '',
  }),
})));

/** Packaged Panel variant, sourced from the stylesheet used before registry loading. */
export const builtInPanelVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-panel-default', name: 'Fray Panel Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-panel:where(:not([data-fray-custom]))[data-fray-variant="fray-panel-default"]', panelCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})]);

/** Packaged Status Icon appearance, matching the Console status marker. */
export const builtInStatusIconVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-status-icon-default', 'Fray Status Icon Default'],
  ['fray-status-icon-notification', 'Fray Status Icon Notification'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: builtInDeclarations(`.fray-native-status-icon:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, statusIconCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})));

/** Packaged Status Icon Menu appearance for the shared menu frame. */
export const builtInStatusIconMenuVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-status-icon-menu-default', 'Fray Status Icon Menu Default'],
  ['fray-status-icon-menu-notification', 'Fray Status Icon Menu Notification'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: builtInDeclarations(`.fray-native-status-icon-menu:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, statusIconMenuCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})));

/** Process-specific indicator presets in the same order as the Console's bars. */
export const processIndicatorPresets = [
  { process: 2, id: 'fray-process-indicator-engine-plugin', name: 'Fray Process Indicator Engine Plug-in' },
  { process: 1, id: 'fray-process-indicator-engine', name: 'Fray Process Indicator Engine' },
  { process: 3, id: 'fray-process-indicator-main', name: 'Fray Process Indicator Main' },
  { process: 4, id: 'fray-process-indicator-renderer', name: 'Fray Process Indicator Render' },
  { process: 5, id: 'fray-process-indicator-ui-plugin', name: 'Fray Process Indicator UI Plug-in' },
] as const;

/** Packaged Process Indicator appearances for each process. */
export const builtInProcessIndicatorVariants: readonly ButtonVariant[] = Object.freeze(
  processIndicatorPresets.map(({ id, name, process }) => Object.freeze({
    id, name, previewProcess: process,
    styles: Object.freeze({
      default: builtInDeclarations('.fray-native-process-indicator:where(:not([data-fray-custom]))[data-fray-variant]', processIndicatorCss),
      enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
    }),
  })));

/** Packaged Link appearance, matching the existing preference path actions. */
export const builtInLinkVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-link-default', 'Fray Link Default'],
  ['fray-link-notification-description', 'Fray Link Notification Description'],
  ['fray-link-notification-console', 'Fray Link Notification Console'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: builtInDeclarations(`.fray-native-link:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, linkCss),
    hover: id === 'fray-link-notification-description' ? '' :
      builtInDeclarations(`.fray-native-link:where(:not([data-fray-custom]))[data-fray-variant="${id}"]:hover:not([aria-disabled="true"])`, linkCss),
    keyboardFocus: builtInDeclarations(`.fray-native-link:where(:not([data-fray-custom]))[data-fray-variant="${id}"]:focus-visible`, linkCss),
    enabled: '', pressed: '', focused: '', disabled: '',
  }),
})));

/** Packaged Text Field appearances for the application's existing input uses. */
export const builtInTextFieldVariants: readonly ButtonVariant[] = Object.freeze([
  ['fray-text-field-default', 'Fray Text Field Default'],
  ['fray-text-field-scrollable-text', 'Fray Text Field Scrollable Text'],
  ['fray-text-field-css', 'Fray Text Field CSS'],
  ['fray-text-field-labeled', 'Fray Text Field Labeled'],
].map(([id, name]) => Object.freeze({
  id, name,
  styles: Object.freeze({
    default: builtInDeclarations(`.fray-native-text-field:where(:not([data-fray-custom]))[data-fray-variant="${id}"]`, textFieldCss),
    focused: id === 'fray-text-field-default' || id === 'fray-text-field-css' || id === 'fray-text-field-labeled'
      ? builtInDeclarations(`.fray-native-text-field:where(:not([data-fray-custom]))[data-fray-variant="${id}"]:focus`, textFieldCss) : '',
    enabled: '', hover: '', pressed: '', keyboardFocus: '', disabled: '',
  }),
})));

/** Packaged appearance for the responsive color field. */
export const builtInColorFieldVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-color-field-default', name: 'Fray Color Field Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-color-field:where(:not([data-fray-custom]))[data-fray-variant="fray-color-field-default"]', colorFieldCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})]);

/** Packaged Dropdown Menu appearance, including properties used by its portaled list. */
export const builtInDropdownVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-dropdown-default', name: 'Fray Dropdown Menu Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-dropdown:where(:not([data-fray-custom]))[data-fray-variant="fray-dropdown-default"]', dropdownCss),
    disabled: builtInDeclarations('.fray-native-dropdown:where(:not([data-fray-custom]))[data-fray-variant="fray-dropdown-default"]:disabled', dropdownCss),
    enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '',
  }),
})]);

/** Packaged Autocomplete input and suggestion-list appearance. */
export const builtInAutocompleteVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-autocomplete-default', name: 'Fray Autocomplete Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-autocomplete:where(:not([data-fray-custom]))[data-fray-variant="fray-autocomplete-default"]', autocompleteCss),
    disabled: builtInDeclarations('.fray-native-autocomplete:where(:not([data-fray-custom]))[data-fray-variant="fray-autocomplete-default"]:disabled', autocompleteCss),
    focused: builtInDeclarations('.fray-native-autocomplete:where(:not([data-fray-custom]))[data-fray-variant="fray-autocomplete-default"]:focus', autocompleteCss),
    enabled: '', hover: '', pressed: '', keyboardFocus: '',
  }),
})]);

/** Packaged Accordion Group appearance and its heading and content properties. */
export const builtInAccordionVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-accordion-default', name: 'Fray Accordion Group Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-accordion:where(:not([data-fray-custom]))[data-fray-variant="fray-accordion-default"]', accordionCss),
    hover: builtInDeclarations('.fray-native-accordion:where(:not([data-fray-custom]))[data-fray-variant="fray-accordion-default"]:has(> .fray-native-accordion-heading > button:hover:not(:disabled))', accordionCss),
    enabled: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  }),
})]);

/** Packaged Scrollable Text appearance, matching the existing scrubbing value. */
export const builtInScrollableTextVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-scrollable-text-default', name: 'Fray Scrollable Text Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-scrubbing-value:where(:not([data-fray-custom]))[data-fray-variant="fray-scrollable-text-default"]', scrollableTextCss),
    hover: builtInDeclarations('.fray-scrubbing-value:where(:not([data-fray-custom]))[data-fray-variant="fray-scrollable-text-default"]:hover:not(:disabled)', scrollableTextCss),
    keyboardFocus: builtInDeclarations('.fray-scrubbing-value:where(:not([data-fray-custom]))[data-fray-variant="fray-scrollable-text-default"]:focus-visible', scrollableTextCss),
    disabled: builtInDeclarations('.fray-scrubbing-value:where(:not([data-fray-custom]))[data-fray-variant="fray-scrollable-text-default"]:disabled', scrollableTextCss),
    enabled: '', pressed: '', focused: '',
  }),
})]);

/** Packaged Slider appearance, matching the existing dim rail and 9.5px thumb. */
export const builtInSliderVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-slider-default', name: 'Fray Slider Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-slider:where(:not([data-fray-custom]))[data-fray-variant="fray-slider-default"]', sliderCss),
    hover: builtInDeclarations('.fray-native-slider:where(:not([data-fray-custom]))[data-fray-variant="fray-slider-default"]:hover:not(:disabled)', sliderCss),
    keyboardFocus: builtInDeclarations('.fray-native-slider:where(:not([data-fray-custom]))[data-fray-variant="fray-slider-default"]:focus-visible', sliderCss),
    disabled: builtInDeclarations('.fray-native-slider:where(:not([data-fray-custom]))[data-fray-variant="fray-slider-default"]:disabled', sliderCss),
    enabled: '', pressed: '', focused: '',
  }),
})]);

/** Packaged single-selection segmented control appearance. */
export const builtInSegmentedControlVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-segmented-control-default', name: 'Fray Segmented Control Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-segmented-control:where(:not([data-fray-custom]))[data-fray-variant="fray-segmented-control-default"]', segmentedControlCss),
    disabled: builtInDeclarations('.fray-native-segmented-control:where(:not([data-fray-custom]))[data-fray-variant="fray-segmented-control-default"][aria-disabled="true"]', segmentedControlCss),
    hover: '', keyboardFocus: '', enabled: '', pressed: '', focused: '',
  }),
})]);

/** Packaged Angle dial appearance. */
export const builtInAngleVariants: readonly ButtonVariant[] = Object.freeze([Object.freeze({
  id: 'fray-angle-default', name: 'Fray Angle Default',
  styles: Object.freeze({
    default: builtInDeclarations('.fray-native-angle:where(:not([data-fray-custom]))[data-fray-variant="fray-angle-default"]', angleCss),
    hover: builtInDeclarations('.fray-native-angle:where(:not([data-fray-custom]))[data-fray-variant="fray-angle-default"]:hover:not(:disabled)', angleCss),
    keyboardFocus: builtInDeclarations('.fray-native-angle:where(:not([data-fray-custom]))[data-fray-variant="fray-angle-default"]:focus-visible', angleCss),
    disabled: builtInDeclarations('.fray-native-angle:where(:not([data-fray-custom]))[data-fray-variant="fray-angle-default"]:disabled', angleCss),
    enabled: '', pressed: '', focused: '',
  }),
})]);

/**
 * Validates declaration text without allowing extra selectors or rules to escape the variant.
 * Variant CSS must remain scoped even when imported from persisted data.
 * PostCSS checks its structure and the browser validates values, like checking each entry before filing it.
 * See {@link parseButtonVariants} for the surrounding registry validation.
 * @param text State declaration text.
 */
function validateDeclarations(text: string): void {
  const root = postcss.parse(`x { ${text} }`);
  const rule = root.nodes[0];
  if (root.nodes.length !== 1 || !rule || rule.type !== 'rule' || rule.selector !== 'x')
    throw new Error('Variant styles must contain only CSS declarations.');
  for (const node of rule.nodes) {
    if (node.type === 'comment') continue;
    if (node.type !== 'decl' || !CSS.supports(node.prop, node.value))
      throw new Error(`Invalid component variant declaration: ${node.toString()}`);
  }
}

/**
 * Parses and validates a persisted registry without changing any saved data.
 * Validation prevents invalid or unscoped CSS from being applied.
 * It checks the complete catalog before accepting it, like inspecting a shipment as a unit.
 * See {@link buttonVariantCss} for stylesheet generation.
 * @param contents JSON registry.
 * @param builtins Packaged variants for this component.
 * @returns Validated custom variants.
 */
export function parseButtonVariants(contents: string, builtins: readonly ButtonVariant[] = builtInButtonVariants): ButtonVariant[] {
  if (new TextEncoder().encode(contents).length > 1024 * 1024 || contents.includes('\0'))
    throw new Error('Component variant registry must be at most 1 MiB and cannot contain NUL characters.');
  const parsed: unknown = JSON.parse(contents);
  if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 ||
      !('variants' in parsed) || !Array.isArray(parsed.variants))
    throw new Error('Invalid component variant registry.');
  const ids = new Set<string>();
  const names = new Set<string>(builtins.map((variant) => variant.name.toLocaleLowerCase()));
  return parsed.variants.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' ||
        !/^custom-[a-z0-9-]+$/.test(item.id) || ids.has(item.id) ||
        !('name' in item) || typeof item.name !== 'string' || !item.name.trim() ||
        item.name !== item.name.trim() ||
        !('styles' in item) || !item.styles || typeof item.styles !== 'object')
      throw new Error('Invalid or duplicate component variant.');
    if (names.has(item.name.toLocaleLowerCase()))
      throw new Error(`Duplicate component variant name: ${item.name}.`);
    if ('previewProcess' in item && (typeof item.previewProcess !== 'number' ||
        !processIndicatorPresets.some((preset) => preset.process === item.previewProcess)))
      throw new Error(`Invalid preview process for component variant ${item.name}.`);
    const styles = {} as Record<ButtonVariantState, string>;
    if (Object.keys(item.styles).length !== buttonVariantStates.length)
      throw new Error(`Invalid states for component variant ${item.name}.`);
    for (const state of buttonVariantStates) {
      const value: unknown = Reflect.get(item.styles, state);
      if (typeof value !== 'string')
        throw new Error(`Missing ${state} styles for component variant ${item.name}.`);
      validateDeclarations(value);
      styles[state] = value;
    }
    ids.add(item.id);
    names.add(item.name.toLocaleLowerCase());
    return Object.freeze({ id: item.id, name: item.name, styles: Object.freeze(styles),
      ...('previewProcess' in item && typeof item.previewProcess === 'number' ? { previewProcess: item.previewProcess } : {}) });
  });
}

/**
 * Validates optional built-in overrides without changing the existing custom-variant format.
 * Separate overrides let untouched properties inherit future packaged defaults.
 * The parser checks each annotation before layering it over the original card; see {@link builtInButtonVariants}.
 * @param contents JSON registry.
 * @param builtins Packaged variants for this component.
 * @param retiredIds Removed built-in identities whose saved overrides remain valid.
 * @returns Validated built-in overrides.
 */
export function parseBuiltInButtonOverrides(contents: string, builtins: readonly ButtonVariant[] = builtInButtonVariants,
  retiredIds: readonly string[] = []): BuiltInButtonOverride[] {
  const parsed: unknown = JSON.parse(contents);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid component variant registry.');
  if (!('builtins' in parsed)) return [];
  if (!Array.isArray(parsed.builtins)) throw new Error('Invalid built-in component overrides.');
  const ids = new Set<string>();
  return parsed.builtins.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' ||
        (!builtins.some((variant) => variant.id === item.id) && !retiredIds.includes(item.id)) || ids.has(item.id) ||
        !('styles' in item) || !item.styles || typeof item.styles !== 'object' ||
        Object.keys(item.styles).length !== buttonVariantStates.length)
      throw new Error('Invalid or duplicate built-in component override.');
    const styles = {} as Record<ButtonVariantState, string>;
    for (const state of buttonVariantStates) {
      const value: unknown = Reflect.get(item.styles, state);
      if (typeof value !== 'string') throw new Error(`Missing ${state} built-in component override.`);
      validateDeclarations(value);
      styles[state] = value;
    }
    ids.add(item.id);
    return Object.freeze({ id: item.id, styles: Object.freeze(styles) });
  });
}

/**
 * Writes variant rules in a shared state order for real buttons and their previews.
 * Both surfaces need identical declaration order and equivalent selector specificity.
 * This lays out each style card in the same sequence; see {@link buttonVariantCss}.
 * @param variants Validated variants.
 * @param className Target component class.
 * @param stateSelectors Selectors for each state.
 * @returns Stylesheet text.
 */
function variantCss(variants: readonly ButtonVariant[], className: string,
  stateSelectors: Readonly<Record<ButtonVariantState, string>>): string {
  return variants.flatMap((variant) => buttonVariantStates.map((state) =>
    `.${className}[data-fray-variant="${variant.id}"]${stateSelectors[state]} {\n${variant.styles[state]}\n}`)).join('\n');
}

/**
 * Generates scoped CSS for custom button variants.
 * A distinct selector prevents one variant from styling another and leaves state conflicts to CSS.
 * Rules are emitted in state order like consecutive stylesheet entries; see {@link parseButtonVariants}.
 * @param variants Validated custom variants.
 * @returns Stylesheet text.
 */
export function buttonVariantCss(variants: readonly ButtonVariant[]): string {
  return variantCss(variants, 'fray-native-button', {
    ...selectors, pressed: ':is(:active, [aria-pressed="true"]):not(:disabled)',
  });
}

/**
 * Generates preview-only state rules with the same ordering and specificity as custom buttons.
 * The editor must show a chosen state without changing the application's real button selectors.
 * Data attributes combine the selected state with real pseudo-classes, like setting a sample's starting pose.
 * See {@link buttonVariantCss} for the actual button rules.
 * @param variants Validated variants to preview.
 * @returns Scoped preview stylesheet text.
 */
export function buttonVariantPreviewCss(variants: readonly ButtonVariant[]): string {
  return variantCss(variants, 'fray-native-button-preview', {
    ...previewSelectors, pressed: ':is(:active, [aria-pressed="true"], [data-preview-pressed]):not(:disabled)',
  });
}

/**
 * Generates Icon Button styles for live controls or interactive previews.
 * Button state selectors keep previews and live controls in the same cascade.
 * See {@link buttonVariantPreviewCss} for the corresponding Button rules.
 * @param variants Validated Icon Button variants.
 * @param preview Whether to target previews.
 * @returns Scoped stylesheet text.
 */
export function iconButtonVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-icon-button-preview' : 'fray-native-icon-button',
    preview ? previewSelectors : selectors);
}

const nonButtonSelectors: Record<ButtonVariantState, string> = {
  ...selectors, enabled: ':not([aria-disabled="true"])', disabled: '[aria-disabled="true"]',
  hover: ':hover:not([aria-disabled="true"])', pressed: ':active:not([aria-disabled="true"])',
};

/**
 * Generates scoped rules for a non-button component or its editor previews.
 * ARIA state selectors keep interaction behavior consistent for non-button elements.
 * This addresses a different set of style cards; see {@link buttonVariantCss}.
 * @param variants Component variants.
 * @param className Target component or preview class.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
function nonButtonVariantCss(variants: readonly ButtonVariant[], className: string, preview: boolean): string {
  return variantCss(variants, className,
    preview ? { ...previewSelectors, enabled: ':is(:not([aria-disabled="true"]), [data-preview-enabled])',
      hover: ':is(:hover, [data-preview-hover]):not([aria-disabled="true"])',
      pressed: ':is(:active, [data-preview-pressed]):not([aria-disabled="true"])',
      disabled: ':is([aria-disabled="true"], [data-preview-disabled])' } : nonButtonSelectors);
}

/**
 * Generates scoped Text variant rules for real elements or editor previews.
 * Non-button elements share ARIA-based disabled and live interaction handling.
 * This addresses a set of style cards; see {@link nonButtonVariantCss}.
 * @param variants Text variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function textVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-text-preview' : 'fray-native-text', preview);
}

/**
 * Generates scoped Container variant rules for real elements or editor previews.
 * Non-button elements share ARIA-based disabled and live interaction handling.
 * Menu options use Hover for the active item and Pressed for a selected item.
 * The selected and active selectors never overlap; see {@link nonButtonVariantCss}.
 * @param variants Container variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function containerVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  if (preview) return nonButtonVariantCss(variants, 'fray-native-container-preview', true);
  const options = variants.filter((variant) => variant.id === 'fray-container-autocomplete-option');
  const others = variants.filter((variant) => variant.id !== 'fray-container-autocomplete-option');
  return [
    nonButtonVariantCss(others, 'fray-native-container', false),
    variantCss(options, 'fray-native-container', {
      ...nonButtonSelectors, hover: '[data-active]:not([aria-disabled="true"])',
      pressed: '[aria-selected="true"]:not([data-active])',
    }),
  ].join('\n');
}

/**
 * Generates scoped Panel variant rules for panels or editor previews.
 * The shared non-button selectors support ARIA and interactive state styles.
 * This addresses Panel style cards; see {@link nonButtonVariantCss}.
 * @param variants Panel variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function panelVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-panel-preview' : 'fray-native-panel', preview);
}

/**
 * Generates scoped Status Icon rules for markers or editor previews.
 * The shared non-button selectors support ARIA and interactive state styles.
 * This addresses Status Icon style cards; see {@link nonButtonVariantCss}.
 * @param variants Status Icon variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function statusIconVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-status-icon-preview' : 'fray-native-status-icon', preview);
}

/**
 * Generates scoped Status Icon Menu rules for menus or editor previews.
 * The shared non-button selectors support ARIA and interactive state styles.
 * This addresses menu style cards; see {@link nonButtonVariantCss}.
 * @param variants Menu variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function statusIconMenuVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-status-icon-menu-preview' : 'fray-native-status-icon-menu', preview);
}

/**
 * Generates scoped Process Indicator rules for indicators or editor previews.
 * The shared non-button selectors support ARIA and interactive state styles.
 * This addresses indicator style cards; see {@link nonButtonVariantCss}.
 * @param variants Process Indicator variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function processIndicatorVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-process-indicator-preview' : 'fray-native-process-indicator', preview);
}

/**
 * Generates scoped Link variant rules for links or editor previews.
 * ARIA state selectors work for both navigation links and link-styled actions.
 * This addresses Link style cards; see {@link nonButtonVariantCss}.
 * @param variants Link variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function linkVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-link-preview' : 'fray-native-link', preview);
}

/**
 * Generates scoped Text Field rules for inputs or editor previews.
 * Native input states match the button state selectors used by the editor.
 * This addresses Text Field style cards; see {@link buttonVariantCss}.
 * @param variants Text Field variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function textFieldVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-text-field-preview' : 'fray-native-text-field',
    preview ? previewSelectors : selectors);
}

/**
 * Generates scoped styles for color fields and interactive previews.
 * The wrapper identifies the variant and tracks interaction across its controls.
 * Preview attributes simulate states on the wrapper; see {@link textFieldVariantCss}.
 * @param variants Color Field variants.
 * @param preview Whether to include simulated preview states.
 * @returns Scoped stylesheet text.
 */
export function colorFieldVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  const className = preview ? 'fray-native-color-field-preview' : 'fray-native-color-field';
  const states: Record<ButtonVariantState, string> = {
    default: '', enabled: ':not([data-color-disabled])', hover: ':hover:not([data-color-disabled])',
    pressed: ':active:not([data-color-disabled])', focused: ':focus-within:not([data-color-disabled])',
    keyboardFocus: ':has(:focus-visible):not([data-color-disabled])', disabled: '[data-color-disabled]',
  };
  return variants.flatMap((variant) => buttonVariantStates.map((state) => {
    const root = `.${className}[data-fray-variant="${variant.id}"]`;
    const normal = `${root}${states[state]}`;
    const attribute = state === 'hover' ? 'hover' : state === 'pressed' ? 'pressed' :
      state === 'focused' ? 'focused' : state === 'keyboardFocus' ? 'keyboard-focus' : '';
    const simulated = preview && attribute ? `, ${root}[data-preview-${attribute}]:not([data-color-disabled])` : '';
    return `${normal}${simulated} {\n${variant.styles[state]}\n}`;
  })).join('\n');
}

/**
 * Generates scoped trigger rules for Dropdown Menu controls and previews.
 * The native button uses the same states as other interactive controls.
 * Custom properties also style its portaled list; see {@link builtInDropdownVariants}.
 * @param variants Dropdown Menu variants.
 * @param preview Whether to target interactive previews.
 * @returns Scoped stylesheet text.
 */
export function dropdownVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-dropdown-preview' : 'fray-native-dropdown',
    preview ? previewSelectors : selectors);
}

/**
 * Generates scoped Autocomplete styles for inputs and interactive previews.
 * The input owns its appearance; shared Container variants style its portal.
 * This addresses Autocomplete style cards; see {@link builtInAutocompleteVariants}.
 * @param variants Autocomplete variants.
 * @param preview Whether to target interactive previews.
 * @returns Scoped stylesheet text.
 */
export function autocompleteVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-autocomplete-preview' : 'fray-native-autocomplete',
    preview ? previewSelectors : selectors);
}

/**
 * Generates Accordion Group styles for real groups or interactive previews.
 * The group owns the declarations while its heading button supplies interaction states.
 * These selectors address the drawer and its handle together; see {@link builtInAccordionVariants}.
 * @param variants Accordion Group variants.
 * @param preview Whether to include simulated preview states.
 * @returns Scoped stylesheet text.
 */
export function accordionVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  const states: Record<ButtonVariantState, string> = {
    default: '', enabled: ':not([aria-disabled="true"])',
    hover: ':has(> .fray-native-accordion-heading > button:hover:not(:disabled))', pressed: ':has(> .fray-native-accordion-heading > button:active:not(:disabled))',
    focused: ':has(> .fray-native-accordion-heading > button:focus)', keyboardFocus: ':has(> .fray-native-accordion-heading > button:focus-visible)',
    disabled: '[aria-disabled="true"]',
  };
  if (preview) {
    states.hover = ':is(:has(> .fray-native-accordion-heading > button:hover:not(:disabled)), [data-preview-hover]):not([aria-disabled="true"])';
    states.pressed = ':is(:has(> .fray-native-accordion-heading > button:active:not(:disabled)), [data-preview-pressed]):not([aria-disabled="true"])';
    states.focused = ':is(:has(> .fray-native-accordion-heading > button:focus), [data-preview-focused]):not([aria-disabled="true"])';
    states.keyboardFocus = ':is(:has(> .fray-native-accordion-heading > button:focus-visible), [data-preview-keyboard-focus]):not([aria-disabled="true"])';
  }
  return variantCss(variants, preview ? 'fray-native-accordion-preview' : 'fray-native-accordion', states);
}

/**
 * Generates scoped Scrollable Text styles for controls or interactive previews.
 * The display is a native button, so its state selectors match button variants.
 * These rules style the value, not its independently styled input; see {@link textFieldVariantCss}.
 * @param variants Scrollable Text variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function scrollableTextVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-scrollable-text-preview' : 'fray-scrubbing-value',
    preview ? previewSelectors : selectors);
}

/**
 * Generates scoped Slider styles for range inputs or interactive previews.
 * The native input uses the same interaction states as a button.
 * Root custom properties style the rail and thumb; see {@link builtInSliderVariants}.
 * @param variants Slider variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function sliderVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-slider-preview' : 'fray-native-slider',
    preview ? previewSelectors : selectors);
}

/**
 * Generates scoped Angle styles for dials or interactive previews.
 * Button state selectors style the dial while its needle inherits its color.
 * The stylesheet addresses each compass separately; see {@link builtInAngleVariants}.
 * @param variants Angle variants.
 * @param preview Whether to target editor previews.
 * @returns Scoped stylesheet text.
 */
export function angleVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return variantCss(variants, preview ? 'fray-native-angle-preview' : 'fray-native-angle',
    preview ? previewSelectors : selectors);
}

/**
 * Scopes segmented-control variants to their group or interactive preview.
 * Group styles and custom properties keep every segment consistent, like keys on one keyboard.
 * See {@link builtInSegmentedControlVariants} for the packaged appearance.
 * @param variants Validated control variants.
 * @param preview Whether to target Style Editor previews.
 * @returns Scoped stylesheet text.
 */
export function segmentedControlVariantCss(variants: readonly ButtonVariant[], preview = false): string {
  return nonButtonVariantCss(variants, preview ? 'fray-native-segmented-control-preview' : 'fray-native-segmented-control', preview);
}

/**
 * Reads a property's value from one state declaration block, including shorthand expansion.
 * The editor must distinguish an authored value from an absent value without flattening the stylesheet.
 * The browser interprets the declarations like a CSS reference sheet; see {@link updateVariantDeclaration} for edits.
 * @param declarations CSS declarations in one state.
 * @param property CSS property name.
 * @returns The declared value, or an empty string when the block does not specify it.
 */
export function variantDeclarationValue(declarations: string, property: string): string {
  const style = document.createElement('span').style;
  style.cssText = declarations;
  return style.getPropertyValue(property);
}

/**
 * Identifies Container variants using the packaged arrival flash.
 * Copies retain the same animation without relying on a built-in variant ID.
 * This recognizes the animation on the style card; see {@link containerVariantCss}.
 * @param variant Container variant.
 * @returns Whether its default state uses the arrival animation.
 */
export function hasContainerArrivalFlash(variant: ButtonVariant): boolean {
  return variantDeclarationValue(variant.styles.default, 'animation-name').split(',')
    .some((name) => name.trim() === 'fray-container-arrival');
}

/**
 * Edits one property while preserving other declarations, comments, ordering, and importance.
 * An appended override keeps later shorthand declarations from hiding the edit.
 * This adds a note at the end of the state rather than rewriting the whole style card.
 * See {@link variantDeclarationValue} for reading the result.
 * @param declarations CSS declarations in one state.
 * @param property Property being changed.
 * @param value Valid CSS value, or an empty string to remove exact declarations.
 * @param baseDeclarations Packaged declarations beneath an override, if any.
 * @returns Updated declaration text.
 */
export function updateVariantDeclaration(declarations: string, property: string, value: string, baseDeclarations = ''): string {
  if (!CSS.supports(property, 'initial')) throw new Error(`Unknown CSS property: ${property}`);
  if (value && !CSS.supports(property, value)) throw new Error(`Enter a valid ${property} value.`);
  const root = postcss.parse(`x {${declarations}}`);
  const rule = root.nodes[0];
  if (root.nodes.length !== 1 || !rule || rule.type !== 'rule') throw new Error('Invalid state declarations.');
  const sameProperty = (name: string) => property.startsWith('--') ? name === property : name.toLowerCase() === property;
  if (!value) {
    rule.walkDecls((declaration) => { if (sameProperty(declaration.prop)) declaration.remove(); });
  } else {
    const baseRule = postcss.parse(`x {${baseDeclarations}}`).nodes[0];
    if (!baseRule || baseRule.type !== 'rule') throw new Error('Invalid base declarations.');
    const important = [...baseRule.nodes, ...rule.nodes].some((node) => {
      if (node.type !== 'decl' || !node.important) return false;
      if (node.prop.toLowerCase() === 'all') return !property.startsWith('--');
      const style = document.createElement('span').style;
      style.setProperty(node.prop, 'initial', 'important');
      return style.getPropertyValue(property) !== '';
    });
    const last = rule.nodes.at(-1);
    if (last?.type === 'decl' && sameProperty(last.prop) && !!last.important === important) {
      last.value = value;
      last.important = important;
    } else {
      rule.append({ prop: property, value, important });
    }
  }
  const result = rule.toString().slice(3, -1);
  validateDeclarations(result);
  return result;
}
