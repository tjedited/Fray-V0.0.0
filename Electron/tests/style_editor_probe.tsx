import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ThemeProvider } from '@mui/material/styles';
import { frayTheme } from '../renderer/fray_theme';
import { NotificationProvider } from '../renderer/notifications';
import { PromptProvider } from '../renderer/prompts';
import { buttonVariantHub, containerVariantHub, panelVariantHub, statusIconVariantHub, statusIconMenuVariantHub, textVariantHub, type ButtonVariantOperation } from '../renderer/button_variant_hub';
import { updateVariantDeclaration, variantDeclarationValue } from '../renderer/button_variants';
import { NativeButton } from '../renderer/native_button';
import { NativeContainer } from '../renderer/native_container';
import { NativeStatusIcon } from '../renderer/native_status_icon';
import { NativeStatusIconMenu } from '../renderer/native_status_icon_menu';
import { NativeButtonEditor } from '../renderer/native_button_editor';
import { LegacyStyleEditorFront, StyleEditorBack, StyleEditorControls, StyleEditorHeader } from '../renderer/style_editor';
import { styleHub, type ButtonStyleOperation } from '../renderer/style_hub';
import { logHub } from '../renderer/log_hub';
import { systemFontsHub } from '../renderer/system_fonts_hub';
import Panel from '../renderer/panel';
import { panelKindOf } from '../renderer/panel_kinds';
import { styleEditorPanelType } from '../renderer/panel_types';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Sends an input event through React's controlled input handling.
 * @param element Input element to edit.
 * @param value New text.
 */
function editText(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  check(setter, 'Native input setter unavailable');
  flushSync(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

let interactivePreviewProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; id: string } | undefined;

/**
 * Mounts an interactive preview with distinct state styles for real Chromium input.
 * The selected state and physical interactions must combine without changing saved variant behavior.
 * This supplies a small test workbench; see {@link NativeButtonEditor}.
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
  flushSync(() => root.render(<ThemeProvider theme={frayTheme}><NotificationProvider><PromptProvider>
    <NativeButtonEditor />
  </PromptProvider></NotificationProvider></ThemeProvider>));
  const inputs = host.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
  flushSync(() => {
    for (const input of inputs) {
      const selected = input.parentElement?.textContent === variant.name;
      if (input.checked !== selected) input.click();
    }
  });
  const state = host.querySelector<HTMLSelectElement>('[aria-label="Button variant state"]');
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
 * This supplies an isolated workbench; see {@link NativeButtonEditor}.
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
  flushSync(() => root.render(<ThemeProvider theme={frayTheme}><NotificationProvider><PromptProvider>
    <NativeButtonEditor component="status-icon" />
  </PromptProvider></NotificationProvider></ThemeProvider>));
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
 * Exercises Style Editor layout, selection, live editing and stylesheet synchronization.
 * The editor must keep its panel chrome and controls usable while sharing a stylesheet between views.
 * This mounts real components and checks their behavior like a small interactive workspace.
 * See {@link StyleEditorControls} for the retained controls under test.
 * @returns Probe completion.
 */
export async function testStyleEditor(): Promise<void> {
  const host = document.createElement('div');
  host.style.height = '300px';
  document.body.appendChild(host);
  const root = createRoot(host);
  const operations: ButtonStyleOperation[] = [];
  styleHub.setSender((operation) => { operations.push(operation); });
  const original = styleHub.loadOperation();
  styleHub.receive({ ...original, css: `${original.css}\n/* retained */\n.example { color: red; }\n/*# sourceMappingURL=example.css.map */\n`, error: '' });
  try {
    flushSync(() => root.render(<ThemeProvider theme={frayTheme}><NotificationProvider>
      <div className="style-editor style-editor-front"><StyleEditorHeader /><StyleEditorControls /></div><StyleEditorBack />
    </NotificationProvider></ThemeProvider>));
    const raw = host.querySelector<HTMLTextAreaElement>('#style-editor-css');
    const preview = host.querySelector<HTMLElement>('.style-editor-preview .fray-button');
    const previewArea = host.querySelector<HTMLElement>('.style-editor-preview');
    const editor = host.querySelector<HTMLElement>('.style-editor-controls');
    const older = document.querySelector<HTMLElement>('.console-older:not(.console-scroll-down)');
    const scrollDown = document.querySelector<HTMLElement>('.console-scroll-down');
    check(raw && preview && previewArea && editor, 'Style Editor controls or preview are missing');
    const summaries = Array.from(editor.querySelectorAll<HTMLElement>('.fray-accordion-summary'));
    check(summaries.length === 5 && summaries.every((summary) => summary.getAttribute('aria-expanded') === 'false'),
      'Style Editor groups should start collapsed');
    flushSync(() => summaries.forEach((summary) => summary.click()));
    await new Promise<void>((resolve) => setTimeout(resolve, 400));

    const panelHost = document.createElement('div');
    panelHost.style.cssText = 'height: 300px; width: 480px;';
    document.body.appendChild(panelHost);
    const panelRoot = createRoot(panelHost);
    try {
      const kind = panelKindOf(styleEditorPanelType);
      flushSync(() => panelRoot.render(<ThemeProvider theme={frayTheme}><NotificationProvider><PromptProvider>
        <Panel title={kind.title('Style Editor')} showMenu={kind.showMenu}
          front={<div className="style-editor-host"><div className="style-editor-page"><LegacyStyleEditorFront active /></div></div>}
          back={kind.back} flipLabels={kind.flipLabels} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
          onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
      </PromptProvider></NotificationProvider></ThemeProvider>));
      const panel = panelHost.querySelector<HTMLElement>('.panel')!;
      const header = panel.querySelector<HTMLElement>('.style-editor-header')!;
      const handle = panel.querySelector<HTMLElement>('.panel-handle')!;
      const firstButton = header.querySelector<HTMLElement>('.style-editor-preview-row .fray-button')!;
      const panelBox = panel.getBoundingClientRect();
      const headerBox = header.getBoundingClientRect();
      const style = getComputedStyle(header);
      const title = panel.querySelector<HTMLElement>('.panel-title');
      check(title?.textContent === 'Style Editor' && getComputedStyle(title).visibility === 'visible' &&
        !header.querySelector('h3'), 'Style Editor title is missing or its navigation line returned');
      const placeholders = panel.querySelector<HTMLElement>('.style-editor-placeholder-row');
      const group = panel.querySelector<HTMLElement>('.style-editor-min-width-group');
      const groupTitle = group?.querySelector<HTMLElement>('.style-editor-min-width-title');
      check(placeholders && !placeholders.hasAttribute('aria-hidden') &&
        placeholders.children.length === 4 && !panel.querySelector('.style-editor-controls') &&
        group && groupTitle?.textContent === 'Minimum Width' &&
        group.getAttribute('aria-labelledby') === groupTitle.id &&
        panel.querySelectorAll('.style-editor-min-width-title').length === 1,
        'Style Editor body should contain four accessible minimum-width controls');
      const search = panel.querySelector<HTMLInputElement>('[aria-label="Search style parameters"]');
      const consoleSearch = document.querySelector<HTMLInputElement>('[aria-label="Search console"]');
      const consoleFooterInput = document.querySelector<HTMLInputElement>('[aria-label="Command input (coming later)"]');
      const consoleTitle = consoleSearch?.closest('.panel')?.querySelector<HTMLElement>('.panel-title');
      check(consoleTitle && consoleSearch && search, 'Panel search or title is missing');
      check(
        Math.abs((search.getBoundingClientRect().left - title.getBoundingClientRect().right) -
          (consoleSearch.getBoundingClientRect().left - consoleTitle.getBoundingClientRect().right)) < 1,
      'Style Editor and Console should have the same title-to-search spacing');
      check(search && consoleSearch && consoleFooterInput && search.placeholder === 'Search' &&
        search.closest('.panel-header-slot') && title.getBoundingClientRect().right <= search.getBoundingClientRect().left &&
        search.getBoundingClientRect().bottom <= firstButton.getBoundingClientRect().top &&
        ['height', 'border', 'border-radius', 'background-color', 'font-size', 'padding'].every((property) =>
          getComputedStyle(search).getPropertyValue(property) === getComputedStyle(consoleSearch).getPropertyValue(property) &&
          getComputedStyle(search).getPropertyValue(property) === getComputedStyle(consoleFooterInput).getPropertyValue(property)),
      'Style Editor search should match Console inputs without overlapping the title or preview');
      editText(search, '  WIDTH  ');
      check(!group.hidden && !panel.querySelector('.style-editor-search-empty'),
        'Parameter search should match names case-insensitively and ignore surrounding whitespace');
      editText(search, 'not a parameter');
      check(group.hidden && getComputedStyle(group).display === 'none' &&
        panel.querySelector('.style-editor-search-empty')?.textContent === 'No matching parameters.' &&
        header.querySelectorAll('.fray-button').length === 12,
      'A nonmatching search should hide the parameter without hiding the preview');
      editText(search, '');
      check(!group.hidden && group.querySelector('.style-editor-placeholder-row') === placeholders,
        'Clearing search should restore the existing parameter controls');
      const reference = document.createElement('div');
      reference.className = 'console-command fray-native-container';
      reference.dataset.frayVariant = 'fray-container-default';
      reference.style.animation = 'none';
      const sample = document.createElement('div');
      sample.className = 'console-command-type';
      reference.appendChild(sample);
      const sampleState = document.createElement('div');
      sampleState.className = 'console-command-state';
      const sampleStatus = document.createElement('span');
      sampleStatus.className = 'console-command-status fray-native-status-icon';
      sampleStatus.dataset.frayVariant = 'fray-status-icon-default';
      sampleState.appendChild(sampleStatus);
      reference.appendChild(sampleState);
      let containerSave: ButtonVariantOperation | undefined;
      containerVariantHub.setSender((operation) => { containerSave = operation; });
      flushSync(() => containerVariantHub.updateBuiltInState('fray-container-default', 'default', 'border-radius: 17px'));
      check(Array.from(placeholders.children).every((element) =>
        element.getAttribute('data-fray-variant') === 'fray-container-default' &&
        getComputedStyle(element).borderRadius === '17px' && getComputedStyle(element).animationName === 'none'),
      'Style Editor containers must follow the default Container variant');
      flushSync(() => containerVariantHub.resetBuiltIn('fray-container-default'));
      check(Array.from(placeholders.children).every((element) => getComputedStyle(element).borderRadius === '8px'),
        'Resetting Container must restore Style Editor containers');
      check(containerSave, 'Container reset was not saved');
      containerVariantHub.receive({ ...containerSave, error: '' });
      containerVariantHub.setSender(null);
      panelHost.appendChild(reference);
      try {
        const referenceStyle = getComputedStyle(reference);
        const statusStyle = getComputedStyle(sampleStatus);
        for (const placeholder of Array.from(placeholders.children) as HTMLElement[]) {
          const placeholderStyle = getComputedStyle(placeholder);
          const status = placeholder.querySelector<HTMLElement>('.console-command-status');
          const box = placeholder.getBoundingClientRect();
          const statusBox = status?.getBoundingClientRect();
          check(placeholder.classList.contains('console-command') &&
            !placeholder.textContent?.includes('Minimum Width') && status && statusBox &&
            Math.abs(placeholder.getBoundingClientRect().height - reference.getBoundingClientRect().height) < 1 &&
            ['border', 'border-radius', 'padding', 'background-color', 'filter', 'box-shadow'].every((property) =>
              placeholderStyle.getPropertyValue(property) === referenceStyle.getPropertyValue(property)) &&
            ['width', 'height', 'border-radius', 'background-color'].every((property) =>
              getComputedStyle(status).getPropertyValue(property) === statusStyle.getPropertyValue(property)) &&
            Math.abs((statusBox.top + statusBox.bottom) / 2 - (box.top + box.bottom) / 2) < 1 &&
            Math.abs(box.right - statusBox.right - 9) < 1,
            'Placeholder or centered status circle does not match the Console styling');
        }
      } finally {
        reference.remove();
      }
      for (const width of [200, 300, 480, 562, 563, 700]) {
        panelHost.style.width = `${width}px`;
        check(title.getBoundingClientRect().right <= search.getBoundingClientRect().left &&
          search.getBoundingClientRect().width > 0 &&
          Math.abs((search.getBoundingClientRect().left - title.getBoundingClientRect().right) -
            (consoleSearch.getBoundingClientRect().left - consoleTitle.getBoundingClientRect().right)) < 1,
        `Style Editor search spacing or visibility changed at ${width}px`);
        const narrow = panel.querySelector<HTMLElement>('.style-editor-front')!.clientWidth <= 560;
        const boxes = Array.from(placeholders.children, (element) => element.getBoundingClientRect());
        const titleBox = groupTitle.getBoundingClientRect();
        check(boxes.every((box, index) => Math.abs(box.width - boxes[0].width) < 1 &&
          (narrow
            ? Math.abs(box.left - boxes[0].left) < 1 &&
              (index === 0 || Math.abs(box.top - boxes[index - 1].bottom - 8) < 1)
            : Math.abs(box.top - boxes[0].top) < 1 &&
              (index === 0 || Math.abs(box.left - boxes[index - 1].right - 8) < 1))) &&
          boxes[0].top >= titleBox.bottom && Math.abs(boxes[0].left - titleBox.left) < 1 &&
          titleBox.top >= header.getBoundingClientRect().bottom + 15,
          `Placeholders should ${narrow ? 'stack' : 'form a row'} below the header at ${width}px`);
      }
      panelHost.style.width = '480px';
      check(!/\b(small|medium|large|disabled)\b/i.test(header.textContent ?? ''),
        'Preview size labels should not be displayed');
      check(Array.from(header.querySelectorAll('.style-editor-preview-row')).every((row) =>
        row.children.length === 4 && Array.from(row.children).every((child) =>
          child.matches('button.fray-button') && child.hasAttribute('aria-label'))),
        'Preview rows should contain only four individually labeled buttons');
      check(Math.abs(headerBox.top - panelBox.top - 33) < 1 &&
        Math.abs(headerBox.left - panelBox.left - 1) < 1 && Math.abs(headerBox.right - panelBox.right + 1) < 1,
        'Preview header does not begin below the title and reach the panel sides');
      check(style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.borderTopWidth === '0px' &&
        style.borderLeftWidth === '0px' && style.borderRightWidth === '0px' &&
        style.borderBottomWidth === '1px' && style.borderBottomColor === getComputedStyle(panel).borderColor &&
        style.borderTopLeftRadius === '0px' && style.borderBottomLeftRadius === '6px',
        'Preview header is not transparent with a bottom-rounded grey outline');
      check(['padding-top', 'padding-left', 'padding-right'].every((property) =>
        style.getPropertyValue(property) === '16px'), 'Preview header padding changed');
      const titleStyle = getComputedStyle(title);
      const titleBox = title.getBoundingClientRect();
      const row = header.querySelector<HTMLElement>('.style-editor-preview-row')!;
      check(Math.abs(row.getBoundingClientRect().left - titleBox.left - parseFloat(titleStyle.paddingLeft)) < 1 &&
        Math.abs(row.getBoundingClientRect().top - titleBox.top - parseFloat(titleStyle.paddingTop) -
          parseFloat(titleStyle.lineHeight) - parseFloat(style.paddingTop)) < 1,
        'Preview spacing does not align with the title');
      check(firstButton.getBoundingClientRect().top >= handle.getBoundingClientRect().bottom - 1,
        'Panel controls obstruct the button previews');

      const beforeColumns = styleHub.current().css;
      const columns = ['small', 'medium', 'large', 'disabled'];
      for (const [index, column] of columns.entries()) {
        const container = placeholders.children[index] as HTMLElement;
        const value = container.querySelector<HTMLElement>('.style-editor-min-width-value')!;
        const control = container.querySelector<HTMLButtonElement>(`button[aria-label="${column} minimum width"]`);
        check(control && control.textContent === (column === 'disabled' ? '22px' : '0px') &&
          getComputedStyle(value).opacity === '1',
          `${column} minimum width should show the inherited value`);
        flushSync(() => control.focus());
        check(document.activeElement === control, `${column} minimum width is not keyboard focusable`);
        flushSync(() => control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        const input = container.querySelector<HTMLInputElement>('input');
        check(input, `${column} minimum width is not editable`);
        editText(input, `${(index + 1) * 11}px`);
        flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        for (const [otherIndex, other] of columns.entries()) {
          const button = header.querySelector<HTMLElement>(`[aria-label="text ${other} button preview"]`)!;
          const expected = otherIndex <= index ? `${(otherIndex + 1) * 11}px`
            : other === 'disabled' && index >= 1 ? '22px' : '0px';
          check(getComputedStyle(button).minWidth === expected, `${column} edit changed ${other} minimum width`);
        }
      }
      check(columns.every((column, index) =>
        styleHub.current().css.includes(`--fray-button-${column}-min-width: ${(index + 1) * 11}px`)),
      'Column minimum widths were not persisted independently');
      const small = placeholders.querySelector<HTMLButtonElement>('button[aria-label="small minimum width"]')!;
      small.setPointerCapture = () => {};
      flushSync(() => {
        small.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 10 }));
        small.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 1, clientX: 15 }));
        small.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 15 }));
      });
      check(styleHub.current().css.includes('--fray-button-small-min-width: 16px') &&
        getComputedStyle(header.querySelector('[aria-label="text small button preview"]')!).minWidth === '16px',
      'Dragging the minimum-width value did not update its column');
      const smallBox = placeholders.children[0] as HTMLElement;
      const rowHeight = smallBox.getBoundingClientRect().height;
      const status = smallBox.querySelector<HTMLElement>('.console-command-status')!;
      const toggle = smallBox.querySelector<HTMLButtonElement>('[aria-label="Custom CSS for small minimum width"]');
      const toggleItems = smallBox.querySelector<HTMLElement>('.fray-status-menu-items');
      check(toggleItems, 'Status menu items are missing');
      const statusMenu = smallBox.querySelector<HTMLElement>('.fray-native-status-icon-menu');
      check(statusMenu, 'Style Editor must use the native status menu');
      let menuSave: ButtonVariantOperation | undefined;
      statusIconMenuVariantHub.setSender((operation) => { menuSave = operation; });
      flushSync(() => statusIconMenuVariantHub.updateBuiltInState('fray-status-icon-menu-default', 'default', 'outline: 2px solid rgb(7, 8, 9)'));
      check(getComputedStyle(statusMenu).outlineWidth === '2px' && getComputedStyle(statusMenu).outlineColor === 'rgb(7, 8, 9)',
        'Status menu edits must reach the Style Editor toggle');
      flushSync(() => statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-default'));
      check(menuSave, 'Status menu reset was not saved');
      statusIconMenuVariantHub.receive({ ...menuSave, error: '' });
      statusIconMenuVariantHub.setSender(null);
      check(toggle && toggle.getAttribute('aria-pressed') === 'false' &&
        toggle.querySelector('[data-testid="CssOutlinedIcon"]') && getComputedStyle(toggleItems).opacity === '0',
      'Status should initially show the circle instead of the outlined CSS toggle');
      flushSync(() => toggle.focus());
      check(getComputedStyle(toggleItems).opacity === '1' && getComputedStyle(status).opacity === '0',
        'Focusing the status did not reveal the CSS toggle');
      flushSync(() => toggle.click());
      const cssField = smallBox.querySelector<HTMLInputElement>('input[aria-label="small minimum width"]');
      check(cssField?.value === '16px' && toggle.getAttribute('aria-pressed') === 'true' &&
        toggle.querySelector('[data-testid="CssIcon"]') &&
        !smallBox.querySelector('button[aria-label="small minimum width"]'),
      'CSS toggle did not replace the scrubbing value with a text field');
      flushSync(() => toggle.blur());
      check(getComputedStyle(toggleItems).opacity === '1' && getComputedStyle(status).opacity === '0' &&
        Math.abs(toggle.querySelector('svg')!.getBoundingClientRect().right - status.getBoundingClientRect().right) < 1,
      'Active CSS toggle should remain visible and align with the status circle');
      editText(cssField, 'invalid');
      check(String(cssField.value) === 'invalid' && cssField.getAttribute('aria-invalid') === 'true' &&
        styleHub.current().css.includes('--fray-button-small-min-width: 16px'),
      'Invalid CSS should remain in the field without changing the saved value');
      editText(search, 'not a parameter');
      editText(search, '');
      check(smallBox.querySelector<HTMLInputElement>('input[aria-label="small minimum width"]') === cssField &&
        String(cssField.value) === 'invalid' && cssField.getAttribute('aria-invalid') === 'true',
      'Filtering should preserve unfinished CSS drafts');
      editText(cssField, 'calc(20px + 5px)');
      check(styleHub.current().css.includes('--fray-button-small-min-width: calc(20px + 5px)') &&
        getComputedStyle(header.querySelector('[aria-label="text small button preview"]')!).minWidth === '25px' &&
        getComputedStyle(header.querySelector('[aria-label="text medium button preview"]')!).minWidth === '22px',
      'Custom CSS did not update only the selected column');
      panelHost.style.width = '700px';
      const cssBox = cssField.getBoundingClientRect();
      const toggleBox = toggle.getBoundingClientRect();
      check(cssBox.right <= toggleBox.left + 1 &&
        Math.abs(smallBox.getBoundingClientRect().height - rowHeight) < 1,
      'CSS field overlaps the status toggle or changes the entry height');
      panelHost.style.width = '480px';
      flushSync(() => toggle.click());
      check(smallBox.querySelector('button[aria-label="small minimum width"]')?.textContent === '16px' &&
        styleHub.current().css.includes('--fray-button-small-min-width: 16px'),
      'Leaving non-numeric CSS did not restore the last scrubbable value');
      flushSync(() => toggle.blur());
      check(getComputedStyle(toggleItems).opacity === '0' && getComputedStyle(status).opacity === '1',
        'Turning CSS mode off should restore the status circle');
      flushSync(() => toggle.click());
      check(smallBox.querySelector<HTMLInputElement>('input[aria-label="small minimum width"]')?.value === 'calc(20px + 5px)' &&
        styleHub.current().css.includes('--fray-button-small-min-width: calc(20px + 5px)'),
      'Returning to CSS did not restore the remembered value');
      flushSync(() => styleHub.change(beforeColumns.replace('--fray-button-min-width: 0px', '--fray-button-min-width: calc(10px + 5px)')));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const customWidth = placeholders.querySelector<HTMLInputElement>('input[aria-label="small minimum width"]');
      check(customWidth?.value === 'calc(10px + 5px)' &&
        getComputedStyle(header.querySelector('[aria-label="text small button preview"]')!).minWidth === '15px',
      'Non-numeric shared minimum widths should remain editable and apply to the preview');
      flushSync(() => styleHub.change(`${beforeColumns}\n:root { --fray-button-small-min-width: invalid; }`));
      check(styleHub.current().validationError && placeholders.querySelector<HTMLInputElement>('input[aria-label="small minimum width"]')?.disabled,
        'Invalid column minimum widths should disable editing and report an error');
      flushSync(() => styleHub.change(beforeColumns));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      flushSync(() => toggle.click());
      const link = panel.querySelector<HTMLButtonElement>('[aria-label="Link minimum widths"]');
      check(link && link.getAttribute('aria-pressed') === 'false' && link.querySelector('[data-testid="LinkOffIcon"]') &&
        getComputedStyle(link).color === 'rgba(255, 255, 255, 0.55)' &&
        Math.abs(link.getBoundingClientRect().left - groupTitle.getBoundingClientRect().right - 8) < 1 &&
        parseFloat(getComputedStyle(link.querySelector('svg')!).fontSize) > parseFloat(getComputedStyle(status).width) &&
        parseFloat(getComputedStyle(link.querySelector('svg')!).fontSize) < 18,
      'Minimum width link should start off beside the group title');
      const widthCss = (values: string[]): string => `${beforeColumns}\n:root {\n${columns.map((column, index) =>
        `  --fray-button-${column}-min-width: ${values[index]};`).join('\n')}\n}`;
      flushSync(() => styleHub.change(widthCss(['10px', '20px', '30px', '40px'])));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      flushSync(() => link.click());
      check(link.getAttribute('aria-pressed') === 'true' && link.querySelector('[data-testid="LinkIcon"]') &&
        getComputedStyle(link).color === 'rgb(255, 255, 255)' &&
        columns.every((column, index) => styleHub.current().css.includes(`--fray-button-${column}-min-width: ${(index + 1) * 10}px`)) &&
        operations.at(-1)?.css.includes('--fray-style-editor-button-min-width-linked: 1'),
      'Enabling the link should persist without changing the existing values');
      const savedLink = operations.at(-1)!;
      flushSync(() => {
        styleHub.receive({ ...savedLink, error: '' });
        styleHub.receive({ ...styleHub.loadOperation(), css: savedLink.css, error: '' });
      });
      check(link.getAttribute('aria-pressed') === 'true', 'The link did not survive reloading the saved stylesheet');

      /** Types a graphical minimum-width value. @param column Column to edit. @param text Value to enter. */
      function editWidth(column: string, text: string): void {
        const control = placeholders!.querySelector<HTMLButtonElement>(`button[aria-label="${column} minimum width"]`);
        check(control, `${column} scrubbing control is missing`);
        flushSync(() => {
          control.focus();
          control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        const input = placeholders!.querySelector<HTMLInputElement>(`input[aria-label="${column} minimum width"]`);
        check(input, `${column} graphical input is missing`);
        editText(input, text);
        flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      }

      const previousOperations = operations.length;
      editWidth('small', '20px');
      check(columns.every((column, index) =>
        styleHub.current().css.includes(`--fray-button-${column}-min-width: ${(index + 1) * 20}px`)) &&
        operations.length === previousOperations + 1,
      'Linked numeric editing should preserve ratios in one saved operation');
      const drag = placeholders.querySelector<HTMLButtonElement>('button[aria-label="small minimum width"]')!;
      drag.setPointerCapture = () => {};
      flushSync(() => drag.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 20 })));
      flushSync(() => drag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, buttons: 1, clientX: 0 })));
      check(columns.every((column) => styleHub.current().css.includes(`--fray-button-${column}-min-width: 0px`)),
        'Dragging linked values to zero should scale every value to zero');
      flushSync(() => drag.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, buttons: 1, clientX: 30 })));
      flushSync(() => drag.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 30 })));
      check(columns.every((column, index) =>
        styleHub.current().css.includes(`--fray-button-${column}-min-width: ${(index + 1) * 30}px`)),
      'Dragging back from zero should restore the original ratios');

      const mediumToggle = placeholders.querySelector<HTMLButtonElement>('[aria-label="Custom CSS for medium minimum width"]')!;
      flushSync(() => mediumToggle.click());
      const mediumCss = placeholders.querySelector<HTMLInputElement>('input[aria-label="medium minimum width"]')!;
      editText(mediumCss, 'calc(5px + 5px)');
      check(styleHub.current().css.includes('--fray-button-small-min-width: 30px') &&
        styleHub.current().css.includes('--fray-button-medium-min-width: calc(5px + 5px)'),
      'CSS edits must remain independent while linked');
      editWidth('small', '60px');
      check(styleHub.current().css.includes('--fray-button-medium-min-width: calc(5px + 5px)') &&
        styleHub.current().css.includes('--fray-button-large-min-width: 180px') &&
        styleHub.current().css.includes('--fray-button-disabled-min-width: 240px'),
      'Graphical linked editing should leave CSS-mode values independent');
      const inheritedCss = `${beforeColumns}\n:root { --fray-button-medium-min-width: 20px; --fray-style-editor-button-min-width-linked: 1; }`;
      flushSync(() => styleHub.change(inheritedCss));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      editText(mediumCss, '30px');
      check(styleHub.current().css.includes('--fray-button-medium-min-width: 30px') &&
        styleHub.current().css.includes('--fray-button-disabled-min-width: 20px'),
      'Editing CSS independently must preserve a disabled value inherited from medium');
      flushSync(() => mediumToggle.click());
      flushSync(() => styleHub.change(inheritedCss));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const disabledToggle = placeholders.querySelector<HTMLButtonElement>('[aria-label="Custom CSS for disabled minimum width"]')!;
      flushSync(() => disabledToggle.click());
      editWidth('medium', '40px');
      check(styleHub.current().css.includes('--fray-button-medium-min-width: 40px') &&
        styleHub.current().css.includes('--fray-button-disabled-min-width: 20px'),
      'A linked medium edit must not change an inherited disabled value in CSS mode');
      flushSync(() => disabledToggle.click());

      const linkedCss = (values: string[]): string =>
        `${widthCss(values)}\n:root { --fray-style-editor-button-min-width-linked: 1; }`;
      flushSync(() => styleHub.change(linkedCss(['0px', '20px', '30px', '40px'])));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      editWidth('small', '7px');
      check(columns.every((column) => styleHub.current().css.includes(`--fray-button-${column}-min-width: 7px`)),
        'Editing from zero should make graphical values match');
      flushSync(() => styleHub.change(linkedCss(['10px', '20%', '30px', '40px'])));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      editWidth('small', '20px');
      check(styleHub.current().css.includes('--fray-button-medium-min-width: 40%') &&
        styleHub.current().css.includes('--fray-button-large-min-width: 60px'),
      'Scaling should preserve each linked value’s unit');
      editWidth('small', '50%');
      check(columns.every((column) => styleHub.current().css.includes(`--fray-button-${column}-min-width: 50%`)),
        'Changing the source unit should make graphical values match');
      flushSync(() => link.click());
      check(link.getAttribute('aria-pressed') === 'false' &&
        styleHub.current().css.includes('--fray-style-editor-button-min-width-linked: 0'),
      'Disabling the link should be saved');
      editWidth('small', '12px');
      check(styleHub.current().css.includes('--fray-button-small-min-width: 12px') &&
        styleHub.current().css.includes('--fray-button-medium-min-width: 50%'),
      'Unlinked values should edit independently');

      const selectionFields = Array.from(placeholders.children) as HTMLElement[];
      const selectField = (target: HTMLElement, modifiers: PointerEventInit = {}) => flushSync(() =>
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ...modifiers })));
      flushSync(() => styleHub.change(widthCss(['10px', '20px', '30px', '40px'])));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      selectField(selectionFields[0]);
      selectField(selectionFields[2], { metaKey: true });
      const selectedDrag = placeholders.querySelector<HTMLButtonElement>('button[aria-label="small minimum width"]')!;
      selectedDrag.setPointerCapture = () => {};
      flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, button: 0, pointerId: 3, clientX: 10,
      })));
      check(selectionFields[0].dataset.selected === 'true' && selectionFields[2].dataset.selected === 'true',
        'Starting an edit must preserve the selection');
      flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId: 3, buttons: 1, clientX: 20,
      })));
      flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, pointerId: 3, clientX: 20,
      })));
      check(styleHub.current().css.includes('--fray-button-small-min-width: 20px') &&
        styleHub.current().css.includes('--fray-button-medium-min-width: 20px') &&
        styleHub.current().css.includes('--fray-button-large-min-width: 60px') &&
        styleHub.current().css.includes('--fray-button-disabled-min-width: 40px') &&
        selectionFields[0].dataset.selected === 'true' && selectionFields[2].dataset.selected === 'true',
      'Editing a selected value should proportionally update only selected values without deselecting');
      const releasedCss = styleHub.current().css;
      flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 0, pointerId: 3, clientX: 35,
      })));
      check(styleHub.current().css === releasedCss, 'Hovering after releasing a selected drag must not change its values');
      for (const ending of ['lostpointercapture', 'missing pointerup'] as const) {
        flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, button: 0, pointerId: 4, clientX: 20,
        })));
        flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, buttons: 1, pointerId: 4, clientX: 25,
        })));
        if (ending === 'lostpointercapture') flushSync(() => selectedDrag.dispatchEvent(new PointerEvent(ending, {
          bubbles: true, pointerId: 4, clientX: 25,
        })));
        const afterDrag = styleHub.current().css;
        flushSync(() => selectedDrag.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, buttons: 0, pointerId: 4, clientX: 35,
        })));
        check(styleHub.current().css === afterDrag && selectionFields[0].dataset.selected === 'true' &&
          selectionFields[2].dataset.selected === 'true',
        `Hovering after ${ending} must not continue a selected drag`);
      }
      editWidth('small', '0px');
      editWidth('small', '7px');
      check(styleHub.current().css.includes('--fray-button-small-min-width: 7px') &&
        styleHub.current().css.includes('--fray-button-large-min-width: 7px') &&
        styleHub.current().css.includes('--fray-button-medium-min-width: 20px'),
      'Selected values should match when the source ratio cannot be calculated');

      flushSync(() => styleHub.change(widthCss(['10px', '20px', '30px', '40px'])));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      flushSync(() => link.click());
      editWidth('small', '20px');
      check(columns.every((column, index) =>
        styleHub.current().css.includes(`--fray-button-${column}-min-width: ${(index + 1) * 20}px`)) &&
        selectionFields[0].dataset.selected === 'true' && selectionFields[2].dataset.selected === 'true',
      'The group link should include unselected values without clearing selection');
      const largeToggle = placeholders.querySelector<HTMLButtonElement>('[aria-label="Custom CSS for large minimum width"]')!;
      selectField(largeToggle);
      flushSync(() => largeToggle.click());
      const largeCss = placeholders.querySelector<HTMLInputElement>('input[aria-label="large minimum width"]')!;
      selectField(largeCss);
      editText(largeCss, 'calc(3px + 4px)');
      check(selectionFields[0].dataset.selected === 'true' && selectionFields[2].dataset.selected === 'true' &&
        styleHub.current().css.includes('--fray-button-small-min-width: 20px') &&
        styleHub.current().css.includes('--fray-button-large-min-width: calc(3px + 4px)'),
      'Editing custom CSS should remain independent and preserve selection');
      flushSync(() => largeToggle.click());
      flushSync(() => link.click());
      flushSync(() => styleHub.change(`${beforeColumns}\n:root { --fray-button-medium-min-width: 20px; }`));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      selectField(selectionFields[0]);
      selectField(selectionFields[1], { metaKey: true });
      editWidth('medium', '40px');
      check(styleHub.current().css.includes('--fray-button-medium-min-width: 40px') &&
        styleHub.current().css.includes('--fray-button-disabled-min-width: 20px') &&
        selectionFields[0].dataset.selected === 'true' && selectionFields[1].dataset.selected === 'true',
      'Editing a selected medium value must preserve an unselected inherited disabled value');
      flushSync(() => group.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));

      const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      let copied = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async (text: string) => { copied = text; }, readText: async () => copied,
      } });
      try {
        flushSync(() => styleHub.change(linkedCss(['10px', '20px', '30px', '40px'])));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const fields = Array.from(placeholders.children) as HTMLElement[];
        const pressField = (target: HTMLElement, modifiers: PointerEventInit = {}) => flushSync(() =>
          target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ...modifiers })));
        const keyGroup = (key: string, command = false) => flushSync(() =>
          group.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, metaKey: command })));
        pressField(toggle);
        check(fields.every((field) => field.dataset.selected === 'false'),
          'Using a control should not start a selection');
        pressField(fields[0]);
        check(fields[0].dataset.selected === 'true' && fields.slice(1).every((field) => field.dataset.selected === 'false'),
          'Clicking a field should select it alone');
        pressField(fields[2], { metaKey: true });
        check(fields[0].dataset.selected === 'true' && fields[2].dataset.selected === 'true',
          'Command-click should add another field');
        pressField(fields[3], { shiftKey: true });
        check(String(fields[0].dataset.selected) === 'false' && fields[2].dataset.selected === 'true' && fields[3].dataset.selected === 'true',
          'Shift-click should select the range from the anchor');
        keyGroup('Escape');
        check(fields.every((field) => field.dataset.selected === 'false') &&
          getComputedStyle(fields[2]).borderTopColor !== 'rgb(255, 255, 255)',
        'Escape should immediately clear selection and its outline');
        pressField(groupTitle);
        check(fields.every((field) => field.dataset.selected === 'true'), 'The group title should select all fields');
        editText(search, 'no match');
        editText(search, '');
        check(fields.every((field) => field.dataset.selected === 'true'), 'Filtering should preserve parameter selection');
        await new Promise<void>((resolve) => setTimeout(resolve, 150));
        check(getComputedStyle(groupTitle).color === 'rgb(255, 255, 255)', 'Selected group title should stay highlighted');
        pressField(groupTitle);
        check(fields.every((field) => field.dataset.selected === 'false'), 'The group title should also clear selection');
        await new Promise<void>((resolve) => setTimeout(resolve, 150));
        check(getComputedStyle(groupTitle).color === 'rgba(255, 255, 255, 0.55)', 'Unselected group title should be dim');
        pressField(groupTitle);
        keyGroup('c', true);
        check(copied === '10px\n20px\n30px\n40px', 'Copy should use effective field values in display order');
        panelHost.style.width = '300px';
        check(fields.every((field) => field.dataset.selected === 'true'), 'Resizing should preserve selection');
        panelHost.style.width = '480px';
        pressField(fields[0]);
        copied = '20px';
        const beforePaste = operations.length;
        keyGroup('v', true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        check(styleHub.current().css.includes('--fray-button-small-min-width: 20px') &&
          styleHub.current().css.includes('--fray-button-medium-min-width: 20px') &&
          styleHub.current().css.includes('--fray-button-large-min-width: 30px') &&
          styleHub.current().css.includes('--fray-button-disabled-min-width: 40px') &&
          operations.length === beforePaste + 1, 'A single paste should not update linked neighbors');
        pressField(fields[1], { metaKey: true });
        copied = '5px\n15px';
        const beforeMultiple = operations.length;
        keyGroup('v', true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        check(styleHub.current().css.includes('--fray-button-small-min-width: 5px') &&
          styleHub.current().css.includes('--fray-button-medium-min-width: 15px') &&
          styleHub.current().css.includes('--fray-button-large-min-width: 30px') &&
          styleHub.current().css.includes('--fray-button-disabled-min-width: 40px') &&
          operations.length === beforeMultiple + 1,
        'Multiple pasted values should change only the selected fields in one edit');
        flushSync(() => styleHub.change(inheritedCss));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        pressField(fields[1]);
        copied = '50px';
        keyGroup('v', true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        check(styleHub.current().css.includes('--fray-button-medium-min-width: 50px') &&
          styleHub.current().css.includes('--fray-button-disabled-min-width: 20px'),
        'Pasting onto medium must preserve the disabled field’s inherited value');
        const beforeInvalid = operations.length;
        copied = 'invalid\nalso invalid';
        keyGroup('v', true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        check(operations.length === beforeInvalid, 'Invalid pasted values should not be saved');
      } finally {
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
        else Reflect.deleteProperty(navigator, 'clipboard');
      }
      flushSync(() => styleHub.change(beforeColumns));
      operations.length = 0;
      editText(search, 'no match');
      flushSync(() => panel.querySelector<HTMLButtonElement>('[aria-label="Show MUI stylesheet"]')!.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
      check(!panel.querySelector('[aria-label="Search style parameters"]'),
        'Parameter search should not appear on the raw CSS side');
      flushSync(() => panel.querySelector<HTMLButtonElement>('[aria-label="Show variant editor"]')!.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
      const restoredSearch = panel.querySelector<HTMLInputElement>('[aria-label="Search style parameters"]');
      check(restoredSearch?.value === 'no match' && group.hidden,
        'Parameter search should retain its filter after flipping back');
      const variantOperations: ButtonVariantOperation[] = [];
      buttonVariantHub.setSender((operation) => { variantOperations.push(operation); });
      const variantLoad = buttonVariantHub.loadOperation();
      buttonVariantHub.receive({ ...variantLoad, error: '' });
      check(statusIconVariantHub.current().ready &&
        statusIconVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-default'),
      'Older registries without Status Icon data must load the packaged default');
      check(statusIconMenuVariantHub.current().ready &&
        statusIconMenuVariantHub.current().variants.some((variant) => variant.id === 'fray-status-icon-menu-default'),
      'Older registries without Status Icon Menu data must load the packaged default');
      flushSync(() => panelRoot.render(<ThemeProvider theme={frayTheme}><NotificationProvider><PromptProvider>
        <Panel title={kind.title('Style Editor')} showMenu={kind.showMenu}
          front={kind.front} back={kind.back} flipLabels={kind.flipLabels} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
          onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
      </PromptProvider></NotificationProvider></ThemeProvider>));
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
      check(nativeContent, 'Native editor scroll area is missing');
      nativeContent.scrollTop = nativeContent.scrollHeight;
      check(Math.abs(previewArea.getBoundingClientRect().top - nativeContent.getBoundingClientRect().top) < 12,
        `Preview should remain visible while scrolling through properties: preview=${previewArea.getBoundingClientRect().top}, area=${nativeContent.getBoundingClientRect().top}, scroll=${nativeContent.scrollTop}`);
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
      const previewFocus = widthValues[2].querySelector<HTMLButtonElement>('.style-editor-property-preview');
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
      const compactProperty = native.querySelector<HTMLSelectElement>('[aria-label="Compact property"]');
      const compactCategory = native.querySelector<HTMLSelectElement>('[aria-label="Compact property category"]');
      const compactVariant = native.querySelector<HTMLSelectElement>('[aria-label="Compact variant"]');
      check(compactProperty && compactCategory && compactVariant &&
        native.clientHeight === 240 && getComputedStyle(previewArea).display === 'none' && compactProperty.getBoundingClientRect().width > 0,
      'Wide, short panels should show compact property selectors instead of previews');
      check(widthValues.every((value) => value.getBoundingClientRect().width > 0) &&
        compactVariant.getBoundingClientRect().width === 0,
      'Wide, short panels should retain all variant columns');
      flushSync(() => { compactProperty.value = 'height'; compactProperty.dispatchEvent(new Event('change', { bubbles: true })); });
      check(widthRow.getBoundingClientRect().height === 0 &&
        native.querySelector<HTMLElement>('.style-editor-property-row[data-current="true"]')?.textContent?.includes('Height'),
      'Compact property selection did not change the visible row');
      flushSync(() => { compactCategory.value = 'Background'; compactCategory.dispatchEvent(new Event('change', { bubbles: true })); });
      check(Array.from(compactProperty.options).some((option) => option.value === 'background-image'),
        'The compact category selector did not expose background properties');
      flushSync(() => { compactCategory.value = 'Dimensions'; compactCategory.dispatchEvent(new Event('change', { bubbles: true })); });
      check(compactProperty.value === 'height', 'Compact property choice should survive switching categories');
      panelHost.style.width = '390px';
      check(compactVariant.getBoundingClientRect().width > 0, 'Narrow, short panels need a variant selector');
      const heightValues = Array.from(native.querySelectorAll<HTMLElement>('.style-editor-property-row[data-current="true"] .style-editor-property-value'));
      check(heightValues.filter((value) => value.getBoundingClientRect().width > 0).length === 1 &&
        heightValues[2].getBoundingClientRect().width > 0, 'Narrow, short panels should show only the selected variant');
      flushSync(() => { compactVariant.value = 'fray-button-small'; compactVariant.dispatchEvent(new Event('change', { bubbles: true })); });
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
      management.open = false;
      panelHost.style.width = '480px';
      const visibleInputs = native.querySelectorAll<HTMLInputElement>('.style-editor-variant-picker input');
      check(visibleInputs.length === 9 && Array.from(visibleInputs).every((input, index) => input.checked === (index < 3)),
        'The existing three built-ins should remain visible while six new presets are available');
      flushSync(() => visibleInputs[2].click());
      check(native.querySelectorAll('.style-editor-native-variant').length === 2, 'Visible variant selection did not update');
      const builtInCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Fray Button Medium Default CSS"]');
      check(builtInCss && !builtInCss.readOnly && builtInCss.value === '', 'Built-in overrides should be editable');
      const builtInWidth = native.querySelector<HTMLInputElement>('[aria-label="Fray Button Medium width"]');
      check(builtInWidth && !builtInWidth.disabled, 'Built-in property control should be editable');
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
      const customCss = native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]');
      check(customCss && !customCss.readOnly, 'Custom variant declarations are not editable');
      const defaultCss = customCss.value;
      const state = native.querySelector<HTMLSelectElement>('[aria-label="Button variant state"]');
      check(state, 'State selector is missing');
      check(Array.from(state.options, (option) => option.textContent).join(',') ===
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
        const chooseState = (value: string) => flushSync(() => {
          state.value = value;
          state.dispatchEvent(new Event('change', { bubbles: true }));
        });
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
      flushSync(() => { state.value = 'default'; state.dispatchEvent(new Event('change', { bubbles: true })); });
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
      check(paddingSlider?.textContent === '4px', 'Padding shorthand was not represented by the scrubbing control');
      flushSync(() => paddingSlider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      const paddingSliderInput = native.querySelector<HTMLInputElement>('input[aria-label="Test variant padding-left"]');
      check(paddingSliderInput, 'Keyboard editing did not open the scrubbing control');
      editText(paddingSliderInput, '6px');
      flushSync(() => paddingSliderInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'padding-left') === '6px', 'Graphical scrubbing control did not save its value');
      const paddingCssToggle = native.querySelector<HTMLButtonElement>('[aria-label="Edit CSS for Test variant padding-left"]');
      check(paddingCssToggle, 'The shorthand-derived padding value did not offer a graphical control');
      flushSync(() => paddingCssToggle.click());
      const paddingInput = native.querySelector<HTMLInputElement>('[aria-label="Test variant padding-left"]');
      check(paddingInput && paddingInput.value === '6px', 'CSS mode did not retain the graphical edit');
      editText(paddingInput, '12px');
      check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'padding-left') === '12px', 'Property control did not update the variant');
      const customCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Custom');
      check(customCategory, 'Custom property category is missing');
      flushSync(() => customCategory.click());
      const customName = native.querySelector<HTMLInputElement>('[aria-label="Custom property name"]');
      const addProperty = Array.from(native.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Add property');
      check(customName && addProperty, 'Custom property form is missing');
      editText(customName, '--accent');
      flushSync(() => addProperty.click());
      const customProperty = native.querySelector<HTMLInputElement>('[aria-label="Test variant --accent"]');
      check(customProperty, 'New custom property control is missing');
      editText(customProperty, 'tomato');
      check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        '--accent') === 'tomato', 'Custom property was not saved');
      const currentForRemoval = buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!;
      flushSync(() => buttonVariantHub.update(created.id, created.name, {
        ...currentForRemoval.styles, hover: '--accent: blue; color: var(--accent)',
      }));
      flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'disabled', '--accent: green; opacity: .8'));
      let hiddenId = '';
      flushSync(() => { hiddenId = buttonVariantHub.copy(created.id, 'Hidden property variant'); });
      const removeProperty = native.querySelector<HTMLButtonElement>('[aria-label="Remove custom property --accent"]');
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
      check(!native.querySelector('[aria-label="Remove custom property --accent"]'), 'Removed property row remained visible');
      flushSync(() => buttonVariantHub.remove(hiddenId));
      editText(customName, '--accent');
      flushSync(() => addProperty.click());
      const restoredCustomProperty = native.querySelector<HTMLInputElement>('[aria-label="Test variant --accent"]');
      check(restoredCustomProperty, 'Removed custom property could not be added again');
      editText(restoredCustomProperty, 'tomato');
      const dimensionsCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Dimensions');
      const backgroundCategory = Array.from(categories.querySelectorAll('button')).find((button) => button.textContent === 'Background');
      check(dimensionsCategory && backgroundCategory, 'Dimensions or Background category is missing');
      flushSync(() => dimensionsCategory.click());
      let width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
      check(width, 'Width control is missing');
      const beforeInvalidProperty = variantOperations.length;
      editText(width, 'not-a-width');
      check(width.getAttribute('aria-invalid') === 'true' && variantOperations.length === beforeInvalidProperty,
        'Invalid property text should remain local without saving');
      const focusedWidth = width;
      flushSync(() => focusedWidth.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
      panelHost.style.height = '250px';
      check(width.getBoundingClientRect().width > 0 && width.value === 'not-a-width',
        'Shrinking the panel hid the focused property or discarded its draft');
      panelHost.style.height = '700px';
      flushSync(() => backgroundCategory.click());
      const image = native.querySelector<HTMLInputElement>('[aria-label="Test variant background-image"]');
      check(image, 'Background image control is missing');
      editText(image, 'linear-gradient(red, blue)');
      check(variantDeclarationValue(buttonVariantHub.current().variants.find((variant) => variant.id === created.id)!.styles.default,
        'background-image').includes('linear-gradient'), 'Background property was not saved');
      flushSync(() => dimensionsCategory.click());
      width = native.querySelector<HTMLInputElement>('[aria-label="Test variant width"]');
      check(width?.value === 'not-a-width', 'Switching categories discarded an invalid property draft');
      editText(width, '100px');
      flushSync(() => { state.value = 'hover'; state.dispatchEvent(new Event('change', { bubbles: true })); });
      const inheritedWidth = native.querySelector<HTMLElement>('[aria-label="Test variant width"]')?.closest('.style-editor-property-value');
      check(inheritedWidth?.classList.contains('is-inherited') && inheritedWidth.textContent?.includes('(Default)'),
        'An absent state value should show the dimmed default declaration');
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
      flushSync(() => { state.value = 'default'; state.dispatchEvent(new Event('change', { bubbles: true })); });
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
      flushSync(() => { state.value = 'hover'; state.dispatchEvent(new Event('change', { bubbles: true })); });
      check(native.querySelector('[aria-label="Test variant Hover CSS"]'), 'Hover state declarations are missing');
      flushSync(() => { state.value = 'default'; state.dispatchEvent(new Event('change', { bubbles: true })); });
      check(native.querySelector<HTMLTextAreaElement>('[aria-label="Test variant Default CSS"]')?.value === 'min-width: invalid-value',
        'Switching states discarded the invalid draft');
      const componentPicker = native.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(componentPicker, 'Component selector is missing');
      flushSync(() => { componentPicker.value = 'text'; componentPicker.dispatchEvent(new Event('change', { bubbles: true })); });
      const textEditor = panel.querySelector<HTMLElement>('[data-component-editor="text"]');
      check(textEditor && !textEditor.hidden && native.closest<HTMLElement>('[data-component-editor="button"]')?.hidden,
        'Switching to Text did not show its editor');
      const textCss = textEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Text Default Default CSS"]');
      check(textCss && !textCss.disabled, 'Default Text CSS override is not editable');
      editText(textCss, 'font-size: 15px; color: rgb(7, 8, 9)');
      const textPreview = textEditor.querySelector<HTMLElement>('.fray-native-text-preview[data-fray-variant="fray-text-default"]');
      check(textPreview && getComputedStyle(textPreview).fontSize === '15px',
        'Text preview did not apply the built-in override');
      const editorLabels = [
        textEditor.querySelector<HTMLElement>('label .fray-native-text'),
        textEditor.querySelector<HTMLElement>('.style-editor-native-management summary .fray-native-text'),
        textEditor.querySelector<HTMLElement>('.style-editor-property-categories button .fray-native-text'),
        textEditor.querySelector<HTMLElement>('.style-editor-property-title .fray-native-text'),
        textEditor.querySelector<HTMLElement>('.style-editor-property-variant-label'),
        textEditor.querySelector<HTMLElement>('.style-editor-native-variant h4 .fray-native-text'),
        panel.querySelector<HTMLElement>('label[for="style-editor-css"] .fray-native-text'),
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
      const textPicker = textEditor.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(textPicker, 'Text component selector is missing');
      flushSync(() => { textPicker.value = 'container'; textPicker.dispatchEvent(new Event('change', { bubbles: true })); });
      const containerEditor = panel.querySelector<HTMLElement>('[data-component-editor="container"]');
      check(containerEditor && !containerEditor.hidden && textEditor.hidden, 'Switching to Container did not show its editor');
      const containerCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Default CSS"]');
      const containerPreview = containerEditor.querySelector<HTMLElement>('.fray-native-container-preview');
      check(containerCss && containerPreview, 'Container controls or preview are missing');
      editText(containerCss, 'border-radius: 19px');
      check(getComputedStyle(containerPreview).borderRadius === '19px', 'Container preview did not apply the override');
      const containerState = containerEditor.querySelector<HTMLSelectElement>('[aria-label="Container variant state"]');
      check(containerState, 'Container state selector is missing');
      flushSync(() => { containerState.value = 'hover'; containerState.dispatchEvent(new Event('change', { bubbles: true })); });
      const hoverCss = containerEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Container Default Hover CSS"]');
      check(hoverCss, 'Container hover editor is missing');
      editText(hoverCss, 'border-radius: 24px');
      check(getComputedStyle(containerPreview).borderRadius === '24px', 'Container preview did not show the selected hover state');
      flushSync(() => { containerState.value = 'default'; containerState.dispatchEvent(new Event('change', { bubbles: true })); });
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
      const containerPicker = containerEditor.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(containerPicker, 'Container component selector is missing');
      flushSync(() => { containerPicker.value = 'panel'; containerPicker.dispatchEvent(new Event('change', { bubbles: true })); });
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
      const flipBack = panel.querySelector<HTMLButtonElement>('[aria-label="Show MUI stylesheet"]');
      check(flipBack, 'Panel flip control is missing after editing');
      flushSync(() => flipBack.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
      check(panel.querySelector<HTMLElement>('[data-side="editor"]')?.hidden === false, 'Edited panel did not flip to its back');
      const flipFront = panel.querySelector<HTMLButtonElement>('[aria-label="Show variant editor"]');
      check(flipFront, 'Panel return control is missing after editing');
      flushSync(() => flipFront.click());
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
      check(panel.querySelector<HTMLElement>('[data-side="plugin"]')?.hidden === false &&
        !panelEditor.hidden, 'Edited panel did not return to the Panel editor');
      const panelState = panelEditor.querySelector<HTMLSelectElement>('[aria-label="Panel variant state"]');
      check(panelState, 'Panel state selector is missing');
      flushSync(() => { panelState.value = 'hover'; panelState.dispatchEvent(new Event('change', { bubbles: true })); });
      const panelHover = panelEditor.querySelector<HTMLTextAreaElement>('[aria-label="Fray Panel Default Hover CSS"]');
      check(panelHover, 'Panel hover editor is missing');
      editText(panelHover, 'border-radius: 21px');
      check(getComputedStyle(panelPreview).borderRadius === '21px', 'Panel preview must show its selected hover state');
      flushSync(() => { panelState.value = 'default'; panelState.dispatchEvent(new Event('change', { bubbles: true })); });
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
        flushSync(() => customPanelRoot.render(<ThemeProvider theme={frayTheme}>
          <Panel title="Custom panel" variant={createdPanel.id} onHandlePointerDown={() => {}} onHandlePointerMove={() => {}}
            onHandlePointerUp={() => {}} onHandlePointerCancel={() => {}} onHandleLostPointerCapture={() => {}} />
        </ThemeProvider>));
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
      const panelPicker = panelEditor.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(panelPicker, 'Panel component selector is missing');
      flushSync(() => { panelPicker.value = 'status-icon'; panelPicker.dispatchEvent(new Event('change', { bubbles: true })); });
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
        const statusState = statusEditor.querySelector<HTMLSelectElement>('[aria-label="Status Icon variant state"]');
        check(statusState, 'Status Icon state selector is missing');
        flushSync(() => { statusState.value = 'hover'; statusState.dispatchEvent(new Event('change', { bubbles: true })); });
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
      const statusPicker = statusEditor.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(statusPicker, 'Status Icon component selector is missing');
      flushSync(() => { statusPicker.value = 'status-icon-menu'; statusPicker.dispatchEvent(new Event('change', { bubbles: true })); });
      const menuEditor = panel.querySelector<HTMLElement>('[data-component-editor="status-icon-menu"]');
      const menuCss = menuEditor?.querySelector<HTMLTextAreaElement>('[aria-label="Fray Status Icon Menu Default Default CSS"]');
      const menuPreview = menuEditor?.querySelector<HTMLElement>('.fray-native-status-icon-menu-preview');
      check(menuEditor && !menuEditor.hidden && statusEditor.hidden && menuCss && menuPreview,
        'Status Icon Menu editor and preview are missing');
      const previewActivation = menuEditor.querySelector<HTMLSelectElement>('[aria-label="Status Icon Menu preview activation"]');
      const previewPresentation = menuEditor.querySelector<HTMLSelectElement>('[aria-label="Status Icon Menu preview presentation"]');
      check(previewActivation && previewPresentation, 'Status menu preview options are missing');
      flushSync(() => { previewActivation.value = 'click'; previewActivation.dispatchEvent(new Event('change', { bubbles: true })); });
      flushSync(() => menuEditor.querySelector<HTMLButtonElement>('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')!.click());
      check(menuEditor.querySelector('.fray-native-status-icon-menu-preview .fray-status-menu-trigger')?.getAttribute('aria-expanded') === 'true' &&
        menuEditor.querySelectorAll('.fray-native-status-icon-menu-preview .fray-status-menu-items button').length === 2,
      'Menu preview must open interactively with multiple items');
      flushSync(() => { previewPresentation.value = 'replace'; previewPresentation.dispatchEvent(new Event('change', { bubbles: true })); });
      check(menuEditor.querySelector('.fray-native-status-icon-menu-preview')?.getAttribute('data-presentation') === 'replace',
        'Menu preview must switch presentation');
      flushSync(() => {
        previewActivation.value = 'hover-focus'; previewActivation.dispatchEvent(new Event('change', { bubbles: true }));
        previewPresentation.value = 'beside'; previewPresentation.dispatchEvent(new Event('change', { bubbles: true }));
      });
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
        const menuState = menuEditor.querySelector<HTMLSelectElement>('[aria-label="Status Icon Menu variant state"]');
        check(menuState, 'Status Icon Menu state selector is missing');
        flushSync(() => { menuState.value = 'hover'; menuState.dispatchEvent(new Event('change', { bubbles: true })); });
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
      const menuPicker = menuEditor.querySelector<HTMLSelectElement>('[aria-label="Style component"]');
      check(menuPicker, 'Status Icon Menu component selector is missing');
      flushSync(() => { menuPicker.value = 'button'; menuPicker.dispatchEvent(new Event('change', { bubbles: true })); });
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
      buttonVariantHub.setSender(null);
    } finally {
      flushSync(() => panelRoot.unmount());
      panelHost.remove();
    }

    const consolePanel = document.querySelector<HTMLElement>('.panel:has(.console-header)')!;
    const consoleTitle = consolePanel.querySelector<HTMLElement>('.panel-title')!;
    const consoleSearch = consolePanel.querySelector<HTMLElement>('[aria-label="Search console"]')!;
    check(consoleTitle.textContent === 'Console' && getComputedStyle(consoleTitle).visibility === 'visible' &&
      consoleTitle.getBoundingClientRect().right <= consoleSearch.getBoundingClientRect().left,
      'Console title is missing or overlaps the search field');
    check(getComputedStyle(editor.querySelector<HTMLElement>('.style-editor-row-title')!).cursor === 'pointer',
      'Selectable parameter titles should use a pointer cursor');
    check(editor.scrollHeight > editor.clientHeight + 300, 'Style Editor fixture is not scrollable');
    editor.scrollTop = 100;
    const firstTop = previewArea.getBoundingClientRect().top;
    editor.scrollTop = 300;
    const secondTop = previewArea.getBoundingClientRect().top;
        check(Math.abs(firstTop - secondTop) < 1 && editor.scrollTop > 0,
      'Button preview did not remain at the top while the controls scrolled');
    check(editor.clientHeight >= 100, 'Button preview leaves too little room for controls in a short panel');
    editor.scrollTop = 0;
    check(older && scrollDown, 'Console controls are missing');
    check(older.classList.contains('fray-button') && scrollDown.classList.contains('fray-button'),
      'Console controls do not use Fray buttons');
    check(getComputedStyle(scrollDown).position === 'absolute', 'Scroll down lost its overlay position');
    check(getComputedStyle(scrollDown).pointerEvents === 'none' && scrollDown.getAttribute('tabindex') === '-1',
      'Hidden Scroll down button remained interactive');
    const previousButton = document.createElement('button');
    previousButton.textContent = 'Scroll down';
    previousButton.style.cssText = 'padding: 5px 12px; border: 1px solid rgb(255 255 255 / 55%); border-radius: 5px; background: #000; color: rgb(255 255 255 / 55%);';
    host.appendChild(previousButton);
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    for (const property of ['padding', 'border-width', 'border-color', 'border-radius', 'background-color',
      'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform']) {
      const actual = getComputedStyle(scrollDown).getPropertyValue(property);
      const expected = getComputedStyle(previousButton).getPropertyValue(property);
      check(actual === expected, `Console button appearance changed: ${property} (${actual} vs ${expected})`);
    }
    previousButton.remove();
    check(getComputedStyle(preview).minWidth === '0px', 'Default button preview is incorrect');
    const scrub = host.querySelector<HTMLButtonElement>('button[aria-label="Minimum width"]');
    check(scrub && scrub.textContent === '0px', 'Minimum width scrubbing value is missing');
    check(!host.querySelector('#style---fray-button-min-width'), 'CSS field should be hidden until toggled');
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Custom CSS for Minimum width"]');
    check(toggle && toggle.getAttribute('aria-pressed') === 'false' && toggle.querySelector('[data-testid="CssOutlinedIcon"]'),
      'CSS toggle should start as an outline button');
    flushSync(() => toggle.click());
    let field = host.querySelector<HTMLInputElement>('#style---fray-button-min-width');
    check(toggle.getAttribute('aria-pressed') === 'true' && toggle.querySelector('[data-testid="CssIcon"]') &&
      !host.querySelector('button[aria-label="Minimum width"]') && field && field.value === '0px',
      'CSS toggle should fill and show only the CSS field');

    editText(field, '88px');
    check(styleHub.current().css.includes('--fray-button-min-width: 88px'), 'Control did not update raw CSS');
    check(raw.value.includes('/* retained */') && raw.value.includes('.example { color: red; }') &&
      raw.value.includes('/*# sourceMappingURL=example.css.map */'),
      'Control edit removed unrelated CSS');
    check(getComputedStyle(preview).minWidth === '88px', 'Control did not update the live preview');
    check(operations.length === 1 && operations[0].save, 'Control edit was not sent to Engine');

    editText(field, 'calc(10px + 5px)');
    flushSync(() => toggle.click());
    check(host.querySelector('button[aria-label="Minimum width"]')?.textContent === '88px' &&
      styleHub.current().css.includes('--fray-button-min-width: 88px'),
      'Leaving custom CSS did not restore the previous graphical value');
    flushSync(() => toggle.click());
    field = host.querySelector<HTMLInputElement>('#style---fray-button-min-width');
    check(field && field.value === 'calc(10px + 5px)', 'CSS field did not remember its CSS text');
    editText(field, '88px');
    const savedOperations = operations.length;

    const valid = raw.value;
    editText(raw, ':root { --fray-button-min-width:');
    check(styleHub.current().validationError, 'Invalid raw CSS was not reported');
    check(getComputedStyle(preview).minWidth === '88px', 'Invalid CSS replaced the last valid stylesheet');
    check(operations.length === savedOperations, 'Invalid CSS was sent for persistence');
    check(field.disabled, 'Graphical controls remained enabled for an invalid draft');
    const reconnect = styleHub.loadOperation();
    styleHub.receive({ ...reconnect, css: valid, error: '' });
    check(styleHub.current().css === ':root { --fray-button-min-width:', 'Reconnect discarded an invalid draft');
    check(styleHub.current().storageError.includes('unsaved draft'), 'Reconnect conflict was not reported');

    editText(raw, valid.replace('88px', '97px'));
    check(!styleHub.current().validationError, 'Corrected CSS remained invalid');
    check(String(field.value) === '97px', 'Raw CSS did not update the graphical control');
    check(getComputedStyle(preview).minWidth === '97px', 'Raw CSS did not update the preview');
    check(Number(operations.length) === savedOperations + 1, 'Valid raw CSS was not sent for persistence');

    styleHub.receive({ css: original.css, save: false, edit: original.edit, error: '' });
    check(styleHub.current().css.includes('97px'), 'A stale Engine result replaced a newer edit');
    styleHub.receive({ css: '', save: true, edit: operations[savedOperations].edit, error: 'Disk unavailable' });
    check(styleHub.current().storageError === 'Disk unavailable', 'A persistence error was not surfaced');
    check(styleHub.current().css.includes('97px'), 'A persistence error discarded the local edit');
    styleHub.receive({ ...styleHub.loadOperation(), css: original.css, error: '' });
    check(styleHub.current().css.includes('97px'), 'Reconnect discarded a failed save');
    check(styleHub.current().storageError.includes('unsaved draft'), 'Failed-save conflict was not reported');
    /** Reaches a setting's CSS field, clicking its CSS toggle first when a graphical control is showing. */
    const cssField = (id: string, title: string): HTMLInputElement | null => {
      if (!host.querySelector(`#${id}`)) flushSync(() => host.querySelector<HTMLButtonElement>(`[aria-label="Custom CSS for ${title}"]`)?.click());
      return host.querySelector<HTMLInputElement>(`#${id}`);
    };
    check(host.querySelector('[data-colorshot-field]') || host.querySelector('.fray-color-field'), 'Color settings should show the color picker field');
    const color = cssField('style---fray-button-color', 'Text and outlined color');
    check(color, 'Button text color control is missing');
    editText(color, 'rgb(0, 120, 0)');
    check(raw.value.includes('--fray-button-color: rgb(0, 120, 0)'), 'Color control did not update raw CSS');
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    check(getComputedStyle(preview).color === 'rgb(0, 120, 0)' &&
      getComputedStyle(older).color === 'rgb(0, 120, 0)' && getComputedStyle(scrollDown).color === 'rgb(0, 120, 0)',
      'Button color did not update the preview and both Console controls');
    const containedColor = cssField('style---fray-button-contained-background', 'Contained background');
    const containedPreview = host.querySelector<HTMLElement>('.style-editor-preview-row:nth-child(3) .fray-button');
    check(containedColor && containedPreview, 'Contained button controls or preview are missing');
    editText(containedColor, 'rgb(25, 45, 80)');
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    check(getComputedStyle(containedPreview).backgroundColor === 'rgb(25, 45, 80)' &&
      getComputedStyle(older).backgroundColor === 'rgb(0, 0, 0)',
      'Contained color control did not independently update the preview');
    // Selecting settings, then copying and pasting their values.
    const cellOf = (name: string) => host.querySelector<HTMLElement>(`[data-setting="${name}"]`)!;
    const press = (target: HTMLElement, init: PointerEventInit) => flushSync(() => { target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ...init })); });
    const controlsPanel = host.querySelector<HTMLElement>('.style-editor-controls')!;
    const keyDown = (key: string) => flushSync(() => { controlsPanel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, metaKey: true })); });
    let clip = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { clip = text; }, readText: async () => clip } });
    const titleOf = (name: string) => cellOf(name).closest('.style-editor-row')!.querySelector<HTMLElement>('.style-editor-row-title')!;
    // Parameter rows and group headers match the height of a Console entry (a 12px * 1.35 line, 8px padding and a 1px border), and groups sit 8px apart.
    const entryHeight = 12 * 1.35 + 18;
    const tall = Array.from(host.querySelectorAll('.style-editor-controls .style-editor-row, .fray-accordion-summary')).filter((item) => Math.abs(item.getBoundingClientRect().height - entryHeight) > 0.5);
    check(tall.length === 0, `Rows or group headers differ from the Console entry height: ${tall.map((item) => item.textContent + ' ' + item.getBoundingClientRect().height).join(', ')}`);
    const groups = Array.from(host.querySelectorAll('.fray-accordion')).map((item) => item.getBoundingClientRect());
    check(groups.every((box, index) => index === 0 || Math.abs(box.top - groups[index - 1].bottom - 8) < 0.5), 'Groups should be 8px apart');
    const colorTrigger = host.querySelector<HTMLElement>('.fray-color-field')!;
    check(colorTrigger.getBoundingClientRect().width < 140 && colorTrigger.closest('.style-editor-cell')!.getBoundingClientRect().width > colorTrigger.getBoundingClientRect().width, 'The color trigger should shrink to its content');
    check(Math.abs(colorTrigger.getBoundingClientRect().right - colorTrigger.closest('.style-editor-cell')!.getBoundingClientRect().right + 4) < 1.5, 'The color trigger should be right aligned');
    // Font family offers the installed fonts, keeps raw CSS editable, and writes a picked family as a CSS value.
    flushSync(() => systemFontsHub.receive(['Helvetica Neue', 'Inter', 'serif']));
    const fontInput = cellOf('--fray-button-font-family').querySelector<HTMLInputElement>('input[role="combobox"]');
    check(fontInput, 'Font family is not a combo box');
    fontInput.focus();
    flushSync(() => { fontInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })); });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const fontOptions = Array.from(document.querySelectorAll<HTMLElement>('.fray-autocomplete-listbox [role="option"]')).map((item) => item.textContent);
    check((fontInput.value as string) === 'system-ui', `Font box is not showing the app font by default: "${fontInput.value}"`);
    check(fontOptions.join('|') === 'system-ui|Helvetica Neue|Inter|serif', `Font family options were ${fontOptions.join('|')}`);
    flushSync(() => { Array.from(document.querySelectorAll<HTMLElement>('.fray-autocomplete-listbox [role="option"]'))[1].click(); });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    check(operations[operations.length - 1].css.includes('--fray-button-font-family: Helvetica Neue;'), 'Picked font was not written without needless quotes');
    editText(fontInput, 'hel');
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const narrowed = Array.from(document.querySelectorAll<HTMLElement>('.fray-autocomplete-listbox [role="option"]')).map((item) => item.textContent);
    check(narrowed.join('|') === 'Helvetica Neue', `Typing did not narrow the font list: ${narrowed.join('|')}`);
    const fontList = document.querySelector<HTMLElement>('.fray-autocomplete-listbox')!;
    const fontBox = fontInput.closest('.fray-autocomplete')!.getBoundingClientRect();
    check(getComputedStyle(fontList).listStyleType === 'none', 'Font list shows bullets');
    const firstOption = fontList.querySelector<HTMLElement>('[role="option"]')!.getBoundingClientRect();
    const listBox = fontList.getBoundingClientRect();
    check(firstOption.left - listBox.left <= 6 && listBox.right - firstOption.right <= 6, `Font options do not fill the list: ${firstOption.left - listBox.left} / ${listBox.right - firstOption.right}`);
    check(fontInput.closest('.fray-autocomplete')!.querySelector('.MuiAutocomplete-popupIndicator') !== null, 'Font field has no dropdown caret');
    check(getComputedStyle(fontList.closest('.MuiAutocomplete-paper')!).backgroundColor === 'rgb(38, 38, 38)', 'Font list is not dark grey');
    check(fontList.getBoundingClientRect().top >= fontBox.bottom - 1, 'Font list opened above the field');
    check(fontList.getBoundingClientRect().bottom <= window.innerHeight, 'Font list extends past the window');
    check(getComputedStyle(fontInput).fontFamily.startsWith('system-ui'), `Font field uses ${getComputedStyle(fontInput).fontFamily}`);
    const sentBefore = operations.length;
    editText(fontInput, 'Not An Installed Font');
    flushSync(() => { fontInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })); });
    flushSync(() => fontInput.blur());
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    check(operations.length === sentBefore && fontInput.value === 'Helvetica Neue', `An unlisted font was accepted: ${fontInput.value}`);
    const fontCell = cellOf('--fray-button-font-family').getBoundingClientRect();
    check(Math.abs(fontBox.width / fontCell.width - 1 / 3) < 0.08 && Math.abs(fontBox.right - fontCell.right) < 8, `Font field is ${fontBox.width} of ${fontCell.width}, right ${fontBox.right} vs ${fontCell.right}`);
    const fontSlot = cellOf('--fray-button-font-family').querySelector<HTMLElement>('.style-editor-css-toggle-slot')!;
    const widthBefore = fontBox.width;
    flushSync(() => { fontInput.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); fontInput.focus(); });
    flushSync(() => { cellOf('--fray-button-font-family').dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    check(Math.abs(fontInput.closest('.fray-autocomplete')!.getBoundingClientRect().width - widthBefore) < 0.5, 'Revealing the CSS toggle resized the font field');
    check(fontSlot.getBoundingClientRect().right <= fontInput.closest('.fray-autocomplete')!.getBoundingClientRect().left + 1, 'CSS toggle is not to the left of the font field');
    const fontToggle = cellOf('--fray-button-font-family').querySelector<HTMLElement>('.style-editor-css-toggle')!;
    flushSync(() => fontToggle.click());
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const rawFont = cellOf('--fray-button-font-family').querySelector<HTMLElement>('.style-editor-css-field')!;
    check(Math.abs(rawFont.getBoundingClientRect().width - widthBefore) < 1, `Raw font CSS field is ${rawFont.getBoundingClientRect().width}px, not ${widthBefore}px`);
    check(cellOf('--fray-button-font-family').querySelector('input[role="combobox"]') === null &&
      cellOf('--fray-button-font-family').querySelector('input.MuiInputBase-input, .style-editor-css-field input') !== null, 'CSS toggle did not show the raw text field for font family');
    const rawInput = cellOf('--fray-button-font-family').querySelector<HTMLInputElement>('.style-editor-css-field input')!;
    const rawSent = operations.length;
    editText(rawInput, 'Inter, Not An Installed Font');
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    check(operations.length === rawSent && rawInput.getAttribute('aria-invalid') === 'true', 'An uninstalled font in raw CSS was not flagged');
    editText(rawInput, 'Inter, "Helvetica Neue", sans-serif');
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    check(operations.length === rawSent + 1 && rawInput.getAttribute('aria-invalid') !== 'true', 'A valid font stack in raw CSS was rejected');
    // The CSS toggle beside the opacity bar slides out only while the number is hovered, not the bar.
    const opacityCell = cellOf('--fray-button-disabled-opacity');
    const opacitySlot = opacityCell.querySelector<HTMLElement>('.style-editor-css-toggle-slot')!;
    const hoverOver = (target: Element, from: Element) => flushSync(() => { target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: from })); });
    hoverOver(opacityCell.querySelector('.MuiSlider-root')!, host);
    check(opacitySlot.getAttribute('data-revealed') === 'false', 'Hovering the slider bar revealed the CSS toggle');
    hoverOver(opacityCell.querySelector('.fray-scrubbing-value')!, opacityCell.querySelector('.MuiSlider-root')!);
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    check(opacitySlot.getAttribute('data-revealed') === 'true', 'Hovering the number did not reveal the CSS toggle');
    press(cellOf('--fray-button-contained-background'), {});
    check(cellOf('--fray-button-contained-background').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'false', 'Pressing a setting itself should not select it');
    press(titleOf('--fray-button-contained-background'), {});
    press(previewArea, {});
    check(cellOf('--fray-button-contained-background').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true',
      'Clicking the preview changed parameter selection');
    press(cellOf('--fray-button-hover-color'), { metaKey: true });
    check(['--fray-button-contained-background', '--fray-button-hover-color'].every((name) => cellOf(name).closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true'),
      'Command-clicking another setting did not extend the selection');
    keyDown('Escape');
    check(host.querySelectorAll('.style-editor-controls .style-editor-row[data-selected="true"]').length === 0,
      'Escape did not clear all selected settings');
    check(getComputedStyle(cellOf('--fray-button-hover-color').closest<HTMLElement>('.style-editor-row')!).borderTopColor === 'rgba(0, 0, 0, 0)',
      'Escape did not immediately remove the selected outline');
    press(titleOf('--fray-button-contained-background'), {});
    press(cellOf('--fray-button-hover-color').querySelector<HTMLElement>('.fray-color-field')!, {});
    check(cellOf('--fray-button-hover-color').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true' &&
      cellOf('--fray-button-contained-background').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'false',
      'Clicking another setting did not replace the selection');
    const colorGroup = cellOf('--fray-button-hover-color').closest('.fray-accordion')!;
    flushSync(() => colorGroup.querySelector<HTMLElement>('.fray-accordion-summary')!.click());
    check(host.querySelectorAll('.style-editor-controls .style-editor-row[data-selected="true"]').length === 0,
      'Closing a group did not clear the selection');
    press(titleOf('--fray-button-min-width'), {});
    flushSync(() => colorGroup.querySelector<HTMLElement>('.fray-accordion-summary')!.click());
    check(host.querySelectorAll('.style-editor-controls .style-editor-row[data-selected="true"]').length === 0,
      'Opening a group did not clear the selection');
    press(titleOf('--fray-button-hover-color'), {});
    press(containedColor, {});
    check(cellOf('--fray-button-contained-background').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true',
      'Clicking another editable control did not select its row');
    flushSync(() => containedColor.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })));
    check(host.querySelectorAll('.style-editor-controls .style-editor-row[data-selected="true"]').length === 0,
      'Escape in an editable control did not clear selection');
    press(titleOf('--fray-button-contained-background'), {});
    press(titleOf('--fray-button-hover-color'), { metaKey: true });
    keyDown('c');
    check(clip.split('\n').length === 2, 'Copy did not write both selected values');
    clip = 'rgb(1, 2, 3)\n12px\n#abc';
    press(titleOf('--fray-button-text-hover-background'), {});
    keyDown('v');
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    check(styleHub.current().css.includes('--fray-button-text-hover-background: rgb(1, 2, 3)'), 'Paste onto one setting did not use the first value');
    press(titleOf('--fray-button-contained-background'), {});
    press(titleOf('--fray-button-hover-color'), { metaKey: true });
    keyDown('v');
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    // Values go by display position, so the colour lands on whichever selected setting comes first and the length is refused by the other.
    check(!/--fray-button-(contained-background|hover-color): 12px/.test(styleHub.current().css), 'Paste applied a value to a setting that cannot take it');
    check(getComputedStyle(cellOf('--fray-button-min-width').closest<HTMLElement>('.style-editor-row')!).borderTopColor === 'rgba(0, 0, 0, 0)',
      'Unselected parameter outline should be transparent without hover');
    flushSync(() => fontToggle.click());
    for (const width of [700, 561, 560, 480, 340, 300]) {
      host.style.width = `${width}px`;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const narrow = width <= 560;
      const previewItems = Array.from(previewArea.querySelectorAll<HTMLElement>('.style-editor-preview-row > *'));
      const sizeRow = cellOf('--fray-button-small-font-size').closest<HTMLElement>('.style-editor-row')!;
      const sizeItems = Array.from(sizeRow.children) as HTMLElement[];
      if (narrow) {
        check(previewItems.every((item, index) => index === 0 ||
          item.getBoundingClientRect().top >= previewItems[index - 1].getBoundingClientRect().bottom - 1),
          `Button previews do not stack at ${width}px`);
        check(Array.from(previewArea.querySelectorAll<HTMLElement>('.fray-button')).every((button) => {
          const box = button.getBoundingClientRect();
          const row = button.parentElement!.getBoundingClientRect();
          return Math.abs(box.left - row.left) < 1 && Math.abs(box.right - row.right) < 1;
        }), `Stacked preview buttons do not fill the width at ${width}px`);
        check(sizeItems.every((item, index) => index === 0 ||
          item.getBoundingClientRect().top >= sizeItems[index - 1].getBoundingClientRect().bottom - 1),
          `Parameter title and values do not stack at ${width}px`);
        check(getComputedStyle(sizeItems[0]).justifySelf === 'start', 'Parameter title is not left aligned');
        for (const [name, selector] of [
          ['--fray-button-font-weight', '.fray-scrubbing-value'],
          ['--fray-button-min-width', '.style-editor-css-field'],
          ['--fray-button-hover-color', '.fray-color-field'],
          ['--fray-button-font-family', '.fray-autocomplete'],
        ]) {
          const cell = cellOf(name);
          const title = titleOf(name).getBoundingClientRect();
          const control = cell.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
          check(title.right <= control.left + 1 &&
            Math.abs((title.top + title.bottom) / 2 - (control.top + control.bottom) / 2) < 1 &&
            Math.abs(cell.getBoundingClientRect().right - control.right - 4) < 2,
            `${name} should remain beside its title and right aligned at ${width}px`);
        }
        const opacityTitle = titleOf('--fray-button-disabled-opacity').getBoundingClientRect();
        const opacityBox = cellOf('--fray-button-disabled-opacity').getBoundingClientRect();
        check(opacityBox.top >= opacityTitle.bottom - 1, 'The full slider should remain below its title');
        const labels = Array.from(sizeRow.querySelectorAll<HTMLElement>('.style-editor-cell-label'));
        check(labels.map((label) => label.textContent).join('|') === 'small|medium|large' &&
          labels.every((label) => getComputedStyle(label).display !== 'none'),
          'Stacked size settings must remain identifiable');
        const header = previewArea.parentElement!;
        const front = previewArea.closest<HTMLElement>('.style-editor-front')!;
        const lastPreview = previewItems[previewItems.length - 1];
        check(getComputedStyle(header).overflowY === 'visible' &&
          lastPreview.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom + 1,
          'The preview header does not grow to fit its buttons');
        check(front.scrollHeight > front.clientHeight && editor.scrollHeight <= editor.clientHeight + 1,
          'A short narrow editor should scroll as a whole');
        front.scrollTop += Math.max(0, lastPreview.getBoundingClientRect().bottom - front.getBoundingClientRect().bottom + 1);
        check(front.scrollTop > 0 && lastPreview.getBoundingClientRect().bottom <= front.getBoundingClientRect().bottom + 1,
          'The last stacked preview cannot be reached');
        front.scrollTop = front.scrollHeight;
        const lastSetting = editor.querySelectorAll<HTMLElement>('.style-editor-row[data-selected]')!;
        const lastBox = lastSetting[lastSetting.length - 1].getBoundingClientRect();
        check(lastBox.bottom <= front.getBoundingClientRect().bottom + 1 && lastBox.bottom > front.getBoundingClientRect().top,
          'Settings below the expanded preview cannot be reached');
        front.scrollTop = 0;
      } else {
        check(Math.abs(previewItems[0].getBoundingClientRect().top - previewItems[1].getBoundingClientRect().top) <
          Math.max(previewItems[0].getBoundingClientRect().height, previewItems[1].getBoundingClientRect().height),
          `Button previews unexpectedly stack at ${width}px`);
        const previewRow = previewItems[0].parentElement!.getBoundingClientRect();
        check(Math.abs(previewItems[0].getBoundingClientRect().left - previewRow.left) < 1 &&
          Math.abs(previewItems[3].getBoundingClientRect().right - previewRow.right) < 1,
          `Preview columns do not fill the row at ${width}px`);
        check(sizeItems[1].getBoundingClientRect().left > sizeItems[0].getBoundingClientRect().left &&
          getComputedStyle(sizeRow.querySelector<HTMLElement>('.style-editor-cell-label')!).display === 'none',
          `Wide parameter columns were not preserved at ${width}px`);
      }
      for (const [name, selector] of [
        ['--fray-button-disabled-opacity', '.fray-slider-with-value'],
        ['--fray-button-font-family', '.fray-autocomplete'],
        ['--fray-button-min-width', '.style-editor-css-field'],
        ['--fray-button-hover-color', '.fray-color-field'],
      ]) {
        const cell = cellOf(name);
        const control = cell.querySelector<HTMLElement>(selector);
        check(control, `${name} control is missing`);
        const box = control.getBoundingClientRect();
        const bounds = cell.getBoundingClientRect();
        check(getComputedStyle(cell).overflowX === 'hidden' && box.width > 0 &&
          box.right <= bounds.right + 1 && box.left >= bounds.left - 1,
          `${name} control extends outside its value column at ${width}px: ${box.left}, ${box.right} vs ${bounds.left}, ${bounds.right}`);
        if (narrow && name !== '--fray-button-disabled-opacity') {
          check(Math.abs(bounds.right - box.right - 4) < 2,
            `${name} is not right aligned at ${width}px`);
        }
      }
    }
    press(titleOf('--fray-button-small-font-size'), {});
    keyDown('c');
    check(clip.split('\n').length === 3, 'Stacked multi-size row did not copy all its values');
    const narrowField = cellOf('--fray-button-min-width').querySelector<HTMLInputElement>('input')!;
    const previousValue = narrowField.value;
    editText(narrowField, '101px');
    check(styleHub.current().css.includes('--fray-button-min-width: 101px') &&
      getComputedStyle(preview).minWidth === '101px', 'A stacked setting did not update its preview');
    editText(narrowField, previousValue);
    host.style.width = '700px';
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    check(cellOf('--fray-button-small-font-size').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true',
      'Resizing discarded the selected settings');
    keyDown('Escape');
    host.style.width = '';
    let requested = false;
    const requestOlder = logHub.requestOlder;
    logHub.requestOlder = () => { requested = true; };
    try {
      flushSync(() => older.click());
      check(requested && older.getAttribute('data-hidden') === 'true',
        'Load previous did not request history and hide while loading');
    } finally {
      logHub.requestOlder = requestOlder;
    }
    flushSync(() => {
      for (let index = 0; index < 80; index++) logHub.add({
        uid: index.toString(16).padStart(32, '0'), arrivedUs: BigInt(index + 1), process: 1,
        level: 'INF', thread: 0, project: '', text: `Scroll test ${index}`,
      });
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 600));
    const list = document.querySelector<HTMLElement>('.console-entries');
    check(list && list.scrollHeight > list.clientHeight * 2, 'Console did not overflow for scroll test');
    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    await new Promise<void>((resolve) => setTimeout(resolve, 350));
    check(scrollDown.getAttribute('data-visible') === 'true' && getComputedStyle(scrollDown).pointerEvents === 'auto',
      'Scroll down did not become interactive when away from the bottom');
    scrollDown.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    check(list.scrollTop > 0 && scrollDown.getAttribute('data-visible') === 'false',
      'Scroll down did not return toward the bottom and hide');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    styleHub.setSender(null);
  }
}
