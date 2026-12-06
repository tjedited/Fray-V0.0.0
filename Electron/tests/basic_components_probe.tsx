import React, { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import MuiButton from '@mui/material/Button';
import MuiIconButton from '@mui/material/IconButton';
import MuiCheckbox from '@mui/material/Checkbox';
import MuiTextField from '@mui/material/TextField';
import MuiLink from '@mui/material/Link';
import MuiPaper from '@mui/material/Paper';
import MuiSlider from '@mui/material/Slider';
import MuiTypography from '@mui/material/Typography';
import MuiSnackbar from '@mui/material/Snackbar';
import { ThemeProvider } from '@mui/material/styles';
import { frayTheme } from '../renderer/fray_theme';
import ProjectPreferencesPanel from '../renderer/project_preferences_panel';
import { projectPreferencesHub, type ProjectPreferenceChange } from '../renderer/project_preferences_hub';
import { NotificationProvider } from '../renderer/notifications';
import { NativeButton } from '../renderer/native_button';
import { NativeText } from '../renderer/native_text';
import { buttonVariantHub, textVariantHub, type ButtonVariantOperation } from '../renderer/button_variant_hub';
import { builtInButtonVariants, buttonVariantCss, parseButtonVariants } from '../renderer/button_variants';
import {
  FrayButton, FrayIconButton, FrayCheckbox, FrayTextField, FrayLink,
  FrayAccordion, FrayPaper, FraySlider, FrayTypography, FraySnackbar, FrayAutocomplete,
} from '../renderer/basic_components';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

let keyboardProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;
let presetStateProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot>; style: HTMLStyleElement } | undefined;

/**
 * Mounts paired MUI, native, and copied presets for Chromium state comparisons.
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
  flushSync(() => root.render(<ThemeProvider theme={frayTheme}>
    {(['outlined', 'text', 'contained'] as const).flatMap((appearance) =>
      (['small', 'medium', 'large'] as const).map((size) => {
        const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
        return <div key={id} data-preset={id}>
          <FrayButton variant={appearance} size={size} disableRipple>Button</FrayButton>
          <NativeButton variant={id}>Button</NativeButton>
          <button type="button" className="fray-native-button" data-fray-custom=""
            data-fray-variant={`custom-copy-${id}`}>Button</button>
        </div>;
      }))}
  </ThemeProvider>));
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
  const operations: ButtonVariantOperation[] = [];
  buttonVariantHub.setSender((operation) => operations.push(operation));
  const load = buttonVariantHub.loadOperation();
  buttonVariantHub.receive({ ...load, error: '' });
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
    const legacy = { ...copy, id: 'custom-legacy-collision', name: 'Fray Button Text Small' };
    const reload = buttonVariantHub.loadOperation();
    buttonVariantHub.receive({ ...reload, contents: JSON.stringify({ version: 1, variants: [legacy] }), error: '' });
    const loadedLegacy = buttonVariantHub.current().variants.find((variant) => variant.id === legacy.id);
    check(loadedLegacy && buttonVariantHub.current().ready, 'Existing variant with a new preset name did not load');
    flushSync(() => buttonVariantHub.update(legacy.id, legacy.name, { ...legacy.styles, hover: 'color: red' }));
    check(buttonVariantHub.current().variants.find((variant) => variant.id === legacy.id)?.styles.hover === 'color: red',
      'Existing variant with a new preset name could not be edited');
    buttonVariantHub.receive({ ...operations[operations.length - 1], error: '' });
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
  const operations: ButtonVariantOperation[] = [];
  textVariantHub.setSender((operation) => operations.push(operation));
  const load = textVariantHub.loadOperation();
  textVariantHub.receive({ ...load, contents: '{"version":1,"variants":[]}', error: '' });
  check(textVariantHub.current().ready, 'Text variants did not load from an existing button registry');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<>
      <NativeText>Default text</NativeText>
      <NativeText as="div" variant="fray-text-panel-title">Panel title</NativeText>
    </>));
    const [normal, title] = Array.from(host.children);
    const normalStyle = getComputedStyle(normal);
    const titleStyle = getComputedStyle(title);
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
    textVariantHub.receive({ ...reload, contents: JSON.stringify(invalid), error: '' });
    check(!textVariantHub.current().ready && textVariantHub.current().error.includes('Invalid saved component variants'),
      'Invalid saved Text data must be reported rather than silently discarded');
    textVariantHub.receive({ ...reload, contents: finalSave.contents, error: '' });
    check(textVariantHub.current().ready, 'Valid shared registry did not recover after an invalid load');
  } finally {
    textVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
  }
}

/**
 * Compares packaged native presets with the existing themed MUI buttons.
 * The replacement must match the old defaults across sizes and appearances, including independent copies.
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
    flushSync(() => root.render(<ThemeProvider theme={frayTheme}>
      {(['outlined', 'text', 'contained'] as const).flatMap((appearance) =>
        (['small', 'medium', 'large'] as const).flatMap((size) =>
          [false, true].map((disabled) => {
            const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
            return <div key={`${id}-${disabled}`} data-preset={`${id}-${disabled}`}>
              <FrayButton variant={appearance} size={size} disabled={disabled} disableRipple>Button</FrayButton>
              <NativeButton variant={id} disabled={disabled}>Button</NativeButton>
              <button type="button" className="fray-native-button" data-fray-custom=""
                data-fray-variant={`custom-copy-${id}`} disabled={disabled}>Button</button>
            </div>;
          })))}
    </ThemeProvider>));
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
      const [legacy, native, copy] = Array.from(pair.children);
      for (const property of properties) {
        const expected = getComputedStyle(legacy).getPropertyValue(property);
        for (const [label, element] of [['built-in', native], ['copy', copy]] as const) {
          const value = getComputedStyle(element).getPropertyValue(property);
          check(value === expected, `${pair.dataset.preset} ${label} ${property}: expected ${expected}, got ${value}`);
        }
      }
    }
    const oldName = { ...copies[0], id: 'custom-old-name', name: 'Fray Button Text Small' };
    const savedLegacy = JSON.stringify({ version: 1, variants: [oldName] });
    check(parseButtonVariants(savedLegacy).length === 1,
      'A saved custom variant colliding with a newly introduced built-in name must remain readable');
    const matchingBuiltIn = builtInButtonVariants.find((variant) => variant.name === oldName.name);
    check(matchingBuiltIn && matchingBuiltIn.id !== oldName.id,
      'A saved custom variant must retain its ID even if its name matches a new preset');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
  }
}

/** Tests defaults, props, refs and stylesheet hooks in a real renderer. @returns A promise that resolves when the probe completes. */
export async function testBasicComponents(): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const buttonRef = createRef<HTMLButtonElement>();
  const nativeRef = createRef<HTMLButtonElement>();
  const linkRef = createRef<HTMLButtonElement>();
  const anchorRef = createRef<HTMLAnchorElement>();
  const iconRef = createRef<HTMLButtonElement>();
  const checkboxRef = createRef<HTMLButtonElement>();
  const textRef = createRef<HTMLDivElement>();
  const paperRef = createRef<HTMLDivElement>();
  const sliderRef = createRef<HTMLSpanElement>();
  const typographyRef = createRef<HTMLHeadingElement>();
  const snackbarRef = createRef<HTMLDivElement>();
  let clicked = false;
  let nativeClicks = 0;
  let submissions = 0;
  const insertedRules: { sheet: CSSStyleSheet; rule: CSSRule }[] = [];

  try {
    flushSync(() => root.render(<>
      <div data-pair="button"><MuiButton variant="outlined">Button</MuiButton><ThemeProvider theme={frayTheme}><FrayButton ref={buttonRef} className="caller-class" variant="outlined" onClick={() => { clicked = true; }}>Button</FrayButton></ThemeProvider></div>
      <div data-pair="icon"><MuiIconButton aria-label="Icon">+</MuiIconButton><FrayIconButton ref={iconRef} aria-label="Icon">+</FrayIconButton></div>
      <div data-pair="checkbox"><MuiCheckbox defaultChecked /><FrayCheckbox ref={checkboxRef} defaultChecked /></div>
      <div data-pair="text"><MuiTextField label="Name" defaultValue="Fray" /><FrayTextField ref={textRef} label="Name" defaultValue="Fray" /></div>
      <div data-pair="link"><MuiLink component="button" type="button">Link</MuiLink><FrayLink component="button" ref={linkRef} type="button">Link</FrayLink></div>
      <div data-pair="paper"><MuiPaper elevation={0}>Paper</MuiPaper><FrayPaper ref={paperRef} elevation={0}>Paper</FrayPaper></div>
      <div data-pair="slider"><MuiSlider defaultValue={25} /><FraySlider ref={sliderRef} defaultValue={25} /></div>
      <div data-pair="typography"><MuiTypography component="h2">Text</MuiTypography><FrayTypography component="h2" ref={typographyRef}>Text</FrayTypography></div>
      <div data-pair="snackbar"><MuiSnackbar open message="Message" transitionDuration={0} /><FraySnackbar ref={snackbarRef} open message="Message" transitionDuration={0} /></div>
      <FrayButton href="#test" ref={anchorRef}>Anchor</FrayButton>
      <form onSubmit={(event) => { event.preventDefault(); submissions++; }}>
        <NativeButton ref={nativeRef} className="caller-class" aria-label="Native button"
          onClick={() => { nativeClicks++; }}>Native</NativeButton>
        <NativeButton variant="fray-button-small">Small</NativeButton>
        <NativeButton variant="fray-button-large" style={{ color: 'rgb(1, 2, 3)' }}>Large</NativeButton>
        <NativeButton disabled onClick={() => { nativeClicks++; }}>Disabled</NativeButton>
        <NativeButton type="submit">Submit</NativeButton>
      </form>
      <FrayAccordion title="Group" defaultExpanded><span>Body</span></FrayAccordion>
      <FraySlider value={25} onChange={(_event, value) => { value.toFixed(1); }} />
      <FraySlider variant="bar-value" aria-label="Amount" value="40%" rules={{ units: ['%'], min: 0, max: 100, step: 1 }} onValueChange={() => {}} />
      {(['text', 'outlined', 'contained'] as const).flatMap((variant) =>
        (['small', 'medium', 'large'] as const).map((size) =>
          <div key={`${variant}-${size}`} data-button-case={`${variant}-${size}`}>
            <MuiButton variant={variant} size={size} color="secondary">Button</MuiButton>
            <ThemeProvider theme={frayTheme}><FrayButton variant={variant} size={size} color="secondary">Button</FrayButton></ThemeProvider>
          </div>,
        ))}
      {(['text', 'outlined', 'contained'] as const).map((variant) =>
        <div key={`disabled-${variant}`} data-button-case={`disabled-${variant}`}>
          <MuiButton disabled variant={variant}>Disabled</MuiButton>
          <ThemeProvider theme={frayTheme}><FrayButton disabled variant={variant}>Disabled</FrayButton></ThemeProvider>
        </div>,
      )}
      <div data-button-case="loading"><MuiButton loading>Loading</MuiButton><ThemeProvider theme={frayTheme}><FrayButton loading>Loading</FrayButton></ThemeProvider></div>
      <div data-button-case="inherit"><MuiButton color="inherit">Inherit</MuiButton><ThemeProvider theme={frayTheme}><FrayButton color="inherit">Inherit</FrayButton></ThemeProvider></div>
      <ThemeProvider theme={frayTheme}>
        <FrayButton data-sx-button sx={{ minWidth: '100px', borderRadius: '12px', fontWeight: 700, lineHeight: 2, letterSpacing: '1px', textTransform: 'lowercase', fontSize: '21px', padding: '1px 2px', color: 'rgb(1, 2, 3)', background: 'rgb(4, 5, 6)', borderColor: 'rgb(7, 8, 9)' }}>Custom</FrayButton>
        <FrayButton data-sx-disabled disabled sx={{ minWidth: '100px' }}>Custom disabled</FrayButton>
        <div className="prompt-buttons"><FrayButton>Prompt</FrayButton></div>
      </ThemeProvider>
    </>));

    const pairs = [
      ['button', 'fray-button'], ['icon', 'fray-icon-button'], ['checkbox', 'fray-checkbox'],
      ['text', 'fray-text-field'], ['link', 'fray-link'], ['paper', 'fray-paper'],
      ['slider', 'fray-slider'], ['typography', 'fray-typography'], ['snackbar', 'fray-snackbar'],
    ];
    for (const [name, hook] of pairs) {
      const pair = host.querySelector(`[data-pair="${name}"]`);
      check(pair && pair.children.length === 2, `Missing ${name} components`);
      const [original, wrapped] = Array.from(pair.children);
      check(wrapped.classList.contains(hook), `Missing ${hook}`);
      // The button and slider carry Fray's own default styling.
      if (name === 'button' || name === 'slider') continue;
      for (const property of ['color', 'background-color', 'font-size', 'padding', 'border-radius', 'display']) {
        check(getComputedStyle(original).getPropertyValue(property) === getComputedStyle(wrapped).getPropertyValue(property),
          `${name} changed its ${property}`);
      }
    }
    for (const pair of host.querySelectorAll('[data-button-case]')) {
      const wrapped = pair.children[1];
      const style = getComputedStyle(wrapped);
      for (const [property, value] of [
        ['min-width', '0px'], ['border-radius', '5px'], ['font-weight', '400'],
        ['text-transform', 'none'],
      ]) check(style.getPropertyValue(property) === value, `${pair.getAttribute('data-button-case')} has wrong ${property}`);
    }
    /** Reads the themed button from a standard variant/size pair. @param name Pair identity. @returns Computed style. */
    function buttonCase(name: string): CSSStyleDeclaration {
      const button = host.querySelector(`[data-button-case="${name}"]`)?.children[1];
      check(button, `Missing ${name} button`);
      return getComputedStyle(button);
    }
    const text = buttonCase('text-medium');
    const outlined = buttonCase('outlined-medium');
    const contained = buttonCase('contained-medium');
    check(text.backgroundColor === 'rgba(0, 0, 0, 0)' && text.borderColor === 'rgba(0, 0, 0, 0)',
      'Text buttons should have no visible fill or border');
    check(outlined.backgroundColor === 'rgb(0, 0, 0)' && outlined.borderColor === 'rgba(255, 255, 255, 0.55)',
      'Outlined buttons lost the Console appearance');
    check(contained.backgroundColor === 'rgb(255, 255, 255)' && contained.color === 'rgb(0, 0, 0)',
      'Contained buttons should have a contrasting fill');
    for (const variant of ['text', 'outlined', 'contained']) {
      check(parseFloat(buttonCase(`${variant}-small`).fontSize) < parseFloat(buttonCase(`${variant}-medium`).fontSize) &&
        parseFloat(buttonCase(`${variant}-medium`).fontSize) < parseFloat(buttonCase(`${variant}-large`).fontSize),
      `${variant} sizes do not differ`);
      check(buttonCase(`disabled-${variant}`).opacity === '0.4', `${variant} disabled state is not dimmed`);
    }

    for (const [name, value] of [
      ['--fray-button-min-width', '90px'], ['--fray-button-border-radius', '9px'],
      ['--fray-button-font-weight', '600'], ['--fray-button-line-height', '2'],
      ['--fray-button-letter-spacing', '1px'], ['--fray-button-text-transform', 'capitalize'],
      ['--fray-button-small-font-size', '11px'], ['--fray-button-medium-font-size', '15px'],
      ['--fray-button-large-font-size', '18px'],
    ]) host.style.setProperty(name, value);

    for (const [variant, sizes] of Object.entries({
      text: ['1px 2px', '3px 4px', '5px 6px'],
      outlined: ['7px 8px', '9px 10px', '11px 12px'],
      contained: ['13px 14px', '15px 16px', '17px 18px'],
    })) {
      for (const [index, size] of ['small', 'medium', 'large'].entries()) {
        host.style.setProperty(`--fray-button-${variant}-${size}-padding`, sizes[index]);
        const pair = host.querySelector(`[data-button-case="${variant}-${size}"]`);
        check(pair?.children[1], `Missing ${variant}-${size} button`);
        const style = getComputedStyle(pair.children[1]);
        check(style.padding === sizes[index], `${variant}-${size} padding did not update`);
        check(style.fontSize === ['11px', '15px', '18px'][index], `${variant}-${size} font size did not update`);
      }
    }

    const updated = getComputedStyle(buttonRef.current!);
    for (const [property, value] of [
      ['min-width', '90px'], ['border-radius', '9px'], ['font-weight', '600'],
      ['line-height', '30px'], ['letter-spacing', '1px'], ['text-transform', 'capitalize'],
    ]) check(updated.getPropertyValue(property) === value, `Button variable did not update ${property}`);

    const custom = host.querySelector('[data-sx-button]');
    check(custom, 'Missing button with sx overrides');
    const customStyle = getComputedStyle(custom);
    for (const [property, value] of [
      ['min-width', '100px'], ['border-radius', '12px'], ['font-weight', '700'],
      ['line-height', '42px'], ['letter-spacing', '1px'], ['text-transform', 'lowercase'],
      ['font-size', '21px'], ['padding', '1px 2px'],
      ['color', 'rgb(1, 2, 3)'], ['background-color', 'rgb(4, 5, 6)'], ['border-color', 'rgb(7, 8, 9)'],
    ]) check(customStyle.getPropertyValue(property) === value, `Button sx did not override ${property}`);
    host.style.setProperty('--fray-button-disabled-min-width', '120px');
    check(getComputedStyle(host.querySelector('[data-sx-disabled]')!).minWidth === '100px',
      'Disabled button minimum width should still respect sx overrides');
    const promptStyle = getComputedStyle(host.querySelector('.prompt-buttons .fray-button')!);
    check(promptStyle.fontWeight === '500' && promptStyle.textTransform === 'none',
      'Prompt styling no longer overrides global button defaults');

    const button = buttonRef.current;
    check(button, 'Button ref was lost');
    check(button.classList.contains('caller-class'), 'Caller class was lost');
    button.click();
    check(clicked, 'Button click was not forwarded');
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
    check(!native.classList.contains('MuiButton-root'), 'Native button unexpectedly uses MUI');
    check(getComputedStyle(nativeButtons[2]).color === 'rgb(1, 2, 3)', 'Native per-instance styling was lost');
    check(getComputedStyle(nativeButtons[3]).opacity === '0.4', 'Native disabled styling was lost');
    native.click();
    nativeButtons[3].click();
    check(nativeClicks === 1 && submissions === 0, 'Native button click, disabled, or default type behavior failed');
    nativeButtons[4].click();
    check(Number(submissions) === 1, 'Native submit button did not submit its form');
    check(linkRef.current?.tagName === 'BUTTON', 'Custom link component or ref was lost');
    check(anchorRef.current?.tagName === 'A', 'Button href or anchor ref was lost');
    for (const [hook, ref] of [
      ['fray-icon-button', iconRef], ['fray-checkbox', checkboxRef], ['fray-text-field', textRef],
      ['fray-paper', paperRef], ['fray-slider', sliderRef], ['fray-typography', typographyRef],
      ['fray-snackbar', snackbarRef],
    ] as const) {
      check(ref.current?.classList.contains(hook), `${hook} ref was lost`);
    }
    check(host.querySelector<HTMLInputElement>('.fray-checkbox input')?.checked, 'Checkbox state was not forwarded');
    check(host.querySelector<HTMLInputElement>('.fray-text-field input')?.value === 'Fray', 'Text field value was not forwarded');
    check(host.querySelector<HTMLInputElement>('.fray-slider input')?.value === '25', 'Slider value was not forwarded');
    check(host.querySelector('.fray-accordion .fray-accordion-summary')?.textContent === 'Group' && host.querySelector('.fray-accordion .fray-accordion-details')?.textContent === 'Body',
      'Accordion did not render its title and body');
    check(host.querySelector('.fray-slider-with-value .fray-slider') && host.querySelector('.fray-slider-with-value button.fray-slider-value')?.textContent === '40%',
      'Slider bar-value variation did not render its bar and scrubbing value');

    /** Finds the actual imported basic stylesheet by filename. @param sheet Stylesheet to search. @param file Filename suffix. @returns Matching sheet, if present. */
    function findSheet(sheet: CSSStyleSheet, file: string): CSSStyleSheet | undefined {
      if (sheet.href?.endsWith(file)) return sheet;
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule instanceof CSSImportRule && rule.styleSheet) {
          const found = findSheet(rule.styleSheet, file);
          if (found) return found;
        }
      }
      return undefined;
    }

    const mainSheet = Array.from(document.styleSheets).find((sheet) => sheet.href?.endsWith('/style.css'));
    const buttonSheet = document.querySelector<HTMLStyleElement>('#fray-button-styles')?.sheet ??
      Array.from(document.styleSheets).map((sheet) => findSheet(sheet, 'fray_button.css')).find(Boolean);
    const sliderSheet = Array.from(document.styleSheets).map((sheet) => findSheet(sheet, 'fray_slider.css')).find(Boolean) ?? mainSheet;
    check(buttonSheet && sliderSheet, 'Basic stylesheets were not loaded');
    for (const [sheet, rule] of [
      [buttonSheet, '.fray-button.MuiButton-root { color: rgb(1, 2, 3); }'],
      [sliderSheet, '.fray-slider.MuiSlider-root .MuiSlider-thumb { border-radius: 2px; }'],
    ] as const) {
      const hook = rule.slice(0, rule.indexOf(' {'));
      const rootHook = hook.split(' ')[0];
      const index = Array.from(sheet.cssRules).findIndex((entry) => entry instanceof CSSStyleRule && entry.selectorText === rootHook);
      check(index >= 0, `Basic rule ${rootHook} was not loaded`);
      sheet.insertRule(rule, index + 1);
      insertedRules.push({ sheet, rule: sheet.cssRules[index + 1] });
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 350));
    const buttonColor = getComputedStyle(button).color;
    check(buttonColor === 'rgb(1, 2, 3)', `Button stylesheet override did not apply: ${buttonColor}`);
    const thumb = host.querySelector('.fray-slider .MuiSlider-thumb');
    check(thumb && getComputedStyle(thumb).borderRadius === '2px', 'Slider slot stylesheet override did not apply');
    const promptButton = host.querySelector('.prompt-buttons .fray-button');
    check(promptButton && getComputedStyle(promptButton).color === 'rgb(230, 230, 230)',
      'App component styling no longer takes precedence over basic styling');

    const fonts = Array.from({ length: 5000 }, (_, index) => `Font ${index}`);
    let chosen = '';
    flushSync(() => root.render(
      <FrayAutocomplete open options={fonts} value="" onInputChange={(_event, value) => { chosen = value; }} />));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const listbox = document.querySelector<HTMLElement>('.fray-autocomplete-listbox');
    check(listbox, 'Autocomplete listbox did not open');
    const mounted = listbox.querySelectorAll('[role="option"]').length;
    check(mounted > 0 && mounted < 100, `Windowed list mounted ${mounted} of 5000 options`);
    const spanned = Number.parseFloat(listbox.querySelector<HTMLElement>('[data-spacer="bottom"]')!.style.height) + mounted * 28;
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
    flushSync(() => root.render(<ThemeProvider theme={frayTheme}><NotificationProvider>
      <ProjectPreferencesPanel />
    </NotificationProvider></ThemeProvider>));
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
    for (const { sheet, rule } of insertedRules) {
      const index = Array.from(sheet.cssRules).indexOf(rule);
      if (index >= 0) sheet.deleteRule(index);
    }
    flushSync(() => root.unmount());
    host.remove();
  }
}
