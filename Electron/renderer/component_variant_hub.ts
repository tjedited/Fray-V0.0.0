/**
 * Manages shared native component variants and independently exchanges registry operations with the Engine.
 * @module
 */
import {
  buttonVariantCss, iconButtonVariantCss, buttonVariantStates, builtInButtonVariants, builtInIconButtonVariants, builtInTextVariants, builtInContainerVariants, builtInPanelVariants, builtInStatusIconVariants, builtInStatusIconMenuVariants, builtInProcessIndicatorVariants, builtInLinkVariants, builtInTextFieldVariants, builtInColorFieldVariants, builtInDropdownVariants, builtInAutocompleteVariants, builtInAccordionVariants, builtInScrollableTextVariants, builtInSliderVariants, builtInAngleVariants,
  containerVariantCss, panelVariantCss, statusIconVariantCss, statusIconMenuVariantCss, processIndicatorVariantCss, linkVariantCss, textFieldVariantCss, colorFieldVariantCss, dropdownVariantCss, autocompleteVariantCss, accordionVariantCss, scrollableTextVariantCss, sliderVariantCss, angleVariantCss, parseBuiltInButtonOverrides, parseButtonVariants, textVariantCss, updateVariantDeclaration, variantDeclarationValue,
  type BuiltInButtonOverride, type ButtonVariant, type ButtonVariantState, type ButtonVariantStyles,
} from './component_variants';
import * as log from './log_functions';
import { builtInSegmentedControlVariants, segmentedControlVariantCss } from './component_variants';
import { styleWorkbenchHub } from './style_workbench_hub';
import { nativeMenuPreviewToken, registerNativeMenuCommit } from './native_menu_edit';
import { defaultWindowSettingsSet, defaultWindowSizes, parseWindowSettings, parseWindowSettingsSet, windowSettingsFromRegistry,
  type WindowSettings, type WindowSettingsSet, type WindowVariant } from '../shared/window_settings';

/** Registry state exposed to native components and the Style Editor. */
export interface ComponentVariantSnapshot {
  /** Built-in and saved custom variants. */
  readonly variants: readonly ButtonVariant[];
  /** User-authored built-in state declarations, separate from packaged defaults. */
  readonly builtInOverrides: readonly BuiltInButtonOverride[];
  /** Whether the Engine supplied the registry. */
  readonly ready: boolean;
  /** Load, validation, or save failure, if any. */
  readonly error: string;
}

/** Independent Engine operation for the component variant registry. */
export interface ComponentVariantOperation {
  /** Complete registry to load or save. */
  contents: string;
  /** Whether this operation saves the registry. */
  save: boolean;
  /** Local edit generation echoed by the Engine. */
  edit: number;
  /** Previous serialized registry for guarded saves. */
  before: string;
  /** Database generation for saves; zero for loads. */
  epoch: number;
}

/** Component catalogs stored together in the native variant registry. */
export type ComponentKind = 'button' | 'icon-button' | 'text' | 'container' | 'panel' | 'status-icon' | 'status-icon-menu' | 'process-indicator' | 'link' | 'text-field' | 'color-field' | 'dropdown' | 'autocomplete' | 'accordion' | 'scrollable-text' | 'slider' | 'angle' | 'segmented-control';
interface Catalog {
  variants: readonly ButtonVariant[];
  overrides: readonly BuiltInButtonOverride[];
}

const initialContents = JSON.stringify({ version: 1, variants: [] });
const packaged: Record<ComponentKind, readonly ButtonVariant[]> = {
  button: builtInButtonVariants, 'icon-button': builtInIconButtonVariants, text: builtInTextVariants, container: builtInContainerVariants, panel: builtInPanelVariants,
  'status-icon': builtInStatusIconVariants,
  'status-icon-menu': builtInStatusIconMenuVariants,
  'process-indicator': builtInProcessIndicatorVariants,
  link: builtInLinkVariants,
  'text-field': builtInTextFieldVariants,
  'color-field': builtInColorFieldVariants,
  dropdown: builtInDropdownVariants,
  autocomplete: builtInAutocompleteVariants,
  accordion: builtInAccordionVariants,
  'scrollable-text': builtInScrollableTextVariants,
  slider: builtInSliderVariants,
  angle: builtInAngleVariants,
  'segmented-control': builtInSegmentedControlVariants,
};

/** Validates a native component identity against the shared packaged catalogs. @param value Untrusted component name. @returns Whether the name identifies a native catalog. */
export function isComponentKind(value: string): value is ComponentKind {
  return Object.hasOwn(packaged, value);
}
const listeners = new Set<() => void>();
let snapshots: Record<ComponentKind, ComponentVariantSnapshot> = {
  button: { variants: builtInButtonVariants, builtInOverrides: [], ready: false, error: '' },
  'icon-button': { variants: builtInIconButtonVariants, builtInOverrides: [], ready: false, error: '' },
  text: { variants: builtInTextVariants, builtInOverrides: [], ready: false, error: '' },
  container: { variants: builtInContainerVariants, builtInOverrides: [], ready: false, error: '' },
  panel: { variants: builtInPanelVariants, builtInOverrides: [], ready: false, error: '' },
  'status-icon': { variants: builtInStatusIconVariants, builtInOverrides: [], ready: false, error: '' },
  'status-icon-menu': { variants: builtInStatusIconMenuVariants, builtInOverrides: [], ready: false, error: '' },
  'process-indicator': { variants: builtInProcessIndicatorVariants, builtInOverrides: [], ready: false, error: '' },
  link: { variants: builtInLinkVariants, builtInOverrides: [], ready: false, error: '' },
  'text-field': { variants: builtInTextFieldVariants, builtInOverrides: [], ready: false, error: '' },
  'color-field': { variants: builtInColorFieldVariants, builtInOverrides: [], ready: false, error: '' },
  dropdown: { variants: builtInDropdownVariants, builtInOverrides: [], ready: false, error: '' },
  autocomplete: { variants: builtInAutocompleteVariants, builtInOverrides: [], ready: false, error: '' },
  accordion: { variants: builtInAccordionVariants, builtInOverrides: [], ready: false, error: '' },
  'scrollable-text': { variants: builtInScrollableTextVariants, builtInOverrides: [], ready: false, error: '' },
  slider: { variants: builtInSliderVariants, builtInOverrides: [], ready: false, error: '' },
  angle: { variants: builtInAngleVariants, builtInOverrides: [], ready: false, error: '' },
  'segmented-control': { variants: builtInSegmentedControlVariants, builtInOverrides: [], ready: false, error: '' },
};
let sender: ((operation: ComponentVariantOperation) => void) | null = null;
let buttonStyle: HTMLStyleElement | null = null;
let iconButtonStyle: HTMLStyleElement | null = null;
let textStyle: HTMLStyleElement | null = null;
let containerStyle: HTMLStyleElement | null = null;
let panelStyle: HTMLStyleElement | null = null;
let statusIconStyle: HTMLStyleElement | null = null;
let statusIconMenuStyle: HTMLStyleElement | null = null;
let processIndicatorStyle: HTMLStyleElement | null = null;
let linkStyle: HTMLStyleElement | null = null;
let textFieldStyle: HTMLStyleElement | null = null;
let colorFieldStyle: HTMLStyleElement | null = null;
let dropdownStyle: HTMLStyleElement | null = null;
let autocompleteStyle: HTMLStyleElement | null = null;
let accordionStyle: HTMLStyleElement | null = null;
let scrollableTextStyle: HTMLStyleElement | null = null;
let sliderStyle: HTMLStyleElement | null = null;
let angleStyle: HTMLStyleElement | null = null;
let segmentedControlStyle: HTMLStyleElement | null = null;
let edit = 0;
let dirty = false;
let contents = initialContents;
let windowSettings: Readonly<WindowSettingsSet> = defaultWindowSettingsSet;
let currentWindowSizes: Record<WindowVariant, { width: number; height: number }> | null = null;
let epoch = 0;
let expectedEpoch = 0;
let propertyGesture: { token: symbol; before: string; epoch: number;
  workbench?: { columns: string; beforeColumns: string } } | null = null;

/**
 * Preserves old Container variable overrides without rewriting saved user data.
 * The old variables supplied severity colors and arrival animation values.
 * Compatibility declarations translate those notes onto the matching styles; see {@link apply}.
 * @param override Saved Container override.
 * @returns Compatibility styles, or undefined when no legacy values need them.
 */
function legacyContainerOverride(override: BuiltInButtonOverride): ButtonVariant | undefined {
  const base = builtInContainerVariants.find((variant) => variant.id === override.id);
  if (!base || !['fray-container-default', 'fray-container-info', 'fray-container-success', 'fray-container-warning', 'fray-container-error'].includes(base.id))
    return undefined;
  const severity = base.id !== 'fray-container-default';
  const hasColor = severity && buttonVariantStates.some((state) => variantDeclarationValue(override.styles[state], '--fray-container-severity-color'));
  const hasBorder = severity && buttonVariantStates.some((state) => variantDeclarationValue(override.styles[state], '--fray-container-severity-border'));
  const hasAnimation = buttonVariantStates.some((state) => /--command-(?:fill|opacity)\b/.test(override.styles[state]));
  if (!hasColor && !hasBorder && !hasAnimation) return undefined;
  const color = variantDeclarationValue(base.styles.default, 'color');
  const border = variantDeclarationValue(base.styles.hover, 'border-color');
  return { id: base.id, name: base.name, styles: {
    default: [
      hasColor ? `color: var(--fray-container-severity-color, ${color})` : '',
      hasAnimation ? `background: color-mix(in srgb, color-mix(in srgb, ${severity ? 'currentColor' : '#fff'} 55%, #111) var(--command-fill), transparent); animation: console-command-flash 3s ease-out; filter: opacity(var(--command-opacity))` : '',
    ].filter(Boolean).join(';\n'),
    hover: hasBorder ? `border-color: var(--fray-container-severity-border, ${border})` : '',
    enabled: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
  } };
}

/**
 * Publishes component catalogs together so a save cannot lose another component's changes.
 * Each built-in is assembled from current packaged defaults and only its saved overrides.
 * Built-in overrides are emitted separately so unchanged packaged declarations cannot override
 * instance-specific layout; custom variants still receive their complete styles.
 * This updates the shelves from one filing operation; see {@link save}.
 * @param catalogs Validated custom variants and overrides by component.
 * @param error Storage error, if any.
 */
function apply(catalogs: Record<ComponentKind, Catalog>, error = ''): void {
  if (!buttonStyle || !iconButtonStyle || !textStyle || !containerStyle || !panelStyle || !statusIconStyle || !statusIconMenuStyle || !processIndicatorStyle || !linkStyle || !textFieldStyle || !colorFieldStyle || !dropdownStyle || !autocompleteStyle || !accordionStyle || !scrollableTextStyle || !sliderStyle || !angleStyle || !segmentedControlStyle) throw new Error('Component variant registry is not initialized.');
  const storedWindowSettings = windowSettingsFromRegistry(contents);
  currentWindowSizes ??= {
    main: { width: storedWindowSettings.main.width ?? defaultWindowSizes.main.width,
      height: storedWindowSettings.main.height ?? defaultWindowSizes.main.height },
    loading: { width: storedWindowSettings.loading.width ?? defaultWindowSizes.loading.width,
      height: storedWindowSettings.loading.height ?? defaultWindowSizes.loading.height },
  };
  const nextWindowSettings = {
    main: { ...storedWindowSettings.main, ...currentWindowSizes.main },
    loading: { ...storedWindowSettings.loading, ...currentWindowSizes.loading },
  };
  if (JSON.stringify(nextWindowSettings) !== JSON.stringify(windowSettings))
    windowSettings = Object.freeze({ main: Object.freeze(nextWindowSettings.main), loading: Object.freeze(nextWindowSettings.loading) });
  const next = {} as Record<ComponentKind, ComponentVariantSnapshot>;
  for (const kind of ['button', 'icon-button', 'text', 'container', 'panel', 'status-icon', 'status-icon-menu', 'process-indicator', 'link', 'text-field', 'color-field', 'dropdown', 'autocomplete', 'accordion', 'scrollable-text', 'slider', 'angle', 'segmented-control'] as const) {
    const { variants, overrides } = catalogs[kind];
    const compatibility = kind === 'container'
      ? overrides.flatMap((override) => { const legacy = legacyContainerOverride(override); return legacy ? [legacy] : []; })
      : [];
    const builtins = packaged[kind].map((variant) => {
      const override = overrides.find((item) => item.id === variant.id);
      if (!override) return variant;
      const legacy = compatibility.find((item) => item.id === variant.id);
      const styles = { ...variant.styles };
      for (const state of buttonVariantStates)
        styles[state] = [variant.styles[state], legacy?.styles[state], override.styles[state]].filter(Boolean).join(';\n');
      return Object.freeze({ ...variant, styles: Object.freeze(styles) });
    });
    const styled = [...variants, ...compatibility, ...overrides.map(({ id, styles }) => ({ id, name: id, styles }))];
    if (kind === 'button') buttonStyle.textContent = buttonVariantCss(styled);
    else if (kind === 'icon-button') iconButtonStyle.textContent = iconButtonVariantCss(styled);
    else if (kind === 'text') textStyle.textContent = textVariantCss(styled);
    else if (kind === 'container') containerStyle.textContent = containerVariantCss(styled);
    else if (kind === 'panel') panelStyle.textContent = panelVariantCss(styled);
    else if (kind === 'status-icon') statusIconStyle.textContent = statusIconVariantCss(styled);
    else if (kind === 'status-icon-menu') statusIconMenuStyle.textContent = statusIconMenuVariantCss(styled);
    else if (kind === 'process-indicator') processIndicatorStyle.textContent = processIndicatorVariantCss(styled);
    else if (kind === 'link') linkStyle.textContent = linkVariantCss(styled);
    else if (kind === 'text-field') textFieldStyle.textContent = textFieldVariantCss(styled);
    else if (kind === 'color-field') colorFieldStyle.textContent = colorFieldVariantCss(styled);
    else if (kind === 'dropdown') dropdownStyle.textContent = dropdownVariantCss(styled);
    else if (kind === 'autocomplete') autocompleteStyle.textContent = autocompleteVariantCss(styled);
    else if (kind === 'accordion') accordionStyle.textContent = accordionVariantCss(styled);
    else if (kind === 'scrollable-text') scrollableTextStyle.textContent = scrollableTextVariantCss(styled);
    else if (kind === 'slider') sliderStyle.textContent = sliderVariantCss(styled);
    else if (kind === 'angle') angleStyle.textContent = angleVariantCss(styled);
    else segmentedControlStyle.textContent = segmentedControlVariantCss(styled);
    next[kind] = {
      variants: Object.freeze([...builtins, ...variants]),
      builtInOverrides: Object.freeze([...overrides]), ready: true, error,
    };
  }
  snapshots = next;
  for (const listener of [...listeners]) listener();
}

/**
 * Reports an operation error without discarding any component's current catalog.
 * The editors share a file, so each needs to show failures from that file.
 * This marks the shared filing cabinet rather than altering its contents; see {@link apply}.
 * @param error Visible error message.
 * @param ready Whether the catalogs are usable.
 */
function publishError(error: string, ready = true): void {
  snapshots = {
    button: { ...snapshots.button, ready, error },
    'icon-button': { ...snapshots['icon-button'], ready, error },
    text: { ...snapshots.text, ready, error },
    container: { ...snapshots.container, ready, error },
    panel: { ...snapshots.panel, ready, error },
    'status-icon': { ...snapshots['status-icon'], ready, error },
    'status-icon-menu': { ...snapshots['status-icon-menu'], ready, error },
    'process-indicator': { ...snapshots['process-indicator'], ready, error },
    link: { ...snapshots.link, ready, error },
    'text-field': { ...snapshots['text-field'], ready, error },
    'color-field': { ...snapshots['color-field'], ready, error },
    dropdown: { ...snapshots.dropdown, ready, error },
    autocomplete: { ...snapshots.autocomplete, ready, error },
    accordion: { ...snapshots.accordion, ready, error },
    'scrollable-text': { ...snapshots['scrollable-text'], ready, error },
    slider: { ...snapshots.slider, ready, error },
    angle: { ...snapshots.angle, ready, error },
    'segmented-control': { ...snapshots['segmented-control'], ready, error },
  };
  for (const listener of [...listeners]) listener();
}

/**
 * Requests the authoritative registry without discarding local edits.
 * A failed operation may have committed before its response or file replacement failed.
 * This asks for a fresh receipt, like checking the cabinet after an interrupted filing.
 * See {@link createVariantHub}.
 */
function requestLoad(): void {
  if (!sender) {
    publishError('Component variant messaging is unavailable. Your changes have not been discarded.');
    return;
  }
  try {
    sender({ contents: initialContents, save: false, edit, before: '', epoch: 0 });
  } catch (error) {
    const message = `Could not request component variants: ${error instanceof Error ? error.message : String(error)}`;
    publishError(message, snapshots.button.ready);
    log.electronError(message);
  }
}

/**
 * Parses component catalogs, accepting older files that omit newer components.
 * Malformed sections must not be silently lost by the next save.
 * This checks each shelf before opening the cabinet; see {@link save}.
 * @param value Persisted registry JSON.
 * @returns Validated catalogs.
 */
function parseCatalogs(value: string): Record<ComponentKind, Catalog> {
  windowSettingsFromRegistry(value);
  const button = {
    variants: parseButtonVariants(value),
    overrides: parseBuiltInButtonOverrides(value),
  };
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid component variant registry.');
  const iconButtonContents = 'iconButton' in parsed ? JSON.stringify(parsed.iconButton) : initialContents;
  if (typeof iconButtonContents !== 'string') throw new Error('Invalid Icon Button variant registry.');
  const iconButton = {
    variants: parseButtonVariants(iconButtonContents, builtInIconButtonVariants),
    overrides: parseBuiltInButtonOverrides(iconButtonContents, builtInIconButtonVariants),
  };
  const textContents = 'text' in parsed ? JSON.stringify(parsed.text) : initialContents;
  if (typeof textContents !== 'string') throw new Error('Invalid Text variant registry.');
  const text = {
    variants: parseButtonVariants(textContents, builtInTextVariants),
    overrides: parseBuiltInButtonOverrides(textContents, builtInTextVariants),
  };
  const containerContents = 'container' in parsed ? JSON.stringify(parsed.container) : initialContents;
  if (typeof containerContents !== 'string') throw new Error('Invalid Container variant registry.');
  const container = {
    variants: parseButtonVariants(containerContents, builtInContainerVariants),
    overrides: parseBuiltInButtonOverrides(containerContents, builtInContainerVariants, ['fray-container-style-editor-header']),
  };
  const panelContents = 'panel' in parsed ? JSON.stringify(parsed.panel) : initialContents;
  if (typeof panelContents !== 'string') throw new Error('Invalid Panel variant registry.');
  const panel = {
    variants: parseButtonVariants(panelContents, builtInPanelVariants),
    overrides: parseBuiltInButtonOverrides(panelContents, builtInPanelVariants),
  };
  const statusIconContents = 'statusIcon' in parsed ? JSON.stringify(parsed.statusIcon) : initialContents;
  if (typeof statusIconContents !== 'string') throw new Error('Invalid Status Icon variant registry.');
  const statusIcon = {
    variants: parseButtonVariants(statusIconContents, builtInStatusIconVariants),
    overrides: parseBuiltInButtonOverrides(statusIconContents, builtInStatusIconVariants),
  };
  const statusIconMenuContents = 'statusIconMenu' in parsed ? JSON.stringify(parsed.statusIconMenu) : initialContents;
  if (typeof statusIconMenuContents !== 'string') throw new Error('Invalid Status Icon Menu variant registry.');
  const statusIconMenu = {
    variants: parseButtonVariants(statusIconMenuContents, builtInStatusIconMenuVariants),
    overrides: parseBuiltInButtonOverrides(statusIconMenuContents, builtInStatusIconMenuVariants),
  };
  const processIndicatorContents = 'processIndicator' in parsed ? JSON.stringify(parsed.processIndicator) : initialContents;
  if (typeof processIndicatorContents !== 'string') throw new Error('Invalid Process Indicator variant registry.');
  const processIndicator = {
    variants: parseButtonVariants(processIndicatorContents, builtInProcessIndicatorVariants),
    overrides: parseBuiltInButtonOverrides(processIndicatorContents, builtInProcessIndicatorVariants),
  };
  const linkContents = 'link' in parsed ? JSON.stringify(parsed.link) : initialContents;
  if (typeof linkContents !== 'string') throw new Error('Invalid Link variant registry.');
  const link = {
    variants: parseButtonVariants(linkContents, builtInLinkVariants),
    overrides: parseBuiltInButtonOverrides(linkContents, builtInLinkVariants),
  };
  const textFieldContents = 'textField' in parsed ? JSON.stringify(parsed.textField) : initialContents;
  if (typeof textFieldContents !== 'string') throw new Error('Invalid Text Field variant registry.');
  const textField = {
    variants: parseButtonVariants(textFieldContents, builtInTextFieldVariants),
    overrides: parseBuiltInButtonOverrides(textFieldContents, builtInTextFieldVariants),
  };
  const colorFieldContents = 'colorField' in parsed ? JSON.stringify(parsed.colorField) : initialContents;
  if (typeof colorFieldContents !== 'string') throw new Error('Invalid Color Field variant registry.');
  const colorField = {
    variants: parseButtonVariants(colorFieldContents, builtInColorFieldVariants),
    overrides: parseBuiltInButtonOverrides(colorFieldContents, builtInColorFieldVariants),
  };
  const dropdownContents = 'dropdown' in parsed ? JSON.stringify(parsed.dropdown) : initialContents;
  if (typeof dropdownContents !== 'string') throw new Error('Invalid Dropdown Menu variant registry.');
  const dropdown = {
    variants: parseButtonVariants(dropdownContents, builtInDropdownVariants),
    overrides: parseBuiltInButtonOverrides(dropdownContents, builtInDropdownVariants),
  };
  const autocompleteContents = 'autocomplete' in parsed ? JSON.stringify(parsed.autocomplete) : initialContents;
  if (typeof autocompleteContents !== 'string') throw new Error('Invalid Autocomplete variant registry.');
  const autocomplete = {
    variants: parseButtonVariants(autocompleteContents, builtInAutocompleteVariants),
    overrides: parseBuiltInButtonOverrides(autocompleteContents, builtInAutocompleteVariants),
  };
  const accordionContents = 'accordion' in parsed ? JSON.stringify(parsed.accordion) : initialContents;
  if (typeof accordionContents !== 'string') throw new Error('Invalid Accordion Group variant registry.');
  const accordion = {
    variants: parseButtonVariants(accordionContents, builtInAccordionVariants),
    overrides: parseBuiltInButtonOverrides(accordionContents, builtInAccordionVariants),
  };
  const scrollableTextContents = 'scrollableText' in parsed ? JSON.stringify(parsed.scrollableText) : initialContents;
  if (typeof scrollableTextContents !== 'string') throw new Error('Invalid Scrollable Text variant registry.');
  const scrollableText = {
    variants: parseButtonVariants(scrollableTextContents, builtInScrollableTextVariants),
    overrides: parseBuiltInButtonOverrides(scrollableTextContents, builtInScrollableTextVariants),
  };
  const sliderContents = 'slider' in parsed ? JSON.stringify(parsed.slider) : initialContents;
  if (typeof sliderContents !== 'string') throw new Error('Invalid Slider variant registry.');
  const slider = {
    variants: parseButtonVariants(sliderContents, builtInSliderVariants),
    overrides: parseBuiltInButtonOverrides(sliderContents, builtInSliderVariants),
  };
  const angleContents = 'angle' in parsed ? JSON.stringify(parsed.angle) : initialContents;
  if (typeof angleContents !== 'string') throw new Error('Invalid Angle variant registry.');
  const angle = {
    variants: parseButtonVariants(angleContents, builtInAngleVariants),
    overrides: parseBuiltInButtonOverrides(angleContents, builtInAngleVariants),
  };
  const segmentedControlContents = 'segmentedControl' in parsed ? JSON.stringify(parsed.segmentedControl) : initialContents;
  if (typeof segmentedControlContents !== 'string') throw new Error('Invalid Segmented Control variant registry.');
  const segmentedControl = {
    variants: parseButtonVariants(segmentedControlContents, builtInSegmentedControlVariants),
    overrides: parseBuiltInButtonOverrides(segmentedControlContents, builtInSegmentedControlVariants),
  };
  return { button, 'icon-button': iconButton, text, container, panel, 'status-icon': statusIcon, 'status-icon-menu': statusIconMenu, 'process-indicator': processIndicator, link, 'text-field': textField, 'color-field': colorField, dropdown, autocomplete, accordion, 'scrollable-text': scrollableText, slider, angle, 'segmented-control': segmentedControl };
}

/**
 * Saves all catalogs in one independently sent operation.
 * Combining them prevents edits to one component from overwriting the other.
 * Structural edits can include their slot-layout document in the same guarded operation.
 * One revision labels the shared cabinet; see {@link parseCatalogs}.
 * Menu preview tickets reuse the property-gesture path; see {@link nativeMenuPreviewToken}.
 * @param kind Component being changed.
 * @param catalog Proposed custom variants and overrides.
 * @param additional Other component catalogs changed in the same revision.
 * @param gesture Optional property gesture whose intermediate values remain local.
 * @param nextWindowSettings Native settings for both window variations.
 * @param workbench Optional slot-layout document saved with this registry revision.
 */
function save(kind: ComponentKind, catalog: Catalog, additional: Partial<Record<ComponentKind, Catalog>> = {}, gesture?: symbol,
  nextWindowSettings: Readonly<WindowSettingsSet> = windowSettings, workbench?: { columns: string; drafts: string }): void {
  const menuTicket = nativeMenuPreviewToken();
  gesture ??= menuTicket;
  if (menuTicket && gesture === menuTicket)
    registerNativeMenuCommit(menuTicket, listeners, () => finishComponentPropertyGesture(menuTicket));
  if (workbench && (!epoch || styleWorkbenchHub.current().epoch !== epoch || styleWorkbenchHub.current().error))
    throw new Error('Styles and workbench must be synchronized before a coordinated edit.');
  if (propertyGesture && propertyGesture.token !== gesture) finishComponentPropertyGesture(propertyGesture.token);
  /**
   * Selects the proposed catalog or the latest unchanged component catalog.
   * @param component Component whose catalog is needed.
   * @returns Custom variants and built-in overrides.
   */
  const current = (component: ComponentKind): Catalog => component === kind ? catalog : additional[component] ?? {
    variants: snapshots[component].variants.filter((variant) => variant.id.startsWith('custom-')),
    overrides: snapshots[component].builtInOverrides,
  };
  const button = current('button');
  const iconButton = current('icon-button');
  const text = current('text');
  const container = current('container');
  const panel = current('panel');
  const statusIcon = current('status-icon');
  const statusIconMenu = current('status-icon-menu');
  const processIndicator = current('process-indicator');
  const link = current('link');
  const textField = current('text-field');
  const colorField = current('color-field');
  const dropdown = current('dropdown');
  const autocomplete = current('autocomplete');
  const accordion = current('accordion');
  const scrollableText = current('scrollable-text');
  const slider = current('slider');
  const angle = current('angle');
  const segmentedControl = current('segmented-control');
  const savedWindows = windowSettingsFromRegistry(contents);
  /**
   * Retains dimensions already in the historical document rather than recording current sizes.
   * The unchanged fields act as placeholders; see {@link apply} for the current independent dimensions.
   * @param variant Window whose style is being recorded.
   * @returns Style settings with their existing history dimensions.
   */
  const historyWindow = (variant: WindowVariant): WindowSettings => {
    const { width: _width, height: _height, ...style } = nextWindowSettings[variant];
    const saved = savedWindows[variant];
    return { ...style, ...(saved.width === undefined ? {} : { width: saved.width }),
      ...(saved.height === undefined ? {} : { height: saved.height }) };
  };
  const next = JSON.stringify({
    version: 1, variants: button.variants, builtins: button.overrides,
    iconButton: { version: 1, variants: iconButton.variants, builtins: iconButton.overrides },
    text: { version: 1, variants: text.variants, builtins: text.overrides },
    container: { version: 1, variants: container.variants, builtins: container.overrides },
    panel: { version: 1, variants: panel.variants, builtins: panel.overrides },
    statusIcon: { version: 1, variants: statusIcon.variants, builtins: statusIcon.overrides },
    statusIconMenu: { version: 1, variants: statusIconMenu.variants, builtins: statusIconMenu.overrides },
    processIndicator: { version: 1, variants: processIndicator.variants, builtins: processIndicator.overrides },
    link: { version: 1, variants: link.variants, builtins: link.overrides },
    textField: { version: 1, variants: textField.variants, builtins: textField.overrides },
    colorField: { version: 1, variants: colorField.variants, builtins: colorField.overrides },
    dropdown: { version: 1, variants: dropdown.variants, builtins: dropdown.overrides },
    autocomplete: { version: 1, variants: autocomplete.variants, builtins: autocomplete.overrides },
    accordion: { version: 1, variants: accordion.variants, builtins: accordion.overrides },
    scrollableText: { version: 1, variants: scrollableText.variants, builtins: scrollableText.overrides },
    slider: { version: 1, variants: slider.variants, builtins: slider.overrides },
    angle: { version: 1, variants: angle.variants, builtins: angle.overrides },
    segmentedControl: { version: 1, variants: segmentedControl.variants, builtins: segmentedControl.overrides },
    window: parseWindowSettingsSet({ main: historyWindow('main'), loading: historyWindow('loading') }),
  });
  const checked = parseCatalogs(next);
  const before = contents;
  if (gesture && !propertyGesture) propertyGesture = { token: gesture, before, epoch };
  if (gesture && propertyGesture && workbench) propertyGesture.workbench = {
    columns: workbench.columns, beforeColumns: propertyGesture.workbench?.beforeColumns ?? styleWorkbenchHub.current().columns,
  };
  contents = next;
  dirty = true;
  const nextEdit = ++edit;
  apply(checked);
  if (gesture) return;
  if (workbench) {
    try {
      styleWorkbenchHub.update(workbench.columns, workbench.drafts, { before, contents: next, edit: nextEdit, epoch });
    } catch (problem) {
      const message = `Could not send coordinated styles: ${problem instanceof Error ? problem.message : String(problem)}`;
      publishError(message); log.electronError(message); throw problem;
    }
    return;
  }
  sendSave(before, nextEdit, epoch);
}

/**
 * Sends a guarded registry revision without waiting for its independent result.
 * The captured baseline prevents another database or edit from being overwritten.
 * This files the prepared card; see {@link finishComponentPropertyGesture}.
 * @param before Registry before the revision.
 * @param revision Local edit generation.
 * @param selectedEpoch Database generation captured when the edit began.
 */
function sendSave(before: string, revision: number, selectedEpoch: number): void {
  if (!sender || !selectedEpoch || selectedEpoch !== epoch) {
    const error = 'Component variants are not synchronized. Your changes have not been saved.';
    publishError(error);
    log.electronError(error);
    return;
  }
  try {
    sender({ before, contents, save: true, edit: revision, epoch: selectedEpoch });
  } catch (error) {
    const message = `Could not send component variants: ${error instanceof Error ? error.message : String(error)}`;
    publishError(message);
    log.electronError(message);
  }
}

/**
 * Persists the last live value of a property gesture as one history revision.
 * Intermediate values update previews locally without filling history with pointer movements.
 * Layer gestures also file their captured slot document, preserving the latest independent scratchpad.
 * This files the final position of the dial; see {@link updateComponentProperties}.
 * @param token Identity of the gesture to finish.
 */
export function finishComponentPropertyGesture(token: symbol): void {
  if (!propertyGesture || propertyGesture.token !== token) return;
  const { before, epoch: selectedEpoch, workbench } = propertyGesture;
  propertyGesture = null;
  if (workbench) {
    try {
      const current = styleWorkbenchHub.current();
      if (current.epoch !== selectedEpoch || current.columns !== workbench.beforeColumns)
        throw new Error('The comparison changed during the layer edit. Your unsaved styles have not been discarded.');
      styleWorkbenchHub.update(workbench.columns, current.drafts, { before, contents, edit, epoch: selectedEpoch });
    } catch (problem) {
      const message = `Could not save the layer gesture: ${problem instanceof Error ? problem.message : String(problem)}`;
      publishError(message);
      log.electronError(message);
    }
    return;
  }
  sendSave(before, edit, selectedEpoch);
}

/** A single declaration update in the shared component registry. */
export interface ComponentPropertyUpdate {
  component: ComponentKind;
  variantId: string;
  state: ButtonVariantState;
  property: string;
  value: string;
}

/** One complete authored state declaration block prepared by a structural editor. */
export interface ComponentDeclarationUpdate {
  component: ComponentKind;
  variantId: string;
  state: ButtonVariantState;
  declarations: string;
}

/**
 * Replaces complete authored state blocks and saves their slot document in one operation.
 * Structural layer edits must not leave CSS and slot history in separate revisions.
 * This files the registry and its layout card together; see styleWorkbenchHub.update.
 * Live property gestures retain their layout until completion; see finishComponentPropertyGesture.
 * @param updates Complete authored blocks, with duplicate targets rejected.
 * @param columns Serialized comparison document containing slot metadata.
 * @param drafts Current independent scratchpad.
 * @param gesture Optional property scrub whose intermediate previews stay local until completion.
 */
export function updateComponentDeclarations(updates: readonly ComponentDeclarationUpdate[], columns: string, drafts: string,
  gesture?: symbol): void {
  const catalogs: Partial<Record<ComponentKind, Catalog>> = {};
  const targets = new Set<string>();
  let changed = false;
  for (const { component, variantId, state, declarations } of updates) {
    const target = JSON.stringify([component, variantId, state]);
    if (targets.has(target)) throw new Error('Duplicate coordinated component state update.');
    targets.add(target);
    const snapshot = snapshots[component];
    if (!snapshot.ready || snapshot.error) throw new Error(snapshot.error || `${component} variants have not loaded.`);
    const catalog = catalogs[component] ?? {
      variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
      overrides: [...snapshot.builtInOverrides],
    };
    if (variantId.startsWith('custom-')) {
      const current = catalog.variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error(`Unknown ${component} variant: ${variantId}`);
      if (current.styles[state] !== declarations) changed = true;
      catalog.variants = catalog.variants.map((variant) => variant.id === variantId
        ? { ...variant, styles: { ...variant.styles, [state]: declarations } } : variant);
    } else {
      if (!packaged[component].some((variant) => variant.id === variantId)) throw new Error(`Unknown ${component} variant: ${variantId}`);
      const previous = catalog.overrides.find((variant) => variant.id === variantId)?.styles ??
        { default: '', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '' };
      if (previous[state] !== declarations) changed = true;
      const styles = { ...previous, [state]: declarations };
      catalog.overrides = catalog.overrides.filter((variant) => variant.id !== variantId);
      if (buttonVariantStates.some((key) => styles[key].trim())) catalog.overrides = [...catalog.overrides, { id: variantId, styles }];
    }
    catalogs[component] = catalog;
  }
  const first = updates[0]?.component;
  if (!first || !changed) { styleWorkbenchHub.update(columns, drafts); return; }
  save(first, catalogs[first]!, catalogs, gesture, windowSettings, { columns, drafts });
}

/**
 * Saves a group of property edits as one shared registry revision.
 * Linked controls and paste can affect different component catalogs at once.
 * The batch is prepared before filing, like editing several cards in one transaction.
 * See {@link save} for persistence and history.
 * @param updates Validated property assignments in display order.
 * @param gesture Optional identity for a live scrubbing gesture.
 */
export function updateComponentProperties(updates: readonly ComponentPropertyUpdate[], gesture?: symbol): void {
  const catalogs: Partial<Record<ComponentKind, Catalog>> = {};
  let changed = false;
  for (const { component, variantId, state, property, value } of updates) {
    const snapshot = snapshots[component];
    if (!snapshot.ready) throw new Error(`${component} variants have not loaded.`);
    const catalog = catalogs[component] ?? {
      variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
      overrides: [...snapshot.builtInOverrides],
    };
    if (variantId.startsWith('custom-')) {
      const current = catalog.variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error(`Unknown ${component} variant: ${variantId}`);
      const declarations = updateVariantDeclaration(current.styles[state], property, value);
      if (declarations !== current.styles[state]) changed = true;
      const styles = { ...current.styles, [state]: declarations };
      catalog.variants = catalog.variants.map((variant) => variant.id === variantId ? { ...current, styles } : variant);
    } else {
      const base = packaged[component].find((variant) => variant.id === variantId);
      if (!base) throw new Error(`Unknown built-in ${component} variant: ${variantId}`);
      const existing = catalog.overrides.find((item) => item.id === variantId);
      const previous = existing ? existing.styles : {
        default: '', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
      };
      const declarations = updateVariantDeclaration(previous[state], property, value, base.styles[state]);
      if (declarations !== previous[state]) changed = true;
      const styles = { ...previous, [state]: declarations };
      catalog.overrides = catalog.overrides.filter((item) => item.id !== variantId);
      if (buttonVariantStates.some((key) => styles[key].trim())) catalog.overrides = [...catalog.overrides, { id: variantId, styles }];
    }
    catalogs[component] = catalog;
  }
  const first = updates[0]?.component;
  if (first && changed) save(first, catalogs[first]!, catalogs, gesture);
}

/**
 * Creates a component-specific view over the shared Engine-backed catalog.
 * The same operations enforce identical copy, reset, validation and persistence behavior.
 * Each view is a labeled shelf in the shared cabinet; see {@link save}.
 * @param kind Component whose variants the view exposes.
 * @returns Registry operations for that component.
 */
function createVariantHub(kind: ComponentKind) {
  const label = kind === 'button' ? 'Button' : kind === 'icon-button' ? 'Icon Button' : kind === 'text' ? 'Text' : kind === 'container' ? 'Container' :
    kind === 'panel' ? 'Panel' : kind === 'status-icon' ? 'Status Icon' :
      kind === 'status-icon-menu' ? 'Status Icon Menu' : kind === 'process-indicator' ? 'Process Indicator' : kind === 'link' ? 'Link' : kind === 'text-field' ? 'Text Field' : kind === 'color-field' ? 'Color Field' : kind === 'dropdown' ? 'Dropdown Menu' : kind === 'autocomplete' ? 'Autocomplete' : kind === 'accordion' ? 'Accordion Group' : kind === 'scrollable-text' ? 'Scrollable Text' : kind === 'slider' ? 'Slider' : kind === 'angle' ? 'Angle' : 'Segmented Control';
  return {
    /** Installs variant stylesheets without changing existing MUI styles. */
    initialize(): void {
      if (buttonStyle && iconButtonStyle && textStyle && containerStyle && panelStyle && statusIconStyle && statusIconMenuStyle && processIndicatorStyle && linkStyle && textFieldStyle && colorFieldStyle && dropdownStyle && autocompleteStyle && accordionStyle && scrollableTextStyle && sliderStyle && angleStyle && segmentedControlStyle) return;
      buttonStyle = document.createElement('style');
      buttonStyle.id = 'fray-native-button-variants';
      iconButtonStyle = document.createElement('style');
      iconButtonStyle.id = 'fray-native-icon-button-variants';
      textStyle = document.createElement('style');
      textStyle.id = 'fray-native-text-variants';
      containerStyle = document.createElement('style');
      containerStyle.id = 'fray-native-container-variants';
      panelStyle = document.createElement('style');
      panelStyle.id = 'fray-native-panel-variants';
      statusIconStyle = document.createElement('style');
      statusIconStyle.id = 'fray-native-status-icon-variants';
      statusIconMenuStyle = document.createElement('style');
      statusIconMenuStyle.id = 'fray-native-status-icon-menu-variants';
      processIndicatorStyle = document.createElement('style');
      processIndicatorStyle.id = 'fray-native-process-indicator-variants';
      linkStyle = document.createElement('style');
      linkStyle.id = 'fray-native-link-variants';
      textFieldStyle = document.createElement('style');
      textFieldStyle.id = 'fray-native-text-field-variants';
      colorFieldStyle = document.createElement('style');
      colorFieldStyle.id = 'fray-native-color-field-variants';
      dropdownStyle = document.createElement('style');
      dropdownStyle.id = 'fray-native-dropdown-variants';
      autocompleteStyle = document.createElement('style');
      autocompleteStyle.id = 'fray-native-autocomplete-variants';
      accordionStyle = document.createElement('style');
      accordionStyle.id = 'fray-native-accordion-variants';
      scrollableTextStyle = document.createElement('style');
      scrollableTextStyle.id = 'fray-scrollable-text-variants';
      sliderStyle = document.createElement('style');
      sliderStyle.id = 'fray-native-slider-variants';
      angleStyle = document.createElement('style');
      angleStyle.id = 'fray-native-angle-variants';
      segmentedControlStyle = document.createElement('style');
      segmentedControlStyle.id = 'fray-native-segmented-control-variants';
      document.head.append(buttonStyle, iconButtonStyle, textStyle, containerStyle, panelStyle, statusIconStyle, statusIconMenuStyle, processIndicatorStyle, linkStyle, textFieldStyle, colorFieldStyle, dropdownStyle, autocompleteStyle, accordionStyle, scrollableTextStyle, sliderStyle, angleStyle, segmentedControlStyle);
    },
    /** Reads the current component snapshot. @returns Immutable current snapshot. */
    current(): ComponentVariantSnapshot { return snapshots[kind]; },
    /** Subscribes to registry changes. @param listener Change listener. @returns Unsubscribe function. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Installs the independent Engine sender. @param next Sender, or null during teardown. */
    setSender(next: ((operation: ComponentVariantOperation) => void) | null): void { sender = next; },
    /** Builds the initial load operation. @returns Empty registry and current edit generation. */
    loadOperation(): ComponentVariantOperation { return { contents: initialContents, save: false, edit, before: '', epoch: 0 }; },
    /**
     * Synchronizes the registry after the selected application database changes.
     * Pending edits must not be sent to a different history database.
     * This requests a fresh cabinet label while preserving local drafts; see {@link receive}.
     * @param next Selected database generation, or zero on reconnection.
     */
    selectDatabase(next: number): void {
      if (!next) {
        epoch = 0;
        expectedEpoch = 0;
        if (dirty) publishError('Component variant edits were interrupted. Your changes have not been discarded.');
        return;
      }
      if (next <= expectedEpoch) return;
      expectedEpoch = next;
      epoch = 0;
      if (dirty) publishError('The application database changed before component variants were confirmed. Your changes have not been discarded.');
      requestLoad();
    },
    /** Requests an authoritative registry after an uncertain operation. */
    refresh(): void { requestLoad(); },
    /**
     * Captures the registry generation for a combined history request.
     * A later result must not replace a draft or an edit made after the request.
     * This captures the current cabinet label and edit counter; see {@link restoreHistory}.
     * @returns Current synchronization and edit state.
     */
    historyState(): { epoch: number; edit: number; dirty: boolean; contents: string } {
      return { epoch, edit, dirty, contents };
    },
    /** Validates a linked history result before either local journal is restored. @param restored Restored registry. @param selectedEpoch Captured database generation. @param selectedEdit Captured registry version. @returns Whether both the guard and registry are valid. */
    canRestoreHistory(restored: string, selectedEpoch: number, selectedEdit: number): boolean {
      if (!epoch || epoch !== selectedEpoch || edit !== selectedEdit || dirty) return false;
      parseCatalogs(restored);
      return true;
    },
    /**
     * Applies a guarded Engine history result to all component catalogs.
     * An intervening edit or database switch must preserve the newer local registry.
     * This checks the captured label before replacing the cabinet contents; see {@link historyState}.
     * @param restored Restored registry.
     * @param selectedEpoch Database generation captured at request time.
     * @param selectedEdit Edit generation captured at request time.
     * @returns Whether the restored registry was applied.
     */
    restoreHistory(restored: string, selectedEpoch: number, selectedEdit: number): boolean {
      if (!epoch || epoch !== selectedEpoch || edit !== selectedEdit || dirty) return false;
      const catalogs = parseCatalogs(restored);
      contents = restored;
      edit++;
      apply(catalogs);
      return true;
    },
    /**
     * Registers an independent copy of a built-in or custom variant.
     * Copies retain preview identity and do not inherit later source changes.
     * This makes another style card; see {@link update}.
     * @param sourceId Variant to copy.
     * @param name Unique display name.
     * @returns Stable identifier of the new variant.
     */
    copy(sourceId: string, name: string): string {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const source = snapshot.variants.find((variant) => variant.id === sourceId);
      if (!source) throw new Error(`Unknown ${kind} variant: ${sourceId}`);
      if (snapshot.variants.some((variant) => variant.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))
        throw new Error(`A ${kind} variant named "${name.trim()}" already exists.`);
      const id = `custom-${crypto.randomUUID()}`;
      save(kind, {
        variants: [...snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
          { ...source, id, name: name.trim(), styles: { ...source.styles } }],
        overrides: snapshot.builtInOverrides,
      });
      return id;
    },
    /**
     * Replaces the name and state declarations of an existing custom variant.
     * The stable ID keeps existing references intact while validation protects the catalog.
     * This revises a style card; see {@link copy}.
     * @param id Custom variant identifier.
     * @param name Unique display name.
     * @param styles Complete state declarations.
     */
    update(id: string, name: string, styles: ButtonVariantStyles): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
      const current = variants.find((variant) => variant.id === id);
      if (!current) throw new Error(`Unknown or built-in ${kind} variant: ${id}`);
      if (name.trim().toLocaleLowerCase() !== current.name.toLocaleLowerCase() &&
          snapshot.variants.some((variant) => variant.id !== id && variant.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))
        throw new Error(`A ${kind} variant named "${name.trim()}" already exists.`);
      save(kind, {
        variants: variants.map((variant) => variant.id === id ? { ...variant, name: name.trim(), styles } : variant),
        overrides: snapshot.builtInOverrides,
      });
    },
    /**
     * Replaces one built-in state's user-authored declarations.
     * Untouched properties continue to receive future packaged defaults.
     * This changes notes without rewriting the printed original; see {@link resetBuiltIn}.
     * @param id Built-in variant identifier.
     * @param state Edited interaction state.
     * @param declarations User-authored state declarations.
     */
    updateBuiltInState(id: string, state: ButtonVariantState, declarations: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!packaged[kind].some((variant) => variant.id === id)) throw new Error(`Unknown built-in ${kind} variant: ${id}`);
      const current = snapshot.builtInOverrides.find((item) => item.id === id);
      const styles = current ? { ...current.styles } : {
        default: '', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '',
      };
      styles[state] = declarations;
      const overrides = snapshot.builtInOverrides.filter((item) => item.id !== id);
      if (buttonVariantStates.some((key) => styles[key].trim())) overrides.push({ id, styles });
      save(kind, { variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')), overrides });
    },
    /**
     * Removes user-authored declarations for one packaged variant or a single state.
     * The packaged defaults stay separate and become active again.
     * This clears the annotations from a card; see {@link updateBuiltInState}.
     * @param id Built-in variant identifier.
     * @param state Optional interaction state; omitting it restores the whole variant.
     */
    resetBuiltIn(id: string, state?: ButtonVariantState): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!packaged[kind].some((variant) => variant.id === id)) throw new Error(`Unknown built-in ${kind} variant: ${id}`);
      const overrides = snapshot.builtInOverrides.filter((item) => item.id !== id);
      const current = snapshot.builtInOverrides.find((item) => item.id === id);
      if (state !== undefined && current) {
        const styles = { ...current.styles, [state]: '' };
        if (buttonVariantStates.some((key) => styles[key].trim())) overrides.push({ id, styles });
      }
      save(kind, {
        variants: snapshot.variants.filter((variant) => variant.id.startsWith('custom-')),
        overrides,
      });
    },
    /**
     * Removes a confirmed custom variant without removing existing references.
     * Missing references fall back in the component, while packaged variants cannot be deleted.
     * This retires a named card; see {@link copy}.
     * @param id Custom variant identifier.
     */
    remove(id: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'));
      if (!variants.some((variant) => variant.id === id)) throw new Error(`Unknown or built-in ${kind} variant: ${id}`);
      save(kind, { variants: variants.filter((variant) => variant.id !== id), overrides: snapshot.builtInOverrides });
    },
    /**
     * Removes a custom property from every variant and state of this component.
     * One save prevents a partly updated catalog if other operations overlap.
     * This erases a named note from all cards; see {@link updateVariantDeclaration}.
     * @param property Custom property name.
     */
    removeProperty(property: string): void {
      const snapshot = snapshots[kind];
      if (!snapshot.ready) throw new Error(`${label} variants have not loaded.`);
      if (!property.startsWith('--') || !CSS.supports(property, 'initial')) throw new Error('Invalid custom property name.');
      let changed = false;
      /**
       * Removes one property across state declaration blocks.
       * @param styles State declaration blocks.
       * @returns Updated declaration blocks.
       */
      const removeStyles = (styles: ButtonVariantStyles): ButtonVariantStyles => {
        const nextStyles = { ...styles };
        for (const state of buttonVariantStates) {
          const next = updateVariantDeclaration(nextStyles[state], property, '');
          if (next !== nextStyles[state]) changed = true;
          nextStyles[state] = next;
        }
        return nextStyles;
      };
      const variants = snapshot.variants.filter((variant) => variant.id.startsWith('custom-'))
        .map((variant) => ({ ...variant, styles: removeStyles(variant.styles) }));
      const overrides = snapshot.builtInOverrides.map((override) => ({ ...override, styles: removeStyles(override.styles) }))
        .filter((override) => buttonVariantStates.some((state) => override.styles[state].trim()));
      if (changed) save(kind, { variants, overrides });
    },
    /**
     * Handles an Engine result without replacing newer local edits.
     * Revision checks protect all catalogs from delayed independent responses.
     * This compares a returned receipt with the latest filing; see {@link loadOperation}.
     * @param result Independent load or save result.
     */
    receive(result: ComponentVariantOperation & { error: string }): void {
      if (result.epoch && result.epoch < expectedEpoch) return;
      if (result.save && result.epoch !== epoch) {
        if (result.error && result.edit === edit) {
          publishError(result.error, snapshots[kind].ready);
          requestLoad();
        }
        return;
      }
      if (result.error) {
        if (result.edit >= edit) publishError(result.error, snapshots[kind].ready);
        if (result.save && result.edit === edit) requestLoad();
        return;
      }
      if (result.save) {
        if (result.edit === edit) {
          dirty = false;
          if (snapshots[kind].error) publishError('');
        }
        return;
      }
      if (!result.epoch) {
        publishError('Component variants have no application database generation.', false);
        return;
      }
      expectedEpoch = result.epoch;
      epoch = result.epoch;
      if (result.edit !== edit) {
        if (dirty) publishError('Component variants changed while loading. Your unsaved changes have been preserved.');
        return;
      }
      if (dirty) {
        if (result.contents !== contents)
          publishError('Saved component variants differ from unsaved changes. Your changes have been preserved.');
        else {
          dirty = false;
          if (snapshots[kind].error) publishError('');
        }
        return;
      }
      try {
        const catalogs = parseCatalogs(result.contents);
        contents = result.contents;
        apply(catalogs);
      } catch (error) {
        publishError(`Invalid saved component variants: ${error instanceof Error ? error.message : String(error)}`, false);
      }
    },
  };
}

/** Button view of the shared component-variant registry. */
export const buttonVariantHub = createVariantHub('button');
/** Independent native window settings stored alongside the component catalogs. */
export const windowSettingsHub = {
  /** Reads the latest immutable settings for both windows. @returns Current settings set. */
  current(): Readonly<WindowSettingsSet> { return windowSettings; },
  /** Subscribes to style-registry changes. @param listener Change listener. @returns Unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /**
   * Saves one validated settings document through the guarded style history.
   * Each native window has its own card; see {@link windowSettingsFromRegistry}.
   * @param variant Window variation being edited.
   * @param next Complete replacement settings for that variation.
   * @param gesture Optional gesture whose intermediate updates share one history revision.
   */
  update(variant: WindowVariant, next: WindowSettings, gesture?: symbol): void {
    if (!snapshots.button.ready || snapshots.button.error || !epoch)
      throw new Error(snapshots.button.error || 'Window settings are not synchronized.');
    const checked = parseWindowSettings(next);
    const previous = windowSettings[variant];
    if (JSON.stringify(checked) === JSON.stringify(previous)) return;
    const { width: previousWidth, height: previousHeight, ...previousStyle } = previous;
    const { width, height, ...nextStyle } = checked;
    const sizeChanged = width !== previousWidth || height !== previousHeight;
    if (sizeChanged) {
      if (!currentWindowSizes) throw new Error('Window sizes are not synchronized.');
      currentWindowSizes = { ...currentWindowSizes, [variant]: {
        width: width ?? defaultWindowSizes[variant].width, height: height ?? defaultWindowSizes[variant].height,
      } };
      windowSettings = Object.freeze({ ...windowSettings,
        [variant]: Object.freeze({ ...previous, ...currentWindowSizes[variant] }) });
    }
    if (JSON.stringify(previousStyle) === JSON.stringify(nextStyle)) {
      if (sizeChanged) for (const listener of [...listeners]) listener();
      return;
    }
    save('button', {
      variants: snapshots.button.variants.filter((variant) => variant.id.startsWith('custom-')),
      overrides: snapshots.button.builtInOverrides,
    }, {}, gesture, { ...windowSettings, [variant]: { ...checked, ...currentWindowSizes?.[variant] } });
  },
};
/** Icon Button view of the shared component-variant registry. */
export const iconButtonVariantHub = createVariantHub('icon-button');
/** Text view of the shared component-variant registry. */
export const textVariantHub = createVariantHub('text');
/** Container view of the shared component-variant registry. */
export const containerVariantHub = createVariantHub('container');
/** Panel view of the shared component-variant registry. */
export const panelVariantHub = createVariantHub('panel');
/** Status Icon view of the shared component-variant registry. */
export const statusIconVariantHub = createVariantHub('status-icon');
/** Status Icon Menu view of the shared component-variant registry. */
export const statusIconMenuVariantHub = createVariantHub('status-icon-menu');
/** Process Indicator view of the shared component-variant registry. */
export const processIndicatorVariantHub = createVariantHub('process-indicator');
/** Link view of the shared component-variant registry. */
export const linkVariantHub = createVariantHub('link');
/** Text Field view of the shared component-variant registry. */
export const textFieldVariantHub = createVariantHub('text-field');
/** Color Field view of the shared component-variant registry. */
export const colorFieldVariantHub = createVariantHub('color-field');
/** Dropdown Menu view of the shared component-variant registry. */
export const dropdownVariantHub = createVariantHub('dropdown');
/** Independently editable Autocomplete variants. */
export const autocompleteVariantHub = createVariantHub('autocomplete');
/** Independently editable Accordion Group variants. */
export const accordionVariantHub = createVariantHub('accordion');
/** Scrollable Text view of the shared component-variant registry. */
export const scrollableTextVariantHub = createVariantHub('scrollable-text');
/** Slider view of the shared component-variant registry. */
export const sliderVariantHub = createVariantHub('slider');

/** Angle view of the shared component-variant registry. */
export const angleVariantHub = createVariantHub('angle');

/** Segmented Control view of the shared component-variant registry. */
export const segmentedControlVariantHub = createVariantHub('segmented-control');
