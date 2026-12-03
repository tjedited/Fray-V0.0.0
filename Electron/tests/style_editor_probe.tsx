import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ThemeProvider } from '@mui/material/styles';
import { frayTheme } from '../renderer/fray_theme';
import { NotificationProvider } from '../renderer/notifications';
import { StyleEditorBack, StyleEditorFront } from '../renderer/style_editor';
import { styleHub, type ButtonStyleOperation } from '../renderer/style_hub';
import { logHub } from '../renderer/log_hub';
import { systemFontsHub } from '../renderer/system_fonts_hub';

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
