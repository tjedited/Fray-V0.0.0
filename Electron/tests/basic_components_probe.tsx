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
import {
  FrayButton, FrayIconButton, FrayCheckbox, FrayTextField, FrayLink,
  FrayPaper, FraySlider, FrayTypography, FraySnackbar,
} from '../renderer/basic_components';

/** Checks a probe condition. @param condition Condition to check. @param message Failure message. */
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Tests defaults, props, refs and stylesheet hooks in a real renderer. @returns A promise that resolves when the probe completes. */
export async function testBasicComponents(): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const buttonRef = createRef<HTMLButtonElement>();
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
  const insertedRules: { sheet: CSSStyleSheet; rule: CSSRule }[] = [];

  try {
    flushSync(() => root.render(<>
      <div data-pair="button"><MuiButton variant="outlined">Button</MuiButton><FrayButton ref={buttonRef} className="caller-class" variant="outlined" onClick={() => { clicked = true; }}>Button</FrayButton></div>
      <div data-pair="icon"><MuiIconButton aria-label="Icon">+</MuiIconButton><FrayIconButton ref={iconRef} aria-label="Icon">+</FrayIconButton></div>
      <div data-pair="checkbox"><MuiCheckbox defaultChecked /><FrayCheckbox ref={checkboxRef} defaultChecked /></div>
      <div data-pair="text"><MuiTextField label="Name" defaultValue="Fray" /><FrayTextField ref={textRef} label="Name" defaultValue="Fray" /></div>
      <div data-pair="link"><MuiLink component="button" type="button">Link</MuiLink><FrayLink component="button" ref={linkRef} type="button">Link</FrayLink></div>
      <div data-pair="paper"><MuiPaper elevation={0}>Paper</MuiPaper><FrayPaper ref={paperRef} elevation={0}>Paper</FrayPaper></div>
      <div data-pair="slider"><MuiSlider defaultValue={25} /><FraySlider ref={sliderRef} defaultValue={25} /></div>
      <div data-pair="typography"><MuiTypography component="h2">Text</MuiTypography><FrayTypography component="h2" ref={typographyRef}>Text</FrayTypography></div>
      <div data-pair="snackbar"><MuiSnackbar open message="Message" transitionDuration={0} /><FraySnackbar ref={snackbarRef} open message="Message" transitionDuration={0} /></div>
      <FrayButton href="#test" ref={anchorRef}>Anchor</FrayButton>
      <FraySlider value={25} onChange={(_event, value) => { value.toFixed(1); }} />
      <div className="prompt-buttons"><FrayButton>Prompt</FrayButton></div>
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
      for (const property of ['color', 'background-color', 'font-size', 'padding', 'border-radius', 'display']) {
        check(getComputedStyle(original).getPropertyValue(property) === getComputedStyle(wrapped).getPropertyValue(property),
          `${name} changed its ${property}`);
      }
    }

    const button = buttonRef.current;
    check(button, 'Button ref was lost');
    check(button.classList.contains('caller-class'), 'Caller class was lost');
    button.click();
    check(clicked, 'Button click was not forwarded');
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
    const buttonSheet = Array.from(document.styleSheets).map((sheet) => findSheet(sheet, 'fray_button.css')).find(Boolean) ?? mainSheet;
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
  } finally {
    for (const { sheet, rule } of insertedRules) {
      const index = Array.from(sheet.cssRules).indexOf(rule);
      if (index >= 0) sheet.deleteRule(index);
    }
    flushSync(() => root.unmount());
    host.remove();
  }
}
