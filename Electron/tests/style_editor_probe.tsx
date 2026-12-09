import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ColorField } from '@orshot/colorshot/react';
import { NotificationProvider, useNotifications, type NotificationOptions } from '../renderer/notifications';
import { PromptProvider } from '../renderer/prompts';
import { buttonVariantHub, iconButtonVariantHub, containerVariantHub, panelVariantHub, statusIconVariantHub, statusIconMenuVariantHub, processIndicatorVariantHub, linkVariantHub, textFieldVariantHub, colorFieldVariantHub, dropdownVariantHub, autocompleteVariantHub, accordionVariantHub, scrollableTextVariantHub, sliderVariantHub, textVariantHub, type ButtonVariantOperation, type ComponentKind } from '../renderer/component_variant_hub';
import { builtInAccordionVariants, builtInAutocompleteVariants, builtInButtonVariants, builtInContainerVariants, builtInDropdownVariants, builtInLinkVariants, builtInStatusIconVariants, builtInStatusIconMenuVariants, builtInTextVariants, parseButtonVariants, updateVariantDeclaration, variantDeclarationValue } from '../renderer/component_variants';
import { NativeButton } from '../renderer/native_button';
import { NativeIconButton } from '../renderer/native_icon_button';
import { NativeContainer } from '../renderer/native_container';
import { ConsoleCommandEntry } from '../renderer/console_command_entry';
import type { FrayBridge } from '../shared/types';
import { NativeStatusIcon } from '../renderer/native_status_icon';
import { NativeStatusIconMenu } from '../renderer/native_status_icon_menu';
import { NativeProcessIndicator } from '../renderer/native_process_indicator';
import { NativeLink } from '../renderer/native_link';
import { NativeLabeledTextField, NativeTextField } from '../renderer/native_text_field';
import { NativeColorField } from '../renderer/native_color_field';
import { NativeDropdown } from '../renderer/native_dropdown';
import { NativeAutocomplete } from '../renderer/native_autocomplete';
import { NativeAccordion } from '../renderer/native_accordion';
import { systemFontsHub } from '../renderer/system_fonts_hub';
import { NativeScrollableText } from '../renderer/native_scrollable_text';
import { NativeSlider } from '../renderer/native_slider';
import { FraySlider } from '../renderer/basic_components';
import { ComponentDraftContext, NativeComponentEditor, NativeComponentPreviews, nativeComponentCatalog, type Draft } from '../renderer/native_component_editor';
import { copyComponentPropertyDrafts, NativeComparisonProperties, type ComponentPropertyColumn } from '../renderer/native_component_properties';
import { stylePropertyDefault } from '../renderer/style_property_defaults';
import { getStylePropertyKeywords } from '../renderer/style_property_keywords';
import { StyleEditorFront } from '../renderer/style_editor';
import { styleWorkbenchHub, type StyleWorkbenchEdit } from '../renderer/style_workbench_hub';
import { initialStyleWorkbenchColumns } from '../renderer/style_workbench_state';
import Panel, { PanelHeaderContext } from '../renderer/panel';
import { panelKindOf } from '../renderer/panel_kinds';
import { styleEditorPanelType } from '../renderer/panel_types';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Keeps the component editor's existing isolated tests independent of the public comparison UI.
 * The legacy editor still exercises registry and CSS behavior without being exposed in the panel.
 * Opened editors remain mounted like separate notebooks; see {@link NativeComponentEditor}.
 * @returns Fixture for component editor tests.
 */
function CompactEditorProbe(): React.JSX.Element {
  const [component, setComponent] = React.useState<ComponentKind>('button');
  const [opened, setOpened] = React.useState<ReadonlySet<ComponentKind>>(new Set(['button']));
  const [drafts, setDrafts] = React.useState<Partial<Record<ComponentKind, ReadonlyMap<string, Draft>>>>({});
  const [resets, setResets] = React.useState<Partial<Record<ComponentKind, { id: string; revision: number }>>>({});
  const host = React.useRef<HTMLDivElement>(null);
  const focus = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    host.current?.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]')?.focus();
  }, [component]);
  return <div ref={host} className="style-editor-host">
    <ComponentDraftContext.Provider value={{ drafts, setDrafts, resets, resetVariant: (kind, id) => {
      nativeComponentCatalog[kind].hub.resetBuiltIn(id);
      setDrafts((previous) => {
        const next = new Map(previous[kind] ?? []);
        for (const key of next.keys()) if (key.startsWith(`${id}:`)) next.delete(key);
        return { ...previous, [kind]: next };
      });
      setResets((previous) => ({ ...previous, [kind]: { id, revision: (previous[kind]?.revision ?? 0) + 1 } }));
    } }}>
      {[...opened].map((kind) => <div className="style-editor-page" data-component-editor={kind}
        key={kind} hidden={component !== kind}>
        <NativeComponentEditor component={kind} onComponentChange={(next) => {
          focus.current = next !== component;
          setOpened((previous) => new Set(previous).add(next));
          setComponent(next);
        }} />
      </div>)}
    </ComponentDraftContext.Provider>
  </div>;
}

/**
 * Sends an input event through React's controlled input handling.
 * @param element Input element to edit.
 * @param value New text.
 */
function editText(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  check(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement,
    `Expected an input for ${value}, got ${element?.outerHTML ?? 'nothing'}`);
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  check(setter, 'Native input setter unavailable');
  flushSync(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Opens a property's CSS input in the requested comparison column.
 * The default graphical side may have no text input; see {@link NativeComparisonProperties}.
 * @param host Editor fixture.
 * @param label Accessible property label.
 * @param index Matching column index.
 * @returns The CSS input.
 */
function propertyCssInput(host: HTMLElement, label: string, index = 0): HTMLInputElement {
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-mode-button'))
    .filter((button) => button.getAttribute('aria-label') === `Edit CSS for ${label}` ||
      button.getAttribute('aria-label') === `Use graphical control for ${label}`);
  const button = buttons[index];
  check(button, `CSS toggle missing for ${label}`);
  const cell = button.closest<HTMLElement>('.style-editor-property-value');
  check(cell, `Property cell missing for ${label}`);
  if (button.getAttribute('aria-pressed') === 'false') flushSync(() => button.click());
  const input = Array.from(cell.querySelectorAll<HTMLInputElement>('input'))
    .find((element) => element.getAttribute('aria-label') === label);
  check(input, `CSS input missing for ${label}`);
  return input;
}

/**
 * Selects an option through a dropdown's rendered list.
 * The probes must exercise the same interaction as users rather than mutate a hidden select.
 * This opens the menu and chooses its matching card; see {@link NativeDropdown}.
 * @param dropdown Dropdown trigger.
 * @param value Option value.
 */
function selectDropdown(dropdown: HTMLButtonElement, value: string): void {
  flushSync(() => dropdown.click());
  const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
  const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    .find((item) => item.dataset.value === value);
  check(option && option.getAttribute('aria-disabled') !== 'true',
    `Dropdown ${dropdown.getAttribute('aria-label')} is missing enabled option ${value}`);
  flushSync(() => option.click());
}

/**
 * Reads a dropdown's available option labels and values.
 * Menus are portaled and only exist while open; see {@link selectDropdown}.
 * @param dropdown Dropdown trigger.
 * @returns The rendered option labels and values.
 */
function dropdownOptions(dropdown: HTMLButtonElement): { value: string; label: string }[] {
  flushSync(() => dropdown.click());
  const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
  check(list, 'Dropdown options are missing');
  const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'),
    (option) => ({ value: option.dataset.value ?? '', label: option.textContent ?? '' }));
  flushSync(() => dropdown.click());
  return options;
}

/**
 * Checks the current choice in a portaled property menu without saving it.
 * Implicit defaults should be identifiable like authored values; see {@link selectDropdown}.
 * @param dropdown Dropdown trigger.
 * @param value Expected selected option.
 */
function checkDropdownSelection(dropdown: HTMLButtonElement, value: string): void {
  flushSync(() => dropdown.click());
  const list = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
  const selected = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]') ?? []);
  check(selected.length === 1 && selected[0].dataset.value === value,
    `Dropdown ${dropdown.getAttribute('aria-label')} must select ${value}`);
  flushSync(() => dropdown.click());
}

/**
 * Verifies recovery requires confirmation and saves retained drafts against the new baseline.
 * The isolated sender acts as the Engine so no saved style data is touched.
 * It tests the recovery prompt and work order together; see {@link StyleEditorFront}.
 */
function testWorkbenchRecovery(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const edits: StyleWorkbenchEdit[] = [];
  let request = 0;
  styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  styleWorkbenchHub.setRequester((id = 0) => { request = id; });
  try {
    styleWorkbenchHub.announce({ columns: 'saved', drafts: '', epoch: 1, edit: 0, error: '' });
    styleWorkbenchHub.update('local', 'unfinished');
    styleWorkbenchHub.announce({ columns: 'saved', drafts: '', epoch: 1, edit: edits[0].edit, error: 'Rejected.' });
    flushSync(() => root.render(<PromptProvider><StyleEditorFront /></PromptProvider>));
    const retry = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Retry saving workbench');
    check(retry && host.textContent?.includes('Rejected.'), 'Workbench recovery error is not visible');
    flushSync(() => retry.click());
    let dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog, 'Recovery confirmation is missing');
    check(dialog.textContent?.includes('replace the selected application database'), 'Recovery confirmation does not explain replacement');
    const cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Recovery cancel button is missing');
    flushSync(() => cancel.click());
    check(!request, 'Cancelled recovery requested a snapshot');
    flushSync(() => retry.click());
    dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Retry');
    check(confirm, 'Recovery confirmation button is missing');
    flushSync(() => confirm.click());
    check(request > 0 && retry.disabled, 'Recovery did not request a snapshot');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'new saved', drafts: 'new saved draft',
      epoch: 1, edit: 0, snapshotId: request, error: '' }));
    const edit = edits[1];
    check(edit && edit.before === 'new saved' && edit.draftsBefore === 'new saved draft' &&
      edit.columns === 'local' && edit.drafts === 'unfinished', 'Recovery did not retain and rebase local work');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unfinished', epoch: 1, edit: edit.edit, error: '' }));
    check(!host.textContent?.includes('Retry saving workbench'), 'Recovered workbench still shows an error');
    styleWorkbenchHub.setSender(null);
    let failed = false;
    try { flushSync(() => styleWorkbenchHub.update('local', 'unsent draft')); } catch { failed = true; }
    check(failed && styleWorkbenchHub.current().drafts === 'unsent draft' && !!styleWorkbenchHub.current().error,
      'A missing sender must retain the attempted draft and report failure');
    styleWorkbenchHub.setSender((next) => edits.push(next));
    flushSync(() => styleWorkbenchHub.retry());
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unfinished', epoch: 1, edit: 0,
      snapshotId: request, error: '' }));
    const retryEdit = edits[2];
    check(retryEdit?.drafts === 'unsent draft', 'Retry did not retain the unsent draft');
    flushSync(() => styleWorkbenchHub.announce({ columns: 'local', drafts: 'unsent draft', epoch: 1,
      edit: retryEdit.edit, error: '' }));
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.setRequester(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Checks sparse built-in overrides for every native component catalog.
 * Unedited packaged declarations must remain in their original cascade rather than being re-emitted.
 * This checks each shelf's single edited note; see {@link nativeComponentCatalog}.
 */
function testSparseBuiltInOverrides(): void {
  for (const [kind, catalog] of Object.entries(nativeComponentCatalog)) {
    const previous = catalog.hub.current().builtInOverrides.find((item) => item.id === catalog.fallback)?.styles.default ?? '';
    const styleId = kind === 'scrollable-text' ? 'fray-scrollable-text-variants' : `fray-native-${kind}-variants`;
    try {
      flushSync(() => catalog.hub.updateBuiltInState(catalog.fallback, 'default', '--fray-test-sparse: 12px'));
      const sheet = document.querySelector<HTMLStyleElement>(`#${styleId}`)?.sheet;
      check(sheet, `Missing ${kind} variant stylesheet`);
      const matching = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && rule.selectorText.includes(`"${catalog.fallback}"`) &&
        rule.style.getPropertyValue('--fray-test-sparse') === '12px');
      check(matching.length === 1 && matching[0].style.length === 1,
        `${kind} override re-emitted unchanged packaged declarations`);
    } finally {
      flushSync(() => catalog.hub.updateBuiltInState(catalog.fallback, 'default', previous));
    }
  }
}

/**
 * Exercises size-dependent columns, retained drafts and Engine history reconciliation.
 * The simulated transport keeps this probe isolated from the user's saved registry.
 * It tests the real panel surface as a shared desk; see {@link StyleEditorFront}.
 */
async function testResponsiveWorkbench(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'height: 300px; width: 480px;';
  document.body.appendChild(host);
  const headerSlot = document.createElement('div');
  document.body.appendChild(headerSlot);
  const root = createRoot(host);
  const edits: StyleWorkbenchEdit[] = [];
  const resizeErrors: string[] = [];
  let nestedResizeObserver: ResizeObserver | null = null;
  const NativeResizeObserver = window.ResizeObserver;
  let synchronousResizeChanges = 0;
  window.ResizeObserver = class extends NativeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        const header = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
        const before = header && `${header.style.gridTemplateColumns}:${Array.from(header.children)
          .map((column) => column.getAttribute('data-visible')).join(',')}`;
        callback(entries, observer);
        const after = header && `${header.style.gridTemplateColumns}:${Array.from(header.children)
          .map((column) => column.getAttribute('data-visible')).join(',')}`;
        if (before !== after) synchronousResizeChanges++;
      });
    }
  };
  /** Captures browser resize-loop diagnostics during the isolated fixture. @param event Browser error. */
  const captureResizeError = (event: ErrorEvent): void => {
    if (event.message.includes('ResizeObserver loop')) resizeErrors.push(event.message);
  };
  window.addEventListener('error', captureResizeError);
  styleWorkbenchHub.setSender((edit) => edits.push(edit));
  styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
  /** Renders the editor while fullscreen is set, independently of its dimensions. @returns Editor fixture. */
  function Probe(): React.JSX.Element {
    return <PromptProvider>
      <PanelHeaderContext.Provider value={{ header: headerSlot, controls: null, active: true, expanded: false, fullscreen: true,
        setControlCount: () => {}, setHeaderOpen: () => {} }}><StyleEditorFront /></PanelHeaderContext.Provider>
    </PromptProvider>;
  }
  /**
   * Resizes the fixture and waits for container queries to update.
   * The same workbench must remain mounted independently of fullscreen.
   * This moves the wall around the desk; see {@link StyleEditorFront}.
   * @param width Editor width in pixels.
   * @param height Editor height in pixels.
   * @returns Completion after layout updates.
   */
  async function resize(width: number, height: number): Promise<void> {
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(host.querySelector<HTMLElement>('.style-editor-comparison')?.getClientRects().length,
      `Comparison workbench is missing at ${width} × ${height}`);
  }
  /** Confirms the latest independent edit with the simulated Engine. */
  function acknowledge(): void {
    const edit = edits[edits.length - 1];
    check(edit, 'Expected a workbench edit');
    flushSync(() => styleWorkbenchHub.announce({ ...edit, error: '' }));
  }
  try {
    flushSync(() => root.render(<Probe />));
    await resize(700, 800);
    const defaultHeader = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
    check(defaultHeader, 'Comparison header is missing');
    const defaultHeaderHeight = defaultHeader.offsetHeight;
    defaultHeader.style.flexBasis = '0px';
    const forcedMinimumHeight = defaultHeader.offsetHeight;
    defaultHeader.style.removeProperty('flex-basis');
    check(Math.abs(defaultHeaderHeight - forcedMinimumHeight) <= 1,
      `The header must open at its content-safe minimum: ${defaultHeaderHeight} vs ${forcedMinimumHeight}`);
    const defaultTop = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-top');
    const defaultPreview = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-preview');
    const defaultSample = defaultHeader.querySelector<HTMLElement>('.style-editor-native-preview');
    const defaultButton = defaultHeader.querySelector<HTMLElement>('.fray-native-button-preview');
    const defaultBottom = defaultHeader.querySelector<HTMLElement>('.style-editor-comparison-bottom');
    check(defaultTop && defaultPreview && defaultSample && defaultButton && defaultBottom &&
      defaultTop.getBoundingClientRect().bottom <= defaultPreview.getBoundingClientRect().top + 1 &&
      defaultPreview.getBoundingClientRect().bottom <= defaultBottom.getBoundingClientRect().top + 1 &&
      defaultSample.scrollHeight <= defaultSample.clientHeight + 1,
    'The default header must fit its controls and preview');
    defaultButton.style.minHeight = '100px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultHeader.offsetHeight > defaultHeaderHeight && defaultSample.scrollHeight <= defaultSample.clientHeight + 1,
      'The default header must grow to fit a larger preview');
    defaultButton.style.minHeight = '';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(Math.abs(defaultHeader.offsetHeight - defaultHeaderHeight) <= 1,
      'The default header must return to its minimum when the preview shrinks');
    await resize(700, 300);
    const categories = host.querySelectorAll<HTMLButtonElement>('.style-editor-comparison .style-editor-property-categories button');
    check(categories.length > 0 && Array.from(categories).every((button) =>
      button.classList.contains('fray-native-button') && button.dataset.frayVariant === 'fray-button-small'),
    'Property categories must use the small native button variant');
    const dimensions = Array.from(categories).find((button) => button.textContent === 'Dimensions');
    const background = Array.from(categories).find((button) => button.textContent === 'Background');
    check(dimensions && background, 'Category controls are missing');
    dimensions.style.transition = 'none';
    background.style.transition = 'none';
    check(dimensions.getAttribute('aria-pressed') === 'true' &&
      getComputedStyle(dimensions).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(dimensions.querySelector('.fray-native-text')!).color === 'rgb(0, 0, 0)',
    'The selected category must have a filled background and dark text');
    flushSync(() => background.click());
    check(background.getAttribute('aria-pressed') === 'true' && dimensions.getAttribute('aria-pressed') === 'false' &&
      getComputedStyle(background).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(background.querySelector('.fray-native-text')!).color === 'rgb(0, 0, 0)' &&
      getComputedStyle(dimensions).backgroundColor === 'rgba(0, 0, 0, 0)',
    'The fill must follow the selected category');
    flushSync(() => dimensions.click());
    const defaultWidth = host.querySelector<HTMLButtonElement>('.style-editor-comparison button[aria-label="Fray Button Medium width"]');
    check(defaultWidth?.classList.contains('fray-scrubbing-value'), 'Dimension properties must default to scrollable text');
    const width = propertyCssInput(host, 'Fray Button Medium width');
    check(!width.disabled, 'Comparison property control is missing');
    editText(width, 'invalid-value');
    acknowledge();
    const beforeCopy = styleWorkbenchHub.current().columns;
    const copy = host.querySelector<HTMLButtonElement>('[aria-label="Copy comparison column 1"]');
    check(copy, 'Copy column control is missing');
    flushSync(() => copy.click());
    acknowledge();
    const copied = styleWorkbenchHub.current().columns;
    propertyCssInput(host, 'Fray Button Medium width', 1);
    const widths = host.querySelectorAll<HTMLInputElement>('.style-editor-comparison [aria-label="Fray Button Medium width"]');
    check(widths.length === 2 && widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
      'Copied column did not receive an independent property draft');
    const headers = host.querySelectorAll<HTMLElement>('.style-editor-comparison-column');
    const valueColumns = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-property-row')
      ?.querySelectorAll<HTMLElement>('.style-editor-property-value');
    const propertyRow = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-property-row')!;
    const sharedTitle = propertyRow.querySelector<HTMLElement>('.style-editor-property-title');
    check(valueColumns?.length === 2 && sharedTitle &&
      propertyRow.querySelectorAll('.style-editor-property-title').length === 1 &&
      sharedTitle.querySelector('.style-editor-property-name')?.textContent === 'Width' &&
      sharedTitle.getBoundingClientRect().right <= valueColumns[0].getBoundingClientRect().left,
    'One shared property name must precede all value columns');
    check(Array.from(valueColumns).every((value) => {
      const input = value.querySelector<HTMLElement>('.style-editor-property-input');
      const field = input?.firstElementChild;
      const mode = input?.querySelector<HTMLElement>('.style-editor-property-mode');
      const modeButton = mode?.querySelector<HTMLButtonElement>('.style-editor-property-mode-button');
      return input && field && mode && modeButton &&
        Math.abs(mode.getBoundingClientRect().right - input.getBoundingClientRect().right) < 1 &&
        field.getBoundingClientRect().right <= modeButton.getBoundingClientRect().left &&
        !value.querySelector('.style-editor-property-variant-label');
    }), 'Each value must contain its right-aligned input without a repeated property name');
    const header = host.querySelector<HTMLElement>('.style-editor-comparison-columns');
    const top = headers[0].querySelector<HTMLElement>('.style-editor-comparison-top');
    const preview = headers[0].querySelector<HTMLElement>('.style-editor-comparison-preview');
    const bottom = headers[0].querySelector<HTMLElement>('.style-editor-comparison-bottom');
    const close = headers[0].querySelector<HTMLElement>('[aria-label="Remove comparison column 1"]');
    const plus = headers[0].querySelector<HTMLElement>('[aria-label="Copy comparison column 1"]');
    const selectors = headers[0].querySelectorAll<HTMLElement>('.style-editor-comparison-selectors .fray-native-dropdown');
    const propertyScroll = host.querySelector<HTMLElement>('.style-editor-comparison .style-editor-native-properties');
    check(header && top && preview && bottom && close && plus && selectors.length === 2 && propertyScroll,
      'Comparison header controls are missing');
    check(getComputedStyle(header).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      selectors[0].getBoundingClientRect().top < selectors[1].getBoundingClientRect().top &&
      close.getBoundingClientRect().left > selectors[0].getBoundingClientRect().left &&
      plus.getBoundingClientRect().top >= top.getBoundingClientRect().bottom - 1 &&
      plus.getBoundingClientRect().bottom <= bottom.getBoundingClientRect().top &&
      preview.getBoundingClientRect().top >= top.getBoundingClientRect().bottom,
    'Comparison header does not match the stacked selectors, centered preview, and bottom controls');
    const headerTop = header.getBoundingClientRect().top;
    propertyScroll.scrollTop = 100;
    check(propertyScroll.scrollTop > 0 && Math.abs(header.getBoundingClientRect().top - headerTop) < 1,
      'Property scrolling must not cover or move the transparent header');
    const divider = host.querySelector<HTMLElement>('[aria-label="Resize preview header"]');
    check(divider?.getClientRects().length && divider.getAttribute('role') === 'separator',
      'The preview header must have an accessible resize divider');
    const toggle = headerSlot.querySelector<HTMLButtonElement>('[aria-label="Toggle Style Editor header"]');
    check(toggle && toggle.getAttribute('aria-expanded') === 'true' && toggle.getAttribute('aria-controls') === header.id &&
      toggle.dataset.frayVariant === 'fray-icon-button-panel' && toggle.querySelector('[data-testid="ViewAgendaIcon"]') &&
      !host.querySelector('.style-editor-comparison-toggle'), 'The panel header toggle is missing');
    const editsBeforeToggle = edits.length;
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && !divider.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false' &&
      widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
    'Hiding the wide header must preserve property drafts and release its space');
    await resize(560, 300);
    check(!header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'Header visibility must survive resizing to a narrow panel');
    flushSync(() => toggle.click());
    check(header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'true' && edits.length === editsBeforeToggle,
      'Restoring the header must not save a workbench edit');
    await resize(700, 300);
    const editsBeforeHeaderResize = edits.length;
    const initialHeight = header.offsetHeight;
    let captured = false;
    divider.setPointerCapture = () => { captured = true; };
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 7, clientY: 100,
    })));
    check(captured, 'The divider did not capture the pointer');
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 7, buttons: 1, clientY: 120,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(Math.abs(header.offsetHeight - (initialHeight + 20)) <= 1,
      `Dragging the divider downward must enlarge the preview header: ${initialHeight} -> ${header.offsetHeight}`);
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 7, buttons: 1, clientY: 1000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(propertyScroll.offsetHeight >= 63, 'Dragging downward must leave room for the properties');
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })));
    const maximumHeight = header.offsetHeight;
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' })));
    check(Math.abs(header.offsetHeight - (maximumHeight - 10)) <= 1, 'ArrowUp must resize the header');
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    check(Math.abs(header.offsetHeight - maximumHeight) <= 1, 'ArrowDown must resize the header');
    const savedHeaderHeight = header.offsetHeight;
    const propertyHeight = propertyScroll.offsetHeight;
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && propertyScroll.offsetHeight > propertyHeight,
      'Hiding the header must give its space to the properties');
    flushSync(() => toggle.click());
    check(Math.abs(header.offsetHeight - savedHeaderHeight) <= 1,
      'Restoring the header must retain its resized height');
    check(edits.length === editsBeforeHeaderResize, 'Resizing the header must not save workbench edits');
    host.style.transform = 'scale(0.5)';
    host.style.transformOrigin = 'top left';
    const scaledHeight = header.offsetHeight;
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 8, clientY: 100,
    })));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 8, buttons: 1, clientY: 90,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8 })));
    check(Math.abs(header.offsetHeight - (scaledHeight - 20)) <= 1,
      'Dragging the divider must account for canvas zoom');
    host.style.transform = '';
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, isPrimary: true, button: 0, pointerId: 9, clientY: 100,
    })));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, isPrimary: true, pointerId: 9, buttons: 1, clientY: -1000,
    })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 9 })));
    for (const column of headers) {
      const topRect = column.querySelector<HTMLElement>('.style-editor-comparison-top')!.getBoundingClientRect();
      const previewRect = column.querySelector<HTMLElement>('.style-editor-comparison-preview')!.getBoundingClientRect();
      const bottomRect = column.querySelector<HTMLElement>('.style-editor-comparison-bottom')!.getBoundingClientRect();
      const sample = column.querySelector<HTMLElement>('.style-editor-native-preview')!;
      check(topRect.bottom <= previewRect.top + 1 && previewRect.bottom <= bottomRect.top + 1 &&
        sample.scrollHeight <= sample.clientHeight + 1 && header.scrollHeight <= header.clientHeight + 1,
      `The smallest header must fit its controls and preview: ${JSON.stringify({
        header: header.offsetHeight, headerScroll: header.scrollHeight, top: topRect.height, preview: previewRect.height,
        bottom: bottomRect.height, sample: sample.clientHeight, sampleScroll: sample.scrollHeight,
      })}`);
    }
    const sampleButton = headers[0].querySelector<HTMLElement>('.fray-native-button-preview');
    const samplePreview = headers[0].querySelector<HTMLElement>('.style-editor-native-preview');
    const comparisonScroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
    check(sampleButton && samplePreview && comparisonScroll, 'Resizable preview fixture is missing');
    const minimumHeaderHeight = header.offsetHeight;
    sampleButton.style.minHeight = '100px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(header.offsetHeight > minimumHeaderHeight && samplePreview.scrollHeight <= samplePreview.clientHeight + 1 &&
      propertyScroll.offsetHeight >= 63, 'The header minimum must grow with a larger preview while retaining the property area');
    sampleButton.style.minHeight = '400px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(samplePreview.scrollHeight <= samplePreview.clientHeight + 1 && comparisonScroll.scrollHeight > comparisonScroll.clientHeight,
      'An oversized preview must fit its header and allow access to the properties by scrolling');
    comparisonScroll.scrollTop = comparisonScroll.scrollHeight;
    check(comparisonScroll.scrollTop > 0 && propertyScroll.getBoundingClientRect().top < comparisonScroll.getBoundingClientRect().bottom,
      'Properties must remain accessible when the header exceeds the available height');
    sampleButton.style.minHeight = '';
    comparisonScroll.scrollTop = 0;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const minimumBeforeSelector = header.offsetHeight;
    selectors[0].style.paddingBlock = '20px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(header.offsetHeight > minimumBeforeSelector && header.scrollHeight <= header.clientHeight + 1,
      'The header minimum must grow with larger selector controls');
    selectors[0].style.paddingBlock = '';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    await resize(779, 300);
    check(copy.disabled, 'A third column must not fit one pixel below the width threshold');
    const editsAtLimit = edits.length;
    flushSync(() => copy.click());
    check(edits.length === editsAtLimit && host.querySelectorAll('.style-editor-comparison-column').length === 2,
      'A disabled copy button must not add a column');
    await resize(780, 300);
    check(!copy.disabled, 'A third column must fit at the exact width threshold');
    const copySecond = host.querySelector<HTMLButtonElement>('[aria-label="Copy comparison column 2"]');
    check(copySecond && !copySecond.disabled, 'Second column copy control is unavailable');
    flushSync(() => copySecond.click());
    acknowledge();
    check(host.querySelectorAll('.style-editor-comparison-column').length === 3 && copy.disabled,
      'Copying to capacity must disable further additions');
    nestedResizeObserver = new ResizeObserver(() => {});
    for (const element of host.querySelectorAll('.style-editor-comparison-column, .style-editor-comparison-columns'))
      nestedResizeObserver.observe(element);
    for (const panelWidth of [779, 780, 700, 560, 561, 780, 779, 780])
      await resize(panelWidth, 300);
    check(resizeErrors.length === 0, `Resizing the workbench caused observer errors: ${resizeErrors.join(', ')}`);
    check(synchronousResizeChanges === 0, 'ResizeObserver callbacks must not synchronously change the observed layout');
    const savedThreeColumns = styleWorkbenchHub.current().columns;
    const savedThreeDrafts = styleWorkbenchHub.current().drafts;
    const editsBeforeResize = edits.length;
    for (const panelWidth of [779, 700, 600]) {
      await resize(panelWidth, 300);
      const visibleHeaders = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column'))
        .filter((element) => element.getClientRects().length);
      const visibleValues = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
        .filter((element) => element.getClientRects().length);
      const scroll = host.querySelector<HTMLElement>('.style-editor-comparison-scroll');
      check(visibleHeaders.length === 2 && visibleValues.length === 2 &&
        visibleHeaders[1].getAttribute('aria-label') === 'Comparison column 3' &&
        visibleValues.every((value) => value.getBoundingClientRect().width > 0) &&
        scroll && scroll.scrollWidth <= scroll.clientWidth + 1,
      `At ${panelWidth}px, only fitting columns may be displayed: ${JSON.stringify({
        headers: visibleHeaders.map((element) => [element.getAttribute('aria-label'), element.getBoundingClientRect().left]),
        values: visibleValues.map((element) => element.getBoundingClientRect().left),
        scrollWidth: scroll?.scrollWidth, clientWidth: scroll?.clientWidth,
      })}`);
      check(styleWorkbenchHub.current().columns === savedThreeColumns && styleWorkbenchHub.current().drafts === savedThreeDrafts,
        'Resizing must not remove comparison columns or drafts');
    }
    await resize(560, 241);
    check(Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
      .filter((element) => element.getClientRects().length).length === 3 &&
      host.querySelector<HTMLElement>('[aria-label="Comparison column 3"]')?.getClientRects().length,
    'Narrow and tall must retain property navigation for hidden columns and the active preview');
    const narrowProperty = host.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value');
    const narrowTitle = narrowProperty?.closest('.style-editor-property-row')?.querySelector<HTMLElement>('.style-editor-property-title');
    const narrowInput = narrowProperty?.querySelector<HTMLElement>('.style-editor-property-input');
    check(narrowProperty && narrowTitle && narrowInput &&
      narrowTitle.getBoundingClientRect().right <= narrowInput.getBoundingClientRect().left &&
      narrowTitle.querySelector<HTMLElement>('.style-editor-property-name')?.textContent === 'Width',
    'Narrow properties must keep one shared property name beside the stacked inputs');
    await resize(560, 240);
    const narrowValues = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'))
      .filter((element) => element.getClientRects().length);
    check(narrowValues.length === 1 && narrowValues[0].dataset.active === 'true',
      'Narrow and short must show only the active property value even with hidden columns');
    check(edits.length === editsBeforeResize, 'Resizing must not save changes to the Engine');
    await resize(600, 300);
    const secondVisibleValue = host.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value[data-comparison-visible="true"]');
    check(secondVisibleValue, 'The first fitting property value is missing');
    flushSync(() => secondVisibleValue.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    check(host.querySelector<HTMLElement>('[aria-label="Comparison column 2"]')?.getClientRects().length &&
      host.querySelector<HTMLElement>('[aria-label="Comparison column 3"]')?.getClientRects().length,
    'Moving between visible columns must not unexpectedly shift the visible group');
    check(!host.querySelector('[aria-label="Visible comparison column"]'),
      'The comparison column dropdown must not appear when columns are hidden');
    await resize(560, 300);
    const firstPreview = host.querySelector<HTMLElement>(
      '.style-editor-property-row[data-current="true"] .style-editor-property-value:first-child');
    check(firstPreview?.getClientRects().length, 'Hidden columns must remain selectable in the narrow property list');
    flushSync(() => firstPreview.focus());
    await resize(600, 300);
    check(host.querySelector<HTMLElement>('[aria-label="Comparison column 1"]')?.getClientRects().length &&
      !host.querySelector<HTMLElement>('[aria-label="Comparison column 3"]')?.getClientRects().length,
    'Selecting a column in the narrow layout must bring it into the fitting group');
    await resize(780, 300);
    check(Array.from(host.querySelectorAll<HTMLElement>('.style-editor-comparison-column')).every((element) => element.getClientRects().length) &&
      !host.querySelector('[aria-label="Visible comparison column"]'),
    'Growing to the exact threshold must restore all columns');
    const selectable = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    flushSync(() => selectable[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => selectable[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    const selectionLine = host.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-line')!;
    check(selectionLine.getAttribute('data-row-selected') === 'false', 'A row with an unselected visible value must remain partially selected');
    await resize(600, 300);
    check(selectionLine.getAttribute('data-row-selected') === 'true',
      'Hiding the unselected column must promote the remaining selected values to a whole row');
    await resize(780, 300);
    check(selectionLine.getAttribute('data-row-selected') === 'false',
      'Showing an unselected column must return the property to individual value selection');
    flushSync(() => selectable[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const removeThird = host.querySelector<HTMLButtonElement>('[aria-label="Remove comparison column 3"]');
    check(removeThird, 'Third column remove control is missing');
    flushSync(() => removeThird.click());
    acknowledge();
    check(!copy.disabled && host.querySelectorAll('.style-editor-comparison-column').length === 2,
      'Removing a column must restore capacity');
    const secondComponent = headers[1].querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(secondComponent, 'Second component selector is missing');
    flushSync(() => secondComponent.focus());
    await resize(560, 241);
    check(headers[0].getClientRects().length === 0 && headers[1].getClientRects().length > 0,
      'Narrow and tall must show only the active comparison header');
    const narrowCopy = headers[1].querySelector<HTMLElement>('[aria-label="Copy comparison column 2"]');
    const narrowRemove = headers[1].querySelector<HTMLElement>('[aria-label="Remove comparison column 2"]');
    check(narrowCopy && !narrowCopy.getClientRects().length && narrowRemove?.getClientRects().length,
      'Single-preview mode must hide the copy button while retaining the remove button');
    check(toggle.getClientRects().length > 0 && toggle.getAttribute('aria-expanded') === 'true',
      'Narrow preview toggle is missing');
    flushSync(() => toggle.click());
    check(!header.getClientRects().length && !divider.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'Hiding the preview must release its header space');
    await resize(700, 300);
    check(!header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'false',
      'A header hidden in the narrow layout must remain hidden when widened');
    await resize(560, 241);
    flushSync(() => toggle.click());
    check(header.getClientRects().length && toggle.getAttribute('aria-expanded') === 'true',
      'Hidden preview could not be restored');
    await resize(560, 240);
    const columnPicker = host.querySelector<HTMLButtonElement>('.style-editor-comparison [aria-label="Compact variant"]');
    check(!header.getClientRects().length && toggle.getClientRects().length && toggle.disabled &&
      toggle.getAttribute('aria-expanded') === 'false' && columnPicker?.getClientRects().length,
      'Narrow and short must show a column selector without the preview');
    check(!divider.getClientRects().length, 'The resize divider must be hidden in short layouts');
    const firstColumnId = JSON.parse(styleWorkbenchHub.current().columns).columns[0].id;
    selectDropdown(columnPicker, firstColumnId);
    check(widths[0].getClientRects().length && !widths[1].getClientRects().length,
      'Narrow and short must show only the selected column value');
    await resize(561, 240);
    check(!header.getClientRects().length && !columnPicker.getClientRects().length &&
      widths[0].getClientRects().length && widths[1].getClientRects().length,
    'Wide and short must show the shared value row without previews');
    await resize(561, 241);
    check(headers[0].getClientRects().length && headers[1].getClientRects().length &&
      widths[0].value === 'invalid-value' && widths[1].value === 'invalid-value',
    'Wide and tall must restore both columns and their drafts');
    check(plus.getClientRects().length && narrowCopy.getClientRects().length,
      'Copy buttons must return when the editor becomes wide');
    await resize(700, 300);
    editText(widths[1], 'different-invalid');
    acknowledge();
    check(widths[0].value === 'invalid-value' && String(widths[1].value) === 'different-invalid',
      'Copied column drafts are not independent');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(component, 'Second component selector is missing');
    selectDropdown(component, 'text');
    acknowledge();
    const state = host.querySelector<HTMLButtonElement>('[aria-label="State for column 2"]');
    check(state, 'Second state selector is missing');
    selectDropdown(state, 'hover');
    acknowledge();
    check(host.querySelector('[aria-label="Fray Text Default, Hover preview"]'), 'Independent text hover preview is missing');
    selectDropdown(component, 'button');
    acknowledge();
    selectDropdown(state, 'default');
    acknowledge();
    check(host.querySelectorAll<HTMLInputElement>('.style-editor-comparison [aria-label="Fray Button Medium width"]')[1]?.value === 'different-invalid',
      'Switching components discarded a column draft');
    const remove = host.querySelector<HTMLButtonElement>('[aria-label="Remove comparison column 2"]');
    check(remove, 'Remove column control is missing');
    flushSync(() => remove.click());
    acknowledge();
    const history = styleWorkbenchHub.historyState();
    flushSync(() => { check(styleWorkbenchHub.restoreHistory(copied, history.epoch, history.version), 'History restore failed'); });
    check(host.querySelectorAll<HTMLInputElement>('.style-editor-comparison [aria-label="Fray Button Medium width"]')[1]?.value === 'different-invalid',
      'Restoring a removed column discarded its newer draft');
    const redo = styleWorkbenchHub.historyState();
    flushSync(() => { check(styleWorkbenchHub.restoreHistory(beforeCopy, redo.epoch, redo.version), 'History redo failed'); });
    check(host.querySelectorAll('.style-editor-comparison-column').length === 1, 'History did not remove the column again');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'min-width: 41px'));
    const reset = host.querySelector<HTMLButtonElement>('[aria-label="Reset variant for column 1"]');
    check(reset && !reset.disabled, 'Built-in comparison reset is missing');
    flushSync(() => reset.click());
    let dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog, 'Comparison reset confirmation is missing');
    const cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Comparison reset cancellation is missing');
    flushSync(() => cancel.click());
    check(styleWorkbenchHub.current().drafts.includes('different-invalid'), 'Cancelled reset discarded drafts');
    flushSync(() => reset.click());
    dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Reset');
    check(confirm, 'Comparison reset confirmation is missing');
    flushSync(() => confirm.click());
    acknowledge();
    check(!styleWorkbenchHub.current().drafts.includes('invalid'), 'Reset did not clear drafts from all comparison columns');
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Reset did not restore the packaged variant');
    let custom = '';
    flushSync(() => { custom = buttonVariantHub.copy('fray-button-medium', 'Comparison reset test'); });
    const variant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 1"]');
    check(variant, 'Comparison variant selector is missing');
    selectDropdown(variant, custom);
    acknowledge();
    check(host.querySelector<HTMLButtonElement>('[aria-label="Reset variant for column 1"]')?.disabled,
      'Reset should be unavailable for custom variants');
    selectDropdown(variant, 'fray-button-medium');
    acknowledge();
    flushSync(() => buttonVariantHub.remove(custom));
    const first = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 1"]');
    check(first, 'First component selector is missing');
    selectDropdown(first, 'text');
    acknowledge();
    await resize(480, 300);
    check(host.querySelector('[aria-label="Fray Text Default, Default preview"]')?.getClientRects().length,
      'Resizing did not retain the selected component');
    const currentDocument = JSON.parse(styleWorkbenchHub.current().columns);
    currentDocument.columns.push({ ...currentDocument.columns[0], id: 'missing-column', variant: 'missing-variant' });
    const missingHistory = styleWorkbenchHub.historyState();
    flushSync(() => {
      check(styleWorkbenchHub.restoreHistory(JSON.stringify(currentDocument), missingHistory.epoch, missingHistory.version),
        'Could not restore a workbench with a missing variant');
    });
    await resize(480, 240);
    const recoveryPicker = host.querySelector<HTMLButtonElement>('[aria-label="Comparison column needing attention"]');
    check(recoveryPicker?.getClientRects().length && !toggle.disabled && toggle.getAttribute('aria-expanded') === 'true',
      'Missing columns cannot be selected in a narrow, short panel');
    flushSync(() => toggle.click());
    check(!header.getClientRects().length, 'The header toggle must hide missing variants when requested');
    flushSync(() => toggle.click());
    selectDropdown(recoveryPicker, 'missing-column');
    const missingVariant = host.querySelector<HTMLButtonElement>('[aria-label="Variant for column 2"]');
    check(missingVariant?.getClientRects().length, 'Missing variant cannot be repaired in a short panel');
    selectDropdown(missingVariant, 'fray-text-default');
    acknowledge();
    check(!host.querySelector('[aria-label="Comparison column needing attention"]'),
      'Repairing the missing variant did not restore the normal layout');
    await resize(700, 300);
    const componentToMeasure = host.querySelector<HTMLButtonElement>('[aria-label="Component for column 2"]');
    check(componentToMeasure, 'Header component selector is missing');
    for (const kind of Object.keys(nativeComponentCatalog)) {
      selectDropdown(componentToMeasure, kind);
      acknowledge();
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const column = host.querySelector<HTMLElement>('[aria-label="Comparison column 2"]')!;
      const topRect = column.querySelector<HTMLElement>('.style-editor-comparison-top')!.getBoundingClientRect();
      const previewRect = column.querySelector<HTMLElement>('.style-editor-comparison-preview')!.getBoundingClientRect();
      const bottomRect = column.querySelector<HTMLElement>('.style-editor-comparison-bottom')!.getBoundingClientRect();
      const sample = column.querySelector<HTMLElement>('.style-editor-native-preview')!;
      check(topRect.bottom <= previewRect.top + 1 && previewRect.bottom <= bottomRect.top + 1 &&
        sample.scrollHeight <= sample.clientHeight + 1 && header.scrollHeight <= header.clientHeight + 1,
      `The smallest header must fit ${kind} controls and preview: ${JSON.stringify({
        header: header.offsetHeight, headerScroll: header.scrollHeight, preview: previewRect.height,
        sample: sample.clientHeight, sampleScroll: sample.scrollHeight,
      })}`);
    }
  } finally {
    nestedResizeObserver?.disconnect();
    window.ResizeObserver = NativeResizeObserver;
    window.removeEventListener('error', captureResizeError);
    flushSync(() => root.unmount());
    host.remove();
    headerSlot.remove();
    styleWorkbenchHub.setSender(null);
    styleWorkbenchHub.reset();
  }
}

/**
 * Verifies the always-visible header icon moves with the panel's unfurling controls.
 * The icon must stay separate from the animated menu and match its controls.
 * This checks the real panel frame; see {@link Panel}.
 */
async function testStyleEditorHeaderControl(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'height: 600px; width: 700px;';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<PromptProvider>
      <Panel title="Style Editor" showMenu={false} canFlip={false} front={<StyleEditorFront />}
        onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
        onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
    </PromptProvider>));
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Toggle Style Editor header"]');
    const handle = host.querySelector<HTMLButtonElement>('[aria-label="Drag Style Editor"]');
    const controls = host.querySelector<HTMLElement>('.panel-controls');
    const title = host.querySelector<HTMLElement>('.panel-title');
    check(toggle && handle && controls && title, 'Style Editor panel header controls are missing');
    const closed = toggle.getBoundingClientRect();
    const handleBounds = handle.getBoundingClientRect();
    check(closed.width === handleBounds.width && closed.height === handleBounds.height &&
      Math.abs(closed.top - handleBounds.top) < 1 && closed.right < handleBounds.left &&
      getComputedStyle(toggle).visibility === 'visible' && getComputedStyle(title).visibility === 'visible',
    'The standalone header icon must match the panel controls without hiding the title');
    flushSync(() => controls.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    const opened = toggle.getBoundingClientRect();
    const fullscreen = host.querySelector<HTMLButtonElement>('[aria-label="Enter fullscreen"]');
    check(fullscreen && Math.abs(closed.left - opened.left - 28) < 1 &&
      opened.right < fullscreen.getBoundingClientRect().left && getComputedStyle(toggle).visibility === 'visible',
    'Unfurling the menu must push the visible toggle aside without absorbing it');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies shared property rows edit independent registries and retain separate column drafts.
 * The existing renderer probe supplies a simulated registry transport; see {@link testStyleEditor}.
 * @param operations Captured registry operations.
 * @param baseline Original registry to restore after the probe.
 */
function testComparisonProperties(operations: ButtonVariantOperation[], baseline: string): void {
  const bridgeDescriptor = Object.getOwnPropertyDescriptor(window, 'frayBridge');
  const menuRequests: { id: string; text: string; canPaste: boolean }[] = [];
  const menuListeners = new Set<(id: string, action: 'paste' | 'select-all', text: string) => void>();
  const menuBridge: Pick<FrayBridge, 'showStylePropertyMenu' | 'onStylePropertyMenuAction'> = {
    showStylePropertyMenu: (id, text, canPaste) => { menuRequests.push({ id, text, canPaste }); },
    onStylePropertyMenuAction: (listener) => {
      menuListeners.add(listener);
      return () => { menuListeners.delete(listener); };
    },
  };
  Object.defineProperty(window, 'frayBridge', { configurable: true, value: menuBridge });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders independent columns. @param props.switched Changes the first variant. @param props.hidden Removes the first column. @param props.locked Disables edits in the first column. @returns Test property grid. */
  function Probe({ switched, hidden = false, locked = false }: { switched: boolean; hidden?: boolean; locked?: boolean }): React.JSX.Element {
    const buttons = React.useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
    const texts = React.useSyncExternalStore(textVariantHub.subscribe, textVariantHub.current);
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const button = buttons.variants.find((variant) => variant.id === 'fray-button-medium');
    const otherButton = buttons.variants.find((variant) => variant.id === 'fray-button-small');
    const text = texts.variants.find((variant) => variant.id === 'fray-text-default');
    check(button && otherButton && text, 'Comparison variants are unavailable');
    const columns: ComponentPropertyColumn[] = [
      ...hidden ? [] : [{ id: 'first', component: 'button' as const, variant: switched ? otherButton : button, hub: buttonVariantHub,
        builtins: builtInButtonVariants, state: 'default' as const, ready: !locked, hasDraft: () => false, active: true, onPreview: () => {} }],
      { id: 'second', component: 'button', variant: button, hub: buttonVariantHub,
        builtins: builtInButtonVariants, state: 'default', ready: true, hasDraft: () => false, active: false, onPreview: () => {} },
      { id: 'text', component: 'text', variant: text, hub: textVariantHub,
        builtins: builtInTextVariants, state: 'hover', ready: true, hasDraft: () => false, active: false, onPreview: () => {} },
    ];
    return <PromptProvider><button type="button" onClick={() =>
      setDrafts((previous) => copyComponentPropertyDrafts(previous, 'first', 'second'))}>Copy drafts</button>
      <NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    flushSync(() => root.render(<Probe switched={false} />));
    const textBefore = textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!;
    const originalDefault = textBefore.styles.default;
    const originalHover = textBefore.styles.hover;
    flushSync(() => {
      textVariantHub.updateBuiltInState('fray-text-default', 'default', `${originalDefault}; box-sizing: border-box`);
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', '');
    });
    const inheritedBox = host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Fray Text Default box-sizing"]');
    check(inheritedBox?.closest('.style-editor-property-value')?.getAttribute('title') === 'Value from Default state',
      'Hover property must inherit the Default-state declaration');
    checkDropdownSelection(inheritedBox, 'border-box');
    selectDropdown(inheritedBox, 'border-box');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover,
      'box-sizing') === 'border-box', 'Reselecting a Default-state value must save it for the current state');
    flushSync(() => {
      textVariantHub.updateBuiltInState('fray-text-default', 'default', originalDefault);
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', originalHover);
    });
    flushSync(() => {
      buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'width: 10px');
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', 'width: 20px');
    });
    const firstWidthCell = host.querySelector<HTMLElement>('[aria-label="Fray Button Medium width property"]');
    check(firstWidthCell, 'Width property cell is missing');
    flushSync(() => firstWidthCell.focus());
    const widthCells = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    check(widthCells.length === 3 && widthCells.every((cell) => cell.classList.contains('fray-native-container')),
      'Every property value must have a selectable native container');
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, metaKey: true })));
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', 'Command-click must add an individual property to the selection');
    const menuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => widthCells[0].dispatchEvent(menuEvent));
    const copyMenu = menuRequests.at(-1);
    check(menuEvent.defaultPrevented && copyMenu?.text === '10px\n20px' && copyMenu.canPaste &&
      widthCells[2].dataset.selected === 'true', 'Right-click must preserve selected cells and copy their values in display order');
    const beforeMenuPaste = operations.length;
    flushSync(() => {
      for (const listener of menuListeners) listener(copyMenu.id, 'paste', '12px\n24px');
    });
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '12px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '24px' &&
      operations.length === beforeMenuPaste + 1, 'Menu paste must use the shared validated batch edit');
    flushSync(() => {
      buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'width: 10px');
      textVariantHub.updateBuiltInState('fray-text-default', 'hover', 'width: 20px');
    });
    const firstWidth = propertyCssInput(host, 'Fray Button Medium width', 0);
    const beforeLinkedEdit = operations.length;
    editText(firstWidth, '20px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '40px' &&
      operations.length === beforeLinkedEdit + 1 && widthCells[0].dataset.selected === 'true' && widthCells[2].dataset.selected === 'true',
    'Editing selected values must preserve proportions, selection, and one shared history operation');
    const copiedValues = new DataTransfer();
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: copiedValues })));
    check(copiedValues.getData('text/plain') === '20px\n40px', 'Selected values must copy in display order');
    const nativeTextCopy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    flushSync(() => firstWidth.dispatchEvent(nativeTextCopy));
    check(!nativeTextCopy.defaultPrevented, 'Selected cells must not intercept copy from a focused text input');
    const nativeTextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    const beforeTextMenu = menuRequests.length;
    flushSync(() => firstWidth.dispatchEvent(nativeTextMenu));
    check(!nativeTextMenu.defaultPrevented && menuRequests.length === beforeTextMenu,
      'Text fields must retain their normal context menu');
    const pastedValues = new DataTransfer();
    pastedValues.setData('text/plain', '15px\nnot-a-width');
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: pastedValues })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '15px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '40px',
    'Paste must skip invalid values without changing linked neighbors');
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const groupTitle = widthCells[0].closest('.style-editor-property-row')?.querySelector<HTMLButtonElement>('.style-editor-property-name');
    check(groupTitle, 'Property title selection is missing');
    flushSync(() => groupTitle.click());
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Property title must select the whole row');
    const rowMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    flushSync(() => groupTitle.dispatchEvent(rowMenu));
    check(rowMenu.defaultPrevented && menuRequests.at(-1)?.text === '15px\n15px\n40px',
      'Right-clicking a selected property name must copy the selected row in display order');
    flushSync(() => groupTitle.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'false'), 'Control-click must deselect the whole property');
    flushSync(() => groupTitle.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Control-click must reselect the whole property');
    flushSync(() => groupTitle.click());
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Clicking a selected property title must keep the row selected');
    flushSync(() => groupTitle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = 'none';
    flushSync(() => groupTitle.click());
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', `Property title must select only shown values: ${widthCells.map((cell) => cell.dataset.selected).join(', ')}`);
    flushSync(() => groupTitle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = '';
    const linkWidth = widthCells[0].closest('.style-editor-property-row')?.querySelector<HTMLButtonElement>('[aria-label="Link Width values"]');
    check(linkWidth, 'Property link toggle is missing');
    flushSync(() => linkWidth.click());
    check(linkWidth.getAttribute('aria-pressed') === 'true', 'Property link toggle did not turn on');
    const beforeRowEdit = operations.length;
    editText(firstWidth, '30px');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px' &&
      operations.length === beforeRowEdit + 1, 'Linking a row must update even unselected values in one operation');
    const graphicalWidth = widthCells[0].querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Fray Button Medium width"]');
    check(graphicalWidth, 'Width graphical toggle is missing');
    flushSync(() => graphicalWidth.click());
    const widthScrubber = widthCells[0].querySelector<HTMLButtonElement>('button.fray-scrubbing-value');
    check(widthScrubber, 'Width scrubber is missing');
    widthScrubber.setPointerCapture = () => {};
    const beforeScrub = buttonVariantHub.historyState().contents;
    const beforeScrubOperations = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 91, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 91, clientX: 3 })));
    check(operations.length === beforeScrubOperations &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '33px',
    'Scrubbing must update the live registry without saving intermediate pointer movements');
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 91, clientX: 4 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, clientX: 4 })));
    const scrubOperation = operations.at(-1);
    check(operations.length === beforeScrubOperations + 1 && scrubOperation?.before === beforeScrub &&
      scrubOperation.contents === buttonVariantHub.historyState().contents,
    'A complete scrub must save one revision from the original registry to the final value');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '90.67px',
      'Linked scrubbing must preserve the initial ratio without accumulating rounding error');
    flushSync(() => buttonVariantHub.receive({ ...scrubOperation, error: '' }));
    const scrubHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.before, scrubHistory.epoch, scrubHistory.edit), 'Scrub undo failed'); });
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '30px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '80px',
    'One undo must restore all values from before the scrub');
    const scrubRedo = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, scrubRedo.epoch, scrubRedo.edit), 'Scrub redo failed'); });
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '90.67px',
      'Redo must restore the final linked scrub values');
    const beforeCancelledScrub = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 92, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 92, clientX: 3 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 92 })));
    check(operations.length === beforeCancelledScrub + 1,
      'An interrupted scrub must save its last live value as one revision');
    const cancelledScrub = operations.at(-1)!;
    flushSync(() => buttonVariantHub.receive({ ...cancelledScrub, error: '' }));
    const cancelledHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, cancelledHistory.epoch, cancelledHistory.edit), 'Interrupted scrub undo failed'); });
    const beforeInterleaved = operations.length;
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 93, clientX: 0 })));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerId: 93, clientX: 3 })));
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'hover', 'color: red'));
    flushSync(() => widthScrubber.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 93 })));
    check(operations.length === beforeInterleaved + 2 && operations[beforeInterleaved].before === scrubOperation.contents &&
      operations[beforeInterleaved + 1].before === operations[beforeInterleaved].contents,
    'Another registry edit must first save the scrub and retain a separate history revision');
    flushSync(() => buttonVariantHub.receive({ ...operations[beforeInterleaved + 1], error: '' }));
    const interleavedHistory = buttonVariantHub.historyState();
    flushSync(() => { check(buttonVariantHub.restoreHistory(scrubOperation.contents, interleavedHistory.epoch, interleavedHistory.edit), 'Interleaved scrub cleanup failed'); });
    const singlePaste = new DataTransfer();
    singlePaste.setData('text/plain', '9px\n12px');
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[0].dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: singlePaste })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === 'fray-button-medium')!.styles.default, 'width') === '9px' &&
      variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'width') === '90.67px',
    'Pasting on one value must not propagate through the link');
    flushSync(() => linkWidth.click());
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true })));
    check(widthCells.every((cell) => cell.dataset.selected === 'true'), 'Shift-click must select a range of property cells');
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    widthCells[1].style.display = 'none';
    flushSync(() => widthCells[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
    flushSync(() => widthCells[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true })));
    check(widthCells[0].dataset.selected === 'true' && widthCells[1].dataset.selected === 'false' &&
      widthCells[2].dataset.selected === 'true', 'Range selection must skip hidden property cells');
    widthCells[1].style.display = '';
    flushSync(() => widthCells[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    const boxLink = host.querySelector<HTMLButtonElement>('[aria-label="Link Dimension calculation method values"]');
    check(boxLink, 'Keyword property link toggle is missing');
    flushSync(() => boxLink.click());
    const boxInput = propertyCssInput(host, 'Fray Button Medium box-sizing', 0);
    const boxChoice = boxInput.value === 'border-box' ? 'content-box' : 'border-box';
    const beforeKeywordEdit = operations.length;
    editText(boxInput, boxChoice);
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.hover, 'box-sizing') === boxChoice &&
      operations.length === beforeKeywordEdit + 1, 'Linked nonnumeric values must match across components in one operation');
    flushSync(() => boxLink.click());
    propertyCssInput(host, 'Fray Button Medium max-width', 0);
    propertyCssInput(host, 'Fray Button Medium max-width', 1);
    const buttonInputs = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    const textInput = propertyCssInput(host, 'Fray Text Default max-width');
    check(buttonInputs.length === 2 && textInput, 'Comparison property columns are missing');
    editText(buttonInputs[0], 'invalid-first');
    const copy = host.querySelector<HTMLButtonElement>('button');
    check(copy, 'Copy draft control is missing');
    flushSync(() => copy.click());
    check(String(buttonInputs[1].value) === 'invalid-first', 'Copied column did not receive its property draft');
    editText(buttonInputs[1], 'invalid-second');
    check(buttonInputs[0].value === 'invalid-first' && buttonInputs[1].value === 'invalid-second',
      'Drafts in duplicate variant columns must remain independent');
    editText(textInput, '17px');
    check(textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.hover.includes('17px'),
      'Text column did not update its own registry and state');
    check(!buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('17px'),
      'Text column changed the button registry');
    flushSync(() => root.render(<Probe switched />));
    flushSync(() => root.render(<Probe switched={false} />));
    const restored = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(restored.length === 2 && restored[0].value === 'invalid-first' && restored[1].value === 'invalid-second',
      'Changing a column selection discarded its draft');
    flushSync(() => root.render(<Probe switched={false} locked />));
    const lockedModes = host.querySelectorAll<HTMLButtonElement>('[aria-label="Use graphical control for Fray Button Medium max-width"]');
    check(lockedModes.length === 2 && !lockedModes[0].disabled && restored[0].disabled,
      'Synchronization must disable editing without disabling its mode toggle');
    flushSync(() => lockedModes[0].click());
    check(host.querySelectorAll('[aria-label="No graphical control available for Fray Button Medium max-width"]').length === 1 &&
      host.querySelector<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]')?.value === 'invalid-second',
    'Switching a locked column must preserve its draft and leave other columns unchanged');
    flushSync(() => lockedModes[0].click());
    check(host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]')[0]?.value === 'invalid-first',
      'A locked column must retain its draft when returning to CSS');
    flushSync(() => root.render(<Probe switched={false} />));
    flushSync(() => root.render(<Probe switched={false} hidden />));
    flushSync(() => root.render(<Probe switched={false} />));
    const restoredAfterRemoval = host.querySelectorAll<HTMLInputElement>('input[aria-label="Fray Button Medium max-width"]');
    check(restoredAfterRemoval.length === 2 && restoredAfterRemoval[0].value === 'invalid-first',
      'Removing and restoring a column discarded its draft');
    const draftCell = restoredAfterRemoval[0].closest<HTMLElement>('.style-editor-property-value')!;
    flushSync(() => draftCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(menuRequests.at(-1)?.canPaste === false, 'Menu paste must be disabled when it would overwrite an unfinished property draft');
    const allCells = Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-value'));
    const hiddenCell = allCells[1];
    hiddenCell.style.display = 'none';
    const targetCell = allCells.at(-1)!;
    flushSync(() => targetCell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    check(allCells.filter((cell) => cell.dataset.selected === 'true').length === 1 && targetCell.dataset.selected === 'true',
      'Right-click on an unselected cell must select only that cell');
    const selectAllMenu = menuRequests.at(-1)!;
    flushSync(() => {
      for (const listener of menuListeners) listener('another-menu', 'select-all', '');
    });
    check(hiddenCell.dataset.selected === 'false', 'Menu actions for another grid must be ignored');
    flushSync(() => {
      for (const listener of menuListeners) listener(selectAllMenu.id, 'select-all', '');
    });
    check(allCells.every((cell) => cell.dataset.selected === (cell === hiddenCell ? 'false' : 'true')),
      'Menu Select All must include only visible properties in the current category');
    check(Array.from(host.querySelectorAll<HTMLElement>('.style-editor-property-row')).every((row) =>
      row.querySelector<HTMLElement>('.style-editor-property-line')?.dataset.rowSelected === 'true'),
    'Select All must promote fully selected visible properties to whole-row selection');
  } finally {
    flushSync(() => root.unmount());
    check(menuListeners.size === 0, 'Property menu subscription must be removed on unmount');
    if (bridgeDescriptor) Object.defineProperty(window, 'frayBridge', bridgeDescriptor);
    else Reflect.deleteProperty(window, 'frayBridge');
    host.remove();
    const last = operations.at(-1);
    if (last) buttonVariantHub.receive({ ...last, error: '' });
    const captured = buttonVariantHub.historyState();
    check(buttonVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after comparison property probe');
    operations.length = 0;
  }
}

/**
 * Checks removal of user values when the property also has packaged defaults.
 * The editor must explain why a built-in row survives while still removing user declarations.
 * This erases the notes without erasing the printed card; see {@link NativeComparisonProperties}.
 * @param operations Captured registry saves.
 */
function testBuiltInCustomPropertyRemoval(operations: ButtonVariantOperation[]): void {
  const baseline = accordionVariantHub.historyState().contents;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the default Accordion property editor. @returns Isolated property grid. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(accordionVariantHub.subscribe, accordionVariantHub.current);
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === 'fray-accordion-default');
    check(variant, 'Default Accordion is unavailable');
    const columns: ComponentPropertyColumn[] = [{
      id: 'accordion', component: 'accordion', variant, hub: accordionVariantHub, builtins: builtInAccordionVariants,
      state: 'default', ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider><NativeComparisonProperties columns={columns} component="accordion" hub={accordionVariantHub} builtins={builtInAccordionVariants}
      ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    flushSync(() => {
      accordionVariantHub.updateBuiltInState('fray-accordion-default', 'default', '--fray-accordion-title-color: rgb(1, 2, 3)');
      root.render(<Probe />);
    });
    const category = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Custom');
    check(category, 'Custom category is unavailable');
    flushSync(() => category.click());
    for (const property of ['--fray-accordion-title-color', '--fray-accordion-content-padding']) {
      const row = host.querySelector<HTMLElement>(`[data-property-name="${property}"]`);
      check(row?.textContent?.includes('Built-in default (cannot be removed)'),
        `Packaged property ${property} must be identified as non-removable`);
    }
    const remove = host.querySelector<HTMLButtonElement>('[aria-label="Remove user values for --fray-accordion-title-color"]');
    check(remove, 'Built-in property must offer user value removal');
    flushSync(() => remove.click());
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Remove');
    check(dialog?.textContent?.includes('Built-in defaults') && confirm,
      'Removal confirmation must explain that built-in defaults remain');
    flushSync(() => confirm.click());
    check(!accordionVariantHub.current().builtInOverrides.some((item) =>
      item.id === 'fray-accordion-default' && item.styles.default.includes('--fray-accordion-title-color')),
    'Removal must clear the user override');
    const accordion = accordionVariantHub.current().variants.find((item) => item.id === 'fray-accordion-default');
    check(accordion && variantDeclarationValue(accordion.styles.default, '--fray-accordion-title-color') === 'inherit' &&
      host.querySelector('[data-property-name="--fray-accordion-title-color"]'),
    'Removal must retain the packaged default and its property row');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    const last = operations.at(-1);
    if (last) accordionVariantHub.receive({ ...last, error: '' });
    const captured = accordionVariantHub.historyState();
    check(accordionVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after built-in property removal probe');
  }
}

/**
 * Exercises the standard severity color controls and their live preview.
 * The icon, flash, and hover border must remain editable without packaged custom properties.
 * This edits the style card like a user; see {@link NativeComparisonProperties}.
 * @param operations Captured registry saves.
 */
function testSeverityVariantProperties(operations: ButtonVariantOperation[]): void {
  const baseline = containerVariantHub.historyState().contents;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the warning variant and editable states. @returns Isolated severity editor. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
    const [state, setState] = React.useState<'default' | 'hover'>('default');
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === 'fray-container-warning');
    check(variant, 'Warning Container is unavailable');
    const columns: ComponentPropertyColumn[] = [{
      id: 'warning', component: 'container', variant, hub: containerVariantHub, builtins: builtInContainerVariants,
      state, ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider><button type="button" onClick={() => setState('hover')}>Hover state</button>
      <NativeComponentPreviews component="container" selected={[variant]} state={state} previewId={variant.id} />
      <NativeComparisonProperties columns={columns} component="container" hub={containerVariantHub} builtins={builtInContainerVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  try {
    for (const variant of builtInContainerVariants.filter((item) =>
      ['fray-container-default', 'fray-container-info', 'fray-container-success', 'fray-container-warning', 'fray-container-error'].includes(item.id))) {
      check(Object.values(variant.styles).every((styles) => !/--fray-container-severity-|--command-(fill|opacity)/.test(styles)),
        `${variant.name} must not use legacy severity or arrival variables`);
    }
    flushSync(() => root.render(<Probe />));
    /** Opens a property category. @param name Category label. */
    const category = (name: string) => {
      const button = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
        .find((item) => item.textContent === name);
      check(button, `Missing ${name} category`);
      flushSync(() => button.click());
    };
    category('Text formatting');
    const colorRow = host.querySelector<HTMLElement>('[data-property-name="color"]');
    check(colorRow?.querySelector('.fray-native-color-field'), 'Severity color must have a graphical color control');
    editText(propertyCssInput(host, 'Fray Container Warning color'), 'unset');
    const graphical = host.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Fray Container Warning color"]');
    check(graphical, 'Severity color CSS toggle is missing');
    flushSync(() => graphical.click());
    const keyword = host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Fray Container Warning color"]');
    check(keyword, 'CSS-wide color keywords must remain available instead of showing an empty color picker');
    checkDropdownSelection(keyword, 'unset');
    editText(propertyCssInput(host, 'Fray Container Warning color'), 'rgb(7, 8, 9)');
    const preview = host.querySelector<HTMLElement>('.fray-native-container-preview');
    check(preview && getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Severity color must update the preview');
    preview.style.transition = 'none';
    const hover = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent === 'Hover state');
    check(hover, 'Hover state selector is missing');
    flushSync(() => hover.click());
    category('Borders');
    const borderRow = host.querySelector<HTMLElement>('[data-property-name="border-color"]');
    check(borderRow?.querySelector('.fray-native-color-field'), 'Hover border must have a graphical color control');
    editText(propertyCssInput(host, 'Fray Container Warning border-color'), 'rgb(10, 11, 12)');
    const previewStyle = getComputedStyle(preview);
    check(previewStyle.borderColor === 'rgb(10, 11, 12)' && previewStyle.color === 'rgb(7, 8, 9)',
      `Hover border edits must not change the severity color: ${previewStyle.borderColor}, ${previewStyle.color}`);
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-warning'));
    const legacy = '--fray-container-severity-color: rgb(21, 22, 23); --fray-container-severity-border: rgb(24, 25, 26); --command-fill: 100%';
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default', legacy));
    const saved = operations.at(-1);
    check(saved, 'Legacy severity override was not saved');
    flushSync(() => {
      containerVariantHub.receive({ ...saved, error: '' });
      containerVariantHub.receive({ ...saved, save: false, error: '' });
    });
    check(containerVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-container-warning')?.styles.default === legacy &&
      getComputedStyle(preview).color === 'rgb(21, 22, 23)' &&
      getComputedStyle(preview).borderColor === 'rgb(24, 25, 26)' &&
      getComputedStyle(preview).animationName === 'console-command-flash' && !preview.hasAttribute('data-fray-arrival'),
    'Legacy severity and animation overrides must survive reload and retain their appearance');
    flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'hover', 'border-color: rgb(30, 31, 32)'));
    check(getComputedStyle(preview).borderColor === 'rgb(30, 31, 32)',
      'A new hover border must override the legacy value');
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-warning'));
    let copyId = '';
    flushSync(() => { copyId = containerVariantHub.copy('fray-container-warning', 'Severity arrival copy'); });
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeContainer variant={copyId}>Copy</NativeContainer>));
      const copy = copyHost.querySelector<HTMLElement>('.fray-native-container');
      check(copy?.hasAttribute('data-fray-arrival') && getComputedStyle(copy, '::before').animationName === 'fray-container-flash',
        'Copied severity variants must retain the arrival overlay');
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    const last = operations.at(-1);
    if (last) containerVariantHub.receive({ ...last, error: '' });
    const captured = containerVariantHub.historyState();
    check(containerVariantHub.restoreHistory(baseline, captured.epoch, captured.edit),
      'Could not restore registry after severity property probe');
  }
}

let propertySelectionProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;

/**
 * Compares property rows with a real single-line Console log across control types.
 * The reference avoids guessing the rendered height; narrow columns also exercise long labels.
 * This uses the Console as a sizing ruler; see {@link NativeComparisonProperties}.
 * @returns Completion after the isolated layout checks.
 */
async function testPropertyContainerHeights(): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;z-index:9999';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders the property grid and a Console sizing reference. @returns Isolated sizing fixture. */
  function Probe(): React.JSX.Element {
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = builtInButtonVariants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Sizing variant is missing');
    const columns: ComponentPropertyColumn[] = ['first', 'second'].map((id) => ({
      id, component: 'button', variant, hub: buttonVariantHub, builtins: builtInButtonVariants,
      state: 'default', ready: true, hasDraft: () => false, active: id === 'first', onPreview: () => {},
    }));
    return <PromptProvider>
      <div className="console-terminal"><ConsoleCommandEntry uid="property-height-reference" name="Log entry"
        description="" time="12:00:00" sender={1} status="complete" notification="info"
        columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} /></div>
      <div className="console-terminal" style={{ position: 'absolute', left: '-10000px', width: '500px' }}>
        {(['info', 'success', 'warning', 'error'] as const).map((severity) =>
          <ConsoleCommandEntry key={severity} uid={`severity-${severity}`} name={severity}
            description="" time="12:00:00" sender={1} status="complete" notification={severity}
            columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} />)}
        <ConsoleCommandEntry uid="severity-command" name="command" description="" time="12:00:00" sender={1}
          status="complete" columnMode="both" metadataWidth={100} sourceWidth={20} timeWidth={60} />
      </div>
      <div className="style-editor style-editor-native" style={{ height: '500px' }}>
        <NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
          ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} />
      </div>
    </PromptProvider>;
  }
  /** Checks uniform rows without clipping their visible input controls. @param context Current category and mode. */
  function checkRows(context: string): void {
    const height = host.querySelector<HTMLElement>('.console-command')!.getBoundingClientRect().height;
    for (const cell of host.querySelectorAll<HTMLElement>('.style-editor-property-value')) {
      if (!cell.getClientRects().length) continue;
      const bounds = cell.getBoundingClientRect();
      check(Math.abs(bounds.height - height) < .1,
        `${context}: ${cell.getAttribute('aria-label')} height ${bounds.height} must match Console ${height}`);
      const input = cell.querySelector<HTMLElement>('.style-editor-property-input')!.getBoundingClientRect();
      check(input.top >= bounds.top && input.bottom <= bounds.bottom,
        `${context}: property controls must fit inside the normalized row`);
    }
  }
  try {
    flushSync(() => root.render(<Probe />));
    for (const severity of ['info', 'success', 'warning', 'error'] as const) {
      const entry = host.querySelector<HTMLElement>(`[data-entry-uid="severity-${severity}"]`);
      check(entry?.dataset.frayVariant === `fray-container-${severity}` &&
        containerVariantHub.current().variants.some((variant) => variant.id === `fray-container-${severity}`),
      `The ${severity} Console entry must use its registered Container variant`);
    }
    check(host.querySelector<HTMLElement>('[data-entry-uid="severity-command"]')?.dataset.frayVariant === 'fray-container-default',
      'Console commands must keep the monochrome default Container');
    const warning = host.querySelector<HTMLElement>('[data-entry-uid="severity-warning"]')!;
    const success = host.querySelector<HTMLElement>('[data-entry-uid="severity-success"]')!;
    const titleColor = getComputedStyle(warning.querySelector<HTMLElement>('.console-command-title')!).color;
    const processColor = getComputedStyle(warning.querySelector<HTMLElement>('.console-command-source')!).color;
    const previousWarning = containerVariantHub.current().builtInOverrides
      .find((variant) => variant.id === 'fray-container-warning')?.styles.default ?? '';
    const successColor = getComputedStyle(success).color;
    try {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default',
        '--fray-container-severity-color: rgb(1, 2, 3); background: rgb(4, 5, 6); border-radius: 17px'));
      check(getComputedStyle(warning).color === 'rgb(1, 2, 3)' &&
        getComputedStyle(warning).backgroundColor === 'rgb(4, 5, 6)' && getComputedStyle(warning).borderRadius === '17px' &&
        getComputedStyle(success).borderRadius === '8px' &&
        getComputedStyle(success).color === successColor &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-type')!).color === 'rgb(1, 2, 3)',
      'Saved legacy severity colors must still update only matching Console entries');
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default',
        '--fray-container-severity-color: rgb(1, 2, 3); color: rgb(7, 8, 9); background: rgb(4, 5, 6)'));
      check(getComputedStyle(warning).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-type')!).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-title')!).color === titleColor &&
        getComputedStyle(warning.querySelector<HTMLElement>('.console-command-source')!).color === processColor,
      'An explicit color must override a legacy severity color without recoloring Console text or process indicators');
      const sample = document.createElement('span');
      sample.style.background = 'color-mix(in srgb, rgb(7, 8, 9) 55%, #111)';
      document.body.appendChild(sample);
      check(getComputedStyle(warning, '::before').backgroundColor === getComputedStyle(sample).backgroundColor,
        'The arrival flash must use the editable severity color');
      sample.remove();
    } finally {
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-warning', 'default', previousWarning));
    }
    for (const width of [800, 480]) {
      host.style.width = `${width}px`;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const categories = host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button');
      for (const category of categories) {
        flushSync(() => category.click());
        checkRows(`${width}px ${category.textContent} graphical`);
        flushSync(() => {
          for (const toggle of host.querySelectorAll<HTMLButtonElement>('[aria-label^="Edit CSS for"]')) toggle.click();
        });
        checkRows(`${width}px ${category.textContent} CSS`);
        flushSync(() => {
          for (const toggle of host.querySelectorAll<HTMLButtonElement>('[aria-label^="Use graphical control for"]')) toggle.click();
        });
      }
    }
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts property cells for real pointer and hover selection checks.
 * The isolated editor tests hit areas and styling without saving registry changes.
 * It provides a small workbench; see {@link NativeComparisonProperties}.
 */
export function mountPropertySelectionProbe(): void {
  const host = document.createElement('div');
  host.id = 'property-selection-probe';
  host.className = 'style-editor';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px;overflow:auto';
  document.body.appendChild(host);
  const root = createRoot(host);
  propertySelectionProbe = { host, root };
  /** Renders two independently selectable columns. @returns Test property grid. */
  function Probe(): React.JSX.Element {
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = builtInButtonVariants.find((item) => item.id === 'fray-button-medium');
    check(variant, 'Button variant is unavailable');
    const columns: ComponentPropertyColumn[] = ['first', 'second'].map((id) => ({
      id, component: 'button', variant, hub: buttonVariantHub, builtins: builtInButtonVariants,
      state: 'default', ready: true, hasDraft: () => false, active: id === 'first', onPreview: () => {},
    }));
    return <PromptProvider><NativeComparisonProperties columns={columns} component="button" hub={buttonVariantHub} builtins={builtInButtonVariants}
      ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} /></PromptProvider>;
  }
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated property selection workbench.
 * No fixture or focus should leak into subsequent interaction tests.
 * This clears the test desk; see {@link mountPropertySelectionProbe}.
 */
export function unmountPropertySelectionProbe(): void {
  if (!propertySelectionProbe) throw new Error('Property selection probe is not mounted.');
  flushSync(() => propertySelectionProbe!.root.unmount());
  propertySelectionProbe.host.remove();
  propertySelectionProbe = undefined;
}

/**
 * Verifies that duplicate comparison previews maintain independent interactive sample values.
 * Matching variants in different columns must not share temporary preview input.
 * Each preview is a separate sample card; see {@link NativeComponentPreviews}.
 */
function testComparisonPreviews(): void {
  const variant = textFieldVariantHub.current().variants.find((item) => item.id === 'fray-text-field-default');
  check(variant, 'Text field preview variant is unavailable');
  const selectedVariant = variant;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Renders two independent copies with a selectable first interaction state. @param props.hover Whether the first preview simulates hover. @returns Preview pair. */
  function Pair({ hover }: { hover: boolean }): React.JSX.Element {
    return <>
      <NativeComponentPreviews component="text-field" selected={[selectedVariant]} state={hover ? 'hover' : 'focused'} previewId={selectedVariant.id} />
      <NativeComponentPreviews component="text-field" selected={[selectedVariant]} state="default" previewId={selectedVariant.id} />
    </>;
  }
  try {
    flushSync(() => root.render(<Pair hover />));
    const first = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Hover preview"]');
    const second = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Default preview"]');
    check(first && second, 'Independent text field previews are missing');
    check(first.hasAttribute('data-preview-hover') && !second.hasAttribute('data-preview-hover'),
      'Preview interaction states are not independent');
    editText(first, 'First column');
    check(first.value === 'First column' && second.value === 'Text',
      'Editing a preview changed another column');
    flushSync(() => root.render(<Pair hover={false} />));
    const focused = host.querySelector<HTMLInputElement>('input[aria-label="Fray Text Field Default, Focused preview"]');
    check(focused?.value === 'First column', 'Changing preview state discarded its sample value');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies panel content receives its own fullscreen state without being remounted.
 * The comparison workbench must switch surfaces without losing mounted drafts; see {@link PanelHeaderContext}.
 */
function testPanelFullscreenContext(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const missingTargets: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    if (args.some((arg) => String(arg).includes('GSAP target'))) missingTargets.push(args.map(String).join(' '));
    else originalWarn(...args);
  };
  /** Exposes the current context and preserves a local edit across fullscreen transitions. @returns Test panel content. */
  function Probe(): React.JSX.Element {
    const panel = React.useContext(PanelHeaderContext);
    const [value, setValue] = React.useState('');
    return <><output data-fullscreen={panel?.fullscreen} /><input aria-label="Fullscreen draft"
      value={value} onChange={(event) => setValue(event.target.value)} /></>;
  }
  /** Renders the same panel in the requested mode. @param fullscreen Whether the panel is fullscreen. */
  function render(fullscreen: boolean): void {
    flushSync(() => root.render(<Panel title="Fullscreen context probe" fullscreen={fullscreen} front={<Probe />}
      onHandlePointerDown={() => {}} onHandlePointerMove={() => {}} onHandlePointerUp={() => {}}
      onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />));
  }
  try {
    render(false);
    const input = host.querySelector<HTMLInputElement>('[aria-label="Fullscreen draft"]');
    check(input && host.querySelector('output')?.dataset.fullscreen === 'false', 'Panel did not report normal mode');
    editText(input, 'draft');
    render(true);
    check(host.querySelector('output')?.dataset.fullscreen === 'true' && input.value === 'draft',
      'Fullscreen transition lost the mounted panel state');
    render(false);
    check(host.querySelector('output')?.dataset.fullscreen === 'false' && input.value === 'draft',
      'Leaving fullscreen lost the mounted panel state');
    flushSync(() => root.render(<Panel title="Single panel" showMenu={false} canFlip={false} canFullscreen={false}
      onHandlePointerDown={() => {}} onHandlePointerMove={() => {}} onHandlePointerUp={() => {}}
      onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />));
    check(!missingTargets.length, `A panel without extra controls must not animate missing targets: ${missingTargets.join(', ')}`);
  } finally {
    flushSync(() => root.unmount());
    console.warn = originalWarn;
    host.remove();
  }
}

let interactivePreviewProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; id: string } | undefined;

let scrollableProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let sliderProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let colorFieldProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let dropdownProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let autocompleteProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let accordionProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; closeFirst: () => void } | undefined;

/**
 * Mounts independent groups for real pointer and keyboard interaction.
 * The native headings and animated panels must remain usable together.
 * This places three drawers on a test rack; see {@link NativeAccordion}.
 */
export function mountAccordionProbe(): void {
  const host = document.createElement('div');
  host.id = 'accordion-probe';
  host.style.cssText = 'position:fixed;inset:30px auto auto 30px;width:300px;z-index:999;background:#222;color:white';
  document.body.appendChild(host);
  const root = createRoot(host);
  let setFirst: React.Dispatch<React.SetStateAction<boolean>> | undefined;
  /** Owns the first group's expansion while leaving the second independent. @returns Test groups. */
  function Probe(): React.JSX.Element {
    const [expanded, setExpanded] = React.useState(false);
    setFirst = setExpanded;
    return <>
      <NativeAccordion title="First group" expanded={expanded} onExpandedChange={setExpanded}><button type="button">First content</button></NativeAccordion>
      <NativeAccordion title="Second group"><span>Second content</span></NativeAccordion>
      <NativeAccordion title="Disabled group" disabled><span>Disabled content</span></NativeAccordion>
    </>;
  }
  accordionProbe = { host, root, closeFirst: () => {
    if (!setFirst) throw new Error('Accordion probe state is unavailable.');
    flushSync(() => setFirst!(false));
  } };
  flushSync(() => root.render(<Probe />));
}

/**
 * Closes the controlled group while its content may own focus.
 * The group must return focus before hiding its content; see {@link NativeAccordion}.
 */
export function closeAccordionProbe(): void {
  if (!accordionProbe) throw new Error('Accordion probe is not mounted.');
  accordionProbe.closeFirst();
}

/**
 * Removes the isolated accordion rack and its animations.
 * Later probes require an unobstructed page; see {@link mountAccordionProbe}.
 */
export function unmountAccordionProbe(): void {
  if (!accordionProbe) throw new Error('Accordion probe is not mounted.');
  flushSync(() => accordionProbe!.root.unmount());
  accordionProbe.host.remove();
  accordionProbe = undefined;
}

/**
 * Exercises independent expansion and editable Accordion Group variants.
 * Controlled callers, preview states, and persisted copies must stay independent.
 * This tests both drawers and their style cards; see {@link NativeAccordion}.
 */
export function testAccordionVariants(): void {
  const operations: ButtonVariantOperation[] = [];
  accordionVariantHub.setSender((operation) => operations.push(operation));
  accordionVariantHub.receive({ ...accordionVariantHub.loadOperation(), epoch: 1, error: '' });
  check(accordionVariantHub.current().ready, 'Older registry did not load Accordion Group defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let requested: boolean | undefined;
  let copy = '';
  /** Renders controlled and uncontrolled groups alongside the editor. @returns Test rack. */
  function Probe(): React.JSX.Element {
    const [controlled, setControlled] = React.useState(false);
    return <PromptProvider>
      <NativeAccordion title="Uncontrolled"><span>First body</span></NativeAccordion>
      <NativeAccordion title="Controlled" expanded={controlled} onExpandedChange={(value) => { requested = value; }}>
        <span>Second body</span>
      </NativeAccordion>
      <button type="button" onClick={() => setControlled(true)}>Open controlled</button>
      <CompactEditorProbe />
    </PromptProvider>;
  }
  try {
    flushSync(() => root.render(<Probe />));
    const titles = host.querySelectorAll<HTMLButtonElement>('.fray-native-accordion-title');
    const [uncontrolled, controlled, opener] = [titles[0], titles[1],
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Open controlled')];
    check(uncontrolled && controlled && opener, 'Accordion probe headings are missing');
    const panel = document.getElementById(uncontrolled.getAttribute('aria-controls') ?? '');
    check(panel?.inert && panel.getAttribute('aria-hidden') === 'true', 'Collapsed content must be inert and hidden');
    flushSync(() => uncontrolled.click());
    check(uncontrolled.getAttribute('aria-expanded') === 'true' && !panel.inert &&
      controlled.getAttribute('aria-expanded') === 'false', 'Groups must expand independently');
    flushSync(() => controlled.click());
    check(requested === true && controlled.getAttribute('aria-expanded') === 'false', 'Controlled groups must wait for their owner');
    flushSync(() => opener.click());
    check(controlled.getAttribute('aria-expanded') === 'true', 'Controlled expansion did not update');
    flushSync(() => accordionVariantHub.updateBuiltInState('fray-accordion-default', 'default',
      '--fray-accordion-title-color: rgb(7, 8, 9); --fray-accordion-content-padding: 7px'));
    check(getComputedStyle(uncontrolled).color === 'rgb(7, 8, 9)' &&
      getComputedStyle(panel.firstElementChild!).paddingTop === '7px', 'Accordion styles did not reach the live group');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'accordion');
    const workbench = host.querySelector<HTMLElement>('[data-component-editor="accordion"] .style-editor-native');
    check(workbench, 'Accordion workbench is missing');
    workbench.style.cssText = 'width: 900px; height: 600px';
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Accordion Group Default, Default preview"]');
    check(preview && getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Accordion preview did not use the edited appearance');
    flushSync(() => accordionVariantHub.updateBuiltInState('fray-accordion-default', 'hover', '--fray-accordion-title-color: rgb(10, 11, 12)'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Accordion Group variant state"]');
    check(state, 'Accordion state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).color === 'rgb(10, 11, 12)', 'Accordion preview did not simulate hover');
    selectDropdown(state, 'disabled');
    check(preview.disabled, 'Disabled accordion preview must not activate');
    flushSync(() => { copy = accordionVariantHub.copy('fray-accordion-default', 'Copied accordion'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).accordion.variants.some((item: { id: string }) => item.id === copy),
      'Accordion copy was not saved');
    accordionVariantHub.receive({ ...saved, error: '' });
    accordionVariantHub.receive({ ...saved, save: false, error: '' });
    check(accordionVariantHub.current().variants.some((item) => item.id === copy), 'Accordion copy did not reload');
    const invalid = JSON.parse(saved.contents);
    invalid.accordion.variants = [{}];
    accordionVariantHub.receive({ ...saved, save: false, contents: JSON.stringify(invalid), error: '' });
    check(!accordionVariantHub.current().ready && accordionVariantHub.current().error.includes('Invalid'),
      'Malformed Accordion Group catalog was not reported');
    accordionVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => accordionVariantHub.resetBuiltIn('fray-accordion-default'));
    check(accordionVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must not change copied Accordion Group variants');
    flushSync(() => root.render(<NativeAccordion title="Copied" variant={copy}><span>Body</span></NativeAccordion>));
    const copied = host.querySelector<HTMLButtonElement>('.fray-native-accordion-title');
    check(copied && getComputedStyle(copied).color === 'rgb(7, 8, 9)', 'Copied Accordion Group style did not apply');
    const previousError = console.error;
    let reported = false;
    try {
      console.error = (...args) => { if (args.some((arg) => String(arg).includes(`Unknown accordion variant: ${copy}`))) reported = true; };
      flushSync(() => accordionVariantHub.remove(copy));
      check(copied.closest('.fray-native-accordion')?.getAttribute('data-fray-variant') === 'fray-accordion-default' && reported,
        'Missing Accordion Group variants must report and fall back');
      copy = '';
    } finally {
      console.error = previousError;
    }
  } finally {
    if (copy && accordionVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => accordionVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) accordionVariantHub.receive({ ...last, error: '' });
    accordionVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts an autocomplete near the viewport edge for real input testing.
 * The portaled list must remain reachable above a clipped parent.
 * This places the suggestions at a panel boundary; see {@link NativeAutocomplete}.
 */
export function mountAutocompleteProbe(): void {
  const host = document.createElement('div');
  host.id = 'autocomplete-probe';
  host.style.cssText = 'position:fixed;inset:auto 10px 10px auto;z-index:999;overflow:hidden';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the probe text. @returns Controlled autocomplete. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('');
    return <NativeAutocomplete label="Autocomplete probe" value={value}
      options={['Arial', 'Roboto', 'Verdana']} onChange={setValue} onSelect={setValue} />;
  }
  autocompleteProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated autocomplete and its portal.
 * Later probes need a clean document; see {@link mountAutocompleteProbe}.
 */
export function unmountAutocompleteProbe(): void {
  if (!autocompleteProbe) throw new Error('Autocomplete probe is not mounted.');
  flushSync(() => autocompleteProbe!.root.unmount());
  autocompleteProbe.host.remove();
  autocompleteProbe = undefined;
}

/**
 * Exercises shared Autocomplete list styles, windowing, and old per-input overrides.
 * The property editor and a long list must agree on each row's actual size.
 * This edits the shared list cards and then reloads an older card; see {@link NativeAutocomplete}.
 * @param operations Captured registry operations.
 * @returns Completion after popup layout updates.
 */
async function testAutocompleteListStyles(operations: ButtonVariantOperation[]): Promise<void> {
  const listId = 'fray-container-autocomplete-list';
  const optionId = 'fray-container-autocomplete-option';
  const previousList = containerVariantHub.current().builtInOverrides.find((item) => item.id === listId);
  const previousOption = containerVariantHub.current().builtInOverrides.find((item) => item.id === optionId);
  const previousAutocomplete = autocompleteVariantHub.current().builtInOverrides
    .find((item) => item.id === 'fray-autocomplete-default')?.styles.default ?? '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const options = Array.from({ length: 5000 }, (_, index) => `Font ${index}`);
  let copied = '';
  /** Renders the list with the same property controls used by the Style Editor. @returns Test fixture. */
  function Probe(): React.JSX.Element {
    const snapshot = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
    const [target, setTarget] = React.useState(listId);
    const [state, setState] = React.useState<'default' | 'hover' | 'pressed'>('default');
    const [drafts, setDrafts] = React.useState<ReadonlyMap<string, string>>(new Map());
    const variant = snapshot.variants.find((item) => item.id === target);
    check(variant, 'Autocomplete Container variant is missing');
    const columns: ComponentPropertyColumn[] = [{
      id: target, component: 'container', variant, hub: containerVariantHub, builtins: builtInContainerVariants,
      state, ready: true, hasDraft: () => false, active: true, onPreview: () => {},
    }];
    return <PromptProvider>
      <NativeAutocomplete label="Styled autocomplete" value="" options={options} onChange={() => {}} onSelect={() => {}} />
      <NativeDropdown label="Shared dropdown" value="one" onChange={() => {}} options={[
        { value: 'one', label: 'One' }, { value: 'two', label: 'Two' },
        { value: 'disabled', label: 'Disabled', disabled: true },
        ...Array.from({ length: 50 }, (_, index) => ({ value: `extra-${index}`, label: `Extra ${index}` })),
      ]} />
      <button onClick={() => setTarget(optionId)}>Option</button>
      <button onClick={() => setState('hover')}>Hover</button>
      <button onClick={() => setState('pressed')}>Pressed</button>
      <NativeComponentPreviews component="container" selected={[variant]} state={state} previewId={variant.id} />
      <NativeComparisonProperties columns={columns} component="container" hub={containerVariantHub} builtins={builtInContainerVariants}
        ready hasAnyDraft={false} drafts={drafts} setDrafts={setDrafts} resetSignal={null} />
    </PromptProvider>;
  }
  /** Opens a property category. @param name Category label. */
  function category(name: string): void {
    const button = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((item) => item.textContent === name);
    check(button, `Missing ${name} category`);
    flushSync(() => button.click());
  }
  /** Waits for popup measurement and windowing to settle. @returns Completion after layout. */
  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }
  try {
    check(Object.values(builtInAutocompleteVariants[0].styles).every((styles) => !styles.includes('--fray-autocomplete-')),
      'Packaged Autocomplete styles must not declare list custom properties');
    flushSync(() => root.render(<Probe />));
    const input = host.querySelector<HTMLInputElement>('[aria-label="Styled autocomplete"]');
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Shared dropdown"]');
    check(input && dropdown, 'Shared menu controls are missing');
    flushSync(() => { input.click(); dropdown.click(); });
    await settle();
    const list = document.getElementById(input.getAttribute('aria-controls') ?? '');
    const dropdownList = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
    check(list?.dataset.frayVariant === listId, 'Suggestions must use the shared list Container');
    check(dropdownList?.dataset.frayVariant === listId &&
      dropdownList.querySelector<HTMLElement>('[data-value="two"]')?.dataset.frayVariant === optionId,
    'Dropdowns must use the same list and option Containers as Autocomplete');
    let option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.dataset.frayVariant === optionId && option.offsetHeight === 28 &&
      getComputedStyle(list).backgroundColor === 'rgb(34, 34, 34)' &&
      getComputedStyle(list).color === 'rgb(238, 238, 238)' &&
      getComputedStyle(list).padding === '0px' && getComputedStyle(dropdownList).padding === '0px' &&
      getComputedStyle(list).scrollbarWidth === 'none' && getComputedStyle(dropdownList).scrollbarWidth === 'none',
    'Default menus must retain their colors without list padding or visible scrollbars');
    dropdownList.scrollTop = 100;
    check(dropdownList.scrollTop > 0, 'Dropdown options must remain scrollable without a visible scrollbar');
    dropdownList.scrollTop = 0;
    list.scrollTop = 100;
    check(list.scrollTop > 0, 'Autocomplete options must remain scrollable without a visible scrollbar');
    list.scrollTop = 0;
    category('Overflow and scrolling');
    editText(propertyCssInput(host, 'Fray Container Menu List scrollbar-width'), 'auto');
    check(getComputedStyle(list).scrollbarWidth === 'auto' && getComputedStyle(dropdownList).scrollbarWidth === 'auto',
      'Menu scrollbar visibility must be editable for both controls');
    const resetScrollbar = host.querySelector<HTMLButtonElement>('[aria-label="Remove Fray Container Menu List scrollbar-width declarations"]');
    check(resetScrollbar, 'Menu scrollbar override reset is missing');
    flushSync(() => resetScrollbar.click());
    check(getComputedStyle(list).scrollbarWidth === 'none' && getComputedStyle(dropdownList).scrollbarWidth === 'none',
      'Resetting the scrollbar override must restore the shared default');
    category('Background');
    editText(propertyCssInput(host, 'Fray Container Menu List background'), 'rgb(11, 12, 13)');
    check(getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)' &&
      getComputedStyle(dropdownList).backgroundColor === 'rgb(11, 12, 13)',
    'List property edits must reach both open popups');
    category('Text formatting');
    editText(propertyCssInput(host, 'Fray Container Menu List color'), 'rgb(61, 62, 63)');
    category('Padding and margin');
    editText(propertyCssInput(host, 'Fray Container Menu List padding-top'), '120px');
    const optionButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Option');
    check(optionButton, 'Option style selector is missing');
    flushSync(() => optionButton.click());
    const optionPreview = host.querySelector<HTMLElement>('.fray-native-container-preview');
    const dropdownOption = dropdownList.querySelector<HTMLElement>('[data-value="two"]');
    check(optionPreview && dropdownOption && optionPreview.firstChild?.nodeType === Node.TEXT_NODE &&
      getComputedStyle(optionPreview).color === 'rgb(61, 62, 63)' &&
      getComputedStyle(optionPreview).color === getComputedStyle(dropdownOption).color,
    'Option preview text must inherit the same list color as a real menu option');
    category('Text formatting');
    editText(propertyCssInput(host, 'Fray Container Menu Option color'), 'rgb(71, 72, 73)');
    check(getComputedStyle(optionPreview).color === 'rgb(71, 72, 73)' &&
      getComputedStyle(dropdownOption).color === 'rgb(71, 72, 73)',
    'Default option color must apply to preview text and real option text');
    category('Background');
    editText(propertyCssInput(host, 'Fray Container Menu Option background'), 'rgb(14, 15, 16)');
    check(getComputedStyle(list.querySelector<HTMLElement>('[role="option"]')!).backgroundColor === 'rgb(14, 15, 16)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="two"]')!).backgroundColor === 'rgb(14, 15, 16)',
    'Default option background edits must reach both menus');
    category('Dimensions');
    editText(propertyCssInput(host, 'Fray Container Menu Option height'), '42px');
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.offsetHeight === 42 && Math.abs(list.scrollHeight - 5000 * 42) < 42 * 8,
      `Editable option height must resize virtualized rows: ${option?.offsetHeight}, ${list.scrollHeight}`);
    check(dropdownList.querySelector<HTMLElement>('[data-value="two"]')?.offsetHeight === 42,
      'Option height edits must reach Dropdown menus too');
    category('Transforms');
    editText(propertyCssInput(host, 'Fray Container Menu Option transform'), 'scale(2)');
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"]');
    check(option?.offsetHeight === 42 && Math.abs(list.scrollHeight - 5000 * 42) < 42 * 8,
      'A visual transform must not change the virtualized row spacing');
    editText(propertyCssInput(host, 'Fray Container Menu Option transform'), 'none');
    await settle();
    list.scrollTop = 42 * 2500 + 120;
    list.dispatchEvent(new Event('scroll'));
    await settle();
    check(list.querySelector('[role="option"]')?.getAttribute('aria-posinset') === '2495',
      'Windowing must account for list padding after the option height changes');
    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    const hoverButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Hover');
    check(hoverButton, 'Option hover selector is missing');
    flushSync(() => hoverButton.click());
    category('Background');
    editText(propertyCssInput(host, 'Fray Container Menu Option background'), 'rgb(21, 22, 23)');
    flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })));
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(option && getComputedStyle(option).backgroundColor === 'rgb(21, 22, 23)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).backgroundColor === 'rgb(21, 22, 23)',
    'Option hover styles must highlight active items in both menus');
    category('Text formatting');
    editText(propertyCssInput(host, 'Fray Container Menu Option color'), 'rgb(81, 82, 83)');
    check(getComputedStyle(optionPreview).color === 'rgb(81, 82, 83)' && getComputedStyle(option).color === 'rgb(81, 82, 83)',
      'Hover option color must match the preview text');
    flushSync(() => {
      containerVariantHub.updateBuiltInState(optionId, 'pressed', 'background: rgb(24, 25, 26); color: rgb(91, 92, 93)');
      containerVariantHub.updateBuiltInState(optionId, 'disabled', 'opacity: 0.3');
      dropdown.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    });
    check(getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).backgroundColor === 'rgb(24, 25, 26)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="two"]')!).backgroundColor === 'rgb(21, 22, 23)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="disabled"]')!).opacity === '0.3',
    'Dropdowns must use the shared pressed, hover, and disabled option states');
    const pressedButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Pressed');
    check(pressedButton, 'Option pressed selector is missing');
    flushSync(() => pressedButton.click());
    check(getComputedStyle(optionPreview).color === 'rgb(91, 92, 93)' &&
      getComputedStyle(dropdownList.querySelector<HTMLElement>('[data-value="one"]')!).color === 'rgb(91, 92, 93)',
    'Selected option color must match the pressed preview text');
    const legacy = [
      'color: rgb(7, 8, 9)', '--fray-autocomplete-list-background: rgb(31, 32, 33)',
      '--fray-autocomplete-list-color: rgb(34, 35, 36)', '--fray-autocomplete-list-border: rgb(37, 38, 39)',
      '--fray-autocomplete-list-radius: 9px', '--fray-autocomplete-option-highlight: rgb(40, 41, 42)',
      '--fray-autocomplete-option-padding: 5px 10px', '--fray-autocomplete-row-height: 36px',
    ].join('; ');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', legacy));
    const saved = operations.at(-1);
    check(saved, 'Legacy Autocomplete overrides were not saved');
    flushSync(() => {
      autocompleteVariantHub.receive({ ...saved, error: '' });
      autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    });
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(autocompleteVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-autocomplete-default')?.styles.default === legacy &&
      getComputedStyle(list).backgroundColor === 'rgb(31, 32, 33)' && getComputedStyle(list).color === 'rgb(34, 35, 36)' &&
      getComputedStyle(list).borderColor === 'rgb(37, 38, 39)' && getComputedStyle(list).borderRadius === '9px' &&
      option && getComputedStyle(option).backgroundColor === 'rgb(40, 41, 42)' &&
      getComputedStyle(option).padding === '5px 10px' && option.offsetHeight === 36 &&
      Math.abs(list.scrollHeight - 5000 * 36) < 36 * 8,
    `Reloaded legacy overrides must retain list and virtualized option styling: ${JSON.stringify({
      saved: autocompleteVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-autocomplete-default')?.styles.default,
      background: getComputedStyle(list).backgroundColor, color: getComputedStyle(list).color,
      border: getComputedStyle(list).borderColor, radius: getComputedStyle(list).borderRadius,
      optionBackground: option && getComputedStyle(option).backgroundColor,
      padding: option && getComputedStyle(option).padding, height: option?.offsetHeight, scrollHeight: list.scrollHeight,
    })}`);
    flushSync(() => { copied = autocompleteVariantHub.copy('fray-autocomplete-default', 'Legacy autocomplete copy'); });
    check(autocompleteVariantHub.current().variants.find((item) => item.id === copied)?.styles.default.includes('--fray-autocomplete-row-height: 36px'),
      'Copied legacy Autocomplete variants must retain their overrides');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', previousAutocomplete));
    await settle();
    option = list.querySelector<HTMLElement>('[role="option"][data-active]');
    check(getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)' && option?.offsetHeight === 42 &&
      getComputedStyle(option).backgroundColor === 'rgb(21, 22, 23)',
    'Removing legacy overrides must reveal the shared Container styles');
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeAutocomplete label="Legacy autocomplete copy" variant={copied}
        value="" options={options} onChange={() => {}} onSelect={() => {}} />));
      const copyInput = copyHost.querySelector<HTMLInputElement>('[aria-label="Legacy autocomplete copy"]');
      check(copyInput, 'Copied Autocomplete input is missing');
      flushSync(() => copyInput.click());
      await settle();
      const copyList = document.getElementById(copyInput.getAttribute('aria-controls') ?? '');
      check(copyList && getComputedStyle(copyList).backgroundColor === 'rgb(31, 32, 33)' &&
        copyList.querySelector<HTMLElement>('[role="option"]')?.offsetHeight === 36 &&
        getComputedStyle(list).backgroundColor === 'rgb(11, 12, 13)',
      'A copied legacy variant must retain its own popup overrides independently of the shared styles');
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
  } finally {
    flushSync(() => {
      if (copied) autocompleteVariantHub.remove(copied);
      autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', previousAutocomplete);
      containerVariantHub.resetBuiltIn(listId);
      containerVariantHub.resetBuiltIn(optionId);
      if (previousList) for (const state of ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const)
        if (previousList.styles[state]) containerVariantHub.updateBuiltInState(listId, state, previousList.styles[state]);
      if (previousOption) for (const state of ['default', 'enabled', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled'] as const)
        if (previousOption.styles[state]) containerVariantHub.updateBuiltInState(optionId, state, previousOption.styles[state]);
      root.unmount();
    });
    host.remove();
  }
}

/**
 * Exercises installed-font suggestions and editable Autocomplete variants.
 * Font selections and free-form CSS must both update the shared registry.
 * The probe checks the picker and its style card together; see {@link NativeAutocomplete}.
 */
export async function testAutocompleteVariants(): Promise<void> {
  const operations: ButtonVariantOperation[] = [];
  autocompleteVariantHub.setSender((operation) => operations.push(operation));
  autocompleteVariantHub.receive({ ...autocompleteVariantHub.loadOperation(), epoch: 1, error: '' });
  systemFontsHub.receive(['Arial', 'Font "Quoted"', 'Roboto']);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider><CompactEditorProbe /></PromptProvider>));
    const workbench = host.querySelector<HTMLElement>('.style-editor-native');
    check(workbench, 'Style workbench is missing');
    workbench.style.cssText = 'width: 900px; height: 600px';
    const typography = Array.from(host.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Typography');
    check(typography, 'Typography category is missing');
    flushSync(() => typography.click());
    const font = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(font?.getAttribute('role') === 'combobox', 'Font family autocomplete is missing');
    flushSync(() => font.click());
    editText(font, 'quoted');
    const list = document.getElementById(font.getAttribute('aria-controls') ?? '');
    const choices = list?.querySelectorAll<HTMLElement>('[role="option"]');
    check(choices?.length === 1 && choices[0].textContent === 'Font "Quoted"', `Installed fonts did not filter: ${font.value}, ${font.getAttribute('aria-expanded')}, ${list?.textContent}`);
    flushSync(() => choices[0].click());
    check(String(font.value) === 'Font "Quoted"', 'Selected font must display without surrounding CSS quotes or escapes');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
      'font-family') === '"Font \\"Quoted\\""', 'Selected font did not reach the registry');
    editText(font, 'Font "Quoted" Extra');
    check(String(font.value) === 'Font "Quoted" Extra' && font.getAttribute('aria-invalid') === 'false' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font \\"Quoted\\" Extra"', 'Editing a displayed font must retain one safely quoted CSS family');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'font-family: "Font, Special"'));
    editText(font, 'Font, Special Extra');
    check(String(font.value) === 'Font, Special Extra' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font, Special Extra"', 'Editing a font with a comma must not turn it into a font stack');
    editText(font, 'serif');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
      'font-family') === 'serif', 'Typing a generic font keyword must retain its CSS meaning');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'font-family: "Font \\"Quoted\\""'));
    editText(font, 'serif,');
    check(font.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
        'font-family') === '"Font \\"Quoted\\""', 'Invalid font CSS must not replace the last valid value');
    check(!font.closest('.style-editor-property-value')?.querySelector('[role="alert"]') &&
      getComputedStyle(font).outlineStyle === 'solid', 'Invalid graphical font input must show only an outline');
    flushSync(() => font.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(String(font.value) === 'Font "Quoted"' && font.getAttribute('aria-invalid') === 'false',
      'Blurring an invalid font must restore its last valid value');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', "font-family: 'Open\\20 Sans'"));
    check(font.value === 'Open Sans', 'Single-quoted font families must display decoded CSS escapes');
    const singleFontCss = host.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Fray Button Medium font-family"]');
    check(singleFontCss, 'Font family CSS toggle is missing');
    flushSync(() => singleFontCss.click());
    const rawSingleFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(rawSingleFont?.value === '"Open Sans"' &&
      buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes("'Open\\20 Sans'"),
    'CSS mode must expose the parsed CSS without changing the saved declaration');
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Fray Button Medium font-family"]')!.click());
    const graphicalFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(graphicalFont?.value === 'Open Sans', 'Returning to graphical mode must display the unquoted font');
    editText(graphicalFont, '"Custom Font", serif');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((item) => item.id === 'fray-button-medium')!.styles.default,
      'font-family') === '"Custom Font", serif', 'Free-form font stacks must remain editable');
    const fontCss = host.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Fray Button Medium font-family"]');
    check(fontCss && !fontCss.disabled, 'Font family must offer a CSS toggle');
    flushSync(() => fontCss.click());
    const rawFont = host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]');
    check(rawFont && rawFont.getAttribute('role') !== 'combobox' && rawFont.value === '"Custom Font", serif',
      'Font family CSS mode must expose the same value as plain text');
    flushSync(() => fontCss.click());
    check(host.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium font-family"]')?.getAttribute('role') === 'combobox',
      'The font family toggle must restore autocomplete');
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'autocomplete');
    const autocompleteWorkbench = host.querySelector<HTMLElement>('[data-component-editor="autocomplete"] .style-editor-native');
    check(autocompleteWorkbench, 'Autocomplete workbench is missing');
    autocompleteWorkbench.style.cssText = 'width: 900px; height: 600px';
    const preview = host.querySelector<HTMLInputElement>('[aria-label="Fray Autocomplete Default, Default preview"]');
    check(preview, 'Autocomplete preview is missing');
    flushSync(() => autocompleteVariantHub.updateBuiltInState('fray-autocomplete-default', 'default', 'color: rgb(7, 8, 9)'));
    check(getComputedStyle(preview).color === 'rgb(7, 8, 9)', 'Autocomplete style did not reach the preview');
    await testAutocompleteListStyles(operations);
    flushSync(() => { copy = autocompleteVariantHub.copy('fray-autocomplete-default', 'Copied autocomplete'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).autocomplete.variants.some((item: { id: string }) => item.id === copy),
      'Autocomplete copy was not saved');
    autocompleteVariantHub.receive({ ...saved, error: '' });
    autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    check(autocompleteVariantHub.current().variants.some((item) => item.id === copy), 'Autocomplete copy did not reload');
    const invalid = JSON.parse(saved.contents);
    invalid.autocomplete.variants = [{}];
    autocompleteVariantHub.receive({ ...saved, save: false, contents: JSON.stringify(invalid), error: '' });
    check(!autocompleteVariantHub.current().ready && autocompleteVariantHub.current().error.includes('Invalid'),
      'Malformed Autocomplete catalog was not reported');
    autocompleteVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => autocompleteVariantHub.resetBuiltIn('fray-autocomplete-default'));
    check(autocompleteVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must not change copied Autocomplete variants');
  } finally {
    if (copy && autocompleteVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => autocompleteVariantHub.remove(copy));
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    const last = operations.at(-1);
    if (last) autocompleteVariantHub.receive({ ...last, error: '' });
    autocompleteVariantHub.setSender(null);
    systemFontsHub.receive([]);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts a dropdown near the viewport edge for real pointer and keyboard input.
 * The portal must flip above it and remain usable outside clipped ancestors.
 * This puts the control at a panel edge; see {@link NativeDropdown}.
 */
export function mountDropdownProbe(): void {
  const host = document.createElement('div');
  host.id = 'dropdown-probe';
  host.style.cssText = 'position:fixed;inset:auto 10px 10px auto;z-index:999;overflow:hidden';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the probe selection. @returns A controlled dropdown. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('one');
    return <NativeDropdown label="Dropdown probe" value={value} onChange={setValue}
      options={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} />;
  }
  dropdownProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated dropdown after the interaction probe.
 * Later tests need a clear document; see {@link mountDropdownProbe}.
 */
export function unmountDropdownProbe(): void {
  if (!dropdownProbe) throw new Error('Dropdown probe is not mounted.');
  flushSync(() => dropdownProbe!.root.unmount());
  dropdownProbe.host.remove();
  dropdownProbe = undefined;
}

/**
 * Verifies editable dropdowns, keyboard selection, and independently saved variants.
 * The property editor and preview must share a usable, unclipped menu.
 * This exercises the trigger and its portaled choices like two parts of one control; see {@link NativeDropdown}.
 */
export function testDropdownVariants(): void {
  const operations: ButtonVariantOperation[] = [];
  dropdownVariantHub.setSender((operation) => operations.push(operation));
  const load = dropdownVariantHub.loadOperation();
  dropdownVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(dropdownVariantHub.current().ready, 'Older registry did not load dropdown defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  /** Keeps a selected value for the interaction probe. @returns Controlled dropdown and editor. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('one');
    const [values, setValues] = React.useState<string[]>(['one']);
    return <PromptProvider>
      <NativeDropdown label="Live dropdown" value={value} onChange={setValue} options={[
        { value: 'one', label: 'One' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'two', label: 'Two' },
      ]} />
      <NativeDropdown label="Multi dropdown" multiple value={values} onChange={setValues} options={[
        { value: 'one', label: 'One' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'two', label: 'Two' },
      ]} />
      <CompactEditorProbe />
    </PromptProvider>;
  }
  try {
    check(Object.values(builtInDropdownVariants[0].styles).every((styles) => !styles.includes('--fray-dropdown-')),
      'Packaged Dropdown styles must not declare list custom properties');
    flushSync(() => root.render(<Probe />));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'dropdown');
    const activeComponent = host.querySelector<HTMLButtonElement>('[data-component-editor="dropdown"] [aria-label="Style component"]');
    check(activeComponent && document.activeElement === activeComponent,
      'Switching components must move focus to the newly visible selector');
    const live = host.querySelector<HTMLButtonElement>('[aria-label="Live dropdown"]');
    const multi = host.querySelector<HTMLButtonElement>('[aria-label="Multi dropdown"]');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Dropdown Menu Default, Default preview"]');
    check(live && multi && preview, 'Dropdown control or preview is missing');
    check(getComputedStyle(live).borderTopWidth === '0px' && getComputedStyle(live).backgroundColor === 'rgba(0, 0, 0, 0)',
      'Default dropdown trigger should have no border or background');
    flushSync(() => multi.click());
    const multiList = document.getElementById(multi.getAttribute('aria-controls') ?? '');
    check(multiList?.getAttribute('aria-multiselectable') === 'true', 'Multi-select list must expose its selection mode');
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    check(multi.getAttribute('aria-expanded') === 'true' && multi.textContent?.includes('One, Two') &&
      multiList.querySelector('[data-value="two"]')?.getAttribute('aria-selected') === 'true',
    'Keyboard selection must add an option without closing the list');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="one"]')!.click());
    check(multi.textContent?.includes('Two') && !multi.textContent.includes('One') &&
      multiList.querySelector('[data-value="one"]')?.getAttribute('aria-selected') === 'false',
    'Pointer selection must toggle an existing selection');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="disabled"]')!.click());
    check(!multi.textContent?.includes('Disabled'), 'Disabled options must not be selectable');
    flushSync(() => multiList.querySelector<HTMLElement>('[data-value="two"]')!.click());
    check(multi.textContent?.includes('Select') &&
      multiList.querySelectorAll('[aria-selected="true"]').length === 0,
    'Removing the final selection must leave an empty multi-select');
    flushSync(() => multi.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(multi.getAttribute('aria-expanded') === 'false' && multi.textContent?.includes('Select'),
      'Escape must close a multi-select without discarding changes');
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'default',
      'min-width: 123px; --fray-dropdown-list-background: rgb(20, 40, 60)'));
    check(getComputedStyle(live).minWidth === '123px' && getComputedStyle(preview).minWidth === '123px',
      'Dropdown variant edit did not reach both controls');
    flushSync(() => live.click());
    const menu = document.querySelector<HTMLElement>('[role="listbox"][aria-label="Live dropdown"]');
    check(menu && getComputedStyle(menu).backgroundColor === 'rgb(20, 40, 60)',
      'Portaled dropdown list did not inherit editable styling');
    const legacy = [
      'min-width: 123px', '--fray-dropdown-list-background: rgb(30, 50, 70)',
      '--fray-dropdown-list-color: rgb(31, 32, 33)', '--fray-dropdown-list-border: rgb(34, 35, 36)',
      '--fray-dropdown-list-radius: 9px', '--fray-dropdown-list-padding: 7px 8px',
      '--fray-dropdown-list-shadow: 0 1px 2px rgb(1, 2, 3)', '--fray-dropdown-option-padding: 5px 11px',
      '--fray-dropdown-option-color: rgb(37, 38, 39)', '--fray-dropdown-option-highlight: rgb(40, 41, 42)',
      '--fray-dropdown-option-selected: rgb(43, 44, 45)', '--fray-dropdown-option-disabled-opacity: 0.25',
    ].join('; ');
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'default', legacy));
    const legacySave = operations.at(-1);
    check(legacySave, 'Legacy Dropdown overrides were not saved');
    flushSync(() => {
      dropdownVariantHub.receive({ ...legacySave, error: '' });
      dropdownVariantHub.receive({ ...legacySave, save: false, error: '' });
    });
    const activeOption = menu.querySelector<HTMLElement>('[data-value="one"]');
    const disabledOption = menu.querySelector<HTMLElement>('[data-value="disabled"]');
    check(dropdownVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-dropdown-default')?.styles.default === legacy &&
      getComputedStyle(menu).backgroundColor === 'rgb(30, 50, 70)' && getComputedStyle(menu).color === 'rgb(31, 32, 33)' &&
      getComputedStyle(menu).borderColor === 'rgb(34, 35, 36)' && getComputedStyle(menu).borderRadius === '9px' &&
      getComputedStyle(menu).padding === '7px 8px' && getComputedStyle(menu).boxShadow.includes('rgb(1, 2, 3)') &&
      activeOption && getComputedStyle(activeOption).backgroundColor === 'rgb(40, 41, 42)' &&
      getComputedStyle(activeOption).color === 'rgb(37, 38, 39)' && getComputedStyle(activeOption).padding === '5px 11px' &&
      disabledOption && getComputedStyle(disabledOption).opacity === '0.25',
    'Reloaded legacy Dropdown overrides must retain list and option styling');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    check(document.getElementById(live.getAttribute('aria-activedescendant') ?? '')?.textContent === 'Two' &&
      getComputedStyle(activeOption).backgroundColor === 'rgb(43, 44, 45)',
    'Arrow navigation must skip disabled options and retain the legacy selected style');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(live.textContent?.includes('Two') && live.getAttribute('aria-expanded') === 'false',
      'Keyboard selection did not commit and close');
    flushSync(() => live.click());
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(live.textContent?.includes('Two') && live.getAttribute('aria-expanded') === 'false',
      'Escape did not close without changing the selection');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true })));
    check(live.getAttribute('aria-expanded') === 'true' &&
      document.getElementById(live.getAttribute('aria-activedescendant') ?? '')?.textContent === 'One',
    'Typing did not find and highlight a matching option');
    flushSync(() => live.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    flushSync(() => dropdownVariantHub.updateBuiltInState('fray-dropdown-default', 'hover', 'opacity: 0.4'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Dropdown Menu variant state"]');
    check(state, 'Dropdown state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).opacity === '0.4', 'Selected dropdown preview state did not apply');
    flushSync(() => { copy = dropdownVariantHub.copy('fray-dropdown-default', 'Copied dropdown'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).dropdown.variants.some((item: { id: string }) => item.id === copy),
      'Dropdown copy was not included in the shared registry');
    dropdownVariantHub.receive({ ...saved, error: '' });
    dropdownVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => dropdownVariantHub.resetBuiltIn('fray-dropdown-default'));
    check(getComputedStyle(live).minWidth !== '123px' &&
      dropdownVariantHub.current().variants.find((item) => item.id === copy)?.styles.default.includes('123px'),
    'Reset did not preserve the independent dropdown copy');
    const copyHost = document.createElement('div');
    document.body.appendChild(copyHost);
    const copyRoot = createRoot(copyHost);
    try {
      flushSync(() => copyRoot.render(<NativeDropdown label="Legacy dropdown copy" variant={copy}
        value="one" onChange={() => {}} options={[{ value: 'one', label: 'One' }]} />));
      const copyTrigger = copyHost.querySelector<HTMLButtonElement>('[aria-label="Legacy dropdown copy"]');
      check(copyTrigger, 'Copied Dropdown trigger is missing');
      flushSync(() => { live.click(); copyTrigger.click(); });
      const copyList = document.getElementById(copyTrigger.getAttribute('aria-controls') ?? '');
      const resetList = document.getElementById(live.getAttribute('aria-controls') ?? '');
      check(copyList && resetList && getComputedStyle(copyList).backgroundColor === 'rgb(30, 50, 70)' &&
        getComputedStyle(resetList).backgroundColor === 'rgb(34, 34, 34)' &&
        getComputedStyle(copyList.querySelector<HTMLElement>('[role="option"]')!).backgroundColor === 'rgb(40, 41, 42)',
      'Copied legacy Dropdown overrides must remain independent after the built-in is reset');
      flushSync(() => live.click());
    } finally {
      flushSync(() => copyRoot.unmount());
      copyHost.remove();
    }
    const reset = operations.at(-1);
    check(reset, 'Dropdown reset was not saved');
    dropdownVariantHub.receive({ ...reset, error: '' });
    dropdownVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"dropdown":{}}', error: '' });
    check(!dropdownVariantHub.current().ready && dropdownVariantHub.current().error.includes('Invalid'),
      'Malformed dropdown registry did not surface an error');
    dropdownVariantHub.receive({ ...reset, save: false, error: '' });
  } finally {
    if (copy && dropdownVariantHub.current().variants.some((item) => item.id === copy))
      flushSync(() => dropdownVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) dropdownVariantHub.receive({ ...last, error: '' });
    dropdownVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies Color Field variants, persistence, reset, and the interactive editor preview.
 * The editable trigger and actual property controls share one registry.
 * This compares both surfaces like two uses of one style card; see {@link NativeColorField}.
 */
export function testColorFieldVariants(): void {
  const operations: ButtonVariantOperation[] = [];
  colorFieldVariantHub.setSender((operation) => operations.push(operation));
  const load = colorFieldVariantHub.loadOperation();
  colorFieldVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(colorFieldVariantHub.current().ready, 'Older registry did not load Color Field defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider>
      <div className="style-editor-property-input">
        <ColorField label="Previous color" value="#33669980" style={{ fontFamily: 'system-ui, sans-serif' }} modes={['solid']} />
        <NativeColorField label="Live color" value="#33669980" onChange={() => {}} modes={['solid']} />
      </div>
      <CompactEditorProbe />
    </PromptProvider>));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'color-field');
    const live = host.querySelector<HTMLButtonElement>('[aria-label^="Live color:"]');
    const previous = host.querySelector<HTMLButtonElement>('[aria-label^="Previous color:"]');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label^="Fray Color Field Default, Default preview:"]');
    check(live && previous && preview, 'Color Field control or preview is missing');
    for (const property of ['height', 'padding', 'border', 'border-radius', 'background-color', 'color', 'font-size', 'line-height']) {
      check(getComputedStyle(live).getPropertyValue(property) === getComputedStyle(previous).getPropertyValue(property),
        `Color Field changed its existing ${property}`);
    }
    check(getComputedStyle(live).height === '32px', 'Color Field default height changed');
    flushSync(() => colorFieldVariantHub.updateBuiltInState('fray-color-field-default', 'default', 'height: 43px'));
    check(getComputedStyle(live).height === '43px' && getComputedStyle(preview).height === '43px',
      'Color Field edit did not reach the live control and preview');
    flushSync(() => colorFieldVariantHub.updateBuiltInState('fray-color-field-default', 'hover', 'opacity: 0.4'));
    const state = host.querySelector<HTMLButtonElement>('[aria-label="Color Field variant state"]');
    check(state, 'Color Field state selector is missing');
    selectDropdown(state, 'hover');
    check(getComputedStyle(preview).opacity === '0.4', 'Selected Color Field preview state was not applied');
    flushSync(() => { copy = colorFieldVariantHub.copy('fray-color-field-default', 'Copied color field'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).colorField.variants.some((variant: { id: string }) => variant.id === copy),
      'Color Field copy was not included in the shared registry');
    colorFieldVariantHub.receive({ ...saved, error: '' });
    colorFieldVariantHub.receive({ ...saved, save: false, error: '' });
    flushSync(() => colorFieldVariantHub.resetBuiltIn('fray-color-field-default'));
    check(getComputedStyle(live).height === '32px' &&
      colorFieldVariantHub.current().variants.find((variant) => variant.id === copy)?.styles.default.includes('43px'),
    'Color Field reset did not preserve the independent copy');
    const reset = operations.at(-1);
    check(reset, 'Color Field reset was not saved');
    colorFieldVariantHub.receive({ ...reset, error: '' });
    colorFieldVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"colorField":{}}', error: '' });
    check(!colorFieldVariantHub.current().ready && colorFieldVariantHub.current().error.includes('Invalid'),
      'Malformed Color Field registry did not surface an error');
    colorFieldVariantHub.receive({ ...reset, save: false, error: '' });
    check(colorFieldVariantHub.current().ready, 'Valid Color Field registry did not recover');
  } finally {
    if (copy && colorFieldVariantHub.current().variants.some((variant) => variant.id === copy))
      flushSync(() => colorFieldVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) colorFieldVariantHub.receive({ ...last, error: '' });
    colorFieldVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts color fields for pointer and picker-mode interaction.
 * The recorded callbacks distinguish live movement from completed changes.
 * See {@link NativeColorField} for the controlled value contract.
 */
export function mountColorFieldProbe(): void {
  const host = document.createElement('div');
  host.id = 'color-field-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:999;background:#000;padding:40px';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds color values and callback counts for the interaction probe. @returns Test fields. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('#33669980');
    const [gradient, setGradient] = React.useState('linear-gradient(90deg, red, blue)');
    const [live, setLive] = React.useState(0);
    const [commits, setCommits] = React.useState(0);
    return <div data-live={live} data-commits={commits} data-value={value} data-gradient={gradient}>
      <NativeColorField label="Solid probe" value={value} modes={['solid']} storageKey={null}
        onLiveChange={() => setLive((count) => count + 1)}
        onChange={(next) => { setValue(next); setCommits((count) => count + 1); }} />
      <NativeColorField label="Gradient probe" value={gradient} storageKey={null} onChange={setGradient} />
    </div>;
  }
  colorFieldProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated color field probe and any open picker.
 * Later probes need a clear page; see {@link mountColorFieldProbe}.
 */
export function unmountColorFieldProbe(): void {
  if (!colorFieldProbe) throw new Error('Color Field probe is not mounted.');
  flushSync(() => colorFieldProbe!.root.unmount());
  colorFieldProbe.host.remove();
  colorFieldProbe = undefined;
}

/**
 * Checks Icon Button variants in the editor and their live controls.
 * The registry must preserve separate built-ins and copies across saves.
 * This compares a live control with its style card; see {@link StyleEditorFront}.
 */
export function testIconButtonVariants(): void {
  const operations: ButtonVariantOperation[] = [];
  iconButtonVariantHub.setSender((operation) => operations.push(operation));
  const load = iconButtonVariantHub.loadOperation();
  iconButtonVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(iconButtonVariantHub.current().ready && iconButtonVariantHub.current().variants.length === 5,
    'An older registry must load Icon Button defaults');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let copy = '';
  try {
    flushSync(() => root.render(<PromptProvider>
      <NativeIconButton variant="fray-icon-button-panel" aria-label="Live icon">+</NativeIconButton>
      <CompactEditorProbe />
    </PromptProvider>));
    const component = host.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(component, 'Component selector is missing');
    selectDropdown(component, 'icon-button');
    const live = host.querySelector<HTMLButtonElement>('[aria-label="Live icon"]');
    const preview = host.querySelector<HTMLButtonElement>('[aria-label="Fray Icon Button Panel, Default preview"]');
    check(live && preview, 'Icon Button live control or preview is missing');
    check(getComputedStyle(live).width === '28px' && getComputedStyle(live).height === '36px',
      'Panel icon button did not retain its dimensions');
    check(getComputedStyle(preview.querySelector('svg')!).fontSize === '19px',
      'Panel icon preview did not use the variant icon size');
    flushSync(() => iconButtonVariantHub.updateBuiltInState('fray-icon-button-panel', 'default', 'width: 43px'));
    check(getComputedStyle(live).width === '43px' && getComputedStyle(preview).width === '43px',
      'Icon Button edit did not reach the live control and preview');
    flushSync(() => { copy = iconButtonVariantHub.copy('fray-icon-button-panel', 'Copied icon button'); });
    const saved = operations.at(-1);
    check(saved && JSON.parse(saved.contents).iconButton.variants.some((variant: { id: string }) => variant.id === copy),
      'Icon Button copy was not included in the shared registry');
    iconButtonVariantHub.receive({ ...saved, error: '' });
    iconButtonVariantHub.receive({ ...saved, save: false, error: '' });
    check(iconButtonVariantHub.current().variants.some((variant) => variant.id === copy), 'Icon Button copy did not reload');
    flushSync(() => iconButtonVariantHub.resetBuiltIn('fray-icon-button-panel'));
    check(getComputedStyle(live).width === '28px' &&
      iconButtonVariantHub.current().variants.find((variant) => variant.id === copy)?.styles.default.includes('43px'),
    'Reset did not restore the built-in independently of its copy');
    const reset = operations.at(-1);
    check(reset, 'Icon Button reset was not saved');
    iconButtonVariantHub.receive({ ...reset, error: '' });
    iconButtonVariantHub.receive({ ...reset, save: false, contents: '{"version":1,"variants":[],"iconButton":{}}', error: '' });
    check(!iconButtonVariantHub.current().ready && iconButtonVariantHub.current().error.includes('Invalid'),
      'Malformed Icon Button data did not surface an error');
    iconButtonVariantHub.receive({ ...reset, save: false, error: '' });
    check(iconButtonVariantHub.current().ready, 'Valid Icon Button registry did not recover');
  } finally {
    if (copy && iconButtonVariantHub.current().variants.some((variant) => variant.id === copy))
      flushSync(() => iconButtonVariantHub.remove(copy));
    const last = operations.at(-1);
    if (last) iconButtonVariantHub.receive({ ...last, error: '' });
    iconButtonVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Mounts the existing slider-with-value composition for real range input.
 * The workbench keeps the bar and Scrollable Text synchronized; see {@link FraySlider}.
 */
export function mountSliderProbe(): void {
  const host = document.createElement('div');
  host.id = 'slider-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;padding:100px';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the test value like a caller. @returns Controlled slider and value. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('40%');
    return <div style={{ width: 240 }}><FraySlider variant="bar-value" aria-label="Slider probe"
      value={value} rules={{ units: ['%'], min: 0, max: 100, step: 1 }} onValueChange={setValue} />
      <div style={{ marginTop: 30 }}><NativeSlider aria-label="Unfilled slider probe" value={40} strip={false} onValueChange={() => {}} /></div>
    </div>;
  }
  sliderProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Removes the isolated slider workbench.
 * Subsequent probes need an unobstructed document; see {@link mountSliderProbe}.
 */
export function unmountSliderProbe(): void {
  if (!sliderProbe) throw new Error('Slider probe is not mounted.');
  flushSync(() => sliderProbe!.root.unmount());
  sliderProbe.host.remove();
  sliderProbe = undefined;
}

/**
 * Mounts a controlled Scrollable Text value for real pointer and keyboard input.
 * The isolated workbench verifies the same control used in the Style Editor; see {@link NativeScrollableText}.
 */
export function mountScrollableTextProbe(): void {
  const host = document.createElement('div');
  host.id = 'scrollable-text-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;padding:100px';
  document.body.appendChild(host);
  const root = createRoot(host);
  /** Holds the test value like a caller of the control. @returns Controlled Scrollable Text. */
  function Probe(): React.JSX.Element {
    const [value, setValue] = React.useState('50px');
    return <NativeScrollableText aria-label="Scrubbing probe" value={value}
      rules={{ units: ['px', '%'], min: 0, max: 100, step: 1 }} onChange={setValue} />;
  }
  scrollableProbe = { host, root };
  flushSync(() => root.render(<Probe />));
}

/**
 * Exercises drag and click on the isolated value, whose hidden Electron window cannot reliably retain pointer capture.
 * The same synthetic-pointer setup is used by existing Style Editor tests; see {@link mountScrollableTextProbe}.
 */
export async function scrubScrollableTextProbe(): Promise<void> {
  const button = scrollableProbe?.host.querySelector<HTMLButtonElement>('button');
  check(button, 'Scrollable Text button is missing');
  button.setPointerCapture = () => {};
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 1, clientX: 18 })));
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 18 })));
  check(button.textContent === '58px', `Dragging Scrollable Text did not increase its value: ${button.textContent}`);
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 3, buttons: 1, clientX: 200 })));
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, clientX: 200 })));
  check(String(button.textContent) === '100px', 'Dragging Scrollable Text must respect the maximum');
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 10 })));
  flushSync(() => button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 10 })));
  const input = scrollableProbe?.host.querySelector<HTMLInputElement>('input');
  check(input && input.selectionStart === 0 && input.selectionEnd === 5,
    'Clicking Scrollable Text did not select its value for editing');
}

/**
 * Removes the isolated Scrollable Text test workbench.
 * The following probes must not inherit its controls; see {@link mountScrollableTextProbe}.
 */
export function unmountScrollableTextProbe(): void {
  if (!scrollableProbe) throw new Error('Scrollable Text probe is not mounted.');
  flushSync(() => scrollableProbe!.root.unmount());
  scrollableProbe.host.remove();
  scrollableProbe = undefined;
}

/**
 * Mounts an interactive preview with distinct state styles for real Chromium input.
 * The selected state and physical interactions must combine without changing saved variant behavior.
 * This supplies a small test workbench; see {@link NativeComponentEditor}.
 * @returns Nothing.
 */
export function mountInteractivePreviewProbe(): void {
  buttonVariantHub.setSender(() => {});
  const id = buttonVariantHub.copy('fray-button-medium', `Preview probe ${crypto.randomUUID()}`);
  const variant = buttonVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Interactive preview variant is missing');
  buttonVariantHub.update(id, variant.name, {
    ...variant.styles,
    default: `${variant.styles.default}; transition: none; background: rgb(10, 10, 10)`,
    hover: 'background: rgb(30, 40, 50)',
    pressed: 'opacity: .3',
    focused: 'border-left-color: rgb(1, 200, 3)',
    keyboardFocus: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'interactive-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor />
  </PromptProvider></NotificationProvider>));
  const inputs = host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
  flushSync(() => {
    for (const input of inputs) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
  const state = host.querySelector<HTMLButtonElement>('[aria-label="Button variant state"]');
  check(state, 'Interactive preview state selector is missing');
  const preview = host.querySelector<HTMLButtonElement>('.fray-native-button-preview');
  check(preview, 'Interactive preview is missing');
  host.dataset.activations = '0';
  preview.addEventListener('click', () => { host.dataset.activations = String(Number(host.dataset.activations) + 1); });
}

/**
 * Removes the isolated interactive preview and its temporary registry entry.
 * Probe changes must not affect later component tests.
 * This clears the test workbench; see {@link mountInteractivePreviewProbe}.
 */
export function unmountInteractivePreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Interactive preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  buttonVariantHub.remove(probe.id);
  buttonVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Status Icon preview with distinct interaction styles.
 * The sample must respond to real input as well as the editor's selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountStatusIconPreviewProbe(): void {
  statusIconVariantHub.setSender(() => {});
  const id = statusIconVariantHub.copy('fray-status-icon-default', `Status preview ${crypto.randomUUID()}`);
  const variant = statusIconVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Status preview variant is missing');
  statusIconVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; width: 30px; height: 30px; background: rgb(10, 10, 10)`,
    hover: 'background: rgb(30, 40, 50)', pressed: 'opacity: .3', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'status-icon-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="status-icon" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Status Icon preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountStatusIconPreviewProbe}.
 */
export function unmountStatusIconPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Status Icon preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  statusIconVariantHub.remove(probe.id);
  statusIconVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Process Indicator preview with distinct live interaction styles.
 * The sample must respond to actual pointer and focus input as well as a selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountProcessIndicatorPreviewProbe(): void {
  processIndicatorVariantHub.setSender(() => {});
  const id = processIndicatorVariantHub.copy('fray-process-indicator-default', `Process preview ${crypto.randomUUID()}`);
  const variant = processIndicatorVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Process preview variant is missing');
  processIndicatorVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; width: 40px`,
    hover: 'width: 50px', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'process-indicator-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="process-indicator" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Process Indicator preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountProcessIndicatorPreviewProbe}.
 */
export function unmountProcessIndicatorPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Process Indicator preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  processIndicatorVariantHub.remove(probe.id);
  processIndicatorVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts a Link preview with distinct live interaction styles.
 * Actual pointer and focus input must apply the same styles as the selected state.
 * This supplies an isolated workbench; see {@link NativeComponentEditor}.
 */
export function mountLinkPreviewProbe(): void {
  linkVariantHub.setSender(() => {});
  const id = linkVariantHub.copy('fray-link-default', `Link preview ${crypto.randomUUID()}`);
  const variant = linkVariantHub.current().variants.find((item) => item.id === id);
  check(variant, 'Link preview variant is missing');
  linkVariantHub.update(id, variant.name, {
    ...variant.styles, default: `${variant.styles.default}; color: rgb(10, 10, 10)`,
    hover: 'color: rgb(30, 40, 50)', focused: 'outline: 3px solid rgb(2, 4, 6)',
  });
  const host = document.createElement('div');
  host.id = 'link-preview-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id };
  flushSync(() => root.render(<NotificationProvider><PromptProvider>
    <NativeComponentEditor component="link" />
  </PromptProvider></NotificationProvider>));
  flushSync(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input')) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
}

/**
 * Removes the isolated Link preview and its temporary variant.
 * Test edits must not affect later component probes.
 * This clears the workbench; see {@link mountLinkPreviewProbe}.
 */
export function unmountLinkPreviewProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Link preview probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  linkVariantHub.remove(probe.id);
  linkVariantHub.setSender(null);
  interactivePreviewProbe = undefined;
}

/**
 * Mounts hover and click menus with multiple independently clickable items.
 * Real pointer and keyboard input must be able to reach them after they unfurl.
 * This supplies an isolated interaction fixture; see {@link NativeStatusIconMenu}.
 */
export function mountStatusMenuProbe(): void {
  const host = document.createElement('div');
  host.id = 'status-menu-probe';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;width:800px;height:600px';
  host.dataset.activations = '0';
  document.body.appendChild(host);
  const root = createRoot(host);
  interactivePreviewProbe = { host, root, id: '' };
  /** Records an item activation. */
  function activate(): void { host.dataset.activations = String(Number(host.dataset.activations) + 1); }
  flushSync(() => root.render(<>
    <div style={{ position: 'absolute', top: 100, left: 250 }}>
      <NativeStatusIconMenu presentation="beside" triggerLabel="Hover menu">
        <button type="button" onClick={activate}>Hover first</button>
        <button type="button" onClick={activate}>Hover second</button>
      </NativeStatusIconMenu>
    </div>
    <div style={{ position: 'absolute', top: 200, left: 250 }}>
      <NativeStatusIconMenu presentation="beside" activation="click" triggerLabel="Click menu">
        <button type="button" onClick={activate}>Click first</button>
        <button type="button" onClick={activate}>Click second</button>
      </NativeStatusIconMenu>
    </div>
  </>));
}

/**
 * Removes the isolated status menu interaction fixture.
 * Temporary React roots must not affect later component probes.
 * This clears the workbench; see {@link mountStatusMenuProbe}.
 */
export function unmountStatusMenuProbe(): void {
  const probe = interactivePreviewProbe;
  if (!probe) throw new Error('Status menu interaction probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  interactivePreviewProbe = undefined;
}

/**
 * Exercises the native Style Editor and its shared variant registry.
 * The workbench must keep previews and saved edits synchronized; see {@link NativeComponentEditor}.
 * @returns Probe completion.
 */
export async function testStyleEditor(): Promise<void> {
  testPanelFullscreenContext();
  testWorkbenchRecovery();
  const panelHost = document.createElement('div');
  panelHost.style.cssText = 'height: 300px; width: 480px;';
  document.body.appendChild(panelHost);
  const panelRoot = createRoot(panelHost);
  try {
    const kind = panelKindOf(styleEditorPanelType);
    check(kind.canFlip === false && !kind.back, 'Style Editor must not expose the removed MUI stylesheet');
    flushSync(() => panelRoot.render(<NotificationProvider><PromptProvider>
      <Panel title={kind.title('Style Editor')} showMenu={kind.showMenu} canFlip={kind.canFlip}
        front={<CompactEditorProbe />} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
        onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
    </PromptProvider></NotificationProvider>));
    const panel = panelHost.querySelector<HTMLElement>('.panel')!;
    const consoleSearch = document.querySelector<HTMLElement>('[aria-label="Search console"]');
    const older = document.querySelector<HTMLElement>('.console-older:not(.console-scroll-down)');
    const scrollDown = document.querySelector<HTMLElement>('.console-scroll-down');
    check(consoleSearch && older && scrollDown, 'Console controls are missing');
    check(older.classList.contains('fray-native-button') && scrollDown.classList.contains('fray-native-button'),
      'Console controls must use native buttons');
    check(older.dataset.frayVariant === 'fray-button-contained-medium' &&
      scrollDown.dataset.frayVariant === 'fray-button-contained-medium',
    'Console paging controls must use the contained medium button variant');
    check(getComputedStyle(scrollDown).position === 'absolute' &&
      getComputedStyle(scrollDown).pointerEvents === 'none' && scrollDown.getAttribute('tabindex') === '-1',
    'Hidden Scroll down must remain a noninteractive overlay');
    const variantOperations: ButtonVariantOperation[] = [];
    buttonVariantHub.setSender((operation) => { variantOperations.push(operation); });
    const variantLoad = buttonVariantHub.loadOperation();
    buttonVariantHub.receive({ ...variantLoad, epoch: 1, error: '' });
    const retiredHeader = {
      id: 'fray-container-style-editor-header',
      styles: { default: 'background: rgb(1, 2, 3)', enabled: '', hover: '', pressed: '', focused: '', keyboardFocus: '', disabled: '' },
    };
    const retiredRegistry = JSON.stringify({ version: 1, variants: [],
      container: { version: 1, variants: [], builtins: [retiredHeader] } });
    containerVariantHub.receive({ ...variantLoad, contents: retiredRegistry, epoch: 1, error: '' });
    check(containerVariantHub.current().ready &&
      !containerVariantHub.current().variants.some((variant) => variant.id === retiredHeader.id) &&
      containerVariantHub.current().builtInOverrides.some((item) => item.id === retiredHeader.id),
    'Retired header overrides must load without exposing the removed variant');
    containerVariantHub.updateBuiltInState('fray-container-notification', 'default', 'background: rgb(4, 5, 6)');
    const retiredSave = variantOperations[variantOperations.length - 1];
    const savedRetired = JSON.parse(retiredSave.contents).container.builtins
      .find((item: { id: string }) => item.id === retiredHeader.id);
    check(JSON.stringify(savedRetired) === JSON.stringify(retiredHeader), 'Unrelated saves must preserve retired overrides');
    containerVariantHub.receive({ ...retiredSave, error: '' });
    containerVariantHub.receive({ ...retiredSave, save: false, error: '' });
    check(containerVariantHub.current().ready &&
      containerVariantHub.current().builtInOverrides.some((item) => item.id === retiredHeader.id),
    'Retired overrides must survive a registry reload');
    for (const invalid of [
      { ...retiredHeader, id: 'fray-container-unrecognized' },
      { ...retiredHeader, styles: { ...retiredHeader.styles, default: 'not-a-css-property: value' } },
    ]) {
      const contents = JSON.stringify({ version: 1, variants: [],
        container: { version: 1, variants: [], builtins: [invalid] } });
      containerVariantHub.receive({ ...retiredSave, contents, save: false, error: '' });
      check(!containerVariantHub.current().ready && containerVariantHub.current().error.includes('Invalid'),
        'Unknown overrides and invalid retired declarations must remain rejected');
    }
    containerVariantHub.receive({ ...retiredSave, contents: variantLoad.contents, save: false, error: '' });
    check(containerVariantHub.current().ready, 'The original registry must reload after compatibility checks');
    const previousButtonOverride = buttonVariantHub.current().builtInOverrides
      .find((item) => item.id === 'fray-button-contained-medium')?.styles.default ?? '';
    const previousTransition = scrollDown.style.transition;
    scrollDown.style.transition = 'none';
    const consolePosition = getComputedStyle(scrollDown).position;
    const consoleWidth = scrollDown.getBoundingClientRect().width;
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-contained-medium', 'default', 'background-color: rgb(17, 34, 51)'));
    check(getComputedStyle(scrollDown).position === consolePosition && consolePosition === 'absolute' &&
      Math.abs(scrollDown.getBoundingClientRect().width - consoleWidth) < 1 &&
      getComputedStyle(scrollDown).backgroundColor === 'rgb(17, 34, 51)',
    'A button color override changed the Console overlay layout or did not reach the button');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-contained-medium', 'default', previousButtonOverride));
    scrollDown.style.transition = previousTransition;
    testSparseBuiltInOverrides();
    testBuiltInCustomPropertyRemoval(variantOperations);
    testSeverityVariantProperties(variantOperations);
    await testResponsiveWorkbench();
    await testPropertyContainerHeights();
    styleWorkbenchHub.announce({ columns: initialStyleWorkbenchColumns, drafts: '', epoch: 1, edit: 0, error: '' });
    try {
      await testStyleEditorHeaderControl();
    } finally {
      styleWorkbenchHub.reset();
    }
    testComparisonProperties(variantOperations, variantLoad.contents);
    testComparisonPreviews();
    check(statusIconVariantHub.current().ready &&
      statusIconVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-default'),
    'Older registries without Status Icon data must load the packaged default');
    check(statusIconMenuVariantHub.current().ready &&
      statusIconMenuVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-menu-default'),
    'Older registries without Status Icon Menu data must load the packaged default');
    check(processIndicatorVariantHub.current().ready &&
      processIndicatorVariantHub.current().variants.some((variant) => variant.id === 'fray-process-indicator-default'),
    'Older registries without Process Indicator data must load the packaged default');
    check(linkVariantHub.current().ready &&
      linkVariantHub.current().variants.some((variant) => variant.id === 'fray-link-default'),
    'Older registries without Link data must load the packaged default');
    check(textFieldVariantHub.current().ready && textFieldVariantHub.current().variants.length === 4,
      'Older registries without Text Field data must load all three packaged variants');
    check(scrollableTextVariantHub.current().ready &&
      scrollableTextVariantHub.current().variants.some((variant) => variant.id === 'fray-scrollable-text-default'),
    'Older registries must load the packaged Scrollable Text default');
    check(sliderVariantHub.current().ready && sliderVariantHub.current().variants.some((variant) => variant.id === 'fray-slider-default'),
      'Older registries must load the packaged Slider default');
    check(!panel.querySelector('[aria-label="Button editor"]') && !panel.querySelector('[aria-label="Search style parameters"]'),
      'The production Style Editor should open native variants without an MUI switch');
    const native = panel.querySelector<HTMLElement>('.style-editor-native');
    check(native && native.querySelectorAll('.style-editor-native-variant').length === 3,
      'Native editor did not show the built-in variants');
    panelHost.style.height = '700px';
    panelHost.style.width = '700px';
    const previews = Array.from(native.querySelectorAll<HTMLElement>('.style-editor-native-preview-item'));
    const previewArea = native.querySelector<HTMLElement>('.style-editor-native-preview');
    const widthRow = native.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"]');
    check(previews.length === 3 && previewArea && widthRow, 'Native preview or property rows are missing');
    check(previews.every((preview) => preview.getBoundingClientRect().width > 0) &&
      Math.abs(previews[0].getBoundingClientRect().top - previews[1].getBoundingClientRect().top) < 1,
    'Wide, tall panels should show previews side by side');
    const widthValues = Array.from(widthRow.querySelectorAll<HTMLElement>('.style-editor-property-value'));
    check(widthValues.every((value) => value.getBoundingClientRect().width > 0) &&
      Math.abs(widthValues[0].getBoundingClientRect().top - widthValues[1].getBoundingClientRect().top) < 1,
    'Wide, tall panels should show property columns side by side');
    const nativeContent = native.querySelector<HTMLElement>('.style-editor-native-content');
    const header = native.querySelector<HTMLElement>('.style-editor-native-header');
    const toolbar = native.querySelector<HTMLElement>('.style-editor-native-toolbar');
    check(nativeContent && header && toolbar && header.contains(toolbar) && header.contains(previewArea),
      'Style Editor controls and preview must share a header');
    const contentBounds = nativeContent.getBoundingClientRect();
    const headerBounds = header.getBoundingClientRect();
    const headerStyle = getComputedStyle(header);
    check(Math.abs(headerBounds.top - contentBounds.top) < 1 &&
      Math.abs(headerBounds.left - contentBounds.left) < 1 && Math.abs(headerBounds.right - contentBounds.right) < 1 &&
      headerStyle.borderTopWidth === '0px' && headerStyle.borderLeftWidth === '0px' &&
      headerStyle.borderRightWidth === '0px' && headerStyle.borderBottomWidth === '1px',
    'Header should meet the scroll area edges without doubling the panel border');
    nativeContent.scrollTop = nativeContent.scrollHeight;
    check(Math.abs(header.getBoundingClientRect().top - nativeContent.getBoundingClientRect().top) < 1 &&
      toolbar.getBoundingClientRect().top >= header.getBoundingClientRect().top &&
      previewArea.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom,
    'Header controls and preview should remain visible while scrolling through properties');
    nativeContent.scrollTop = 0;
    const widthOverhead = panelHost.clientWidth - native.clientWidth;
    panelHost.style.width = `${widthOverhead + 561}px`;
    check(native.clientWidth > 560 && previews.every((preview) => preview.getBoundingClientRect().width > 0) &&
      Math.abs(previews[0].getBoundingClientRect().top - previews[2].getBoundingClientRect().top) < 1,
    'All three preview columns should fit just above the narrow breakpoint');
    panelHost.style.width = `${widthOverhead + 560}px`;
    check(native.clientWidth === 560 && previews.filter((preview) => preview.getBoundingClientRect().width > 0).length === 1,
      'The narrow preview should start at the 560px editor width');
    panelHost.style.width = '390px';
    check(previews.filter((preview) => preview.getBoundingClientRect().width > 0).length === 1 &&
      widthValues[1].getBoundingClientRect().top > widthValues[0].getBoundingClientRect().top,
    'Narrow, tall panels should show one preview and stacked values');
    flushSync(() => widthValues[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    check(previews[0].getBoundingClientRect().width > 0 && previews[1].getBoundingClientRect().width === 0,
      `Narrow preview did not follow the hovered variant: ${previews.map((preview) => `${preview.dataset.active}:${preview.getBoundingClientRect().width}`).join(',')}`);
    flushSync(() => widthValues[0].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    check(previews[0].getBoundingClientRect().width > 0, 'Narrow preview did not retain the last hovered variant');
    const previewFocus = widthValues[2];
    check(previewFocus && getComputedStyle(previewFocus).display !== 'none', 'Keyboard preview control is missing');
    flushSync(() => previewFocus.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    check(previews[2].getBoundingClientRect().width > 0, 'Narrow preview did not follow keyboard focus');
    const previewToggle = native.querySelector<HTMLButtonElement>('.style-editor-native-preview-toggle');
    check(previewToggle && previewToggle.getAttribute('aria-expanded') === 'true', 'Preview toggle is missing');
    flushSync(() => previewToggle.click());
    check(previewToggle.textContent === 'Show preview' && previews.every((preview) => preview.getBoundingClientRect().width === 0),
      'Hiding the preview did not leave a way to restore it');
    panelHost.style.width = '700px';
    check(previews.every((preview) => preview.getBoundingClientRect().width > 0),
      'Hiding the narrow preview should not hide wide previews');
    panelHost.style.width = '390px';
    check(previews.every((preview) => preview.getBoundingClientRect().width === 0),
      'Narrow preview visibility should survive resizing');
    flushSync(() => previewToggle.click());
    check(previews[2].getBoundingClientRect().width > 0, 'Restoring the preview lost the last focused variant');
    panelHost.style.width = '700px';
    const heightOverhead = panelHost.clientHeight - native.clientHeight;
    panelHost.style.height = `${heightOverhead + 241}px`;
    check(Math.abs(native.clientHeight - 241) < .1 && getComputedStyle(previewArea).display !== 'none',
      'The tall layout should remain active above the height breakpoint');
    panelHost.style.height = `${heightOverhead + 240}px`;
    const compactProperty = native.querySelector<HTMLButtonElement>('[aria-label="Compact property"]');
    const compactCategory = native.querySelector<HTMLButtonElement>('[aria-label="Compact property category"]');
    const compactVariant = native.querySelector<HTMLButtonElement>('[aria-label="Compact variant"]');
    check(compactProperty && compactCategory && compactVariant &&
      native.clientHeight === 240 && getComputedStyle(previewArea).display === 'none' && compactProperty.getBoundingClientRect().width > 0,
    'Wide, short panels should show compact property selectors instead of previews');
    check(widthValues.every((value) => value.getBoundingClientRect().width > 0) &&
      compactVariant.getBoundingClientRect().width === 0,
    'Wide, short panels should retain all variant columns');
    selectDropdown(compactProperty, 'height');
    check(widthRow.getBoundingClientRect().height === 0 &&
      native.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"]')?.textContent?.includes('Height'),
    'Compact property selection did not change the visible row');
    selectDropdown(compactCategory, 'Background');
    check(dropdownOptions(compactProperty).some((option) => option.value === 'background-image'),
      'The compact category selector did not expose background properties');
    selectDropdown(compactCategory, 'Dimensions');
    check(compactProperty.value === 'height', 'Compact property choice should survive switching categories');
    panelHost.style.width = '390px';
    check(compactVariant.getBoundingClientRect().width > 0, 'Narrow, short panels need a variant selector');
    const heightValues = Array.from(native.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
    check(heightValues.filter((value) => value.getBoundingClientRect().width > 0).length === 1 &&
      heightValues[2].getBoundingClientRect().width > 0, 'Narrow, short panels should show only the selected variant');
    selectDropdown(compactVariant, 'fray-button-small');
    check(heightValues[0].getBoundingClientRect().width > 0 && heightValues[2].getBoundingClientRect().width === 0,
      'Compact variant selection did not change the visible field');
    panelHost.style.height = '700px';
    check(previews[0].getBoundingClientRect().width > 0 &&
      native.querySelector<HTMLElement>('.style-editor-property-row')!.getBoundingClientRect().height > 0,
      'Growing the panel did not restore the full layout and selected preview');
    panelHost.style.width = '230px';
    const management = native.querySelector<HTMLDetailsElement>('.style-editor-native-management');
    check(nativeContent && management, 'Native editor management is missing');
    management.open = true;
    check(nativeContent.scrollWidth <= nativeContent.clientWidth + 1, 'Variant management overflows a narrow panel');
    check(header.scrollHeight > header.clientHeight, 'Expanded management should scroll inside the constrained sticky header');
    header.scrollTop = header.scrollHeight;
    check(header.scrollTop > 0, 'Expanded header controls should remain reachable');
    management.open = false;
    header.scrollTop = 0;
    panelHost.style.width = '480px';
    const visibleInputs = native.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
    check(visibleInputs.length === 9 && Array.from(visibleInputs).every((input, index) => input.checked === (index < 3)),
      'The existing three built-ins should remain visible while six new presets are available');
    flushSync(() => visibleInputs[2].click());
    check(native.querySelectorAll('.style-editor-native-variant').length === 2, 'Visible variant selection did not update');
    const builtInCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Fray Button Medium Default CSS"]');
    check(builtInCss && !builtInCss.readOnly && builtInCss.value === '', 'Built-in overrides should be editable');
    const builtInWidth = propertyCssInput(native, 'Fray Button Medium width');
    check(builtInWidth && !builtInWidth.disabled, 'Built-in property control should be editable');
    const containedWidths = [getComputedStyle(older).width, getComputedStyle(scrollDown).width];
    editText(builtInWidth, '101px');
    check(buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('101px'),
      'Built-in property edit was not saved as an override');
    const resetWidth = native.querySelector<HTMLButtonElement>('[aria-label="Remove Fray Button Medium width declarations"]');
    check(resetWidth, 'Built-in property reset is missing');
    flushSync(() => resetWidth.click());
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Resetting a built-in property did not remove its override');
    editText(builtInWidth, '102px');
    editText(builtInCss, 'color: rgb(17, 18, 19); width: 102px');
    check(buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('17, 18, 19'),
      'Built-in state CSS overrides were not saved');
    check(getComputedStyle(older).width === containedWidths[0] && getComputedStyle(scrollDown).width === containedWidths[1],
      'Outlined button edits must not change the contained Console controls');
    editText(builtInCss, 'width: invalid-value');
    check(builtInCss.getAttribute('aria-invalid') === 'true' &&
      buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('102px'),
      'Invalid built-in CSS must remain a draft without replacing valid overrides');
    const resetVariant = Array.from(native.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Reset to defaults');
    check(resetVariant, 'Built-in variant reset is missing');
    flushSync(() => resetVariant.click());
    const resetDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirmResetVariant = Array.from(resetDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Reset');
    check(confirmResetVariant, 'Built-in variant reset confirmation is missing');
    flushSync(() => confirmResetVariant.click());
    check(!buttonVariantHub.current().builtInOverrides.some((item) => item.id === 'fray-button-medium'),
      'Resetting a built-in variant did not restore its defaults');
    check(builtInCss.value === '' && builtInCss.getAttribute('aria-invalid') === 'false',
      'Resetting a built-in variant must discard its invalid CSS draft');
    variantOperations.length = 0;
    const name = native.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    check(name, 'Variant copy name field is missing');
    editText(name, 'Test variant');
    const create = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Create copy');
    check(create, 'Create copy button is missing');
    flushSync(() => create.click());
    const created = buttonVariantHub.current().variants.find((variant) => variant.name === 'Test variant');
    check(created && variantOperations.length === 1 && native.querySelector('[aria-label="Test variant"]'),
      'Creating a copy did not register, save, and show it');
    check(management, 'Variant management is missing');
    management.open = true;
    const managedVariant = native.querySelector<HTMLButtonElement>('[aria-label="Variant to manage"]');
    check(managedVariant, 'Variant management dropdown is missing');
    selectDropdown(managedVariant, 'fray-button-small');
    check(!native.querySelector('[aria-label="Rename variant"]'), 'Selecting a built-in must hide custom rename');
    selectDropdown(managedVariant, created.id);
    check(native.querySelector('[aria-label="Rename variant"]'), 'Selecting the copy must restore custom rename');
    management.open = false;
    const customCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]');
    check(customCss && !customCss.readOnly, 'Custom variant declarations are not editable');
    const defaultCss = customCss.value;
    const state = native.querySelector<HTMLButtonElement>('[aria-label="Button variant state"]');
    check(state, 'State selector is missing');
    check(dropdownOptions(state).map((option) => option.label).join(',') ===
      'Default,Hover,Pressed,Focused,Keyboard focus,Disabled,Enabled', 'State selector options are incorrect');
    const sampleVariant = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    flushSync(() => buttonVariantHub.update(sampleVariant.id, sampleVariant.name, {
      ...sampleVariant.styles,
      default: `${sampleVariant.styles.default}; transition: none; background-color: rgb(10, 10, 10)`,
      enabled: 'color: rgb(1, 2, 3) !important',
      hover: 'background-color: rgb(20, 30, 40); color: rgb(7, 8, 9)',
      pressed: 'background-color: rgb(30, 40, 50)',
      focused: 'outline: 2px solid rgb(4, 5, 6) !important',
      keyboardFocus: 'outline: 5px solid red; border-left-width: 7px',
      disabled: 'opacity: .25; color: rgb(12, 13, 14)',
    }));
    panelHost.style.width = '700px';
    const preview = native.querySelector<HTMLButtonElement>(`.fray-native-button-preview[data-fray-variant="${created.id}"]`);
    check(preview, 'Custom variant preview is missing');
    const actual = document.createElement('button');
    actual.className = 'fray-native-button';
    actual.dataset.frayVariant = created.id;
    actual.dataset.frayCustom = '';
    document.body.append(actual);
    try {
      const chooseState = (value: string) => selectDropdown(state, value);
      check(getComputedStyle(preview).color === getComputedStyle(actual).color &&
        getComputedStyle(preview).backgroundColor === getComputedStyle(actual).backgroundColor,
      'Default preview did not match the enabled native button');
      chooseState('hover');
      check(getComputedStyle(preview).backgroundColor === 'rgb(20, 30, 40)' &&
        getComputedStyle(preview).color === 'rgb(1, 2, 3)',
      'Hover preview did not apply its state or preserve enabled !important priority');
      chooseState('pressed');
      check(getComputedStyle(preview).backgroundColor === 'rgb(30, 40, 50)', 'Pressed preview did not apply its state');
      chooseState('focused');
      check(getComputedStyle(preview).outlineWidth === '2px', 'Focused preview did not apply its state');
      chooseState('keyboardFocus');
      check(getComputedStyle(preview).outlineWidth === '2px' && getComputedStyle(preview).borderLeftWidth === '7px',
        'Keyboard focus must include focused rules and respect !important');
      chooseState('disabled');
      actual.disabled = true;
      check(preview.disabled && getComputedStyle(preview).opacity === getComputedStyle(actual).opacity &&
        getComputedStyle(preview).color === getComputedStyle(actual).color,
      'Disabled preview did not match the disabled native button');
      chooseState('enabled');
      actual.disabled = false;
      check(!preview.disabled && getComputedStyle(preview).color === getComputedStyle(actual).color,
        'Enabled preview did not match the enabled native button');
      check(preview.getAttribute('aria-label') === 'Test variant, Enabled preview' && preview.tabIndex === 0,
        'The selected preview state is not available to assistive technology');
    } finally {
      actual.remove();
    }
    flushSync(() => buttonVariantHub.update(sampleVariant.id, sampleVariant.name, sampleVariant.styles));
    selectDropdown(state, 'default');
    panelHost.style.width = '480px';
    const declarations = '/* retained */ padding: 2px 4px !important; color: red; padding-left: 9px;';
    const updated = updateVariantDeclaration(declarations, 'padding-left', '12px');
    check(updated.includes('/* retained */') && updated.includes('padding: 2px 4px !important') &&
      updated.includes('color: red') && updated.includes('padding-left: 9px') &&
      variantDeclarationValue(updated, 'padding-left') === '12px' && updated.includes('12px !important'),
    `Property edit did not preserve the shorthand, priority, duplicates, and unrelated CSS: ${updated}; value=${variantDeclarationValue(updated, 'padding-left')}`);
    const removed = updateVariantDeclaration(updated, 'padding-left', '');
    check(!removed.includes('padding-left:') && variantDeclarationValue(removed, 'padding-left') === '4px' &&
      removed.includes('/* retained */'), 'Reset did not expose the preserved shorthand');
    check(updateVariantDeclaration('width: 20px; /* trailing */', 'height', '10px').includes('/* trailing */'),
      'Adding a property discarded a trailing comment');
    editText(customCss, `${defaultCss}; ${declarations}`);
    const categories = native.querySelector<HTMLElement>('[aria-label="Property categories"]');
    check(categories, 'Native property categories are missing');
    const categoryNames = Array.from(categories.querySelectorAll('button'), (button) => button.textContent);
    check(categoryNames.join(',') === [
      'Dimensions','Padding and margin','Background','Borders','Corner radius','Outline','Typography',
      'Text formatting','Shadows and effects','Positioning','Layout and alignment','Transforms',
      'Clipping and masking','Transitions','Animation','Cursor and interaction','Overflow and scrolling',
      'Generated content','Rendering and performance','Specialized layout properties','Custom',
    ].join(','), 'Native property catalog categories are incomplete');
    for (const name of ['Borders', 'Typography', 'Transforms', 'Specialized layout properties']) {
      const categoryButton = categoryNames.indexOf(name);
      check(categoryButton >= 0, `Missing ${name} property category`);
    }
    const paddingCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Padding and margin');
    check(paddingCategory, 'Padding and margin category is missing');
    flushSync(() => paddingCategory.click());
    const paddingSlider = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant padding-left"]');
    check(paddingSlider?.textContent === '4px' && paddingSlider.dataset.frayVariant === 'fray-scrollable-text-default',
      'Padding shorthand must use the Scrollable Text control');
    flushSync(() => paddingSlider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const paddingSliderInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant padding-left"]');
    check(paddingSliderInput, 'Keyboard editing did not open the scrubbing control');
    check(paddingSliderInput.dataset.frayVariant === 'fray-text-field-scrollable-text' &&
      getComputedStyle(paddingSliderInput).userSelect === 'text', 'Scrubbing input must support selecting and editing text');
    editText(paddingSliderInput, '6px');
    flushSync(() => paddingSliderInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'padding-left') === '6px', 'Graphical scrubbing control did not save its value');
    const paddingCssToggle = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant padding-left"]');
    check(paddingCssToggle, 'The shorthand-derived padding value did not offer a graphical control');
    const modeMenu = paddingCssToggle.closest<HTMLElement>('.style-editor-property-mode');
    const modeStatus = modeMenu?.querySelector<HTMLElement>('.fray-native-status-icon');
    check(modeMenu && modeStatus && modeMenu.dataset.open === 'false' &&
      paddingCssToggle.querySelector('[data-testid="CssOutlinedIcon"]') && paddingCssToggle.getAttribute('aria-pressed') === 'false',
    'Graphical mode must show the status icon with a hidden CSS toggle');
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(modeMenu.getAttribute('data-open') === 'true' && getComputedStyle(modeStatus).opacity === '0',
      `Hovering the status icon must reveal the CSS icon: open=${modeMenu.dataset.open}, opacity=${getComputedStyle(modeStatus).opacity}, connected=${modeMenu.isConnected}, activation=${modeMenu.dataset.activation}`);
    flushSync(() => paddingCssToggle.click());
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const paddingInput = native.querySelector<HTMLInputElement>('[aria-label="Test variant padding-left"]');
    check(paddingInput && paddingInput.value === '6px' && modeMenu.getAttribute('data-open') === 'true' &&
      paddingCssToggle.getAttribute('aria-pressed') === 'true' && paddingCssToggle.querySelector('[data-testid="CssIcon"]'),
    'CSS mode must retain the value and keep its icon visible after hover ends');
    editText(paddingInput, '12px');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'padding-left') === '12px', 'Property control did not update the variant');
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => paddingCssToggle.focus());
    flushSync(() => paddingCssToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant padding-left"]')?.textContent === '12px' &&
      modeMenu.getAttribute('data-open') === 'false' && getComputedStyle(modeStatus).opacity === '1',
    'Turning CSS mode off with the mouse must immediately restore the status icon');
    flushSync(() => paddingCssToggle.focus());
    check(modeMenu.getAttribute('data-open') === 'true',
      'Keyboard focus must reveal the toggle even before the pointer leaves');
    flushSync(() => paddingCssToggle.blur());
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(modeMenu.getAttribute('data-open') === 'true', 'Hovering again must reveal the CSS toggle');
    flushSync(() => modeMenu.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    flushSync(() => paddingCssToggle.focus());
    check(modeMenu.getAttribute('data-open') === 'true', 'Keyboard focus must reveal the CSS toggle');
    flushSync(() => paddingCssToggle.blur());
    const customCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Custom');
    check(customCategory, 'Custom property category is missing');
    flushSync(() => customCategory.click());
    const customName = native.querySelector<HTMLInputElement>('[aria-label="Custom property name"]');
    const addProperty = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Add property');
    check(customName && addProperty, 'Custom property form is missing');
    editText(customName, '--accent');
    flushSync(() => addProperty.click());
    const customDefault = native.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Test variant --accent"]');
    check(customDefault, 'New custom property must show its implicit default');
    checkDropdownSelection(customDefault, 'inherit');
    const customProperty = propertyCssInput(native, 'Test variant --accent');
    check(customProperty, 'New custom property control is missing');
    editText(customProperty, 'tomato');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      '--accent') === 'tomato', 'Custom property was not saved');
    const customToggle = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant --accent"]')!;
    flushSync(() => customToggle.click());
    const customKeywords = native.querySelector<HTMLButtonElement>('[aria-label="Test variant --accent keywords"]');
    check(customKeywords, 'Custom properties must offer CSS-wide keywords even for unsupported graphical values');
    selectDropdown(customKeywords, 'inherit');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      '--accent') === 'inherit', 'A custom CSS-wide keyword must save without changing other declarations');
    editText(propertyCssInput(native, 'Test variant --accent'), 'tomato');
    const currentForRemoval = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    flushSync(() => buttonVariantHub.update(created.id, created.name, {
      ...currentForRemoval.styles, hover: '--accent: blue; color: var(--accent)',
    }));
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'disabled', '--accent: green; opacity: .8'));
    let hiddenId = '';
    flushSync(() => { hiddenId = buttonVariantHub.copy(created.id, 'Hidden property variant'); });
    const removeProperty = native.querySelector<HTMLButtonElement>('[aria-label="Remove user values for --accent"]');
    check(removeProperty, 'Custom property removal is missing');
    flushSync(() => removeProperty.click());
    let propertyDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const cancelProperty = Array.from(propertyDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Cancel');
    check(cancelProperty, 'Custom property removal needs a cancel action');
    flushSync(() => cancelProperty.click());
    check(buttonVariantHub.current().variants.find((variant) => variant.id === hiddenId)?.styles.hover.includes('--accent: blue'),
      'Cancelled custom property removal changed a hidden variant');
    flushSync(() => removeProperty.click());
    propertyDialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirmProperty = Array.from(propertyDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
      .find((button) => button.textContent === 'Remove');
    check(confirmProperty, 'Custom property removal confirmation is missing');
    flushSync(() => confirmProperty.click());
    for (const id of [created.id, hiddenId]) {
      const variant = buttonVariantHub.current().variants.find((item) => item.id === id)!;
      check(!variant.styles.default.includes('--accent:') && !variant.styles.hover.includes('--accent:') &&
        variant.styles.hover.includes('var(--accent)'), 'Removal must cover hidden variants and all states without changing references');
    }
    const builtInAfterRemoval = buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium');
    check(builtInAfterRemoval?.styles.disabled.includes('opacity: .8') && !builtInAfterRemoval.styles.disabled.includes('--accent:'),
      'Removing a custom property must include built-in overrides without deleting other declarations');
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    check(!native.querySelector('[aria-label="Remove user values for --accent"]'), 'Removed property row remained visible');
    flushSync(() => buttonVariantHub.remove(hiddenId));
    editText(customName, '--accent');
    flushSync(() => addProperty.click());
    const restoredCustomProperty = propertyCssInput(native, 'Test variant --accent');
    check(restoredCustomProperty, 'Removed custom property could not be added again');
    editText(restoredCustomProperty, 'tomato');
    const dimensionsCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Dimensions');
    const backgroundCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Background');
    check(dimensionsCategory && backgroundCategory, 'Dimensions or Background category is missing');
    flushSync(() => dimensionsCategory.click());
    for (const property of ['width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
      'aspect-ratio', 'inline-size', 'block-size', 'min-inline-size', 'max-inline-size', 'min-block-size', 'max-block-size']) {
      check(native.querySelector(`button.fray-scrubbing-value[aria-label="Test variant ${property}"]`),
        `Unset ${property} must default to scrollable text`);
    }
    const unsetDrag = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant min-inline-size"]')!;
    unsetDrag.setPointerCapture = () => {};
    const initialUnset = unsetDrag.textContent;
    const beforeUnsetDrag = variantOperations.length;
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 30, clientX: 10 })));
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 30, buttons: 1, clientX: 12 })));
    check(unsetDrag.textContent === initialUnset && variantOperations.length === beforeUnsetDrag,
      'Pointer down and movement below the drag threshold must not set an unset value');
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 30, buttons: 1, clientX: 15 })));
    flushSync(() => unsetDrag.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 30, clientX: 15 })));
    flushSync(() => unsetDrag.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    check(String(unsetDrag.textContent) === '5px' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'min-inline-size') === '5px' && !native.querySelector('input[aria-label="Test variant min-inline-size"]'),
    'Dragging an unset length must start at zero with the default unit without opening text entry');
    const dimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    check(!variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size'), 'Displaying unset dimensions must not fabricate a declaration');
    dimension.setPointerCapture = () => {};
    flushSync(() => dimension.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 32, clientX: 10 })));
    flushSync(() => dimension.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 32, clientX: 10 })));
    let dimensionInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant max-inline-size"]');
    check(dimensionInput && !variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'max-inline-size'),
    'Clicking an unset dimension must open its input without saving');
    editText(dimensionInput, '12');
    flushSync(() => dimensionInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '12px', 'A dimension without a unit must default to pixels');
    const sizedDimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    flushSync(() => sizedDimension.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    dimensionInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant max-inline-size"]');
    check(dimensionInput, 'Keyboard must open an existing dimension');
    editText(dimensionInput, '2cm');
    flushSync(() => dimensionInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '2cm', 'A valid CSS length unit must be saved');
    const dragDimension = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant max-inline-size"]')!;
    dragDimension.setPointerCapture = () => {};
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 31, clientX: 10 })));
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 31, buttons: 1, clientX: 13 })));
    flushSync(() => dragDimension.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 31, clientX: 13 })));
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'max-inline-size') === '5cm', 'Dragging a dimension must retain its unit');
    const aspect = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]')!;
    flushSync(() => aspect.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const aspectInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant aspect-ratio"]');
    check(aspectInput, 'Keyboard must open an unset aspect ratio');
    editText(aspectInput, '2px');
    flushSync(() => aspectInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(aspectInput.getAttribute('aria-invalid') === 'true' &&
      !variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'aspect-ratio'),
    'Aspect ratio must reject units without changing saved CSS');
    flushSync(() => aspectInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    const restoredAspect = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]');
    check(restoredAspect && !variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'aspect-ratio'),
    'Invalid unset values must revert without creating a declaration');
    flushSync(() => restoredAspect.click());
    const validAspectInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant aspect-ratio"]')!;
    editText(validAspectInput, '1.5');
    flushSync(() => validAspectInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const savedRatio = variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'aspect-ratio');
    check(savedRatio === '1.5 / 1' &&
      native.querySelector<HTMLButtonElement>('button[aria-label="Test variant aspect-ratio"]')?.textContent === '1.5',
    `A numeric aspect ratio must be saved and remain editable: ${savedRatio}`);
    editText(customCss, `${customCss.value}; aspect-ratio: 1 / 2`);
    check(native.querySelector('[aria-label="No graphical control available for Test variant aspect-ratio"]'),
      'An unsupported ratio must default to an empty graphical side');
    const ratioCss = propertyCssInput(native, 'Test variant aspect-ratio');
    check(ratioCss.value === '1 / 2', 'The graphical default must retain unsupported CSS');
    const outlineCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Outline')!;
    editText(customCss, `${customCss.value}; outline-width: 2px`);
    flushSync(() => outlineCategory.click());
    const outline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]');
    check(outline, 'Numeric outline width must use scrollable text');
    flushSync(() => outline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const outlineInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]');
    check(outlineInput, 'Outline width input missing');
    editText(outlineInput, '20%');
    check(outlineInput.getAttribute('aria-invalid') === 'true',
      'Invalid graphical input must be outlined while typing, before Enter');
    flushSync(() => outlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(outlineInput.getAttribute('aria-invalid') === 'true' &&
      variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'outline-width') === '2px', 'Property-invalid units must not overwrite the saved value');
    check(getComputedStyle(outlineInput).outlineStyle === 'solid' &&
      !outlineInput.closest('.style-editor-property-value')?.querySelector('[role="alert"]'),
    'Invalid numeric input must show only the red outline');
    flushSync(() => outlineInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    const restoredOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]');
    check(restoredOutline?.textContent === '2px', 'Invalid numeric input must revert to its last valid value on blur');
    flushSync(() => restoredOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const validBlurOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(validBlurOutline, '4px');
    flushSync(() => validBlurOutline.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')?.textContent === '4px',
      'Valid graphical input must still commit on blur');
    const validBlurValue = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => validBlurValue.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const leavingOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(leavingOutline, '-2px');
    check(leavingOutline.getAttribute('aria-invalid') === 'true',
      'Invalid negative lengths must not be made valid by clamping');
    flushSync(() => dimensionsCategory.click());
    flushSync(() => outlineCategory.click());
    propertyCssInput(native, 'Test variant outline-width');
    const outlineCss = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    check(outlineCss.value === '4px' && outlineCss.getAttribute('aria-invalid') === 'false',
      'Leaving an invalid graphical input must restore the saved value');
    editText(outlineCss, '3px');
    const outlineGraphical = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant outline-width"]')!;
    flushSync(() => outlineGraphical.click());
    const validOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => validOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const cancelledOutline = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(cancelledOutline, '5%');
    flushSync(() => cancelledOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    check(native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')?.textContent === '3px',
      'Escape must cancel a graphical draft');
    const resettableOutline = native.querySelector<HTMLButtonElement>('button[aria-label="Test variant outline-width"]')!;
    flushSync(() => resettableOutline.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const resetDraft = native.querySelector<HTMLInputElement>('input[aria-label="Test variant outline-width"]')!;
    editText(resetDraft, 'bad-unit');
    const resetOutline = native.querySelector<HTMLButtonElement>('[aria-label="Remove Test variant outline-width declarations"]')!;
    flushSync(() => resetOutline.click());
    const resetOutlineValue = propertyCssInput(native, 'Test variant outline-width').value;
    check(resetOutlineValue === variantDeclarationValue(
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default, 'outline-width'),
    `Resetting a property must discard its unfinished graphical draft: ${resetOutlineValue}`);
    flushSync(() => dimensionsCategory.click());
    const boxControl = native.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Test variant box-sizing"]');
    check(boxControl, 'Box sizing dropdown is missing');
    flushSync(() => boxControl.click());
    const contentBox = Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Test variant box-sizing"] [role="option"]'))
      .find((option) => option.textContent === 'Content box');
    check(contentBox, 'Box sizing option is missing');
    flushSync(() => contentBox.click());
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'box-sizing') === 'content-box', 'Dropdown selection did not save box sizing');
    let width: HTMLInputElement | null = propertyCssInput(native, 'Test variant width');
    check(width, 'Width control is missing');
    const beforeInvalidProperty = variantOperations.length;
    editText(width, 'not-a-width');
    check(width.getAttribute('aria-invalid') === 'true' && variantOperations.length === beforeInvalidProperty,
      'Invalid property text should remain local without saving');
    check(getComputedStyle(width).outlineStyle === 'solid' &&
      !width.closest('.style-editor-property-value')?.querySelector('[role="alert"]'),
    'Invalid CSS input must show only the red outline');
    flushSync(() => width!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    check(width.value === 'not-a-width', 'CSS mode must retain its invalid draft on blur');
    const invalidMode = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant width"]');
    check(invalidMode && !invalidMode.disabled, 'An invalid draft must not disable the CSS toggle');
    flushSync(() => invalidMode.click());
    check(native.querySelector('[aria-label="No graphical control available for Test variant width"]') &&
      !native.querySelector('input[aria-label="Test variant width"]') && variantOperations.length === beforeInvalidProperty,
    'An unsupported draft must leave the graphical side empty without saving');
    flushSync(() => invalidMode.click());
    width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
    check(width?.value === 'not-a-width' && width.getAttribute('aria-invalid') === 'true',
      'Switching back to CSS must restore the invalid draft');
    const focusedWidth = width;
    flushSync(() => focusedWidth.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    panelHost.style.height = '250px';
    check(width.getBoundingClientRect().width > 0 && width.value === 'not-a-width',
      'Shrinking the panel hid the focused property or discarded its draft');
    panelHost.style.height = '700px';
    flushSync(() => backgroundCategory.click());
    const initialImageCss = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant background-image"]');
    if (initialImageCss) flushSync(() => initialImageCss.click());
    const image = native.querySelector<HTMLInputElement>('[aria-label="Test variant background-image"]');
    check(image, 'Background image control is missing');
    editText(image, '');
    flushSync(() => image.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    const imageGraphical = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant background-image"]');
    check(imageGraphical && !imageGraphical.disabled,
      `An empty background image must offer a gradient picker: value=${image.value}, invalid=${image.getAttribute('aria-invalid')}, disabled=${imageGraphical?.disabled}, declarations=${buttonVariantHub.current().variants.find((variant) => variant.id === created.id)?.styles.default}`);
    flushSync(() => imageGraphical.click());
    const emptyImagePicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-image:"]');
    check(emptyImagePicker, 'Empty background image picker is missing');
    flushSync(() => emptyImagePicker.click());
    let modes = document.querySelector<HTMLElement>('[data-colorshot] [data-part="mode-tabs"]');
    check(modes && !modes.querySelector('[data-mode="solid"]'), 'Background images must only offer gradient modes');
    const radial = modes.querySelector<HTMLButtonElement>('[data-mode="radial"]');
    check(radial, 'Radial gradient mode is missing');
    flushSync(() => radial.click());
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'background-image').startsWith('radial-gradient('), 'Creating a gradient did not save the background image');
    check(getComputedStyle(preview).backgroundImage.startsWith('radial-gradient(') &&
      variantOperations.at(-1)?.contents.includes('radial-gradient('),
    'Gradient did not reach the preview and registry save');
    flushSync(() => emptyImagePicker.click());
    const imageCss = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant background-image"]');
    check(imageCss, 'Gradient picker did not offer CSS mode');
    flushSync(() => imageCss.click());
    let imageInput = native.querySelector<HTMLInputElement>('[aria-label="Test variant background-image"]');
    check(imageInput, 'Background image CSS control is missing');
    editText(imageInput, 'linear-gradient(red, blue), url("example.png")');
    const unsupportedImage = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant background-image"]');
    check(unsupportedImage && !unsupportedImage.disabled && imageInput.value.includes('url('),
      'Complex backgrounds must leave the CSS toggle enabled');
    const beforeUnsupportedToggle = variantOperations.length;
    flushSync(() => unsupportedImage.click());
    check(native.querySelector('[aria-label="No graphical control available for Test variant background-image"]') &&
      !native.querySelector('input[aria-label="Test variant background-image"]') &&
      variantOperations.length === beforeUnsupportedToggle,
    'Unsupported CSS must leave the graphical side empty without changing the saved value');
    flushSync(() => unsupportedImage.click());
    imageInput = native.querySelector<HTMLInputElement>('[aria-label="Test variant background-image"]');
    check(imageInput?.value === 'linear-gradient(red, blue), url("example.png")',
      'Returning to CSS must preserve a complex background');
    editText(imageInput, 'linear-gradient(red, blue)');
    check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'background-image').includes('linear-gradient'), 'Background property was not saved');
    const showGradient = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant background-image"]');
    check(showGradient && !showGradient.disabled, 'A supported gradient must offer graphical editing');
    flushSync(() => showGradient.click());
    const gradientPicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-image:"]');
    check(gradientPicker, 'Existing gradient picker is missing');
    flushSync(() => gradientPicker.click());
    modes = document.querySelector<HTMLElement>('[data-colorshot] [data-part="mode-tabs"]');
    check(modes?.querySelector('[data-mode="linear"][aria-checked="true"]'), 'Existing gradient was not loaded into the picker');
    flushSync(() => gradientPicker.click());
    const shorthandCss = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant background"]');
    if (shorthandCss) flushSync(() => shorthandCss.click());
    const shorthand = native.querySelector<HTMLInputElement>('[aria-label="Test variant background"]');
    check(shorthand, 'Background shorthand CSS control is missing');
    editText(shorthand, 'linear-gradient(red, blue)');
    const shorthandGraphical = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant background"]');
    check(shorthandGraphical && !shorthandGraphical.disabled, `Background gradient did not offer graphical editing: ${shorthand.value}`);
    flushSync(() => shorthandGraphical.click());
    const shorthandPicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background:"]');
    check(shorthandPicker, 'Background shorthand picker is missing');
    flushSync(() => shorthandPicker.click());
    const solidMode = document.querySelector<HTMLButtonElement>('[data-colorshot] [data-part="mode-tabs"] [data-mode="solid"]');
    check(solidMode, 'Background shorthand should allow solid and gradient modes');
    flushSync(() => solidMode.click());
    const savedBackground = variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
      'background');
    check(!!savedBackground && !savedBackground.includes('gradient') && CSS.supports('background', savedBackground),
      `Switching a background to solid did not save a valid CSS value: ${savedBackground}`);
    flushSync(() => shorthandPicker.click());
    const colorPicker = native.querySelector<HTMLButtonElement>('[aria-label^="Test variant background-color:"]');
    check(colorPicker, 'Solid background color picker is missing');
    flushSync(() => colorPicker.click());
    check(!document.querySelector('[data-colorshot] [data-part="mode-tabs"]') &&
      document.querySelector('[data-colorshot] [data-part="alpha"]'),
    'Background color must retain alpha while excluding gradient modes');
    flushSync(() => colorPicker.click());
    flushSync(() => dimensionsCategory.click());
    width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
    check(width?.value === 'not-a-width', 'Switching categories discarded an invalid property draft');
    editText(width, '100px');
    selectDropdown(state, 'hover');
    const inheritedWidth = native.querySelector<HTMLElement>('[aria-label="Test variant width"]')?.closest('.style-editor-property-value');
    check(inheritedWidth?.classList.contains('is-inherited') && inheritedWidth.getAttribute('title') === 'Value from Default state',
      'An absent state value should show the dimmed Default-state declaration');
    const hoverWidthCss = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant width"]');
    check(hoverWidthCss, 'Inherited width should offer a graphical control');
    flushSync(() => hoverWidthCss.click());
    const hoverWidth = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
    check(hoverWidth?.value === '100px', 'Default width was not shown in the hover state');
    editText(hoverWidth, '110px');
    const afterHover = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
    check(variantDeclarationValue(afterHover.styles.hover, 'width') === '110px' &&
      variantDeclarationValue(afterHover.styles.default, 'width') === '100px',
    'Editing a state changed its default declaration');
    check(!native.querySelector<HTMLElement>('[aria-label="Test variant width"]')?.closest('.style-editor-property-value')?.classList.contains('is-inherited'),
      'An edited state value should no longer be dimmed');
    selectDropdown(state, 'default');
    flushSync(() => customCategory.click());
    editText(customCss, `${defaultCss}; min-width: 93px`);
    check(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)?.styles.default.includes('93px'),
      'Valid custom CSS was not applied');
    const validOperations = variantOperations.length;
    editText(customCss, 'min-width: invalid-value');
    check(customCss.getAttribute('aria-invalid') === 'true' && variantOperations.length === validOperations &&
      buttonVariantHub.current().variants.find((variant) => variant.id === created.id)?.styles.default.includes('93px'),
    'Invalid CSS should remain a draft without replacing the last valid variant');
    check(native.querySelector<HTMLInputElement>('[aria-label="Test variant --accent"]')?.disabled,
      'Property controls must not overwrite an invalid raw CSS draft');
    const lockedToggle = native.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Test variant --accent"]');
    check(lockedToggle && !lockedToggle.disabled, 'A raw CSS draft must not disable the mode toggle');
    flushSync(() => lockedToggle.click());
    check(native.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Test variant --accent"]')?.disabled,
      'A custom property must offer its keyword menu without bypassing a locked raw CSS draft');
    flushSync(() => lockedToggle.click());
    check(native.querySelector<HTMLInputElement>('[aria-label="Test variant --accent"]')?.disabled,
      'The CSS input must remain protected while the raw CSS draft is invalid');
    selectDropdown(state, 'hover');
    check(native.querySelector('[aria-label="Test variant Hover CSS"]'), 'Hover state declarations are missing');
    selectDropdown(state, 'default');
    check(native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]')?.value === 'min-width: invalid-value',
      'Switching states discarded the invalid draft');
    const componentPicker = native.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(componentPicker, 'Component selector is missing');
    selectDropdown(componentPicker, 'text');
    const textEditor = panel.querySelector<HTMLElement>('[data-component-editor="text"]');
    check(textEditor && !textEditor.hidden && native.closest<HTMLElement>('[data-component-editor="button"]')?.hidden,
      'Switching to Text did not show its editor');
    const textCss = textEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Default Default CSS"]');
    check(textCss && !textCss.disabled, 'Default Text CSS override is not editable');
    const textCategories = textEditor.querySelector<HTMLElement>('[aria-label="Property categories"]');
    check(textCategories, 'Text property categories are missing');
    /** Opens a property category in the Text fixture. @param name Category label. */
    function chooseTextCategory(name: string): void {
      const button = Array.from(textCategories!.querySelectorAll<HTMLButtonElement>('button'))
        .find((candidate) => candidate.textContent === name);
      check(button, `Missing Text category ${name}`);
      flushSync(() => button.click());
    }
    panelHost.style.letterSpacing = '3px';
    chooseTextCategory('Text formatting');
    const defaultSpacing = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default letter-spacing"]');
    check(defaultSpacing?.textContent === 'inherit' && textCss.value === '',
      'An undeclared inherited property must show inherit without saving');
    panelHost.style.letterSpacing = '5px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Preview context must not alter abstract CSS defaults');
    panelHost.style.width = '390px';
    const textPreviewToggle = textEditor.querySelector<HTMLButtonElement>('.style-editor-native-preview-toggle');
    check(textPreviewToggle, 'Text preview toggle is missing');
    flushSync(() => textPreviewToggle.click());
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Hiding the preview must not alter CSS defaults');
    flushSync(() => textPreviewToggle.click());
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    check(defaultSpacing.textContent === 'inherit', 'Showing the preview must not alter CSS defaults');
    panelHost.style.width = '480px';
    panelHost.style.letterSpacing = '';
    chooseTextCategory('Dimensions');
    const defaultTextWidth = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default width"]');
    check(defaultTextWidth?.textContent === 'auto' && textCss.value === '',
      'Undeclared width must show auto rather than the preview width');
    check(stylePropertyDefault('opacity') === '1' && stylePropertyDefault('position') === 'static' &&
      stylePropertyDefault('color') === 'inherit' && stylePropertyDefault('--sample') === 'inherit' &&
      CSS.supports('margin', stylePropertyDefault('margin')),
    'CSS defaults must represent initial values, inheritance, custom properties, and valid shorthands');
    const defaultWidthInput = propertyCssInput(textEditor, 'Fray Text Default width');
    check(defaultWidthInput.value === 'auto' && textCss.value === '', 'CSS mode must show the abstract default without saving');
    const defaultWidthGraphical = textEditor.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Fray Text Default width"]');
    check(defaultWidthGraphical, 'Default width graphical mode is missing');
    flushSync(() => defaultWidthGraphical.click());
    const defaultWidthKeywords = textEditor.querySelector<HTMLButtonElement>('[aria-label="Fray Text Default width keywords"]');
    check(defaultWidthKeywords, 'Default width keyword menu is missing');
    checkDropdownSelection(defaultWidthKeywords, 'auto');
    selectDropdown(defaultWidthKeywords, 'auto');
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'width') === 'auto', 'Selecting the displayed implicit value must create an explicit declaration');
    const resetTextWidth = textEditor.querySelector<HTMLButtonElement>('[aria-label="Remove Fray Text Default width declarations"]');
    check(resetTextWidth, 'Default width reset is missing');
    flushSync(() => resetTextWidth.click());
    const textBox = textEditor.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Fray Text Default box-sizing"]');
    check(textBox && textCss.value === '', 'Unset box sizing must not create an override');
    flushSync(() => textBox.click());
    const textContentBox = Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Fray Text Default box-sizing"] [role="option"]'))
      .find((option) => option.textContent === 'Content box');
    check(textContentBox && textContentBox.getAttribute('aria-selected') === 'true' && textCss.value === '',
      'Opening an implicit dropdown must select its CSS default without saving');
    flushSync(() => textContentBox.click());
    check(textVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-text-default')?.styles.default.includes('box-sizing: content-box'),
      'Selecting box sizing must save the chosen value');
    const resetTextBox = textEditor.querySelector<HTMLButtonElement>('[aria-label="Remove Fray Text Default box-sizing declarations"]');
    check(resetTextBox, 'Box sizing reset is missing');
    flushSync(() => resetTextBox.click());
    const unsetNumeric: Record<string, string[]> = {
      'Padding and margin': ['padding-top', 'margin-left'],
      Background: ['background-position', 'background-position-x', 'background-position-y', 'background-size'],
      Borders: ['border-width'],
      'Corner radius': ['border-radius', 'border-top-left-radius'],
      Outline: ['outline-width', 'outline-offset'],
      'Text formatting': ['letter-spacing', 'word-spacing', 'text-decoration-thickness', 'text-indent'],
      'Shadows and effects': ['opacity'],
      Positioning: ['inset', 'top', 'right', 'bottom', 'left', 'z-index'],
      'Layout and alignment': ['gap', 'row-gap', 'column-gap'],
      Transforms: ['transform-origin', 'perspective', 'perspective-origin'],
      'Clipping and masking': ['mask-position', 'mask-size', 'object-position'],
      Transitions: ['transition-duration', 'transition-delay'],
      Animation: ['animation-duration', 'animation-delay', 'animation-iteration-count'],
      'Rendering and performance': ['contain-intrinsic-size'],
      'Specialized layout properties': ['grid-template-rows', 'grid-template-columns', 'grid-auto-rows', 'grid-auto-columns',
        'grid-area', 'grid-row', 'grid-column', 'flex-basis', 'flex-grow', 'flex-shrink', 'order', 'column-count', 'column-width'],
    };
    for (const [category, properties] of Object.entries(unsetNumeric)) {
      chooseTextCategory(category);
      for (const property of properties) {
        const control = textEditor.querySelector<HTMLButtonElement>(`button.fray-scrubbing-value[aria-label="Fray Text Default ${property}"]`);
        check(control, `Unset ${property} in ${category} must offer scrollable text`);
      }
    }
    check(textCss.value === '', 'Showing unset graphical controls must not create CSS declarations');
    const keywordSamples: [string, string, string][] = [
      ['Dimensions', 'box-sizing', 'border-box'], ['Padding and margin', 'margin-left', 'auto'],
      ['Background', 'background-repeat', 'no-repeat'], ['Borders', 'border-style', 'dashed'],
      ['Corner radius', 'border-radius', 'inherit'], ['Outline', 'outline-style', 'dotted'],
      ['Typography', 'font-style', 'italic'], ['Text formatting', 'text-align', 'center'],
      ['Shadows and effects', 'isolation', 'isolate'], ['Positioning', 'position', 'sticky'],
      ['Layout and alignment', 'display', 'grid'], ['Transforms', 'transform-style', 'flat'],
      ['Clipping and masking', 'object-fit', 'cover'], ['Transitions', 'transition-behavior', 'normal'],
      ['Animation', 'animation-direction', 'alternate'], ['Cursor and interaction', 'cursor', 'pointer'],
      ['Overflow and scrolling', 'overflow-x', 'scroll'], ['Generated content', 'content', 'none'],
      ['Rendering and performance', 'visibility', 'hidden'], ['Specialized layout properties', 'flex-direction', 'column'],
    ];
    let implicitKeywordChecks = 0;
    for (const [category, property, expected] of keywordSamples) {
      chooseTextCategory(category);
      const label = `Fray Text Default ${property}`;
      const menu = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('[role="combobox"]'))
        .find((button) => button.getAttribute('aria-label') === label || button.getAttribute('aria-label') === `${label} keywords`);
      check(menu, `Missing keyword menu for ${property}`);
      const options = dropdownOptions(menu);
      check(options.some((option) => option.value === expected) &&
        ['inherit', 'initial', 'unset', 'revert', 'revert-layer'].every((value) => options.some((option) => option.value === value)) &&
        options.every((option) => CSS.supports(property, option.value)),
      `Keyword menu for ${property} must include valid property and CSS-wide choices`);
      const defaultValue = stylePropertyDefault(property);
      if (menu.closest('.style-editor-property-value')?.getAttribute('title') === 'CSS default' &&
          options.some((option) => option.value === defaultValue)) {
        checkDropdownSelection(menu, defaultValue);
        implicitKeywordChecks++;
      }
    }
    check(implicitKeywordChecks >= 8, 'Implicit keyword selection must be checked across property categories');
    let catalogDefaults = 0;
    const missingDefaults: string[] = [];
    for (const category of Array.from(textCategories.querySelectorAll<HTMLButtonElement>('button'), (button) => button.textContent ?? '')) {
      chooseTextCategory(category);
      for (const cell of textEditor.querySelectorAll<HTMLElement>('.style-editor-property-value[title="CSS default"]')) {
        const property = cell.closest('.style-editor-property-row')?.querySelector<HTMLElement>('.style-editor-property-title')?.title;
        if (!property) continue;
        const label = `Fray Text Default ${property}`;
        if (!cell.getAttribute('aria-label')?.startsWith(`${label} property`)) continue;
        const defaultValue = stylePropertyDefault(property);
        if (!getStylePropertyKeywords(property).includes(defaultValue)) {
          if (/^[a-z][a-z0-9-]*$/i.test(defaultValue) && CSS.supports(property, defaultValue))
            missingDefaults.push(`${property}: ${defaultValue}`);
          continue;
        }
        const menu = Array.from(cell.querySelectorAll<HTMLButtonElement>('[role="combobox"]'))
          .find((button) => button.getAttribute('aria-label') === label || button.getAttribute('aria-label') === `${label} keywords`);
        check(menu?.value === defaultValue, `Implicit ${property} in ${category} must select ${defaultValue}`);
        catalogDefaults++;
      }
      check(missingDefaults.length === 0, `Keyword defaults missing from menus: ${missingDefaults.join(', ')}`);
    }
    check(catalogDefaults >= 40, 'Catalog-wide implicit keyword defaults must be checked');
    check(textCss.value === '', 'Inspecting keyword menus must not save CSS');
    chooseTextCategory('Animation');
    const animationMenu = textEditor.querySelector<HTMLButtonElement>('[aria-label="Fray Text Default animation"]');
    check(animationMenu, 'Animation keyword menu is missing');
    const animationOptions = dropdownOptions(animationMenu);
    check(animationOptions.some((option) => option.value === 'alternate') &&
      !animationOptions.some((option) => ['steps', 'jump-start', 'cubic-bezier'].includes(option.value)),
    'Referenced grammar keywords must be included without function names or arguments');
    chooseTextCategory('Shadows and effects');
    for (const property of ['filter', 'backdrop-filter']) {
      const label = `Fray Text Default ${property}`;
      const menu = textEditor.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
      check(menu, `${property} dropdown is missing`);
      selectDropdown(menu, 'blur(4px)');
      const radius = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(radius?.textContent === '4px', `${property} blur must expose its initial radius`);
      flushSync(() => radius.click());
      const input = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${label} blur radius"]`);
      check(input, `${property} blur radius input is missing`);
      editText(input, '8px');
      flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
        property) === 'blur(8px)', `${property} must save an adjusted blur radius`);
      const adjusted = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(adjusted, `${property} adjusted radius control is missing`);
      flushSync(() => adjusted.click());
      const invalidRadius = textEditor.querySelector<HTMLInputElement>(`input[aria-label="${label} blur radius"]`);
      check(invalidRadius, `${property} radius input is missing`);
      editText(invalidRadius, '10%');
      flushSync(() => invalidRadius.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      check(invalidRadius.getAttribute('aria-invalid') === 'true' &&
        variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
          property) === 'blur(8px)', `${property} must reject percentage blur radii`);
      flushSync(() => invalidRadius.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      const draggable = textEditor.querySelector<HTMLButtonElement>(`button[aria-label="${label} blur radius"]`);
      check(draggable, `${property} draggable radius is missing`);
      draggable.setPointerCapture = () => {};
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 36, clientX: 10 })));
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 36, buttons: 1, clientX: 13 })));
      flushSync(() => draggable.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 36, clientX: 13 })));
      check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
        property) === 'blur(11px)', `${property} blur radius must be draggable`);
      const css = propertyCssInput(textEditor, label);
      check(css.value === 'blur(11px)', `${property} CSS mode must retain the blur value`);
      editText(css, 'blur(8px) brightness(50%)');
      flushSync(() => textEditor.querySelector<HTMLButtonElement>(`[aria-label="Use graphical control for ${label}"]`)!.click());
      check(!textEditor.querySelector(`button[aria-label="${label} blur radius"]`) &&
        variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
          property) === 'blur(8px) brightness(50%)',
      `${property} filter chains must remain intact instead of being simplified`);
      const keywords = textEditor.querySelector<HTMLButtonElement>(`[aria-label="${label} keywords"]`);
      check(keywords, `${property} keyword menu is missing for a filter chain`);
      selectDropdown(keywords, 'none');
      const reset = textEditor.querySelector<HTMLButtonElement>(`[aria-label="Remove ${label} declarations"]`);
      check(reset, `${property} reset is missing`);
      flushSync(() => reset.click());
    }
    chooseTextCategory('Background');
    const emptyColor = textEditor.querySelector<HTMLButtonElement>('[aria-label^="Fray Text Default background-color:"]');
    check(emptyColor, 'Unset background color must offer a color picker');
    flushSync(() => emptyColor.click());
    check(document.querySelector('[data-colorshot] [data-part="alpha"]') && textCss.value === '',
      'Opening an unset color picker must not save a value');
    flushSync(() => emptyColor.click());
    chooseTextCategory('Positioning');
    const zIndex = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')!;
    flushSync(() => zIndex.click());
    const zInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default z-index"]')!;
    editText(zInput, '2px');
    flushSync(() => zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(zInput.getAttribute('aria-invalid') === 'true' && textCss.value === '', 'Unitless properties must reject CSS lengths');
    editText(zInput, '2.5');
    check(zInput.getAttribute('aria-invalid') === 'true' && textCss.value === '',
      'Invalid fractional integers must not be made valid by rounding');
    editText(zInput, '-2');
    flushSync(() => zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'z-index') === '-2', 'Negative integers must be accepted for z-index');
    const zKeywords = textEditor.querySelector<HTMLButtonElement>('[aria-label="Fray Text Default z-index keywords"]');
    check(zKeywords, 'Numeric properties must offer their keyword menu');
    selectDropdown(zKeywords, 'auto');
    const keywordZ = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')!;
    check(keywordZ.textContent === 'auto' &&
      keywordZ.classList.contains('fray-scrubbing-value'), 'Selected keywords must use the scrollable value appearance');
    keywordZ.setPointerCapture = () => {};
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 35, clientX: 10 })));
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 35, buttons: 1, clientX: 14 })));
    flushSync(() => keywordZ.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 35, clientX: 14 })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'z-index') === '4', 'Dragging a keyword must start at zero');
    selectDropdown(textEditor.querySelector<HTMLButtonElement>('[aria-label="Fray Text Default z-index keywords"]')!, 'inherit');
    check(textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')?.textContent === 'inherit',
      'Numeric menus must include CSS-wide keywords');
    const zCss = propertyCssInput(textEditor, 'Fray Text Default z-index');
    editText(zCss, 'auto');
    const zGraphical = textEditor.querySelector<HTMLButtonElement>('[aria-label="Use graphical control for Fray Text Default z-index"]')!;
    flushSync(() => zGraphical.click());
    check(textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default z-index"]')?.textContent === 'auto' &&
      propertyCssInput(textEditor, 'Fray Text Default z-index').value === 'auto',
    'Supported keywords must remain intact when switching graphical modes');
    chooseTextCategory('Layout and alignment');
    const gap = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default gap"]')!;
    flushSync(() => gap.click());
    const gapInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default gap"]')!;
    editText(gapInput, '2fr');
    flushSync(() => gapInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(gapInput.getAttribute('aria-invalid') === 'true' &&
      !variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default, 'gap'),
    'Gap must reject units that are valid only for grid tracks');
    editText(gapInput, '2rem');
    flushSync(() => gapInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'gap') === '2rem', 'Gap must accept CSS length units');
    chooseTextCategory('Transitions');
    const delay = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default transition-delay"]')!;
    flushSync(() => delay.click());
    const delayInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default transition-delay"]')!;
    editText(delayInput, '-200ms');
    flushSync(() => delayInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const savedDelay = variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'transition-delay');
    check(savedDelay === '-0.2s' || savedDelay === '-200ms', `Transition delays must accept negative CSS time units: ${savedDelay}`);
    chooseTextCategory('Specialized layout properties');
    const order = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default order"]')!;
    order.setPointerCapture = () => {};
    flushSync(() => order.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 33, clientX: 10 })));
    flushSync(() => order.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 33, buttons: 1, clientX: 6 })));
    flushSync(() => order.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 33, clientX: 6 })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'order') === '-4', 'Dragging an unset unitless property left must start at zero');
    const gridRow = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default grid-row"]')!;
    gridRow.setPointerCapture = () => {};
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 34, clientX: 10, clientY: 10 })));
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 34, buttons: 1, clientX: 14, clientY: 14 })));
    flushSync(() => gridRow.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 34, clientX: 14, clientY: 14 })));
    flushSync(() => gridRow.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    check(gridRow.textContent !== '0' && !textEditor.querySelector('input[aria-label="Fray Text Default grid-row"]') &&
      !variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default, 'grid-row'),
    'A drag must not save an invalid zero or open text entry when no valid value was produced');
    const gridTrack = textEditor.querySelector<HTMLButtonElement>('button[aria-label="Fray Text Default grid-template-columns"]')!;
    flushSync(() => gridTrack.click());
    const gridInput = textEditor.querySelector<HTMLInputElement>('input[aria-label="Fray Text Default grid-template-columns"]')!;
    editText(gridInput, '2fr');
    flushSync(() => gridInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    check(variantDeclarationValue(textVariantHub.current().variants.find((variant) => variant.id === 'fray-text-default')!.styles.default,
      'grid-template-columns') === '2fr', 'Grid tracks must accept fractional units');
    editText(textCss, `${textCss.value}; font-stretch: 87.5%; font-size-adjust: .5; font-weight: 400.5; line-height: 1.25em`);
    chooseTextCategory('Typography');
    for (const [property, value] of [['font-stretch', '87.5%'], ['font-size-adjust', '0.5'],
      ['font-weight', '400.5'], ['line-height', '1.25em']]) {
      check(textEditor.querySelector<HTMLButtonElement>(`button[aria-label="Fray Text Default ${property}"]`)?.textContent === value,
        `Numeric ${property} should use scrollable text`);
    }
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-default'));
    editText(textCss, 'font-size: 15px; color: rgb(7, 8, 9)');
    const textPreview = textEditor.querySelector<HTMLElement>('.fray-native-text-preview[data-fray-variant="fray-text-default"]');
    check(textPreview && getComputedStyle(textPreview).fontSize === '15px',
      'Text preview did not apply the built-in override');
    const editorLabels = [
      textEditor.querySelector<HTMLElement>('label .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-native-management summary .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-property-categories button[aria-pressed="false"] .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-property-title .fray-native-text'),
      textEditor.querySelector<HTMLElement>('.style-editor-native-variant h4 .fray-native-text'),
    ];
    check(editorLabels.every((label) => label && getComputedStyle(label).fontSize === '15px' &&
      getComputedStyle(label).color === 'rgb(7, 8, 9)'),
    'Style Editor labels and headings must follow changes to the default Text variant');
    check(panel.querySelector<HTMLElement>('.panel-title')?.dataset.frayVariant === 'fray-text-panel-title',
      'The panel title must retain its separate Panel Titles variant');
    const textTypography = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('.style-editor-property-categories button'))
      .find((button) => button.textContent === 'Typography');
    check(textTypography, 'Text typography category is missing');
    flushSync(() => textTypography.click());
    const resetTextSize = textEditor.querySelector<HTMLButtonElement>('[aria-label="Remove Fray Text Default font-size declarations"]');
    check(resetTextSize, 'Text property reset is missing');
    flushSync(() => resetTextSize.click());
    check(getComputedStyle(textPreview).fontSize === '12px', 'Text property reset did not restore the packaged font size');
    const textName = textEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const textCreate = Array.from(textEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(textName && textCreate, 'Text variant creation controls are missing');
    editText(textName, 'Custom text');
    flushSync(() => textCreate.click());
    const createdText = textVariantHub.current().variants.find((variant) => variant.name === 'Custom text');
    check(createdText && textEditor.querySelector('[aria-label="Custom text"]'), 'Text copy was not created and shown');
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-default'));
    const textPicker = textEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(textPicker, 'Text component selector is missing');
    selectDropdown(textPicker, 'container');
    const containerEditor = panel.querySelector<HTMLElement>('[data-component-editor="container"]');
    check(containerEditor && !containerEditor.hidden && textEditor.hidden, 'Switching to Container did not show its editor');
    const containerVariants = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Variant to manage"]');
    check(containerVariants && ['info', 'success', 'warning', 'error'].every((severity) =>
      dropdownOptions(containerVariants).some((option) => option.value === `fray-container-${severity}`)),
    'Severity Container variants must be available in the Style Editor');
    const containerCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Default CSS"]');
    const containerPreview = containerEditor.querySelector<HTMLElement>('.fray-native-container-preview');
    check(containerCss && containerPreview, 'Container controls or preview are missing');
    const monochrome = document.createElement('span');
    monochrome.style.background = 'color-mix(in srgb, #fff 55%, #111)';
    document.body.appendChild(monochrome);
    containerPreview.style.setProperty('--entry-color', '#f00');
    check(getComputedStyle(containerPreview, '::before').backgroundColor === getComputedStyle(monochrome).backgroundColor,
      'The default Container flash must remain monochrome even when an entry color is present');
    monochrome.remove();
    containerPreview.style.removeProperty('--entry-color');
    editText(containerCss, 'border-radius: 19px');
    check(getComputedStyle(containerPreview).borderRadius === '19px', 'Container preview did not apply the override');
    const containerState = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Container variant state"]');
    check(containerState, 'Container state selector is missing');
    selectDropdown(containerState, 'hover');
    const hoverCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Hover CSS"]');
    check(hoverCss, 'Container hover editor is missing');
    editText(hoverCss, 'border-radius: 24px');
    check(getComputedStyle(containerPreview).borderRadius === '24px', 'Container preview did not show the selected hover state');
    selectDropdown(containerState, 'default');
    const containerName = containerEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const containerCreate = Array.from(containerEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(containerName && containerCreate, 'Container variant creation controls are missing');
    editText(containerName, 'Custom container');
    flushSync(() => containerCreate.click());
    const createdContainer = containerVariantHub.current().variants.find((variant) => variant.name === 'Custom container');
    check(createdContainer && createdContainer.styles.default.includes('19px') &&
      containerEditor.querySelector('[aria-label="Custom container"]'), 'Container copy did not preserve the edited appearance');
    const savedComponents = JSON.parse(variantOperations[variantOperations.length - 1].contents);
    check(savedComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
      savedComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
      savedComponents.container.variants.some((variant: { id: string }) => variant.id === createdContainer.id),
    'Saving Container must retain Button and Text variants');
    const containerOperation = variantOperations[variantOperations.length - 1];
    containerVariantHub.receive({ ...containerOperation, error: '' });
    containerVariantHub.receive({ ...containerOperation, save: false, error: '' });
    check(containerVariantHub.current().variants.some((variant) => variant.id === createdContainer.id) &&
      textVariantHub.current().variants.some((variant) => variant.id === createdText.id),
    'Container and Text variants did not survive reloading the shared registry');
    const invalidContainer = JSON.parse(containerOperation.contents);
    invalidContainer.container.variants = [{}];
    containerVariantHub.receive({ ...containerOperation, save: false, contents: JSON.stringify(invalidContainer), error: '' });
    check(!containerVariantHub.current().ready && containerVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Container data must be reported instead of discarded');
    containerVariantHub.receive({ ...containerOperation, save: false, error: '' });
    flushSync(() => containerVariantHub.resetBuiltIn('fray-container-default'));
    check(getComputedStyle(containerPreview).borderRadius === '8px' &&
      containerVariantHub.current().variants.find((variant) => variant.id === createdContainer.id)?.styles.default.includes('19px'),
    'Resetting Container must restore the default without changing copies');
    const containerHost = document.createElement('div');
    document.body.appendChild(containerHost);
    const containerRoot = createRoot(containerHost);
    const previousContainerError = console.error;
    let missingContainerReported = false;
    try {
      flushSync(() => containerRoot.render(<NativeContainer as="article" variant={createdContainer.id}>In use</NativeContainer>));
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown container variant: ${createdContainer.id}`))) missingContainerReported = true;
      };
      flushSync(() => containerVariantHub.remove(createdContainer.id));
      check(containerHost.firstElementChild?.tagName === 'ARTICLE' &&
        containerHost.firstElementChild.getAttribute('data-fray-variant') === 'fray-container-default' && missingContainerReported,
      'A deleted Container variant must retain semantics, report the missing reference, and fall back');
    } finally {
      console.error = previousContainerError;
      flushSync(() => containerRoot.unmount());
      containerHost.remove();
    }
    const containerPicker = containerEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(containerPicker, 'Container component selector is missing');
    selectDropdown(containerPicker, 'panel');
    const panelEditor = panel.querySelector<HTMLElement>('[data-component-editor="panel"]');
    const panelCss = panelEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Panel Default Default CSS"]');
    const panelPreview = panelEditor?.querySelector<HTMLElement>('.fray-native-panel-preview');
    check(panelEditor && !panelEditor.hidden && containerEditor.hidden && panelCss && panelPreview,
      'Switching to Panel did not show its editor and preview');
    check(panel.tagName === 'SECTION' && panel.dataset.frayVariant === 'fray-panel-default' &&
      getComputedStyle(panel).borderRadius === '8px' && getComputedStyle(panel).backgroundColor === 'rgb(0, 0, 0)' &&
      getComputedStyle(panel).backgroundImage.startsWith('linear-gradient'),
    'The default Panel variant must retain the existing panel surface and semantics');
    editText(panelCss, 'border-radius: 14px; border-color: rgb(7, 8, 9)');
    check(getComputedStyle(panel).borderRadius === '14px' && getComputedStyle(panel).borderTopColor === 'rgb(7, 8, 9)' &&
      getComputedStyle(panelPreview).borderRadius === '14px',
    'Panel edits must update both the workspace panel and its preview');
    const panelState = panelEditor.querySelector<HTMLButtonElement>('[aria-label="Panel variant state"]');
    check(panelState, 'Panel state selector is missing');
    selectDropdown(panelState, 'hover');
    const panelHover = panelEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Panel Default Hover CSS"]');
    check(panelHover, 'Panel hover editor is missing');
    editText(panelHover, 'border-radius: 21px');
    check(getComputedStyle(panelPreview).borderRadius === '21px', 'Panel preview must show its selected hover state');
    selectDropdown(panelState, 'default');
    const panelName = panelEditor.querySelector<HTMLInputElement>('[aria-label="New variant name"]');
    const panelCreate = Array.from(panelEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Create copy');
    check(panelName && panelCreate, 'Panel copy controls are missing');
    let sharedContainer = '';
    flushSync(() => { sharedContainer = containerVariantHub.copy('fray-container-default', 'Panel test container'); });
    editText(panelName, 'Custom panel');
    flushSync(() => panelCreate.click());
    const createdPanel = panelVariantHub.current().variants.find((variant) => variant.name === 'Custom panel');
    check(createdPanel && createdPanel.styles.default.includes('14px') &&
      panelEditor.querySelector('[aria-label="Custom panel"]'), 'Panel copy did not preserve the edited appearance');
    const panelOperation = variantOperations[variantOperations.length - 1];
    const savedPanelComponents = JSON.parse(panelOperation.contents);
    check(savedPanelComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
      savedPanelComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
      savedPanelComponents.container.variants.some((variant: { id: string }) => variant.id === sharedContainer) &&
      savedPanelComponents.panel.variants.some((variant: { id: string }) => variant.id === createdPanel.id),
    'Saving Panel must retain the other component catalogs');
    panelVariantHub.receive({ ...panelOperation, error: '' });
    panelVariantHub.receive({ ...panelOperation, save: false, error: '' });
    check(panelVariantHub.current().variants.some((variant) => variant.id === createdPanel.id) &&
      containerVariantHub.current().variants.some((variant) => variant.id === sharedContainer),
    'Panel and Container variants did not survive reloading the shared registry');
    const invalidPanel = JSON.parse(panelOperation.contents);
    invalidPanel.panel.variants = [{}];
    panelVariantHub.receive({ ...panelOperation, save: false, contents: JSON.stringify(invalidPanel), error: '' });
    check(!panelVariantHub.current().ready && panelVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Panel data must be reported instead of discarded');
    panelVariantHub.receive({ ...panelOperation, save: false, error: '' });
    flushSync(() => panelVariantHub.resetBuiltIn('fray-panel-default'));
    check(getComputedStyle(panel).borderRadius === '8px' && getComputedStyle(panelPreview).borderRadius === '8px' &&
      panelVariantHub.current().variants.find((variant) => variant.id === createdPanel.id)?.styles.default.includes('14px'),
    'Resetting Panel must restore the default without changing copies');
    const customPanelHost = document.createElement('div');
    document.body.appendChild(customPanelHost);
    const customPanelRoot = createRoot(customPanelHost);
    const previousPanelError = console.error;
    let missingPanelReported = false;
    try {
      flushSync(() => customPanelRoot.render(
        <Panel title="Custom panel" variant={createdPanel.id} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
          onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
      ));
      const customPanel = customPanelHost.querySelector<HTMLElement>('section.panel');
      check(customPanel && getComputedStyle(customPanel).borderRadius === '14px', 'Custom Panel styling did not apply');
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown panel variant: ${createdPanel.id}`))) missingPanelReported = true;
      };
      flushSync(() => panelVariantHub.remove(createdPanel.id));
      check(customPanel.dataset.frayVariant === 'fray-panel-default' && missingPanelReported,
        'A deleted Panel variant must report the missing reference and fall back');
    } finally {
      console.error = previousPanelError;
      flushSync(() => customPanelRoot.unmount());
      customPanelHost.remove();
    }
    flushSync(() => containerVariantHub.remove(sharedContainer));
    const panelPicker = panelEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(panelPicker, 'Panel component selector is missing');
    selectDropdown(panelPicker, 'status-icon');
    const statusEditor = panel.querySelector<HTMLElement>('[data-component-editor="status-icon"]');
    const statusCss = statusEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Default Default CSS"]');
    const statusPreview = statusEditor?.querySelector<HTMLElement>('.fray-native-status-icon-preview');
    check(statusEditor && !statusEditor.hidden && panelEditor.hidden && statusCss && statusPreview &&
      getComputedStyle(statusPreview).width === '9.5px' && getComputedStyle(statusPreview).backgroundColor === 'rgb(255, 255, 255)',
    'Status Icon editor must preview the existing status marker');
    const iconHost = document.createElement('div');
    document.body.appendChild(iconHost);
    const iconRoot = createRoot(iconHost);
    try {
      flushSync(() => iconRoot.render(<NativeStatusIcon role="img" aria-label="Received" />));
      const icon = iconHost.querySelector<HTMLElement>('[role="img"]');
      check(icon && icon.getAttribute('aria-label') === 'Received' && getComputedStyle(icon).width === '9.5px',
        'Status Icon must preserve native semantics and default appearance');
      editText(statusCss, 'width: 14px; background: rgb(7, 8, 9)');
      check(getComputedStyle(icon).width === '14px' && getComputedStyle(icon).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(statusPreview).width === '14px', 'Status Icon edits must reach markers and previews');
      const statusState = statusEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon variant state"]');
      check(statusState, 'Status Icon state selector is missing');
      selectDropdown(statusState, 'hover');
      const statusHover = statusEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Default Hover CSS"]');
      check(statusHover, 'Status Icon hover editor is missing');
      editText(statusHover, 'width: 18px');
      check(getComputedStyle(statusPreview).width === '18px', 'Status Icon preview must show the selected hover state');
      let copiedIcon = '';
      let retainedPanel = '';
      let retainedContainer = '';
      flushSync(() => {
        retainedPanel = panelVariantHub.copy('fray-panel-default', 'Status test panel');
        retainedContainer = containerVariantHub.copy('fray-container-default', 'Status test container');
        copiedIcon = statusIconVariantHub.copy('fray-status-icon-default', 'Custom status icon');
      });
      const statusOperation = variantOperations[variantOperations.length - 1];
      const savedStatusComponents = JSON.parse(statusOperation.contents);
      check(savedStatusComponents.statusIcon.variants.some((variant: { id: string }) => variant.id === copiedIcon) &&
        savedStatusComponents.variants.some((variant: { id: string }) => variant.id === created.id) &&
        savedStatusComponents.text.variants.some((variant: { id: string }) => variant.id === createdText.id) &&
        savedStatusComponents.panel.variants.some((variant: { id: string }) => variant.id === retainedPanel) &&
        savedStatusComponents.container.variants.some((variant: { id: string }) => variant.id === retainedContainer),
      'Status Icon saves must retain other component catalogs');
      statusIconVariantHub.receive({ ...statusOperation, error: '' });
      statusIconVariantHub.receive({ ...statusOperation, save: false, error: '' });
      check(statusIconVariantHub.current().variants.some((variant) => variant.id === copiedIcon),
        'Status Icon copy must survive a registry reload');
      const invalidStatus = JSON.parse(statusOperation.contents);
      invalidStatus.statusIcon.variants = [{}];
      statusIconVariantHub.receive({ ...statusOperation, save: false, contents: JSON.stringify(invalidStatus), error: '' });
      check(!statusIconVariantHub.current().ready && statusIconVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Status Icon data must be reported');
      statusIconVariantHub.receive({ ...statusOperation, save: false, error: '' });
      flushSync(() => statusIconVariantHub.resetBuiltIn('fray-status-icon-default'));
      check(getComputedStyle(icon).width === '9.5px' &&
        statusIconVariantHub.current().variants.find((variant) => variant.id === copiedIcon)?.styles.default.includes('14px'),
      'Reset must restore the default without changing copies');
      flushSync(() => iconRoot.render(<NativeStatusIcon variant={copiedIcon} role="img" aria-label="Received" />));
      check(getComputedStyle(icon).width === '14px', 'Custom Status Icon did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown status icon variant: ${copiedIcon}`))) missingReported = true;
        };
        flushSync(() => statusIconVariantHub.remove(copiedIcon));
        check(icon.dataset.frayVariant === 'fray-status-icon-default' && missingReported &&
          icon.getAttribute('aria-label') === 'Received', 'Deleted Status Icon must report and fall back without losing semantics');
      } finally {
        console.error = previousError;
      }
      flushSync(() => {
        panelVariantHub.remove(retainedPanel);
        containerVariantHub.remove(retainedContainer);
      });
    } finally {
      flushSync(() => iconRoot.unmount());
      iconHost.remove();
    }
    const statusPicker = statusEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(statusPicker, 'Status Icon component selector is missing');
    selectDropdown(statusPicker, 'status-icon-menu');
    const menuEditor = panel.querySelector<HTMLElement>('[data-component-editor="status-icon-menu"]');
    const menuCss = menuEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Menu Default Default CSS"]');
    const menuPreview = menuEditor?.querySelector<HTMLElement>('.fray-native-status-icon-menu-preview');
    check(menuEditor && !menuEditor.hidden && statusEditor.hidden && menuCss && menuPreview,
      'Status Icon Menu editor and preview are missing');
    const previewActivation = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu preview activation"]');
    const previewPresentation = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu preview presentation"]');
    check(previewActivation && previewPresentation, 'Status menu preview options are missing');
    selectDropdown(previewActivation, 'click');
    flushSync(() => menuEditor.querySelector<HTMLButtonElement>('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')!.click());
    check(menuEditor.querySelector('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')?.getAttribute('aria-expanded') === 'true' &&
      menuEditor.querySelectorAll('.fray-native-status-icon-menu-preview .fray-status-menu-items button').length === 2,
    'Menu preview must open interactively with multiple items');
    selectDropdown(previewPresentation, 'replace');
    check(menuEditor.querySelector('.fray-native-status-icon-menu-preview')?.getAttribute('data-presentation') === 'replace',
      'Menu preview must switch presentation');
    selectDropdown(previewActivation, 'hover-focus');
    selectDropdown(previewPresentation, 'beside');
    const activeMenuPreview = menuEditor.querySelector<HTMLElement>('.fray-native-status-icon-menu-preview');
    check(activeMenuPreview, 'Status menu preview is missing after switching modes');
    const menuHost = document.createElement('div');
    document.body.appendChild(menuHost);
    const menuRoot = createRoot(menuHost);
    try {
      flushSync(() => menuRoot.render(<NativeStatusIconMenu presentation="beside" triggerLabel="Test menu">
        <button>First item</button><button>Second item</button>
      </NativeStatusIconMenu>));
      const menu = menuHost.querySelector<HTMLElement>('.fray-native-status-icon-menu');
      check(menu && menu.querySelectorAll('.fray-status-menu-items button').length === 2,
        'Status Icon Menu must accept multiple independent items');
      editText(menuCss, 'border: 2px solid rgb(7, 8, 9)');
      check(getComputedStyle(menu).borderTopWidth === '2px' && getComputedStyle(activeMenuPreview).borderTopColor === 'rgb(7, 8, 9)',
        'Status Icon Menu edits must reach real menus and previews');
      const menuState = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Status Icon Menu variant state"]');
      check(menuState, 'Status Icon Menu state selector is missing');
      selectDropdown(menuState, 'hover');
      const menuHover = menuEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Menu Default Hover CSS"]');
      check(menuHover, 'Status Icon Menu hover editor is missing');
      editText(menuHover, 'border-width: 4px');
      check(getComputedStyle(activeMenuPreview).borderTopWidth === '4px', 'Menu preview must show its selected state');
      let copiedMenu = '';
      let retainedIcon = '';
      flushSync(() => {
        retainedIcon = statusIconVariantHub.copy('fray-status-icon-default', 'Menu test icon');
        copiedMenu = statusIconMenuVariantHub.copy('fray-status-icon-menu-default', 'Custom status menu');
      });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.statusIconMenu.variants.some((item: { id: string }) => item.id === copiedMenu) &&
        saved.statusIcon.variants.some((item: { id: string }) => item.id === retainedIcon) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id) &&
        saved.variants.some((item: { id: string }) => item.id === created.id),
      'Menu saves must retain other component catalogs');
      statusIconMenuVariantHub.receive({ ...operation, error: '' });
      statusIconMenuVariantHub.receive({ ...operation, save: false, error: '' });
      check(statusIconMenuVariantHub.current().variants.some((item) => item.id === copiedMenu),
        'Menu copy must survive a registry reload');
      const invalid = JSON.parse(operation.contents);
      invalid.statusIconMenu.variants = [{}];
      statusIconMenuVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!statusIconMenuVariantHub.current().ready && statusIconMenuVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed menu data must be reported');
      statusIconMenuVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-default'));
      check(getComputedStyle(menu).borderTopWidth === '0px' &&
        statusIconMenuVariantHub.current().variants.find((item) => item.id === copiedMenu)?.styles.default.includes('2px'),
      'Reset must restore the menu without altering copies');
      flushSync(() => menuRoot.render(<NativeStatusIconMenu variant={copiedMenu} presentation="beside">
        <button>First item</button><button>Second item</button>
      </NativeStatusIconMenu>));
      check(getComputedStyle(menu).borderTopWidth === '2px', 'Custom menu appearance did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown status icon menu variant: ${copiedMenu}`))) missingReported = true;
        };
        flushSync(() => statusIconMenuVariantHub.remove(copiedMenu));
        check(menu.dataset.frayVariant === 'fray-status-icon-menu-default' && missingReported &&
          menu.querySelectorAll('.fray-status-menu-items button').length === 2,
        'Missing menu variants must report and fall back without losing items');
      } finally {
        console.error = previousError;
      }
      flushSync(() => statusIconVariantHub.remove(retainedIcon));
    } finally {
      flushSync(() => menuRoot.unmount());
      menuHost.remove();
    }
    const menuPicker = menuEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(menuPicker, 'Status Icon Menu component selector is missing');
    selectDropdown(menuPicker, 'process-indicator');
    const processEditor = panel.querySelector<HTMLElement>('[data-component-editor="process-indicator"]');
    const processCss = processEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Process Indicator Default Default CSS"]');
    const processPreview = processEditor?.querySelector<HTMLElement>('.fray-native-process-indicator-preview');
    const processSelect = processEditor?.querySelector<HTMLButtonElement>('[aria-label="Process Indicator preview process"]');
    check(processEditor && !processEditor.hidden && menuEditor.hidden && processCss && processPreview && processSelect,
      'Process Indicator editor, selector, or preview is missing');
    const previewBars = Array.from(processPreview.querySelectorAll<HTMLElement>('.fray-native-process-indicator-bar'));
    check(previewBars.length === 5 && previewBars.map((bar) => bar.dataset.active).join(',') === 'false,true,false,false,false' &&
      getComputedStyle(processPreview).width === '24px' && getComputedStyle(processPreview).height === '12px',
    'Process Indicator preview must match the existing Engine indicator');
    for (const [index, process] of ['2', '1', '3', '4', '5'].entries()) {
      selectDropdown(processSelect, process);
      check(previewBars.every((bar, barIndex) => bar.dataset.active === String(index === barIndex)),
        `Process preview did not select the correct bar for ${process}`);
    }
    const processHost = document.createElement('div');
    document.body.appendChild(processHost);
    const processRoot = createRoot(processHost);
    try {
      flushSync(() => processRoot.render(<NativeProcessIndicator selectedProcess={99} label="Process 99" />));
      const indicator = processHost.querySelector<HTMLElement>('.fray-native-process-indicator');
      check(indicator && indicator.getAttribute('role') === 'img' && indicator.getAttribute('aria-label') === 'Process 99' &&
        !indicator.querySelector('[data-active="true"]'), 'Unknown processes must remain labeled with no selected bar');
      editText(processCss, 'width: 48px; --fray-process-indicator-bar-color: rgb(7, 8, 9); --fray-process-indicator-inactive-opacity: .4');
      check(getComputedStyle(indicator).width === '48px' && getComputedStyle(processPreview).width === '48px' &&
        getComputedStyle(previewBars[0]).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(previewBars[0]).opacity === '0.4' && getComputedStyle(previewBars[4]).opacity === '1',
      'Indicator edits must reach real indicators, preview bars, and selected states');
      const processState = processEditor.querySelector<HTMLButtonElement>('[aria-label="Process Indicator variant state"]');
      check(processState, 'Process Indicator state selector is missing');
      selectDropdown(processState, 'hover');
      const processHover = processEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Process Indicator Default Hover CSS"]');
      check(processHover, 'Process Indicator hover editor is missing');
      editText(processHover, 'width: 55px');
      check(getComputedStyle(processPreview).width === '55px', 'Process Indicator preview must show its selected state');
      let copiedProcess = '';
      let retainedMenu = '';
      flushSync(() => {
        retainedMenu = statusIconMenuVariantHub.copy('fray-status-icon-menu-default', 'Process test menu');
        copiedProcess = processIndicatorVariantHub.copy('fray-process-indicator-default', 'Custom process indicator');
      });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.processIndicator.variants.some((item: { id: string }) => item.id === copiedProcess) &&
        saved.statusIconMenu.variants.some((item: { id: string }) => item.id === retainedMenu) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id) &&
        saved.variants.some((item: { id: string }) => item.id === created.id),
      'Process Indicator saves must retain other component catalogs');
      processIndicatorVariantHub.receive({ ...operation, error: '' });
      processIndicatorVariantHub.receive({ ...operation, save: false, error: '' });
      check(processIndicatorVariantHub.current().variants.some((item) => item.id === copiedProcess),
        'Process Indicator copy must survive a registry reload');
      const invalid = JSON.parse(operation.contents);
      invalid.processIndicator.variants = [{}];
      processIndicatorVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!processIndicatorVariantHub.current().ready && processIndicatorVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Process Indicator data must be reported');
      processIndicatorVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => processIndicatorVariantHub.resetBuiltIn('fray-process-indicator-default'));
      check(getComputedStyle(indicator).width === '24px' &&
        processIndicatorVariantHub.current().variants.find((item) => item.id === copiedProcess)?.styles.default.includes('48px'),
      'Reset must restore the indicator without altering copies');
      flushSync(() => processRoot.render(<NativeProcessIndicator variant={copiedProcess} selectedProcess={3} label="Fray Main" />));
      check(getComputedStyle(indicator).width === '48px' &&
        indicator.querySelectorAll('[data-active="true"]').length === 1,
      'Custom Process Indicator appearance or selection did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown process indicator variant: ${copiedProcess}`))) missingReported = true;
        };
        flushSync(() => processIndicatorVariantHub.remove(copiedProcess));
        check(indicator.dataset.frayVariant === 'fray-process-indicator-default' && missingReported &&
          indicator.getAttribute('aria-label') === 'Fray Main' && indicator.querySelectorAll('[data-active="true"]').length === 1,
        'Missing Process Indicator variants must report and fall back without losing selection');
      } finally {
        console.error = previousError;
      }
      flushSync(() => statusIconMenuVariantHub.remove(retainedMenu));
    } finally {
      flushSync(() => processRoot.unmount());
      processHost.remove();
    }
    const processPicker = processEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(processPicker, 'Process Indicator component selector is missing');
    selectDropdown(processPicker, 'link');
    const linkEditor = panel.querySelector<HTMLElement>('[data-component-editor="link"]');
    const linkCss = linkEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Link Default Default CSS"]');
    const linkPreview = linkEditor?.querySelector<HTMLButtonElement>('.fray-native-link-preview');
    check(linkEditor && !linkEditor.hidden && processEditor.hidden && linkCss && linkPreview,
      'Link editor or preview is missing');
    const linkHost = document.createElement('div');
    linkHost.style.font = '13px/1.5 system-ui, sans-serif';
    document.body.appendChild(linkHost);
    const linkRoot = createRoot(linkHost);
    let activations = 0;
    let submissions = 0;
    try {
      flushSync(() => linkRoot.render(
        <form onSubmit={(event) => { event.preventDefault(); submissions++; }}>
          <NativeLink as="button" onClick={() => { activations++; }}>Action</NativeLink>
          <NativeLink href="#link-probe">Navigation</NativeLink>
        </form>
      ));
      const action = linkHost.querySelector<HTMLButtonElement>('.fray-native-link');
      const anchor = linkHost.querySelector<HTMLAnchorElement>('a.fray-native-link');
      check(action && anchor && anchor.getAttribute('href') === '#link-probe',
        'Link must preserve native action and navigation semantics');
      const defaultColor = getComputedStyle(action).color;
      for (const property of ['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
        'text-decoration-line', 'text-decoration-color', 'cursor']) {
        check(getComputedStyle(action).getPropertyValue(property) === getComputedStyle(anchor).getPropertyValue(property),
          `Native Link actions and anchors must share ${property}`);
      }
      action.click();
      check(activations === 1 && submissions === 0, 'Link actions must not submit forms by default');
      editText(linkCss, 'color: rgb(7, 8, 9)');
      check(getComputedStyle(action).color === 'rgb(7, 8, 9)' &&
        getComputedStyle(anchor).color === 'rgb(7, 8, 9)' && getComputedStyle(linkPreview).color === 'rgb(7, 8, 9)',
      'Link edits must update actions, anchors, and previews');
      const linkState = linkEditor.querySelector<HTMLButtonElement>('[aria-label="Link variant state"]');
      check(linkState, 'Link state selector is missing');
      selectDropdown(linkState, 'hover');
      const linkHover = linkEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Link Default Hover CSS"]');
      check(linkHover, 'Link hover editor is missing');
      editText(linkHover, 'color: rgb(10, 11, 12)');
      check(getComputedStyle(linkPreview).color === 'rgb(10, 11, 12)', 'Link preview must show its selected state');
      selectDropdown(linkState, 'disabled');
      check(linkPreview.disabled && linkPreview.getAttribute('aria-disabled') === 'true',
        'Disabled Link previews must be non-interactive and expose their state');
      let copiedLink = '';
      let retainedProcess = '';
      flushSync(() => {
        retainedProcess = processIndicatorVariantHub.copy('fray-process-indicator-default', 'Link test indicator');
        copiedLink = linkVariantHub.copy('fray-link-default', 'Custom link');
      });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.link.variants.some((item: { id: string }) => item.id === copiedLink) &&
        saved.processIndicator.variants.some((item: { id: string }) => item.id === retainedProcess) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id),
      'Link saves must retain other component catalogs');
      linkVariantHub.receive({ ...operation, error: '' });
      linkVariantHub.receive({ ...operation, save: false, error: '' });
      check(linkVariantHub.current().variants.some((item) => item.id === copiedLink), 'Link copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.link.variants = [{}];
      linkVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!linkVariantHub.current().ready && linkVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Link data must be reported');
      linkVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => linkVariantHub.resetBuiltIn('fray-link-default'));
      check(getComputedStyle(action).color === defaultColor &&
        linkVariantHub.current().variants.find((item) => item.id === copiedLink)?.styles.default.includes('rgb(7, 8, 9)'),
      'Reset must restore the Link without altering copies');
      flushSync(() => linkRoot.render(<NativeLink as="button" variant={copiedLink}>Custom</NativeLink>));
      const custom = linkHost.querySelector<HTMLButtonElement>('.fray-native-link');
      check(custom && getComputedStyle(custom).color === 'rgb(7, 8, 9)', 'Custom Link appearance did not apply');
      const previousError = console.error;
      let missingReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown link variant: ${copiedLink}`))) missingReported = true;
        };
        flushSync(() => linkVariantHub.remove(copiedLink));
        check(custom.dataset.frayVariant === 'fray-link-default' && missingReported && custom.textContent === 'Custom',
          'Missing Link variants must report and fall back without losing content');
      } finally {
        console.error = previousError;
      }
      flushSync(() => processIndicatorVariantHub.remove(retainedProcess));
    } finally {
      flushSync(() => linkRoot.unmount());
      linkHost.remove();
    }
    const linkPicker = linkEditor.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    check(linkPicker, 'Link component selector is missing');
    selectDropdown(linkPicker, 'text-field');
    const fieldEditor = panel.querySelector<HTMLElement>('[data-component-editor="text-field"]');
    const fieldPicker = fieldEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const fieldCss = fieldEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Field Default Default CSS"]');
    const fieldPreview = fieldEditor?.querySelector<HTMLInputElement>('.fray-native-text-field-preview[data-fray-variant="fray-text-field-default"]');
    check(fieldEditor && !fieldEditor.hidden && fieldPicker && fieldCss && fieldPreview &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-scrollable-text"]') &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-css"]') &&
      fieldEditor.querySelector('[data-fray-variant="fray-text-field-labeled"]'), 'Text Field variants and previews are missing');
    const fieldHost = document.createElement('div');
    document.body.appendChild(fieldHost);
    const fieldRoot = createRoot(fieldHost);
    try {
      flushSync(() => fieldRoot.render(<>
        <NativeTextField aria-label="Test field" />
        <NativeLabeledTextField label="Labeled field" defaultValue="Fray" />
      </>));
      const field = fieldHost.querySelector<HTMLInputElement>('input');
      check(field && getComputedStyle(field).height === '34px', 'Default Text Field should match the search field');
      const labeled = fieldHost.querySelector<HTMLInputElement>('[data-fray-variant="fray-text-field-labeled"]');
      const labeledPreview = fieldEditor.querySelector<HTMLInputElement>('.fray-native-text-field-preview[data-fray-variant="fray-text-field-labeled"]');
      const labeledCss = fieldEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Field Labeled Default CSS"]');
      check(labeled && labeledPreview && labeledCss && labeled.labels?.[0]?.textContent === 'Labeled field',
        'Labeled field, preview, or label association is missing');
      editText(labeledCss, 'height: 47px');
      check(getComputedStyle(labeled).height === '47px' && getComputedStyle(labeledPreview).height === '47px',
        'Labeled field edits did not reach the live field and preview');
      flushSync(() => textFieldVariantHub.resetBuiltIn('fray-text-field-labeled'));
      check(getComputedStyle(labeled).height === '40px', 'Labeled field reset did not restore its default');
      editText(fieldPreview, 'Preview text');
      check(fieldPreview.value === 'Preview text', 'Text Field preview must be editable');
      editText(fieldCss, 'background-color: rgb(7, 8, 9)');
      check(getComputedStyle(field).backgroundColor === 'rgb(7, 8, 9)' &&
        getComputedStyle(fieldPreview).backgroundColor === 'rgb(7, 8, 9)' &&
        consoleSearch.dataset.frayVariant === 'fray-text-field-default' &&
        getComputedStyle(consoleSearch).backgroundColor === 'rgb(7, 8, 9)',
      'Text Field edits must update real inputs and previews');
      const state = fieldEditor.querySelector<HTMLButtonElement>('[aria-label="Text Field variant state"]');
      check(state, 'Text Field state selector is missing');
      selectDropdown(state, 'disabled');
      check(fieldPreview.disabled, 'Disabled Text Field previews must actually be disabled');
      let copied = '';
      flushSync(() => { copied = textFieldVariantHub.copy('fray-text-field-default', 'Custom field'); });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.textField.variants.some((item: { id: string }) => item.id === copied) &&
        saved.text.variants.some((item: { id: string }) => item.id === createdText.id),
      'Text Field saves must preserve other component catalogs');
      textFieldVariantHub.receive({ ...operation, error: '' });
      textFieldVariantHub.receive({ ...operation, save: false, error: '' });
      check(textFieldVariantHub.current().variants.some((item) => item.id === copied), 'Text Field copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.textField.variants = [{}];
      textFieldVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!textFieldVariantHub.current().ready && textFieldVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Text Field data must be reported');
      textFieldVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => textFieldVariantHub.resetBuiltIn('fray-text-field-default'));
      check(getComputedStyle(field).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        textFieldVariantHub.current().variants.find((item) => item.id === copied)?.styles.default.includes('rgb(7, 8, 9)'),
      'Text Field reset must preserve independent copies');
      flushSync(() => textFieldVariantHub.remove(copied));
    } finally {
      flushSync(() => fieldRoot.unmount());
      fieldHost.remove();
    }
    selectDropdown(fieldPicker, 'scrollable-text');
    const scrollEditor = panel.querySelector<HTMLElement>('[data-component-editor="scrollable-text"]');
    const scrollPicker = scrollEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const scrollCss = scrollEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Scrollable Text Default Default CSS"]');
    let scrollPreview = scrollEditor?.querySelector<HTMLButtonElement>('button.fray-scrollable-text-preview');
    check(scrollEditor && !scrollEditor.hidden && scrollPicker && scrollCss && scrollPreview,
      'Scrollable Text editor and preview are missing');
    const actualHost = document.createElement('div');
    document.body.appendChild(actualHost);
    const actualRoot = createRoot(actualHost);
    flushSync(() => actualRoot.render(<FraySlider variant="value" aria-label="Actual value" value="10px"
      rules={{ units: ['px'], step: 1 }} onValueChange={() => {}} />));
    const actualValue = actualHost.querySelector<HTMLButtonElement>('button.fray-scrubbing-value');
    check(actualValue && actualValue.dataset.frayVariant === 'fray-scrollable-text-default' &&
      getComputedStyle(actualValue).color === 'rgb(138, 138, 138)' &&
      getComputedStyle(actualValue).cursor === 'ew-resize',
    `Existing numeric controls must use the packaged Scrollable Text appearance: ${actualValue ?
      `${actualValue.dataset.frayVariant} ${getComputedStyle(actualValue).color} ${getComputedStyle(actualValue).cursor} disabled=${actualValue.disabled}` : 'missing'}`);
    editText(scrollCss, 'color: rgb(7, 8, 9)');
    check(getComputedStyle(actualValue).color === 'rgb(7, 8, 9)' &&
      getComputedStyle(scrollPreview).color === 'rgb(7, 8, 9)', 'Scrollable Text edits must reach real controls and previews');
    flushSync(() => scrollPreview!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    const scrollInput = scrollEditor.querySelector<HTMLInputElement>('input.fray-scrollable-text-preview');
    check(scrollInput?.dataset.frayVariant === 'fray-text-field-scrollable-text',
      'The preview must open the independently styled Scrollable Text input');
    editText(scrollInput, '75%');
    flushSync(() => scrollInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    scrollPreview = scrollEditor.querySelector<HTMLButtonElement>('button.fray-scrollable-text-preview');
    check(scrollPreview?.textContent === '75%', 'The Scrollable Text preview must accept typed values');
    const scrollState = scrollEditor.querySelector<HTMLButtonElement>('[aria-label="Scrollable Text variant state"]');
    check(scrollState, 'Scrollable Text state selector is missing');
    selectDropdown(scrollState, 'hover');
    check(getComputedStyle(scrollPreview).color === 'rgb(255, 255, 255)', 'Selected hover state must reach the preview');
    selectDropdown(scrollState, 'disabled');
    check(scrollPreview.disabled, 'Disabled Scrollable Text previews must not be interactive');
    let scrollCopy = '';
    flushSync(() => { scrollCopy = scrollableTextVariantHub.copy('fray-scrollable-text-default', 'Custom scrollable text'); });
    const scrollOperation = variantOperations[variantOperations.length - 1];
    const scrollSaved = JSON.parse(scrollOperation.contents);
    check(scrollSaved.scrollableText.variants.some((item: { id: string }) => item.id === scrollCopy) &&
      scrollSaved.textField && scrollSaved.text.variants.some((item: { id: string }) => item.id === createdText.id),
    'Scrollable Text saves must preserve other component catalogs');
    scrollableTextVariantHub.receive({ ...scrollOperation, error: '' });
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, error: '' });
    check(scrollableTextVariantHub.current().variants.some((item) => item.id === scrollCopy),
      'Scrollable Text copy must survive reload');
    const invalidScrollable = JSON.parse(scrollOperation.contents);
    invalidScrollable.scrollableText.variants = [{}];
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, contents: JSON.stringify(invalidScrollable), error: '' });
    check(!scrollableTextVariantHub.current().ready && scrollableTextVariantHub.current().error.includes('Invalid saved component variants'),
      'Malformed Scrollable Text data must be reported');
    scrollableTextVariantHub.receive({ ...scrollOperation, save: false, error: '' });
    flushSync(() => scrollableTextVariantHub.resetBuiltIn('fray-scrollable-text-default'));
    check(getComputedStyle(actualValue).color === 'rgb(138, 138, 138)' &&
      scrollableTextVariantHub.current().variants.find((item) => item.id === scrollCopy)?.styles.default.includes('rgb(7, 8, 9)'),
    'Resetting Scrollable Text must preserve independent copies');
    const missingHost = document.createElement('div');
    document.body.appendChild(missingHost);
    const missingRoot = createRoot(missingHost);
    const previousScrollError = console.error;
    let missingScrollReported = false;
    try {
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown scrollable text variant: ${scrollCopy}`))) missingScrollReported = true;
      };
      flushSync(() => missingRoot.render(<NativeScrollableText variant={scrollCopy} value="2px"
        rules={{ units: ['px'], step: 1 }} onChange={() => {}} />));
      flushSync(() => scrollableTextVariantHub.remove(scrollCopy));
      check(missingHost.querySelector('button')?.dataset.frayVariant === 'fray-scrollable-text-default' && missingScrollReported,
        'Missing Scrollable Text variants must be reported and fall back');
    } finally {
      console.error = previousScrollError;
      flushSync(() => missingRoot.unmount());
      missingHost.remove();
    }
    flushSync(() => actualRoot.unmount());
    actualHost.remove();
    selectDropdown(scrollPicker, 'slider');
    const sliderEditor = panel.querySelector<HTMLElement>('[data-component-editor="slider"]');
    const sliderPicker = sliderEditor?.querySelector<HTMLButtonElement>('[aria-label="Style component"]');
    const sliderCss = sliderEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Slider Default Default CSS"]');
    const sliderPreview = sliderEditor?.querySelector<HTMLInputElement>('.fray-native-slider-preview');
    check(sliderEditor && !sliderEditor.hidden && sliderPicker && sliderCss && sliderPreview && sliderPreview.value === '50',
      'Slider editor and interactive preview are missing');
    check(getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-rail-height').trim() === '2px' &&
      getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px',
    'Slider preview must retain the packaged rail and thumb dimensions');
    editText(sliderPreview, '65');
    check(String(sliderPreview.value) === '65' && sliderPreview.style.getPropertyValue('--fray-slider-progress') === '65%',
      'Slider preview must update its value and highlighted progress');
    const sliderHost = document.createElement('div');
    document.body.appendChild(sliderHost);
    const sliderRoot = createRoot(sliderHost);
    try {
      flushSync(() => sliderRoot.render(<NativeSlider aria-label="Real slider" value={40} onValueChange={() => {}} strip={false} />));
      const realSlider = sliderHost.querySelector<HTMLInputElement>('input');
      check(realSlider && realSlider.type === 'range' && realSlider.dataset.strip === 'false' &&
        realSlider.style.getPropertyValue('--fray-slider-progress') === '40%' &&
        getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px',
      'Slider must retain its native range semantics, optional strip, and packaged dimensions');
      editText(sliderCss, '--fray-slider-thumb-size: 15px; color: rgb(7, 8, 9)');
      check(getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '15px' &&
        getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-size').trim() === '15px' &&
        getComputedStyle(realSlider).color === 'rgb(7, 8, 9)', 'Slider variant edits must reach real inputs and previews');
      const strip = sliderEditor.querySelector<HTMLInputElement>('.style-editor-native-preview > label input[type="checkbox"]');
      check(strip?.checked, 'Slider preview strip toggle is missing');
      flushSync(() => strip.click());
      check(sliderPreview.dataset.strip === 'false', 'Slider preview must toggle its highlighted strip');
      const sliderState = sliderEditor.querySelector<HTMLButtonElement>('[aria-label="Slider variant state"]');
      check(sliderState, 'Slider state selector is missing');
      selectDropdown(sliderState, 'hover');
      check(getComputedStyle(sliderPreview).getPropertyValue('--fray-slider-thumb-color').trim() === '#fff',
        'Slider preview must show its selected hover state');
      selectDropdown(sliderState, 'disabled');
      check(sliderPreview.disabled, 'Disabled Slider previews must not be interactive');
      let copiedSlider = '';
      flushSync(() => { copiedSlider = sliderVariantHub.copy('fray-slider-default', 'Custom slider'); });
      const operation = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(operation.contents);
      check(saved.slider.variants.some((item: { id: string }) => item.id === copiedSlider) &&
        saved.scrollableText && saved.textField, 'Slider saves must preserve other component catalogs');
      sliderVariantHub.receive({ ...operation, error: '' });
      sliderVariantHub.receive({ ...operation, save: false, error: '' });
      check(sliderVariantHub.current().variants.some((item) => item.id === copiedSlider), 'Slider copy must survive reload');
      const invalid = JSON.parse(operation.contents);
      invalid.slider.variants = [{}];
      sliderVariantHub.receive({ ...operation, save: false, contents: JSON.stringify(invalid), error: '' });
      check(!sliderVariantHub.current().ready && sliderVariantHub.current().error.includes('Invalid saved component variants'),
        'Malformed Slider data must be reported');
      sliderVariantHub.receive({ ...operation, save: false, error: '' });
      flushSync(() => sliderVariantHub.resetBuiltIn('fray-slider-default'));
      check(getComputedStyle(realSlider).getPropertyValue('--fray-slider-thumb-size').trim() === '9.5px' &&
        sliderVariantHub.current().variants.find((item) => item.id === copiedSlider)?.styles.default.includes('15px'),
      'Slider reset must preserve independent copies');
      const previousSliderError = console.error;
      let missingSliderReported = false;
      try {
        console.error = (...args) => {
          if (args.some((arg) => String(arg).includes(`Unknown slider variant: ${copiedSlider}`))) missingSliderReported = true;
        };
        flushSync(() => sliderRoot.render(<NativeSlider variant={copiedSlider} value={40} onValueChange={() => {}} />));
        flushSync(() => sliderVariantHub.remove(copiedSlider));
        check(sliderHost.querySelector<HTMLInputElement>('input')?.dataset.frayVariant === 'fray-slider-default' && missingSliderReported,
          'Missing Slider variants must be reported and fall back');
      } finally {
        console.error = previousSliderError;
      }
    } finally {
      flushSync(() => sliderRoot.unmount());
      sliderHost.remove();
    }
    selectDropdown(sliderPicker, 'link');
    for (const [editor, name, id] of [
      [containerEditor, 'Fray Container Notification', 'fray-container-notification'],
      [textEditor, 'Fray Text Notification Title', 'fray-text-notification-title'],
      [textEditor, 'Fray Text Notification Description', 'fray-text-notification-description'],
      [textEditor, 'Fray Text Notification Copy Error', 'fray-text-notification-copy-error'],
      [linkEditor, 'Fray Link Notification Description', 'fray-link-notification-description'],
      [linkEditor, 'Fray Link Notification Console', 'fray-link-notification-console'],
      [statusEditor, 'Fray Status Icon Notification', 'fray-status-icon-notification'],
      [menuEditor, 'Fray Status Icon Menu Notification', 'fray-status-icon-menu-notification'],
    ] as const) {
      if (editor.hidden) {
        const currentPicker = panel.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]');
        const target = editor.dataset.componentEditor;
        check(currentPicker && target, 'Visible component selector or target is missing');
        selectDropdown(currentPicker, target);
      }
      const stateSelect = editor.querySelector<HTMLButtonElement>('[aria-label$="variant state"]');
      check(stateSelect, `${name} state selector is missing`);
      if (stateSelect.value !== 'default')
        selectDropdown(stateSelect, 'default');
      const input = Array.from(editor.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input'))
        .find((item) => item.parentElement?.textContent === name);
      check(input, `${name} is missing from variant management`);
      if (!input.checked) flushSync(() => input.click());
      check(editor.querySelector(`[data-fray-variant="${id}"]`) &&
        editor.querySelector(`[aria-label="${name} Default CSS"]`),
      `${name} is missing its preview or editor`);
    }
    const notificationHost = document.createElement('div');
    document.body.appendChild(notificationHost);
    const notificationRoot = createRoot(notificationHost);
    let notify: ((options: NotificationOptions) => void) | undefined;
    let descriptionClicks = 0;
    /** Captures the notification API for this isolated probe. @returns No rendered content. */
    function CaptureNotification(): null {
      notify = useNotifications();
      return null;
    }
    try {
      flushSync(() => notificationRoot.render(<NotificationProvider><CaptureNotification /></NotificationProvider>));
      check(notify, 'Notification probe did not mount');
      flushSync(() => notify!({ type: 'success', title: 'Variant notification', description: 'Open project',
        onDescriptionClick: () => { descriptionClicks++; }, timeoutMs: null, engineReported: true }));
      const card = notificationHost.querySelector<HTMLElement>('.notification');
      const title = card?.querySelector<HTMLElement>('.notification-title');
      const description = card?.querySelector<HTMLElement>('.notification-description');
      const descriptionLink = card?.querySelector<HTMLButtonElement>('.notification-link');
      const consoleLink = card?.querySelector<HTMLButtonElement>('.notification-show-console');
      const statusMenu = card?.querySelector<HTMLElement>('.fray-native-status-icon-menu');
      const statusIcon = statusMenu?.querySelector<HTMLElement>('.fray-native-status-icon');
      check(card && title && description && descriptionLink && consoleLink && statusMenu && statusIcon,
        'Notification native elements are missing');
      check(card.dataset.frayVariant === 'fray-container-notification' &&
        title.dataset.frayVariant === 'fray-text-notification-title' &&
        description.dataset.frayVariant === 'fray-text-notification-description' &&
        descriptionLink.dataset.frayVariant === 'fray-link-notification-description' &&
        consoleLink.dataset.frayVariant === 'fray-link-notification-console' &&
        statusMenu.dataset.frayVariant === 'fray-status-icon-menu-notification' &&
        statusIcon.dataset.frayVariant === 'fray-status-icon-notification',
      'Notification elements must use their respective native variants');
      check(getComputedStyle(card).backgroundColor === 'rgb(0, 0, 0)' &&
        getComputedStyle(card).padding === '14px 12px 16px 16px' &&
        getComputedStyle(title).fontSize === '14px' && getComputedStyle(title).fontWeight === '600' &&
        getComputedStyle(description).fontSize === '13px' &&
        getComputedStyle(descriptionLink).color === 'rgb(13, 242, 5)' &&
        getComputedStyle(consoleLink).opacity === '0.75' && getComputedStyle(consoleLink).marginTop === '6px' &&
        getComputedStyle(statusIcon).width === '9.5px' && getComputedStyle(statusIcon).backgroundColor === 'rgba(255, 255, 255, 0.4)',
      'Notification variants must retain their packaged appearance and severity color');
      descriptionLink.click();
      check(descriptionClicks === 1, 'Notification description action did not fire');
      flushSync(() => {
        containerVariantHub.updateBuiltInState('fray-container-notification', 'default', 'background: rgb(1, 2, 3)');
        textVariantHub.updateBuiltInState('fray-text-notification-title', 'default', 'font-size: 19px; color: rgb(7, 8, 9)');
        textVariantHub.updateBuiltInState('fray-text-notification-description', 'default', 'font-size: 17px; color: rgb(10, 11, 12)');
        linkVariantHub.updateBuiltInState('fray-link-notification-description', 'default', 'color: rgb(4, 5, 6)');
        linkVariantHub.updateBuiltInState('fray-link-notification-console', 'default', 'opacity: .3');
        statusIconVariantHub.updateBuiltInState('fray-status-icon-notification', 'default', 'width: 12px');
        statusIconMenuVariantHub.updateBuiltInState('fray-status-icon-menu-notification', 'default', 'height: 30px');
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      const updated = [getComputedStyle(card).backgroundColor, getComputedStyle(title).fontSize,
        getComputedStyle(title).color, getComputedStyle(description).fontSize, getComputedStyle(description).color,
        getComputedStyle(descriptionLink).color, getComputedStyle(consoleLink).opacity,
        getComputedStyle(statusIcon).width, getComputedStyle(statusMenu).height];
      check(updated.join('|') === 'rgb(1, 2, 3)|19px|rgb(7, 8, 9)|17px|rgb(10, 11, 12)|rgb(4, 5, 6)|0.3|12px|30px',
        `Notification variant edits must update live elements: ${updated.join('|')}`);
      const notificationSave = variantOperations[variantOperations.length - 1];
      const saved = JSON.parse(notificationSave.contents);
      check(saved.container.builtins.some((item: { id: string }) => item.id === 'fray-container-notification') &&
        saved.text.builtins.some((item: { id: string }) => item.id === 'fray-text-notification-title') &&
        saved.link.builtins.some((item: { id: string }) => item.id === 'fray-link-notification-console') &&
        saved.statusIconMenu.builtins.some((item: { id: string }) => item.id === 'fray-status-icon-menu-notification'),
      'Notification overrides must persist together');
      linkVariantHub.receive({ ...notificationSave, error: '' });
      linkVariantHub.receive({ ...notificationSave, save: false, error: '' });
      check(getComputedStyle(card).backgroundColor === 'rgb(1, 2, 3)' && getComputedStyle(title).fontSize === '19px',
        'Notification overrides must survive registry reload');
      for (const [builtins, id] of [
        [builtInTextVariants, 'fray-text-notification-title'],
        [builtInContainerVariants, 'fray-container-notification'],
        [builtInLinkVariants, 'fray-link-notification-console'],
        [builtInStatusIconVariants, 'fray-status-icon-notification'],
        [builtInStatusIconMenuVariants, 'fray-status-icon-menu-notification'],
      ] as const) {
        const builtin = builtins.find((item) => item.id === id);
        check(builtin, `Missing ${id}`);
        const duplicate = { ...builtin, id: 'custom-duplicate' };
        let rejected = false;
        try { parseButtonVariants(JSON.stringify({ version: 1, variants: [duplicate] }), builtins); }
        catch { rejected = true; }
        check(rejected, `Custom names must not conflict with ${id}`);
      }
    } finally {
      flushSync(() => {
        containerVariantHub.resetBuiltIn('fray-container-notification');
        textVariantHub.resetBuiltIn('fray-text-notification-title');
        textVariantHub.resetBuiltIn('fray-text-notification-description');
        linkVariantHub.resetBuiltIn('fray-link-notification-description');
        linkVariantHub.resetBuiltIn('fray-link-notification-console');
        statusIconVariantHub.resetBuiltIn('fray-status-icon-notification');
        statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-notification');
        notificationRoot.unmount();
      });
      notificationHost.remove();
    }
    const activePicker = panel.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]');
    check(activePicker, 'Visible component selector is missing');
    selectDropdown(activePicker, 'button');
    check(customCss.value === 'min-width: invalid-value' && !native.closest<HTMLElement>('[data-component-editor="button"]')?.hidden,
      'Switching components discarded the button draft');
    flushSync(() => textVariantHub.remove(createdText.id));
    const rename = native.querySelector<HTMLInputElement>('[aria-label="Rename variant"]');
    check(rename, 'Rename field is missing');
    editText(rename, 'Renamed variant');
    const renameButton = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Rename');
    check(renameButton, 'Rename button is missing');
    flushSync(() => renameButton.click());
    check(buttonVariantHub.current().variants.some((variant) => variant.id === created.id && variant.name === 'Renamed variant'),
      'Renaming did not preserve the variant identity');
    const deleteButton = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Delete');
    check(deleteButton, 'Delete button is missing');
    flushSync(() => deleteButton.click());
    let dialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    check(dialog && dialog.textContent?.includes('fall back to Fray Button Medium'), 'Deletion did not explain the fallback');
    let cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Cancel');
    check(cancel, 'Deletion cancel action is missing');
    flushSync(() => cancel.click());
    check(buttonVariantHub.current().variants.some((variant) => variant.id === created.id), 'Cancelled deletion removed the variant');
    flushSync(() => deleteButton.click());
    dialog = panelHost.querySelector<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => button.textContent === 'Delete');
    check(confirm, 'Deletion confirmation action is missing');
    const referenceHost = document.createElement('div');
    document.body.appendChild(referenceHost);
    const referenceRoot = createRoot(referenceHost);
    let missingReported = false;
    const previousError = console.error;
    try {
      flushSync(() => referenceRoot.render(<NativeButton variant={created.id}>In use</NativeButton>));
      console.error = (...args) => {
        if (args.some((arg) => String(arg).includes(`Unknown button variant: ${created.id}`))) missingReported = true;
      };
      flushSync(() => confirm.click());
      check(referenceHost.querySelector('button')?.dataset.frayVariant === 'fray-button-medium' && missingReported,
        'A button using the deleted variant did not fall back and report it');
    } finally {
      console.error = previousError;
      flushSync(() => referenceRoot.unmount());
      referenceHost.remove();
    }
    check(!buttonVariantHub.current().variants.some((variant) => variant.id === created.id) &&
      variantOperations.at(-1)?.contents.includes(created.id) === false, 'Confirmed deletion was not persisted');
  } finally {
    buttonVariantHub.setSender(null);
    flushSync(() => panelRoot.unmount());
    panelHost.remove();
  }
}
