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
import { buttonVariantHub, type ButtonVariantOperation } from '../renderer/button_variant_hub';
import { parseButtonVariants } from '../renderer/button_variants';
import {
  FrayButton, FrayIconButton, FrayCheckbox, FrayTextField, FrayLink,
  FrayAccordion, FrayPaper, FraySlider, FrayTypography, FraySnackbar, FrayAutocomplete,
} from '../renderer/basic_components';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

let keyboardProbe: { host: HTMLDivElement; root: ReturnType<typeof createRoot> } | undefined;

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
    check(rejectedBuiltIn, 'Built-in variant was editable');
    let rejectedRemoval = false;
    try { buttonVariantHub.remove('fray-button-medium'); } catch { rejectedRemoval = true; }
    check(rejectedRemoval && buttonVariantHub.current().variants.some((variant) => variant.id === 'fray-button-medium'),
      'Built-in variant was removable');
    let rejectedInvalid = false;
    try { buttonVariantHub.update(id, 'My button', { ...copy.styles, default: 'color: definitely-not-a-color' }); }
    catch { rejectedInvalid = true; }
    check(rejectedInvalid && buttonVariantHub.current().variants.find((variant) => variant.id === id)?.styles.default.includes('rgb(4, 5, 6)'),
      'Invalid variant edit replaced the last valid styles');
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
  } finally {
    buttonVariantHub.setSender(null);
    flushSync(() => root.unmount());
    host.remove();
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
