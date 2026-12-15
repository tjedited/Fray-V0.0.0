/**
 * Manages application-wide native component variant catalogs in the Style Editor.
 * @module
 */
import React, { createContext, useContext, useState, useSyncExternalStore } from 'react';
import { NativeButton } from './native_button';
import CloseIcon from '@mui/icons-material/Close';
import { NativeComponentProperties } from './native_component_properties';
import { NativeText } from './native_text';
import { NativeContainer } from './native_container';
import { NativeStatusIconMenu } from './native_status_icon_menu';
import { NativeProcessIndicator } from './native_process_indicator';
import { NativeLink } from './native_link';
import { NativeLabeledTextField, NativeTextField } from './native_text_field';
import { NativeColorField } from './native_color_field';
import { NativeDropdown } from './native_dropdown';
import { NativeAutocomplete } from './native_autocomplete';
import { NativeAccordion } from './native_accordion';
import { NativeScrollableText } from './native_scrollable_text';
import { NativeSlider } from './native_slider';
import { NativeAngle } from './native_angle';
import { NativeSegmentedControl } from './native_segmented_control';
import { segmentedControlVariantHub } from './component_variant_hub';
import { builtInSegmentedControlVariants, segmentedControlVariantCss } from './component_variants';
import { processName } from './console_filter';
import { buttonVariantHub, iconButtonVariantHub, containerVariantHub, panelVariantHub, statusIconVariantHub, statusIconMenuVariantHub, processIndicatorVariantHub, linkVariantHub, textFieldVariantHub, colorFieldVariantHub, dropdownVariantHub, autocompleteVariantHub, accordionVariantHub, scrollableTextVariantHub, sliderVariantHub, angleVariantHub, textVariantHub, type ComponentKind } from './component_variant_hub';
import { builtInButtonVariants, builtInIconButtonVariants, builtInContainerVariants, builtInPanelVariants, builtInStatusIconVariants, builtInStatusIconMenuVariants, builtInProcessIndicatorVariants, builtInLinkVariants, builtInTextFieldVariants, builtInColorFieldVariants, builtInDropdownVariants, builtInAutocompleteVariants, builtInAccordionVariants, builtInScrollableTextVariants, builtInSliderVariants, builtInAngleVariants, builtInTextVariants, buttonVariantPreviewCss, iconButtonVariantCss, buttonVariantStates, containerVariantCss, panelVariantCss, statusIconVariantCss, statusIconMenuVariantCss, processIndicatorVariantCss, linkVariantCss, textFieldVariantCss, colorFieldVariantCss, dropdownVariantCss, autocompleteVariantCss, accordionVariantCss, scrollableTextVariantCss, sliderVariantCss, angleVariantCss, textVariantCss, hasContainerArrivalFlash, variantDeclarationValue, type ButtonVariant, type ButtonVariantState } from './component_variants';
import { usePrompts } from './prompts';

const stateLabels: Record<ButtonVariantState, string> = {
  default: 'Default', hover: 'Hover', pressed: 'Pressed', focused: 'Focused',
  keyboardFocus: 'Keyboard focus', disabled: 'Disabled', enabled: 'Enabled',
};
const editorStates: readonly ButtonVariantState[] = [
  'default', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled', 'enabled',
];

/** Variant catalogs and initial selection for each component editor. */
export const nativeComponentCatalog = {
  button: { hub: buttonVariantHub, builtins: builtInButtonVariants, fallback: 'fray-button-medium',
    fallbackName: 'Fray Button Medium', label: 'Button', visible: ['fray-button-small', 'fray-button-medium', 'fray-button-large'] },
  'icon-button': { hub: iconButtonVariantHub, builtins: builtInIconButtonVariants, fallback: 'fray-icon-button-default',
    fallbackName: 'Fray Icon Button Default', label: 'Icon Button', visible: builtInIconButtonVariants.map((variant) => variant.id) },
  text: { hub: textVariantHub, builtins: builtInTextVariants, fallback: 'fray-text-default',
    fallbackName: 'Fray Text Default', label: 'Text', visible: ['fray-text-default', 'fray-text-panel-title'] },
  container: { hub: containerVariantHub, builtins: builtInContainerVariants, fallback: 'fray-container-default',
    fallbackName: 'Fray Container Default', label: 'Container', visible: ['fray-container-default'] },
  panel: { hub: panelVariantHub, builtins: builtInPanelVariants, fallback: 'fray-panel-default',
    fallbackName: 'Fray Panel Default', label: 'Panel', visible: ['fray-panel-default'] },
  'status-icon': { hub: statusIconVariantHub, builtins: builtInStatusIconVariants, fallback: 'fray-status-icon-default',
    fallbackName: 'Fray Status Icon Default', label: 'Status Icon', visible: ['fray-status-icon-default'] },
  'status-icon-menu': { hub: statusIconMenuVariantHub, builtins: builtInStatusIconMenuVariants, fallback: 'fray-status-icon-menu-default',
    fallbackName: 'Fray Status Icon Menu Default', label: 'Status Icon Menu', visible: ['fray-status-icon-menu-default'] },
  'process-indicator': { hub: processIndicatorVariantHub, builtins: builtInProcessIndicatorVariants, fallback: 'fray-process-indicator-engine',
    fallbackName: 'Fray Process Indicator Engine', label: 'Process Indicator', visible: ['fray-process-indicator-engine'] },
  link: { hub: linkVariantHub, builtins: builtInLinkVariants, fallback: 'fray-link-default',
    fallbackName: 'Fray Link Default', label: 'Link', visible: ['fray-link-default'] },
  'text-field': { hub: textFieldVariantHub, builtins: builtInTextFieldVariants, fallback: 'fray-text-field-default',
    fallbackName: 'Fray Text Field Default', label: 'Text Field',
    visible: ['fray-text-field-default', 'fray-text-field-scrollable-text', 'fray-text-field-css', 'fray-text-field-labeled'] },
  'color-field': { hub: colorFieldVariantHub, builtins: builtInColorFieldVariants, fallback: 'fray-color-field-default',
    fallbackName: 'Fray Color Field Default', label: 'Color Field', visible: ['fray-color-field-default'] },
  dropdown: { hub: dropdownVariantHub, builtins: builtInDropdownVariants, fallback: 'fray-dropdown-default',
    fallbackName: 'Fray Dropdown Menu Default', label: 'Dropdown Menu', visible: ['fray-dropdown-default'] },
  autocomplete: { hub: autocompleteVariantHub, builtins: builtInAutocompleteVariants, fallback: 'fray-autocomplete-default',
    fallbackName: 'Fray Autocomplete Default', label: 'Autocomplete', visible: ['fray-autocomplete-default'] },
  accordion: { hub: accordionVariantHub, builtins: builtInAccordionVariants, fallback: 'fray-accordion-default',
    fallbackName: 'Fray Accordion Group Default', label: 'Accordion Group', visible: ['fray-accordion-default'] },
  'scrollable-text': { hub: scrollableTextVariantHub, builtins: builtInScrollableTextVariants, fallback: 'fray-scrollable-text-default',
    fallbackName: 'Fray Scrollable Text Default', label: 'Scrollable Text', visible: ['fray-scrollable-text-default'] },
  slider: { hub: sliderVariantHub, builtins: builtInSliderVariants, fallback: 'fray-slider-default',
    fallbackName: 'Fray Slider Default', label: 'Slider', visible: ['fray-slider-default'] },
  angle: { hub: angleVariantHub, builtins: builtInAngleVariants, fallback: 'fray-angle-default',
    fallbackName: 'Fray Angle Default', label: 'Angle', visible: ['fray-angle-default'] },
  'segmented-control': { hub: segmentedControlVariantHub, builtins: builtInSegmentedControlVariants, fallback: 'fray-segmented-control-default',
    fallbackName: 'Fray Segmented Control Default', label: 'Segmented Control', visible: ['fray-segmented-control-default'] },
} satisfies Record<ComponentKind, {
  hub: typeof buttonVariantHub; builtins: readonly ButtonVariant[]; fallback: string;
  fallbackName: string; label: string; visible: readonly string[];
}>;

/** Unfinished state CSS and its validation error, retained while another state is selected. */
export interface Draft {
  /** Unapplied declaration text. */
  value: string;
  /** Why the draft cannot be applied. */
  error: string;
}

/** Raw CSS scratchpads shared by the compact and comparison editors. */
export const ComponentDraftContext = createContext<{
  drafts: Partial<Record<ComponentKind, ReadonlyMap<string, Draft>>>;
  setDrafts: React.Dispatch<React.SetStateAction<Partial<Record<ComponentKind, ReadonlyMap<string, Draft>>>>>;
  resets: Partial<Record<ComponentKind, { id: string; state?: ButtonVariantState; revision: number }>>;
  resetVariant: (component: ComponentKind, variantId: string, state?: ButtonVariantState) => void;
} | null>(null);

/**
 * Renders interactive previews for independently selected variants.
 * Comparison and compact editors need identical component behavior and preview styling.
 * Container samples inherit their Container's text styles, with menu options inheriting from the shared list.
 * It presents the same sample cards in either workspace; see {@link NativeComponentEditor}.
 * @param props.component Component represented by the variants.
 * @param props.selected Variants to preview.
 * @param props.state Interaction state to simulate.
 * @param props.previewId Active preview for narrow layouts.
 * @returns Interactive variant previews.
 */
export function NativeComponentPreviews({ component, selected, state, previewId }: {
  component: ComponentKind;
  selected: readonly ButtonVariant[];
  state: ButtonVariantState;
  previewId: string;
}): React.JSX.Element {
  const [showPreview, setShowPreview] = useState(true);
  const [menuPresentation, setMenuPresentation] = useState<'beside' | 'replace'>('beside');
  const [menuActivation, setMenuActivation] = useState<'hover-focus' | 'click'>('hover-focus');
  const [previewText, setPreviewText] = useState<Record<string, string>>({});
  const [previewSlider, setPreviewSlider] = useState<Record<string, number>>({});
  const [previewStrip, setPreviewStrip] = useState(true);
  const [previewAngleValue, setPreviewAngleValue] = useState(true);
  const previewVariant = selected.find((variant) => variant.id === previewId) ?? selected[0];
  return (
      <div className="style-editor-native-preview" aria-label="Variant previews" data-preview-shown={showPreview}>
        <style>{component === 'button' ? buttonVariantPreviewCss(selected) :
          component === 'icon-button' ? iconButtonVariantCss(selected, true) :
          component === 'text' ? textVariantCss(selected, true) :
          component === 'container' ? containerVariantCss(selected, true) :
          component === 'panel' ? panelVariantCss(selected, true) :
          component === 'status-icon' ? statusIconVariantCss(selected, true) :
          component === 'status-icon-menu' ? statusIconMenuVariantCss(selected, true) :
          component === 'process-indicator' ? processIndicatorVariantCss(selected, true) :
          component === 'link' ? linkVariantCss(selected, true) :
          component === 'text-field' ? textFieldVariantCss(selected, true) :
          component === 'color-field' ? colorFieldVariantCss(selected, true) :
          component === 'dropdown' ? dropdownVariantCss(selected, true) :
          component === 'autocomplete' ? autocompleteVariantCss(selected, true) :
          component === 'accordion' ? accordionVariantCss(selected, true) :
          component === 'scrollable-text' ? scrollableTextVariantCss(selected, true) :
          component === 'slider' ? sliderVariantCss(selected, true) :
          component === 'segmented-control' ? segmentedControlVariantCss(selected, true) : angleVariantCss(selected, true)}</style>
        <button type="button" className="style-editor-native-preview-toggle"
          aria-expanded={showPreview} onClick={() => setShowPreview((previous) => !previous)}>
          {showPreview ? 'Hide preview' : 'Show preview'}
        </button>
        {component === 'status-icon-menu' && <div>
          <label><NativeText>Presentation</NativeText>
            <NativeDropdown label="Status Icon Menu preview presentation" value={menuPresentation}
              options={[{ value: 'beside', label: 'Beside' }, { value: 'replace', label: 'Replace' }]}
              onChange={(value) => {
                if (value !== 'beside' && value !== 'replace') throw new Error('Unknown status menu presentation.');
                setMenuPresentation(value);
              }} />
          </label>
          <label><NativeText>Activation</NativeText>
            <NativeDropdown label="Status Icon Menu preview activation" value={menuActivation}
              options={[{ value: 'hover-focus', label: 'Hover or focus' }, { value: 'click', label: 'Click' }]}
              onChange={(value) => {
                if (value !== 'hover-focus' && value !== 'click') throw new Error('Unknown status menu activation.');
                setMenuActivation(value);
              }} />
          </label>
        </div>}
        {component === 'slider' && <label><input type="checkbox" checked={previewStrip}
          onChange={(event) => setPreviewStrip(event.target.checked)} /> <NativeText>Highlighted strip</NativeText></label>}
        {component === 'angle' && <label><input type="checkbox" checked={previewAngleValue}
          onChange={(event) => setPreviewAngleValue(event.target.checked)} /> <NativeText>Show value</NativeText></label>}
        <div className="style-editor-native-preview-items">
          {selected.map((variant) => {
            const genericPreview = <div className={`fray-native-${component}-preview`} data-fray-variant={variant.id}
              data-fray-arrival={component === 'container' && hasContainerArrivalFlash(variant) ? '' : undefined}
              data-fray-monochrome={component === 'container' && hasContainerArrivalFlash(variant) &&
                (variant.id === 'fray-container-default' || !variantDeclarationValue(variant.styles.default, 'color')) ? '' : undefined}
              role={component === 'panel' ? 'region' : component === 'status-icon' ? 'img' : undefined}
              aria-label={`${variant.name}, ${stateLabels[state]} preview`} tabIndex={state === 'disabled' ? -1 : 0}
              aria-disabled={state === 'disabled'}
              data-preview-enabled={state === 'enabled' ? '' : undefined}
              data-preview-disabled={state === 'disabled' ? '' : undefined}
              data-preview-hover={state === 'hover' ? '' : undefined}
              data-preview-pressed={state === 'pressed' ? '' : undefined}
              data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
              data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}>
              {component === 'status-icon' ? null : component === 'panel' ? <NativeText as="div" variant="fray-text-panel-title" className="panel-title">Panel</NativeText> :
                'Container'}
            </div>;
            return (
            <div className="style-editor-native-preview-item" key={variant.id}
              data-active={variant.id === previewVariant?.id}>
              <NativeText>{variant.name}</NativeText>
              {component === 'icon-button' ? <button type="button" className="fray-native-icon-button-preview" data-fray-variant={variant.id}
                aria-label={`${variant.name}, ${stateLabels[state]} preview`}
                data-preview-hover={state === 'hover' ? '' : undefined}
                data-preview-pressed={state === 'pressed' ? '' : undefined}
                data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}
                disabled={state === 'disabled'}><CloseIcon /></button> : component === 'button' ? <button type="button" className="fray-native-button-preview" data-fray-variant={variant.id}
                aria-label={`${variant.name}, ${stateLabels[state]} preview`}
                data-preview-hover={state === 'hover' ? '' : undefined}
                data-preview-pressed={state === 'pressed' ? '' : undefined}
                data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}
                disabled={state === 'disabled'}>Button</button> : component === 'text' ?
                <span className="fray-native-text-preview" data-fray-variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} tabIndex={state === 'disabled' ? -1 : 0}
                  aria-disabled={state === 'disabled'}
                  data-preview-enabled={state === 'enabled' ? '' : undefined}
                  data-preview-disabled={state === 'disabled' ? '' : undefined}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}>Text</span> :
                component === 'status-icon-menu' ?
                <NativeStatusIconMenu key={`${variant.id}:${menuPresentation}:${menuActivation}`}
                  className="fray-native-status-icon-menu-preview" variant={variant.id} presentation={menuPresentation} activation={menuActivation}
                  triggerLabel={`${variant.name}, ${stateLabels[state]} preview`}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed', focused: state === 'focused' || state === 'keyboardFocus',
                    keyboardFocus: state === 'keyboardFocus', disabled: state === 'disabled', enabled: state === 'enabled' }}>
                  <button type="button">First</button><button type="button">Second</button>
                </NativeStatusIconMenu> :
                component === 'segmented-control' ?
                <NativeSegmentedControl className="fray-native-segmented-control-preview" variant={variant.id}
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  options={[{ value: 'design', label: 'Design' }, { value: 'code', label: 'Code' }, { value: 'docs', label: 'Docs' }]}
                  value={previewText[variant.id] ?? 'design'}
                  onChange={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'angle' ?
                <NativeAngle className="fray-native-angle-preview" variant={variant.id}
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewSlider[variant.id] ?? 90} showValue={previewAngleValue}
                  onValueChange={(value) => setPreviewSlider((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'slider' ?
                <NativeSlider className="fray-native-slider-preview" variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewSlider[variant.id] ?? 50} strip={previewStrip}
                  onValueChange={(value) => setPreviewSlider((previous) => ({ ...previous, [variant.id]: value }))}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined} /> :
                component === 'scrollable-text' ?
                <NativeScrollableText className="fray-scrollable-text-preview" variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewText[variant.id] ?? '50px'}
                  rules={{ units: ['px', '%'], min: 0, max: 100, step: 1, decimals: 0 }}
                  onChange={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'accordion' ?
                <NativeAccordion className="fray-native-accordion-preview" variant={variant.id} title="Group"
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }}>
                  <NativeText>Group content</NativeText>
                </NativeAccordion> :
                component === 'autocomplete' ?
                <NativeAutocomplete className="fray-native-autocomplete-preview" variant={variant.id}
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  options={['First', 'Second', 'Third']} value={previewText[variant.id] ?? ''}
                  onChange={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  onSelect={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'dropdown' ?
                <NativeDropdown className="fray-native-dropdown-preview" variant={variant.id}
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  options={[{ value: 'first', label: 'First' }, { value: 'second', label: 'Second' }]}
                  value={previewText[variant.id] ?? 'first'}
                  onChange={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'color-field' ?
                <NativeColorField className="fray-native-color-field-preview" variant={variant.id}
                  label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewText[variant.id] ?? '#6699cc80'}
                  onChange={(value) => setPreviewText((previous) => ({ ...previous, [variant.id]: value }))}
                  previewState={{ hover: state === 'hover', pressed: state === 'pressed',
                    focused: state === 'focused' || state === 'keyboardFocus', keyboardFocus: state === 'keyboardFocus' }} /> :
                component === 'text-field' && variant.id === 'fray-text-field-labeled' ?
                <NativeLabeledTextField label="Label" className="fray-native-text-field-preview" variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewText[variant.id] ?? 'Text'} onChange={(event) => {
                    const value = event.target.value;
                    setPreviewText((previous) => ({ ...previous, [variant.id]: value }));
                  }}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined} /> :
                component === 'text-field' ?
                <NativeTextField className="fray-native-text-field-preview" variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  value={previewText[variant.id] ?? 'Text'} onChange={(event) => {
                    const value = event.target.value;
                    setPreviewText((previous) => ({ ...previous, [variant.id]: value }));
                  }}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined} /> :
                component === 'link' ?
                <NativeLink as="button" className="fray-native-link-preview" variant={variant.id}
                  aria-label={`${variant.name}, ${stateLabels[state]} preview`} disabled={state === 'disabled'}
                  data-preview-enabled={state === 'enabled' ? '' : undefined}
                  data-preview-disabled={state === 'disabled' ? '' : undefined}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}>Link</NativeLink> :
                component === 'process-indicator' ?
                <NativeProcessIndicator className="fray-native-process-indicator-preview" variant={variant.id}
                  selectedProcess={variant.previewProcess ?? 1}
                  label={`${variant.name}, ${stateLabels[state]} preview, ${processName(variant.previewProcess ?? 1)}`}
                  tabIndex={state === 'disabled' ? -1 : 0} aria-disabled={state === 'disabled'}
                  data-preview-enabled={state === 'enabled' ? '' : undefined}
                  data-preview-disabled={state === 'disabled' ? '' : undefined}
                  data-preview-hover={state === 'hover' ? '' : undefined}
                  data-preview-pressed={state === 'pressed' ? '' : undefined}
                  data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                  data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined} /> :
                component === 'container' && variant.id === 'fray-container-autocomplete-option' ?
                <NativeContainer variant="fray-container-autocomplete-list" style={{ display: 'contents' }}>{genericPreview}</NativeContainer> :
                genericPreview}
            </div>
            );
          })}
        </div>
      </div>
  );
}

/**
 * Renders variant selection, previews, management and state declaration editing.
 * Users need a way to edit and copy native component variants independently.
 * This view edits the Engine-backed registry like a set of named style cards.
 * See {@link buttonVariantHub} for validation and independent persistence.
 * @param props.component Component whose variants are edited.
 * @param props.onComponentChange Switches the editor without losing drafts.
 * @returns Native component variant editor.
 */
export function NativeComponentEditor({ component = 'button', onComponentChange }: {
  component?: ComponentKind;
  onComponentChange?: (component: ComponentKind) => void;
}): React.JSX.Element {
  const { hub, builtins, fallback, fallbackName, label: componentLabel, visible: defaultVisible } = nativeComponentCatalog[component];
  const snapshot = useSyncExternalStore(hub.subscribe, hub.current);
  const showPrompt = usePrompts();
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set(defaultVisible));
  const [sourceId, setSourceId] = useState(fallback);
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState('');
  const [state, setState] = useState<ButtonVariantState>('default');
  const [previewId, setPreviewId] = useState(fallback);
  const [error, setError] = useState('');
  const [localDrafts, setLocalDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const sharedDrafts = useContext(ComponentDraftContext);
  const drafts = sharedDrafts?.drafts[component] ?? localDrafts;
  /** Updates this component's scratchpad without disturbing other component editors. @param update Draft map or updater. */
  function setDrafts(update: React.SetStateAction<ReadonlyMap<string, Draft>>): void {
    if (!sharedDrafts) {
      setLocalDrafts(update);
      return;
    }
    sharedDrafts.setDrafts((previous) => {
      const current = previous[component] ?? localDrafts;
      const next = typeof update === 'function' ? update(current) : update;
      return { ...previous, [component]: next };
    });
  }
  const [localResetSignal, setResetSignal] = useState<{ id: string; revision: number } | null>(null);
  const resetSignal = sharedDrafts?.resets[component] ?? localResetSignal;
  const source = snapshot.variants.find((variant) => variant.id === sourceId);
  const selected = snapshot.variants.filter((variant) => visible.has(variant.id));
  const previewVariant = selected.find((variant) => variant.id === previewId) ?? selected[0];

  /**
   * Creates and selects an independent copy of the chosen variant.
   * The original remains unchanged and validation failures stay visible beside the form.
   * A copy is a new style card; see {@link buttonVariantHub.copy}.
   * @param event Copy form submission.
   */
  function createVariant(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      const id = hub.copy(sourceId, newName);
      setVisible((previous) => new Set([...previous, id]));
      setSourceId(id);
      setNewName('');
      setRename('');
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Renames the selected custom variant without replacing its current styles.
   * Reading the latest registry prevents a stale form from overwriting newer style edits.
   * The stable ID stays the same, like changing a card's label.
   * See {@link buttonVariantHub.update} for validation and persistence.
   * @param event Rename form submission.
   */
  function renameVariant(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      const current = hub.current().variants.find((variant) => variant.id === sourceId);
      if (!current) throw new Error('The selected variant is no longer available.');
      hub.update(current.id, rename, current.styles);
      setRename('');
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Requests confirmation before removing a custom variant and retaining its existing references.
   * Components that still reference it use the registered fallback and report the missing variant.
   * The prompt is a final check before retiring a card; see {@link buttonVariantHub.remove}.
   * @param variant Variant to remove.
   */
  function confirmDelete(variant: ButtonVariant): void {
    showPrompt({
      title: `Delete ${component} variant?`,
      description: `Delete "${variant.name}"? ${componentLabel} instances using it will fall back to ${fallbackName} and report the missing variant.`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'delete' }],
      onResponse: (response) => {
        if (response !== 'delete') return;
        try {
          hub.remove(variant.id);
          setVisible((previous) => {
            const next = new Set(previous);
            next.delete(variant.id);
            return next;
          });
          setDrafts((previous) => {
            const next = new Map(previous);
            for (const key of next.keys()) if (key.startsWith(`${variant.id}:`)) next.delete(key);
            return next;
          });
          setSourceId((previous) => previous === variant.id ? fallback : previous);
          setRename('');
          setError('');
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : String(problem));
        }
      },
    });
  }

  /**
   * Confirms restoration of one built-in variant to its packaged defaults.
   * Resetting also discards its unfinished drafts so they cannot restore removed edits.
   * This clears the variant's annotations; see {@link buttonVariantHub.resetBuiltIn}.
   * @param variant Built-in variant to reset.
   */
  function confirmReset(variant: ButtonVariant): void {
    showPrompt({
      title: `Reset ${component} variant?`,
      description: `Reset "${variant.name}" to Fray defaults? Its edits and unfinished drafts will be discarded.`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Reset', value: 'reset' }],
      onResponse: (response) => {
        if (response !== 'reset') return;
        try {
          if (sharedDrafts) sharedDrafts.resetVariant(component, variant.id);
          else hub.resetBuiltIn(variant.id);
          setDrafts((previous) => {
            const next = new Map(previous);
            for (const key of next.keys()) if (key.startsWith(`${variant.id}:`)) next.delete(key);
            return next;
          });
          setResetSignal((previous) => ({ id: variant.id, revision: (previous?.revision ?? 0) + 1 }));
          setError('');
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : String(problem));
        }
      },
    });
  }

  /**
   * Applies valid CSS declarations and keeps invalid or incomplete text as a local draft.
   * The registry remains on its last valid version while a user edits a state.
   * Each variant-state pair gets its own scratch card; see {@link buttonVariantHub.update}.
   * @param variantId Edited variant identifier.
   * @param selectedState Edited interaction state.
   * @param value Draft CSS declarations.
   */
  function editState(variantId: string, selectedState: ButtonVariantState, value: string): void {
    const key = `${variantId}:${selectedState}`;
    try {
      const current = hub.current().variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error('The selected variant is no longer available.');
      if (variantId.startsWith('custom-'))
        hub.update(variantId, current.name, { ...current.styles, [selectedState]: value });
      else hub.updateBuiltInState(variantId, selectedState, value);
      setDrafts((previous) => {
        const next = new Map(previous);
        next.delete(key);
        return next;
      });
    } catch (problem) {
      setDrafts((previous) => new Map(previous).set(key, {
        value, error: problem instanceof Error ? problem.message : String(problem),
      }));
    }
  }

  return (
    <div className="style-editor style-editor-native">
      <div className="style-editor-native-content">
      <div className="style-editor-native-header">
      <div className="style-editor-native-toolbar">
      {onComponentChange && <>
        <NativeDropdown label="Style component" value={component}
          options={Object.entries(nativeComponentCatalog).map(([value, entry]) => ({ value, label: entry.label }))}
          onChange={(value) => {
            const next = (Object.keys(nativeComponentCatalog) as ComponentKind[]).find((key) => key === value);
            if (!next) throw new Error('Unknown style component.');
            onComponentChange(next);
          }} />
      </>}
      <details className="style-editor-native-management">
        <summary><NativeText>Manage variants</NativeText></summary>
        <fieldset className="style-editor-variant-picker">
        <legend><NativeText>Visible variants</NativeText></legend>
        {snapshot.variants.map((variant) => (
          <label key={variant.id}>
            <input type="checkbox" checked={visible.has(variant.id)} onChange={(event) => {
              const checked = event.target.checked;
              setVisible((previous) => {
                const next = new Set(previous);
                if (checked) next.add(variant.id); else next.delete(variant.id);
                return next;
              });
            }} />
            <NativeText>{variant.name}</NativeText>
          </label>
        ))}
        </fieldset>
        <div className="style-editor-variant-management">
        <label><NativeText>Variant</NativeText>
          <NativeDropdown label="Variant to manage" value={source ? sourceId : ''} disabled={!snapshot.ready}
            options={[...(!source ? [{ value: '', label: 'Select a variant' }] : []),
              ...snapshot.variants.map((variant) => ({ value: variant.id, label: variant.name }))]}
            onChange={(value) => { setSourceId(value); setRename(''); setError(''); }} />
        </label>
        <form onSubmit={createVariant}>
          <label><NativeText>New variant name</NativeText>
            <input aria-label="New variant name" value={newName} disabled={!snapshot.ready || !source}
              onChange={(event) => setNewName(event.target.value)} />
          </label>
          <NativeButton type="submit" variant="fray-button-small" disabled={!snapshot.ready || !source || !newName.trim()}>
            Create copy
          </NativeButton>
        </form>
        {source?.id.startsWith('custom-') && (
          <form onSubmit={renameVariant}>
            <label><NativeText>Rename variant</NativeText>
              <input aria-label="Rename variant" value={rename} placeholder={source.name} disabled={!snapshot.ready}
                onChange={(event) => setRename(event.target.value)} />
            </label>
            <NativeButton type="submit" variant="fray-button-small" disabled={!snapshot.ready || !rename.trim()}>Rename</NativeButton>
            <NativeButton type="button" variant="fray-button-small" disabled={!snapshot.ready}
              onClick={() => confirmDelete(source)}>Delete</NativeButton>
          </form>
        )}
        {source && !source.id.startsWith('custom-') && (
          <NativeButton type="button" variant="fray-button-small" disabled={!snapshot.ready}
            onClick={() => confirmReset(source)}>Reset to defaults</NativeButton>
        )}
        {error && <p className="style-editor-error" role="alert">{error}</p>}
        </div>
      </details>
      <label className="style-editor-native-state"><NativeText>State</NativeText>
        <NativeDropdown label={`${componentLabel} variant state`} value={state}
          options={editorStates.map((value) => ({ value, label: stateLabels[value] }))}
          onChange={(value) => {
            const next = buttonVariantStates.find((candidate) => candidate === value);
            if (!next) throw new Error('Unknown component variant state.');
            setState(next);
          }} />
      </label>
      </div>
      {!snapshot.ready && <p role="status">Loading {component} variants...</p>}
      {snapshot.error && <p className="style-editor-error" role="alert">{snapshot.error}</p>}
      {drafts.size > 0 && <p className="style-editor-error" role="alert">An invalid state CSS draft needs attention. Open State CSS to edit it.</p>}
      {!selected.length && <p role="status">Choose variants in Manage variants to preview and edit.</p>}
      <NativeComponentPreviews component={component} selected={selected} state={state} previewId={previewVariant?.id ?? ''} />
      </div>
      <NativeComponentProperties variants={selected} hub={hub} builtins={builtins} component={component} state={state} ready={snapshot.ready}
        hasDraft={(variantId, selectedState) => drafts.has(`${variantId}:${selectedState}`)}
        hasAnyDraft={drafts.size > 0}
        resetSignal={resetSignal}
        previewId={previewVariant?.id ?? ''} onPreviewVariant={setPreviewId} />
      <details className="style-editor-native-css">
      <summary><NativeText>State CSS</NativeText></summary>
      <p className="style-editor-native-hint">
        Previews show the selected state and respond to interaction.
      </p>
      <div className="style-editor-native-variants">
        {selected.map((variant) => {
          const draft = drafts.get(`${variant.id}:${state}`);
          const builtin = !variant.id.startsWith('custom-');
          return (
            <section key={variant.id} className="style-editor-native-variant" aria-label={variant.name}
              onMouseEnter={() => setPreviewId(variant.id)} onFocusCapture={() => setPreviewId(variant.id)}>
              <h4><NativeText>{variant.name}</NativeText></h4>
              <details>
                <summary><NativeText>{stateLabels[state]} CSS {builtin && '(built-in overrides)'}</NativeText></summary>
                {builtin && <p>These declarations override the packaged defaults for this state.</p>}
                <label><NativeText>{stateLabels[state]} declarations</NativeText>
                  <textarea aria-label={`${variant.name} ${stateLabels[state]} CSS`}
                    value={draft?.value ?? (builtin ? snapshot.builtInOverrides.find((item) => item.id === variant.id)?.styles[state] ?? '' : variant.styles[state])} disabled={!snapshot.ready}
                    aria-invalid={!!draft} onChange={(event) => editState(variant.id, state, event.target.value)} />
                </label>
              </details>
              {draft && <p className="style-editor-error" role="alert">{draft.error}</p>}
            </section>
          );
        })}
      </div>
      </details>
      </div>
    </div>
  );
}
