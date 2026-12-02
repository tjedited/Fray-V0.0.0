import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ThemeProvider } from '@mui/material/styles';
import { frayTheme } from '../renderer/fray_theme';
import { NotificationProvider } from '../renderer/notifications';
import { StyleEditorBack, StyleEditorFront } from '../renderer/style_editor';
import { styleHub, type ButtonStyleOperation } from '../renderer/style_hub';
import { logHub } from '../renderer/log_hub';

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

/** Exercises live button editing, raw CSS synchronization, invalid drafts and stale results. @returns Probe completion. */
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
      <StyleEditorFront /><StyleEditorBack />
    </NotificationProvider></ThemeProvider>));
    const raw = host.querySelector<HTMLTextAreaElement>('#style-editor-css');
    const preview = host.querySelector<HTMLElement>('.style-editor-preview .fray-button');
    const previewArea = host.querySelector<HTMLElement>('.style-editor-preview');
    const editor = host.querySelector<HTMLElement>('.style-editor-controls');
    const older = document.querySelector<HTMLElement>('.console-older:not(.console-scroll-down)');
    const scrollDown = document.querySelector<HTMLElement>('.console-scroll-down');
    check(raw && preview && previewArea && editor, 'Style Editor controls or preview are missing');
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
    press(cellOf('--fray-button-contained-background'), {});
    check(cellOf('--fray-button-contained-background').closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'false', 'Pressing a setting itself should not select it');
    press(titleOf('--fray-button-contained-background'), {});
    press(titleOf('--fray-button-hover-color'), { metaKey: true });
    check(['--fray-button-contained-background', '--fray-button-hover-color'].every((name) => cellOf(name).closest<HTMLElement>('.style-editor-row')!.dataset.selected === 'true'),
      'Command-click did not select a second setting');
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
