import React, { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { gsap } from 'gsap';
import ProjectPreferencesPanel from '../renderer/project_preferences_panel';
import { projectPreferencesHub, type ProjectPreferenceChange } from '../renderer/project_preferences_hub';
import { NotificationProvider } from '../renderer/notifications';
import { NativeButton } from '../renderer/native_button';
import { NativeIconButton } from '../renderer/native_icon_button';
import { NativeCheckbox } from '../renderer/native_checkbox';
import { NativeLabeledTextField } from '../renderer/native_text_field';
import { NativeText } from '../renderer/native_text';
import { NativeDropdown } from '../renderer/native_dropdown';
import { NativeAutocomplete } from '../renderer/native_autocomplete';
import { NativeAccordion } from '../renderer/native_accordion';
import { NativeSegmentedControl } from '../renderer/native_segmented_control';
import { buttonVariantHub, textVariantHub, type ComponentVariantOperation } from '../renderer/component_variant_hub';
import { builtInButtonVariants, buttonVariantCss, parseButtonVariants } from '../renderer/component_variants';
import {
  FraySlider,
} from '../renderer/basic_components';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

let keyboardProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let presetStateProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; style: HTMLStyleElement } | undefined;
/**
 * Mounts native and copied presets for Chromium state comparisons.
 * The samples must be live buttons so real browser pseudo-classes resolve their styles.
 * This creates a state comparison rack; see {@link testNativeButtonPresetDefaults}.
 */
export function mountNativePresetStateProbe(): void {
  const host = document.createElement('div');
  host.id = 'native-preset-state-probe';
  document.body.appendChild(host);
  const style = document.createElement('style');
  style.textContent = `${buttonVariantCss(builtInButtonVariants.map((variant) => ({
    ...variant, id: `custom-copy-${variant.id}`,
  })))}\n#native-preset-state-probe button { transition: none !important; }`;
  document.head.append(style);
  const root = createRoot(host);
  presetStateProbe = { host, root, style };
  flushSync(() => root.render(<>
    {(['outlined', 'text', 'contained'] as const).flatMap((appearance) =>
      (['small', 'medium', 'large'] as const).map((size) => {
        const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
        return <div key={id} data-preset={id}>
          <NativeButton variant={id}>Button</NativeButton>
          <button type="button" className="fray-native-button" data-fray-custom=""
            data-fray-variant={`custom-copy-${id}`}><NativeText>Button</NativeText></button>
        </div>;
      }))}
  </>));
}

/**
 * Removes the state comparison rack and its temporary copied-preset stylesheet.
 * Test-only rules must not leak into later probes.
 * This clears the rack; see {@link mountNativePresetStateProbe}.
 */
export function unmountNativePresetStateProbe(): void {
  if (!presetStateProbe) throw new Error('Native preset state probe is not mounted.');
  flushSync(() => presetStateProbe!.root.unmount());
  presetStateProbe.host.remove();
  presetStateProbe.style.remove();
  presetStateProbe = undefined;
}

/**
 * Mounts a native button for Electron's real keyboard input test.
 * The host records activations so the outer test can verify browser behavior.
 */
export function mountNativeButtonKeyboardProbe(): void {
  const host = document.createElement('div');
  host.id = 'native-button-keyboard-probe';
  host.dataset.activations = '0';
  document.body.appendChild(host);
  const root = createRoot(host);
  keyboardProbe = { host, root };
  flushSync(() => root.render(<NativeButton onClick={() => {
    host.dataset.activations = String(Number(host.dataset.activations) + 1);
  }}>Keyboard button</NativeButton>));
}

/** Removes the keyboard probe and its React root after the input test. */
export function unmountNativeButtonKeyboardProbe(): void {
  const probe = keyboardProbe;
  if (!probe) throw new Error('Native button keyboard probe is not mounted.');
  flushSync(() => probe.root.unmount());
  probe.host.remove();
  keyboardProbe = undefined;
}

/**
 * Exercises custom variant creation, independent editing, validation, and reload in the renderer.
 * The Engine sender is captured so persistence operations can be checked without waiting for IPC.
 */
export function testNativeButtonVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  buttonVariantHub.setSender((operation) => operations.push(operation));
  const load = buttonVariantHub.loadOperation();
  buttonVariantHub.receive({ ...load, epoch: 1, error: '' });
  check(buttonVariantHub.current().ready, 'Native button variants did not load');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    let id = '';
    flushSync(() => { id = buttonVariantHub.copy('fray-button-medium', 'My button'); });
    const copy = buttonVariantHub.current().variants.find((variant) => variant.id === id);
    check(copy && operations.length === 1 && operations[0].save, 'Variant copy was not registered and sent');
    flushSync(() => root.render(<>
      <NativeButton variant="fray-button-medium" style={{ transition: 'none' }}>Built-in</NativeButton>
      <NativeButton variant={id} style={{ transition: 'none' }}>Custom</NativeButton>
    </>));
    const [builtIn, custom] = Array.from(host.querySelectorAll('button'));
    for (const property of ['font-size', 'padding', 'border', 'background-color', 'color']) {
      check(getComputedStyle(builtIn).getPropertyValue(property) === getComputedStyle(custom).getPropertyValue(property),
        `Copied variant differs from its source: ${property}`);
    }
    flushSync(() => buttonVariantHub.update(id, 'My button', {
      ...copy.styles, default: `${copy.styles.default}; color: rgb(1, 2, 3)`,
    }));
    check(getComputedStyle(custom).color === 'rgb(1, 2, 3)' &&
      getComputedStyle(builtIn).color !== 'rgb(1, 2, 3)', 'Editing a copy changed its built-in source');
    check(Number(operations.length) === 2, 'Variant edit was not sent independently');
    let secondId = '';
    flushSync(() => { secondId = buttonVariantHub.copy(id, 'Another button'); });
    const second = buttonVariantHub.current().variants.find((variant) => variant.id === secondId);
    check(second?.styles.default.includes('rgb(1, 2, 3)'), 'Copy of custom variant missed the current styles');
    flushSync(() => buttonVariantHub.update(id, 'My button', {
      ...copy.styles, default: `${copy.styles.default}; color: rgb(4, 5, 6)`,
      enabled: 'color: rgb(7, 8, 9)', focused: 'color: rgb(10, 11, 12)',
    }));
    check(buttonVariantHub.current().variants.find((variant) => variant.id === secondId)?.styles.default.includes('rgb(1, 2, 3)'),
      'Copy inherited a later edit to its source');
    custom.focus();
    check(getComputedStyle(custom).color === 'rgb(10, 11, 12)',
      `Overlapping enabled and focused states did not follow CSS cascade: ${getComputedStyle(custom).color}, focused=${custom.matches(':focus')}, hovered=${custom.matches(':hover')}, active=${document.activeElement?.outerHTML}, connected=${custom.isConnected}, disabled=${custom.disabled}`);
    custom.blur();
    buttonVariantHub.receive({ ...operations[0], error: '' });
    check(buttonVariantHub.current().variants.find((variant) => variant.id === id)?.styles.default.includes('rgb(4, 5, 6)'),
      'An older save result replaced a newer variant edit');
    const saved = operations[3];
    buttonVariantHub.receive({ ...saved, error: '' });
    buttonVariantHub.receive({ ...saved, save: false, error: '' });
    check(buttonVariantHub.current().variants.some((variant) => variant.id === id), 'Saved variant did not reload');
    for (const invalid of [
      '{"version":1,"variants":[{}]}',
      JSON.stringify({ version: 1, variants: [{ ...copy, styles: { ...copy.styles, hover: '} body { color: red' } }] }),
      JSON.stringify({ version: 1, variants: [copy, copy] }),
    ]) {
      let rejected = false;
      try { parseButtonVariants(invalid); } catch { rejected = true; }
      check(rejected, 'Invalid or unscoped variant data was accepted');
    }
    let rejectedBuiltIn = false;
    try { buttonVariantHub.update('fray-button-medium', 'Changed', copy.styles); } catch { rejectedBuiltIn = true; }
    check(rejectedBuiltIn, 'Custom variant updates must not rename built-ins');
    let rejectedRemoval = false;
    try { buttonVariantHub.remove('fray-button-medium'); } catch { rejectedRemoval = true; }
    check(rejectedRemoval && buttonVariantHub.current().variants.some((variant) => variant.id === 'fray-button-medium'),
      'Built-in variant was removable');
    let rejectedNewPresetName = false;
    try { buttonVariantHub.copy(id, 'Fray Button Text Small'); } catch { rejectedNewPresetName = true; }
    check(rejectedNewPresetName, 'New custom variants must not duplicate new built-in names');
    let rejectedInvalid = false;
    try { buttonVariantHub.update(id, 'My button', { ...copy.styles, default: 'color: definitely-not-a-color' }); }
    catch { rejectedInvalid = true; }
    check(rejectedInvalid && buttonVariantHub.current().variants.find((variant) => variant.id === id)?.styles.default.includes('rgb(4, 5, 6)'),
      'Invalid variant edit replaced the last valid styles');
    const originalBuiltInColor = getComputedStyle(builtIn).color;
    builtIn.disabled = true;
    const disabledCursor = getComputedStyle(builtIn).cursor;
    builtIn.disabled = false;
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'default', 'color: rgb(20, 30, 40); cursor: crosshair'));
    check(getComputedStyle(builtIn).color === 'rgb(20, 30, 40)' && getComputedStyle(custom).color !== 'rgb(20, 30, 40)',
      'Built-in override did not apply independently to the real button');
    builtIn.disabled = true;
    check(getComputedStyle(builtIn).cursor === disabledCursor, 'A default override must not override packaged disabled styling');
    builtIn.disabled = false;
    const overrideSave = operations[operations.length - 1];
    const savedOverride = JSON.parse(overrideSave.contents).builtins.find((item: { id: string }) => item.id === 'fray-button-medium');
    check(savedOverride?.styles.default === 'color: rgb(20, 30, 40); cursor: crosshair' && savedOverride.styles.hover === '',
      'Built-in overrides must not freeze untouched packaged defaults');
    let rejectedOverride = false;
    try { buttonVariantHub.updateBuiltInState('fray-button-medium', 'hover', '} body { color: red'); }
    catch { rejectedOverride = true; }
    check(rejectedOverride && getComputedStyle(builtIn).color === 'rgb(20, 30, 40)',
      'Invalid built-in overrides must not replace the last valid styles');
    buttonVariantHub.receive({ ...overrideSave, error: '' });
    buttonVariantHub.receive({ ...overrideSave, save: false, error: '' });
    check(buttonVariantHub.current().builtInOverrides.find((item) => item.id === 'fray-button-medium')?.styles.default.includes('20, 30, 40'),
      'Built-in override did not survive a registry reload');
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    check(getComputedStyle(builtIn).color === originalBuiltInColor, 'Built-in reset did not restore packaged styling');
    buttonVariantHub.receive({ ...operations[operations.length - 1], error: '' });
    builtIn.setAttribute('aria-pressed', 'true');
    check(getComputedStyle(builtIn).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(builtIn).color === 'rgb(0, 0, 0)', 'Selected buttons must use the filled pressed appearance');
    flushSync(() => buttonVariantHub.updateBuiltInState('fray-button-medium', 'pressed', 'background-color: rgb(21, 22, 23)'));
    check(getComputedStyle(builtIn).backgroundColor === 'rgb(21, 22, 23)',
      'Pressed state edits must apply to persistently selected buttons');
    builtIn.disabled = true;
    check(getComputedStyle(builtIn).backgroundColor !== 'rgb(21, 22, 23)',
      'A disabled selected button must not receive the enabled pressed appearance');
    builtIn.disabled = false;
    builtIn.removeAttribute('aria-pressed');
    flushSync(() => buttonVariantHub.resetBuiltIn('fray-button-medium'));
    buttonVariantHub.receive({ ...operations[operations.length - 1], error: '' });
    let missingReported = false;
    const originalError = console.error;
    try {
      console.error = (...args) => { if (args.some((arg) => String(arg).includes('Unknown button variant: missing'))) missingReported = true; };
      flushSync(() => root.render(<NativeButton variant="missing">Missing</NativeButton>));
      check(host.querySelector('button')?.dataset.frayVariant === 'fray-button-medium' && missingReported,
        'Missing variant did not report an error and use the default');
    } finally {
      console.error = originalError;
    }
    const restoredVariant = { ...copy, id: 'custom-history-variant', name: 'History Variant' };
    const reload = buttonVariantHub.loadOperation();
    buttonVariantHub.receive({ ...reload, epoch: 1, contents: JSON.stringify({ version: 1, variants: [restoredVariant] }), error: '' });
    const loadedVariant = buttonVariantHub.current().variants.find((variant) => variant.id === restoredVariant.id);
    check(loadedVariant && buttonVariantHub.current().ready, 'Saved variant did not load');
    flushSync(() => buttonVariantHub.update(restoredVariant.id, restoredVariant.name, { ...restoredVariant.styles, hover: 'color: red' }));
    check(buttonVariantHub.current().variants.find((variant) => variant.id === restoredVariant.id)?.styles.hover === 'color: red',
      'Saved variant could not be edited');
    buttonVariantHub.receive({ ...operations[operations.length - 1], error: '' });
    const savedRegistry = operations[operations.length - 1].contents;
    const captured = buttonVariantHub.historyState();
    check(buttonVariantHub.restoreHistory(load.contents, captured.epoch, captured.edit),
      'Current style history result was not applied');
    check(!buttonVariantHub.current().variants.some((variant) => variant.id === restoredVariant.id),
      'Style history did not restore the earlier registry');
    check(!buttonVariantHub.restoreHistory(savedRegistry, captured.epoch, captured.edit),
      'A stale style history result replaced a newer restoration');
    const current = buttonVariantHub.historyState();
    check(buttonVariantHub.restoreHistory(savedRegistry, current.epoch, current.edit),
      'Could not restore the saved registry after the history probe');
    const beforeDraft = buttonVariantHub.historyState();
    flushSync(() => buttonVariantHub.update(restoredVariant.id, restoredVariant.name, { ...restoredVariant.styles, hover: 'color: blue' }));
    check(!buttonVariantHub.restoreHistory(load.contents, beforeDraft.epoch, beforeDraft.edit),
      'A late style history result replaced a newer draft');
    buttonVariantHub.receive({ ...operations[operations.length - 1], error: '' });
    const beforeSwitch = buttonVariantHub.historyState();
    buttonVariantHub.selectDatabase(2);
    check(!buttonVariantHub.restoreHistory(load.contents, beforeSwitch.epoch, beforeSwitch.edit),
      'A style result from the previous database was applied');
    buttonVariantHub.selectDatabase(0);
    const latest = buttonVariantHub.loadOperation();
    buttonVariantHub.receive({ ...latest, epoch: 1, contents: operations[operations.length - 2].contents, error: '' });
  } finally {
    buttonVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Verifies native Text defaults, custom copies, reset, and shared registry persistence.
 * The samples must keep their own styles when either component catalog changes.
 * This compares two live cards and reloads their shared cabinet; see {@link NativeText}.
 */
export function testNativeTextVariants(): void {
  const operations: ComponentVariantOperation[] = [];
  textVariantHub.setSender((operation) => operations.push(operation));
  const load = textVariantHub.loadOperation();
  textVariantHub.receive({ ...load, epoch: 1, contents: '{"version":1,"variants":[]}', error: '' });
  check(textVariantHub.current().ready, 'Text variants did not load from an existing button registry');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<>
      <NativeText>Default text</NativeText>
      <NativeText as="div" variant="fray-text-panel-title">Panel title</NativeText>
      <NativeButton>Shared button text</NativeButton>
      <NativeButton><span data-probe-icon="">+</span><NativeText>Explicit text</NativeText></NativeButton>
      <NativeDropdown label="Shared dropdown text" value="short" onChange={() => {}}
        options={[{ value: 'short', label: 'Short' }, { value: 'long', label: 'A much longer option' }]} />
    </>));
    const [normal, title] = Array.from(host.children);
    const normalStyle = getComputedStyle(normal);
    const titleStyle = getComputedStyle(title);
    const button = host.querySelector<HTMLButtonElement>('button.fray-native-button');
    const buttonText = button?.querySelector<HTMLElement>('.fray-native-text');
    const explicitButton = host.querySelector<HTMLElement>('[data-probe-icon]')?.parentElement;
    const dropdown = host.querySelector<HTMLButtonElement>('[aria-label="Shared dropdown text"]');
    const dropdownText = dropdown?.querySelector<HTMLElement>('.fray-native-dropdown-value');
    check(button && buttonText && dropdown && dropdownText && explicitButton &&
      explicitButton.children.length === 2 && explicitButton.querySelectorAll('.fray-native-text').length === 1,
    'Buttons and dropdowns must use Native Text without wrapping icons or nesting explicit Text');
    check(normal.tagName === 'SPAN' && normalStyle.fontSize === '12px' && normalStyle.lineHeight === '16px' &&
      normalStyle.fontWeight === '400' && normalStyle.color === 'rgb(238, 238, 238)',
    'Default Text typography does not match the requested Console style');
    check(title.tagName === 'DIV' && titleStyle.fontSize === '12px' && titleStyle.lineHeight === '18px' &&
      titleStyle.fontWeight === '500' && titleStyle.color === 'rgba(255, 255, 255, 0.5)',
    'Panel Titles typography does not match the requested style');
    const applicationTitle = document.querySelector<HTMLElement>('.panel-title');
    check(applicationTitle?.dataset.frayVariant === 'fray-text-panel-title' && getComputedStyle(applicationTitle).fontSize === '12px',
      'Application panel titles do not use the Panel Titles variant');
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-panel-title', 'default', 'font-size: 14px'));
    check(getComputedStyle(applicationTitle).fontSize === '14px', 'Panel Titles edits did not reach application panels');
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-panel-title'));
    check(getComputedStyle(applicationTitle).fontSize === '12px', 'Panel Titles reset did not reach application panels');
    let buttonId = '';
    let textId = '';
    flushSync(() => { buttonId = buttonVariantHub.copy('fray-button-medium', 'Shared button'); });
    flushSync(() => { textId = textVariantHub.copy('fray-text-default', 'Shared text'); });
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default', 'font-size: 15px'));
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'enabled', 'color: rgb(10, 20, 30)'));
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'disabled', 'color: rgb(40, 50, 60)'));
    check(getComputedStyle(normal).fontSize === '15px' &&
      textVariantHub.current().variants.find((variant) => variant.id === textId)?.styles.default.includes('12px'),
    'Editing built-in Text must apply live without changing independent copies');
    check(getComputedStyle(buttonText).fontSize === '15px' &&
      getComputedStyle(dropdownText).fontSize === '15px' &&
      getComputedStyle(buttonText).color === getComputedStyle(button).color,
    'Native Text edits must reach button and dropdown labels while preserving button colors');
    flushSync(() => dropdown.click());
    const menu = document.getElementById(dropdown.getAttribute('aria-controls') ?? '');
    const animation = gsap.globalTimeline.getChildren(false, false, true).find((item) => item.data === menu);
    const optionText = menu?.querySelector<HTMLElement>('[data-value="long"] > .fray-native-text');
    check(animation && optionText, 'Dropdown options must render Native Text');
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default',
      'font-size: 17px; font-weight: 700; font-family: monospace'));
    animation.pause().progress(1);
    for (const text of [buttonText, dropdownText, optionText]) {
      const style = getComputedStyle(text);
      check(style.fontSize === '17px' && style.fontWeight === '700' && style.fontFamily === 'monospace',
        'Live Native Text typography must reach both closed controls and open dropdown options');
    }
    const dropdownStyle = getComputedStyle(dropdown);
    const indicator = dropdown.querySelector<HTMLElement>('.fray-native-menu-indicator');
    check(indicator, 'Shared dropdown indicator is missing');
    const indicatorStyle = getComputedStyle(indicator);
    const dropdownContent = dropdown.querySelector<HTMLElement>('.fray-native-dropdown-content');
    check(dropdownContent, 'Shared dropdown text content is missing');
    const expectedWidth = optionText.getBoundingClientRect().width + 7 +
      parseFloat(indicatorStyle.marginLeft) + parseFloat(indicatorStyle.marginRight) +
      parseFloat(getComputedStyle(dropdownContent).marginRight) +
      parseFloat(dropdownStyle.columnGap) + parseFloat(dropdownStyle.paddingLeft) +
      parseFloat(dropdownStyle.paddingRight) + parseFloat(dropdownStyle.borderLeftWidth) +
      parseFloat(dropdownStyle.borderRightWidth);
    check(Math.abs(dropdown.getBoundingClientRect().width - expectedWidth) < 2,
      `Open dropdown must measure its Native Text font: ${dropdown.getBoundingClientRect().width}, ${expectedWidth}`);
    flushSync(() => dropdown.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    flushSync(() => { animation.time(0); });
    flushSync(() => textVariantHub.updateBuiltInState('fray-text-default', 'default', 'font-size: 15px'));
    const textContext = document.createElement('canvas').getContext('2d');
    check(textContext, 'Dropdown text measurement is unavailable');
    textContext.font = getComputedStyle(dropdownText).font;
    const ink = textContext.measureText(dropdownText.textContent ?? '');
    const rightInset = dropdown.getBoundingClientRect().right - parseFloat(dropdownStyle.borderRightWidth) -
      (dropdownText.getBoundingClientRect().left + ink.actualBoundingBoxRight);
    check(Math.abs(rightInset - parseFloat(dropdownStyle.paddingRight)) < 0.3,
      `Live Text font edits must preserve the dropdown's visible right inset: ${rightInset}`);
    check(getComputedStyle(normal).color === 'rgb(10, 20, 30)', 'Enabled Text state did not apply');
    normal.setAttribute('aria-disabled', 'true');
    check(getComputedStyle(normal).color === 'rgb(40, 50, 60)', 'Disabled Text state did not apply');
    normal.removeAttribute('aria-disabled');
    const saved = operations[operations.length - 1];
    check(saved.contents.includes(buttonId) && saved.contents.includes(textId), 'Shared save lost another component catalog');
    textVariantHub.receive({ ...saved, error: '' });
    textVariantHub.receive({ ...saved, save: false, error: '' });
    check(buttonVariantHub.current().variants.some((variant) => variant.id === buttonId) &&
      textVariantHub.current().variants.some((variant) => variant.id === textId) && getComputedStyle(normal).fontSize === '15px',
    'Shared component variants did not survive reload');
    flushSync(() => textVariantHub.resetBuiltIn('fray-text-default'));
    check(getComputedStyle(normal).fontSize === '12px', 'Resetting Text did not restore its packaged default');
    flushSync(() => root.render(<NativeText variant={textId}>In use</NativeText>));
    let missingReported = false;
    const previousError = console.error;
    try {
      console.error = (...args) => { if (args.some((arg) => String(arg).includes(`Unknown text variant: ${textId}`))) missingReported = true; };
      flushSync(() => textVariantHub.remove(textId));
      check(host.firstElementChild?.getAttribute('data-fray-variant') === 'fray-text-default' && missingReported,
        'A removed Text variant must report the missing reference and use the default');
    } finally {
      console.error = previousError;
    }
    flushSync(() => buttonVariantHub.remove(buttonId));
    const finalSave = operations[operations.length - 1];
    textVariantHub.receive({ ...finalSave, error: '' });
    const invalid = JSON.parse(finalSave.contents);
    invalid.text.variants = [{}];
    const reload = textVariantHub.loadOperation();
    textVariantHub.receive({ ...reload, epoch: 1, contents: JSON.stringify(invalid), error: '' });
    check(!textVariantHub.current().ready && textVariantHub.current().error.includes('Invalid saved component variants'),
      'Invalid saved Text data must be reported rather than silently discarded');
    textVariantHub.receive({ ...reload, epoch: 1, contents: finalSave.contents, error: '' });
    check(textVariantHub.current().ready, 'Valid shared registry did not recover after an invalid load');
  } finally {
    textVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Compares packaged native presets with independently copied presets.
 * Copied presets must match the packaged styles across sizes and appearances.
 * The paired samples act as a visual measuring stick; see {@link builtInButtonVariants}.
 */
export function testNativeButtonPresetDefaults(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const style = document.createElement('style');
  const copies = builtInButtonVariants.map((variant) => ({ ...variant, id: `custom-copy-${variant.id}` }));
  style.textContent = buttonVariantCss(copies);
  document.head.append(style);
  try {
    check(builtInButtonVariants.length === 9, 'Nine built-in presets are required');
    flushSync(() => root.render(<>
      {(['outlined', 'text', 'contained'] as const).flatMap((appearance) =>
        (['small', 'medium', 'large'] as const).flatMap((size) =>
          [false, true].map((disabled) => {
            const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
            return <div key={`${id}-${disabled}`} data-preset={`${id}-${disabled}`}>
              <NativeButton variant={id} disabled={disabled}>Button</NativeButton>
              <button type="button" className="fray-native-button" data-fray-custom=""
                data-fray-variant={`custom-copy-${id}`} disabled={disabled}><NativeText>Button</NativeText></button>
            </div>;
          })))}
    </>));
    const properties = [
      'display', 'box-sizing', 'position', 'min-width', 'padding', 'border', 'border-radius',
      'background-color', 'color', 'font-family', 'font-size', 'font-weight', 'line-height',
      'letter-spacing', 'text-transform', 'text-decoration-line', 'outline-width', 'box-shadow',
      'opacity', 'cursor', 'pointer-events', 'user-select', 'vertical-align', 'appearance',
      'width', 'height', 'max-width', 'max-height', 'aspect-ratio', 'inline-size', 'block-size',
      'margin', 'margin-inline', 'margin-block', 'padding-inline', 'padding-block',
      'background-image', 'background-position', 'background-size', 'background-repeat',
      'background-attachment', 'background-origin', 'background-clip', 'background-blend-mode',
      'outline-color', 'outline-style', 'outline-offset', 'font-style', 'font-stretch',
      'font-size-adjust', 'font-feature-settings', 'font-kerning', 'font-variant',
      'word-spacing', 'text-align', 'text-decoration-style', 'text-indent', 'text-overflow',
      'white-space', 'word-break', 'overflow-wrap', 'text-shadow', 'filter', 'backdrop-filter',
      'mix-blend-mode', 'isolation', 'top', 'left', 'z-index', 'float', 'clear',
      'align-content', 'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self',
      'row-gap', 'column-gap', 'transform', 'transform-origin', 'transform-style', 'perspective',
      'backface-visibility', 'clip-path', 'mask-image', 'object-fit', 'object-position',
      'touch-action', 'caret-color', 'accent-color', 'overflow-x', 'overflow-y', 'resize',
      'scroll-behavior', 'visibility', 'writing-mode', 'direction', 'unicode-bidi', 'contain',
      'content-visibility', 'will-change', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'order',
    ];
    for (const pair of host.querySelectorAll<HTMLElement>('[data-preset]')) {
      const [native, copy] = Array.from(pair.children);
      if (/^fray-button-(small|medium|large)-false$/.test(pair.dataset.preset ?? '')) {
        check(getComputedStyle(native).backgroundColor === 'rgba(0, 0, 0, 0)',
          `${pair.dataset.preset} must have a fully transparent default background`);
        check(getComputedStyle(native).backdropFilter === 'none',
          `${pair.dataset.preset} must not blur its backdrop by default`);
      }
      for (const property of properties) {
        const expected = getComputedStyle(native).getPropertyValue(property);
        for (const [label, element] of [['built-in', native], ['copy', copy]] as const) {
          const value = getComputedStyle(element).getPropertyValue(property);
          check(value === expected, `${pair.dataset.preset} ${label} ${property}: expected ${expected}, got ${value}`);
        }
      }
    }
    const collision = { ...copies[0], id: 'custom-collision', name: 'Fray Button Text Small' };
    let collisionRejected = false;
    try { parseButtonVariants(JSON.stringify({ version: 1, variants: [collision] })); }
    catch { collisionRejected = true; }
    check(collisionRejected, 'Custom variant names must not collide with any built-in variant');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
  }
}

/**
 * Exercises multi-option selection, keyboard navigation, disabled states, and constrained layout.
 * The controlled sample acts like a row of preset keys; see {@link NativeSegmentedControl}.
 * @returns No value.
 */
function testSegmentedControl(): void {
  const host = document.createElement('div');
  host.style.width = '200px';
  document.body.appendChild(host);
  const root = createRoot(host);
  let changes = 0;
  /** Renders a controlled four-choice fixture. @param props.disabled Disables the entire group. @returns Test control. */
  function Probe({ disabled = false }: { disabled?: boolean }): React.JSX.Element {
    const [value, setValue] = React.useState('design');
    return <NativeSegmentedControl label="Workspace mode" value={value} disabled={disabled} widthMode="fill"
      options={[{ value: 'design', label: 'Design' }, { value: 'unavailable', label: 'Unavailable', disabled: true },
        { value: 'code', label: 'Code' }, { value: 'docs', label: 'Documentation with a long label' }]}
      onChange={(next) => { changes++; setValue(next); }} />;
  }
  try {
    flushSync(() => root.render(<Probe />));
    const group = host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    check(buttons.length === 4 && buttons[0].getAttribute('aria-checked') === 'true' &&
      buttons[0].tabIndex === 0 && buttons.slice(1).every((button) => button.tabIndex === -1),
    'Segmented controls must support more than two options with one tab stop');
    flushSync(() => buttons[2].click());
    check(buttons[2].getAttribute('aria-checked') === 'true' && buttons[0].getAttribute('aria-checked') === 'false',
      'Clicking a segment must change the controlled selection');
    for (const [key, index] of [['ArrowLeft', 0], ['ArrowLeft', 3], ['Home', 0], ['End', 3], ['ArrowRight', 0]] as const) {
      const current = buttons.find((button) => button.getAttribute('aria-checked') === 'true')!;
      flushSync(() => current.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })));
      check(buttons[index].getAttribute('aria-checked') === 'true' && document.activeElement === buttons[index] &&
        buttons[index].tabIndex === 0, 'Segment keyboard navigation must wrap, skip disabled choices, and move focus');
    }
    const beforeDisabled = changes;
    flushSync(() => buttons[1].click());
    check(changes === beforeDisabled, 'Disabled segments must not change the selection');
    check(Math.abs(group.getBoundingClientRect().width - host.clientWidth) < 1 &&
      buttons.every((button) => button.getBoundingClientRect().right <= group.getBoundingClientRect().right) &&
      getComputedStyle(buttons[3]).textOverflow === 'ellipsis',
    'Segmented choices must stay within narrow containers and clip long labels');
    check(getComputedStyle(buttons[0]).backgroundColor === 'rgb(255, 255, 255)' &&
      getComputedStyle(buttons[0]).color === 'rgb(0, 0, 0)' &&
      getComputedStyle(buttons[2]).backgroundColor === 'rgba(0, 0, 0, 0)',
    'Only the checked segment must have the filled reference appearance');
    const groupRect = group.getBoundingClientRect();
    const selectedRect = buttons[0].getBoundingClientRect();
    const groupStyle = getComputedStyle(group);
    const labelRange = document.createRange();
    labelRange.selectNodeContents(buttons[0]);
    const labelRect = labelRange.getBoundingClientRect();
    check(Math.abs(selectedRect.left - groupRect.left - parseFloat(groupStyle.borderLeftWidth) - 4) < 0.1 &&
      Math.abs(selectedRect.top - groupRect.top - parseFloat(groupStyle.borderTopWidth) - 4) < 0.1 &&
      Math.abs(groupRect.bottom - selectedRect.bottom - parseFloat(groupStyle.borderBottomWidth) - 4) < 0.1 &&
      labelRect.top >= selectedRect.top && labelRect.bottom <= selectedRect.bottom,
    `Selected segments must be inset 4px without clipping their labels: ${
      JSON.stringify({ groupRect, selectedRect, labelRect })
    }`);
    flushSync(() => root.render(<Probe disabled />));
    flushSync(() => buttons[2].click());
    check(changes === beforeDisabled && buttons.every((button) => button.disabled && button.tabIndex === -1),
      'Disabling the group must disable all segments and remove its tab stop');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

/** Tests defaults, props, refs and stylesheet hooks in a real renderer. @returns A promise that resolves when the probe completes. */
export async function testBasicComponents(): Promise<void> {
  testSegmentedControl();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const nativeRef = createRef<HTMLButtonElement>();
  const iconRef = createRef<HTMLButtonElement>();
  const checkboxRef = createRef<HTMLInputElement>();
  const textRef = createRef<HTMLInputElement>();
  let nativeClicks = 0;
  let submissions = 0;

  try {
    flushSync(() => root.render(<>
      <NativeIconButton ref={iconRef} aria-label="Icon">+</NativeIconButton>
      <label>Preference checkbox<NativeCheckbox ref={checkboxRef} defaultChecked /></label>
      <NativeLabeledTextField ref={textRef} label="Name" defaultValue="Fray" />
      <form onSubmit={(event) => { event.preventDefault(); submissions++; }}>
        <NativeButton ref={nativeRef} className="caller-class" aria-label="Native button"
          onClick={() => { nativeClicks++; }}>Native</NativeButton>
        <NativeButton variant="fray-button-small">Small</NativeButton>
        <NativeButton variant="fray-button-large" style={{ color: 'rgb(1, 2, 3)' }}>Large</NativeButton>
        <NativeButton disabled onClick={() => { nativeClicks++; }}>Disabled</NativeButton>
        <NativeButton type="submit">Submit</NativeButton>
      </form>
      <NativeAccordion title="Group" defaultExpanded><span>Body</span></NativeAccordion>
      <FraySlider variant="bar-value" aria-label="Amount" value="40%" rules={{ units: ['%'], min: 0, max: 100, step: 1 }} onValueChange={() => {}} />
      <div className="prompt-buttons"><NativeButton>Prompt</NativeButton></div>
    </>));

    const promptStyle = getComputedStyle(host.querySelector('.prompt-buttons .fray-native-button')!);
    check(promptStyle.fontWeight === '500' && promptStyle.color === 'rgb(230, 230, 230)',
      'Prompt styling no longer overrides native button defaults');

    const native = nativeRef.current;
    check(native?.tagName === 'BUTTON' && native.classList.contains('caller-class') &&
      native.getAttribute('aria-label') === 'Native button', 'Native button lost its ref or attributes');
    const form = native.closest('form');
    check(form, 'Native button form is missing');
    const nativeButtons = form.querySelectorAll<HTMLButtonElement>('.fray-native-button');
    check(nativeButtons.length === 5 && native.dataset.frayVariant === 'fray-button-medium',
      'Native built-in buttons or default variant are missing');
    check(parseFloat(getComputedStyle(nativeButtons[1]).fontSize) < parseFloat(getComputedStyle(native).fontSize) &&
      parseFloat(getComputedStyle(native).fontSize) < parseFloat(getComputedStyle(nativeButtons[2]).fontSize),
    'Native variants do not have distinct sizes');
    check(getComputedStyle(nativeButtons[2]).color === 'rgb(1, 2, 3)', 'Native per-instance styling was lost');
    check(getComputedStyle(nativeButtons[3]).opacity === '0.4', 'Native disabled styling was lost');
    native.click();
    nativeButtons[3].click();
    check(nativeClicks === 1 && submissions === 0, 'Native button click, disabled, or default type behavior failed');
    nativeButtons[4].click();
    check(Number(submissions) === 1, 'Native submit button did not submit its form');
    for (const [hook, ref] of [
      ['fray-native-icon-button', iconRef], ['fray-native-text-field', textRef],
    ] as const) {
      check(ref.current?.classList.contains(hook), `${hook} ref was lost`);
    }
    check(checkboxRef.current?.checked && checkboxRef.current.type === 'checkbox', 'Checkbox state or ref was not forwarded');
    check(textRef.current?.value === 'Fray' && textRef.current.labels?.[0]?.textContent === 'Name',
      'Text field value, ref, or accessible label was not forwarded');
    const checkboxLabel = checkboxRef.current.labels?.[0];
    check(checkboxLabel, 'Checkbox label is missing');
    checkboxLabel.click();
    check(!checkboxRef.current.checked, 'Clicking the label did not toggle the native checkbox');
    textRef.current.labels[0].click();
    check(document.activeElement === textRef.current, 'Clicking the field label did not focus the native input');
    check(host.querySelector('.fray-native-accordion .fray-native-accordion-title')?.textContent === 'Group' && host.querySelector('.fray-native-accordion .fray-native-accordion-content')?.textContent === 'Body',
      'Accordion did not render its title and body');
    check(host.querySelector('.fray-slider-with-value .fray-slider') && host.querySelector('.fray-slider-with-value button.fray-slider-value')?.textContent === '40%',
      'Slider bar-value variation did not render its bar and scrubbing value');

    const fonts = Array.from({ length: 5000 }, (_, index) => `Font ${index}`);
    let chosen = '';
    /** Keeps the autocomplete controlled for the windowing probe. @returns Test combobox. */
    function AutocompleteProbe(): React.JSX.Element {
      const [value, setValue] = React.useState('');
      return <NativeAutocomplete label="Font probe" options={fonts} value={value}
        onChange={setValue} onSelect={(next) => { chosen = next; setValue(next); }} />;
    }
    flushSync(() => root.render(<AutocompleteProbe />));
    const fontInput = host.querySelector<HTMLInputElement>('[aria-label="Font probe"]');
    check(fontInput, 'Autocomplete input is missing');
    flushSync(() => fontInput.click());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const listbox = document.getElementById(fontInput.getAttribute('aria-controls') ?? '');
    check(listbox, 'Autocomplete listbox did not open');
    const mounted = listbox.querySelectorAll('[role="option"]').length;
    check(mounted > 0 && mounted < 100, `Windowed list mounted ${mounted} of 5000 options`);
    const spanned = listbox.scrollHeight;
    check(Math.abs(spanned - 5000 * 28) < 28 * 8, `Windowed list does not span all options: ${spanned}`);
    check(chosen === '', 'Autocomplete reported unexpected input');
    listbox.scrollTop = 28 * 2500;
    listbox.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const middle = listbox.querySelector('[role="option"]')?.textContent ?? '';
    check(listbox.scrollHeight > 28 * 4900 && /^Font 24\d\d$/.test(middle), `Windowed list did not follow scrolling: scrollHeight=${listbox.scrollHeight} first=${middle}`);

    const changes: ProjectPreferenceChange[] = [];
    projectPreferencesHub.setSender((_id, change) => { if (change) changes.push(change); });
    projectPreferencesHub.setActive('project-id');
    projectPreferencesHub.announce({ id: 'project-id', name: 'Original', packageOnClose: false });
    flushSync(() => root.render(<NotificationProvider>
      <ProjectPreferencesPanel />
    </NotificationProvider>));
    const name = host.querySelector<HTMLInputElement>('input');
    check(name, 'Project name field is missing');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    check(setter, 'Native input setter is unavailable');
    for (const [index, ending] of ['Enter', 'Escape', 'blur'].entries()) {
      flushSync(() => {
        name.focus();
        setter.call(name, `Name ${index}`);
        name.dispatchEvent(new Event('input', { bubbles: true }));
      });
      check(document.activeElement === name, `${ending} field did not receive focus`);
      flushSync(() => {
        if (ending === 'blur') name.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        else name.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ending }));
      });
      flushSync(() => name.blur());
      check(changes.length === index + 1 && 'name' in changes[index] && changes[index].name === `Name ${index}`,
        `${ending} should submit the edited project name exactly once: ${JSON.stringify(changes)}, active=${document.activeElement === name}`);
      flushSync(() => projectPreferencesHub.announce({ id: 'project-id', name: `Name ${index}`, packageOnClose: false }));
    }
    projectPreferencesHub.setSender(null);

  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}
