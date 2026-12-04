/**
 * Renders the Style Editor's controls and stylesheet views for application button styles.
 * @module
 */
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { gsap } from 'gsap';
import CssIcon from '@mui/icons-material/Css';
import CssOutlinedIcon from '@mui/icons-material/CssOutlined';
import { isGradient, parseColor } from '@orshot/colorshot';
import { FrayAccordion, FrayButton, FrayColorField, FrayIconButton, FraySlider, FrayTextField, FrayAutocomplete } from './basic_components';
import { useSystemFonts } from './system_fonts_hub';
import { parseScrubbingText, type ScrubbingRules } from './scrubbing_value';
import { buttonStyleSettings, buttonStyleValue, parseButtonStyle, updateButtonStyle, type ButtonStyleSetting } from './button_style';
import { clipboardValues, pasteAssignments } from './style_clipboard';
import { clickSelection } from './console_selection';
import { styleHub } from './style_hub';
import { useNotifications } from './notifications';

/**
 * Renders one editable :root setting, retaining incomplete field input locally. A CSS toggle beside it swaps a graphical control (select or scrubbing value) for free-form CSS.
 * @param setting CSS setting.
 * @param value Current stylesheet value.
 * @param disabled Whether editing is unavailable.
 * @param onChange Applies a validated setting value.
 * @param statusToggle Whether the CSS toggle replaces a status circle.
 * @returns A setting control.
 */
function Setting({ setting, value, disabled, onChange, statusToggle = false }: {
  setting: ButtonStyleSetting;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  statusToggle?: boolean;
}): React.JSX.Element {
  const systemFonts = useSystemFonts();
  const fontOptions = [defaultFont, ...systemFonts];
  // The installed font that starts the current font-family list, or none when it names no installed font.
  const firstFamily = value.split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
  const installedFont = fontOptions.find((name) => name.toLowerCase() === firstFamily) ?? defaultFont;
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  const [custom, setCustom] = useState(false);
  const [overInput, setOverInput] = useState(false);
  const [overToggle, setOverToggle] = useState(false);
  const [focused, setFocused] = useState(false);
  const revealed = overInput || overToggle || focused;
  const revealedNow = useRef(revealed);
  revealedNow.current = revealed;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const slotRef = useRef<HTMLSpanElement>(null);
  const unfurl = useRef<gsap.core.Timeline | null>(null);
  useEffect(() => { setDraft(value); setError(''); }, [value]);

  /** Changes a setting only when its CSS value is valid. @param next Draft value. */
  function change(next: string): void {
    setDraft(next);
    if (!CSS.supports(setting.property, next)) {
      setError(`Enter a valid ${setting.property} value.`);
      return;
    }
    const unknown = setting.property === 'font-family' ? unknownFamily(next, systemFonts) : null;
    if (unknown !== null) {
      setError(`${unknown} is not an installed font or a generic family.`);
      return;
    }
    setError('');
    onChange(next);
  }

  const transforms = ['none', 'capitalize', 'uppercase', 'lowercase', 'full-width'];
  const isTransform = setting.property === 'text-transform';
  const scrubbing = scrubbingSettings[setting.name] ?? (statusToggle ? scrubbingSettings['--fray-button-min-width'] : null);
  const scrubRules = scrubbing?.rules ?? null;
  const isColor = setting.group === 'Colors';
  const isFont = setting.property === 'font-family';
  const hasGraphical = isTransform || scrubRules !== null || isColor || isFont;
  // A value the graphical control cannot show can only be edited as CSS.
  const representable = isTransform ? transforms.includes(draft)
    : isColor ? parseColor(draft) !== null && !isGradient(draft)
    : isFont ? true
    : scrubRules !== null && parseScrubbingText(draft, scrubRules) !== null;
  const showCss = !hasGraphical || custom || !representable;
  const compact = (scrubRules !== null && (showCss || scrubbing?.variant === 'value')) || (isColor && !showCss);
  // The last value the graphical control could show, restored when leaving custom CSS that it cannot.
  const lastGraphical = useRef(representable ? draft : '');
  if (representable) lastGraphical.current = draft;

  const customText = useRef('');

  /** Toggles custom CSS; leaving CSS the control cannot show remembers it and restores the last graphical value, and returning reapplies the remembered CSS. */
  function toggleCss(): void {
    if (showCss) {
      if (!representable && draft.trim()) customText.current = draft;
      if (!representable && lastGraphical.current) change(lastGraphical.current);
    } else if (customText.current && customText.current !== draft) {
      change(customText.current);
    }
    setCustom(!showCss);
  }

  // The toggle sits between the bar and the value while the bar-value slider shows, so it remounts when it moves there.
  const inside = scrubbing?.variant === 'bar-value' && !showCss;

  // Only keyboard or text-entry focus keeps the toggle revealed, so a clicked toggle still furls when the pointer leaves.
  // The CSS toggle fades in as its slot widens, while its input is hovered or focused; hovering the toggle keeps it revealed so it can be reached.
  useLayoutEffect(() => {
    if (statusToggle) return;
    const timeline = gsap.timeline({
      paused: true,
      defaults: { duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.25, ease: 'power2.out' },
    });
    // The slot's width grows from nothing, so neighbouring content (the slider bar) shrinks to make room.
    gsap.set(toggleRef.current, { autoAlpha: 0 });
    const open = slotRef.current?.getBoundingClientRect().width ?? 0;
    const padding = slotRef.current ? parseFloat(getComputedStyle(slotRef.current).paddingRight) : 0;
    gsap.set(slotRef.current, { width: 0, marginLeft: 0, paddingRight: 0 });
    // Beside the slider bar the revealed toggle closes the bar's 8px margin to 4px.
    timeline.to(slotRef.current, { width: open, marginLeft: inside ? -4 : 0, paddingRight: padding }, 0);
    timeline.to(toggleRef.current, { autoAlpha: 1 }, 0);
    if (revealedNow.current) timeline.progress(1);
    unfurl.current = timeline;
    return () => { unfurl.current = null; timeline.kill(); };
  }, [inside, statusToggle]);

  useEffect(() => {
    if (revealed) unfurl.current?.play();
    else unfurl.current?.reverse();
  }, [revealed]);

  if (statusToggle && scrubRules) {
    return (
      <>
        <span className="style-editor-min-width-value">
          {!showCss ? (
            <FraySlider variant="value" aria-label={setting.title} value={draft} rules={scrubRules} disabled={disabled}
              onValueChange={change} />
          ) : (
            <FrayTextField className="style-editor-css-field" value={draft} size="small" bare disabled={disabled}
              placeholder="Not set" error={!!error}
              slotProps={{ htmlInput: { 'aria-label': setting.title, title: error || undefined } }}
              onChange={(event) => change(event.target.value)}
              onBlur={() => { if (!draft.trim()) { setDraft(value); setError(''); } }} />
          )}
        </span>
        <span className="style-editor-status-toggle">
          <span className="console-command-status" aria-hidden="true" />
          <FrayIconButton className="style-editor-css-toggle" size="small" aria-label={`Custom CSS for ${setting.title}`}
            aria-pressed={showCss} disabled={disabled || (showCss && !representable && !lastGraphical.current)} disableRipple
            onClick={toggleCss}>
            {showCss ? <CssIcon /> : <CssOutlinedIcon />}
          </FrayIconButton>
        </span>
      </>
    );
  }

  const toggle = (
    <span ref={slotRef} className="style-editor-css-toggle-slot" data-revealed={revealed}
        onMouseEnter={() => setOverToggle(true)} onMouseLeave={() => setOverToggle(false)}>
        <FrayIconButton ref={toggleRef} className="style-editor-css-toggle" size="small" aria-label={`Custom CSS for ${setting.title}`}
          aria-pressed={showCss} disabled={disabled || !hasGraphical || (showCss && !representable && !lastGraphical.current)} disableRipple
          onClick={toggleCss}>
          {showCss ? <CssIcon /> : <CssOutlinedIcon />}
        </FrayIconButton>
      </span>
  );

  return (
    <div className={`style-editor-setting${scrubRules ? ' style-editor-setting-scrubbing' : ''}${compact ? ' style-editor-setting-compact' : ''}${isFont ? ' style-editor-setting-combo' : ''}`}
      onFocus={(event) => setFocused(event.target.matches(':focus-visible'))} onBlur={() => setFocused(false)}>
      {inside ? null : toggle}
      <div className="style-editor-setting-control"
        onMouseEnter={() => { if (!inside) setOverInput(true); }}
        onMouseOver={(event) => { if (inside) setOverInput((event.target as Element).closest('.fray-scrubbing-value') !== null); }}
        onMouseLeave={() => setOverInput(false)}>
        {isTransform && !showCss ? (
          <select id={`style-${setting.name}`} aria-label={setting.title} value={draft} disabled={disabled}
            onChange={(event) => change(event.target.value)}>
            {transforms.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        ) : scrubRules && !showCss ? (
          <FraySlider variant={scrubbing?.variant ?? 'value'} aria-label={setting.title} value={draft} rules={scrubRules} disabled={disabled}
            adornment={scrubbing?.variant === 'bar-value' ? toggle : undefined} onValueChange={change} />
        ) : isColor && !showCss ? (
          <FrayColorField label={setting.title} value={draft} modes={['solid']} disabled={disabled} onChange={change} />
        ) : isFont && !showCss ? (
          <FrayAutocomplete id={`style-${setting.name}`} size="small" disabled={disabled}
            options={fontOptions} value={installedFont} placeholder="Not set" selectOnFocus
            isOptionEqualToValue={(option, chosen) => option.toLowerCase() === chosen.toLowerCase()}
            onChange={(_event, picked) => { if (picked !== null) change(familyToCss(picked)); }}
            inputProps={{ 'aria-label': setting.title, title: error || undefined }} />
        ) : (
          <FrayTextField id={`style-${setting.name}`} className="style-editor-css-field" value={draft} size="small" bare={!!scrubRules} fullWidth={!scrubRules} disabled={disabled}
            placeholder="Not set" error={!!error}
            slotProps={{ htmlInput: { 'aria-label': setting.title, title: error || undefined } }}
            onChange={(event) => change(event.target.value)}
            onBlur={() => { if (!draft.trim()) { setDraft(value); setError(''); } }} />
        )}
      </div>
    </div>
  );
}

/** Family names CSS reads as generic families, which must be quoted to mean an installed font. */
const genericFamilies = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif',
  'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert', 'default']);

/** Font the application itself uses, always offered first so the font box is never empty. */
const defaultFont = 'system-ui';

/**
 * Finds the first family in a font-family value that is neither installed nor a generic family.
 * @param css Font-family value.
 * @param installed Installed family names; an empty list means they are not known yet, so nothing is rejected.
 * @returns The unknown family's name, or null when every family is valid.
 */
function unknownFamily(css: string, installed: readonly string[]): string | null {
  if (installed.length === 0) return null;
  const known = new Set(installed.map((name) => name.toLowerCase()));
  for (const part of css.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,]+/g) ?? []) {
    const name = part.trim().replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1');
    if (name && !known.has(name.toLowerCase()) && !genericFamilies.has(name.toLowerCase())) return name;
  }
  return null;
}

/**
 * Writes an installed family name as a CSS font-family value. A name made only of identifiers, such as Helvetica Neue, needs no quotes; others, such as names with digits or punctuation first, are quoted.
 * @param name Family name.
 * @returns CSS value naming that family.
 */
function familyToCss(name: string): string {
  const identifier = /^-?[A-Za-z_\u00A0-\uFFFF][\w\u00A0-\uFFFF-]*$/;
  const plain = name.split(/\s+/).every((word) => identifier.test(word)) && !genericFamilies.has(name.toLowerCase());
  if (name === defaultFont) return name;
  return plain ? name.split(/\s+/).join(' ') : `"${name.replace(/(["\\])/g, '\\$1')}"`;
}

/**
 * Tells whether a setting can take a pasted value: its CSS property must accept it, and a unit-limited setting must accept its units.
 * @param setting Setting to paste onto.
 * @param value Candidate CSS value.
 * @returns Whether the value is valid for the setting.
 */
function settingAccepts(setting: ButtonStyleSetting, value: string): boolean {
  const rules = scrubbingSettings[setting.name]?.rules;
  if (rules) return parseScrubbingText(value, rules, true) !== null && CSS.supports(setting.property, value);
  // Shorthands such as background also accept lengths, so colour settings need an actual colour.
  if (setting.group === 'Colors' && parseColor(value) === null && !isGradient(value) && !/^var\(/.test(value)) return false;
  return CSS.supports(setting.property, value);
}

/** Settings edited with a slider variation, and the units and limits each accepts. */
const scrubbingSettings: Record<string, { variant: 'value' | 'bar-value'; rules: ScrubbingRules }> = {
  '--fray-button-disabled-opacity': { variant: 'bar-value', rules: { units: ['%'], min: 0, max: 100, step: 1, decimals: 2, plainScale: 100 } },
  '--fray-button-min-width': { variant: 'value', rules: { units: ['px', '%'], min: 0, step: 1, decimals: 2 } },
  '--fray-button-border-radius': { variant: 'value', rules: { units: ['px', '%'], min: 0, step: 1, decimals: 2 } },
  '--fray-button-border-width': { variant: 'value', rules: { units: ['px'], min: 0, step: 1, decimals: 2 } },
  '--fray-button-font-weight': { variant: 'value', rules: { units: [''], min: 1, max: 1000, step: 1, decimals: 0 } },
  '--fray-button-line-height': { variant: 'value', rules: { units: ['', 'px', '%'], min: 0, step: 0.05, decimals: 2 } },
};

const sizes = ['small', 'medium', 'large'] as const;
const variants = ['text', 'outlined', 'contained'] as const;
const columns = [...sizes, 'disabled'] as const;

/** One table row: a title and the settings in its columns; a column of null spans every value column. */
interface StyleRow {
  title: string;
  cells: { setting: ButtonStyleSetting; column: typeof columns[number] | null }[];
}

/**
 * Builds the rows of one settings group, placing size and disabled settings in their own columns.
 * @param group Setting group name.
 * @returns Table rows for the group.
 */
function groupRows(group: string): StyleRow[] {
  const settings = buttonStyleSettings.filter((setting) => setting.group === group);
  const rows = new Map<string, StyleRow>();
  for (const setting of settings) {
    const match = /^--fray-button-(?:(text|outlined|contained)-)?(small|medium|large)-(font-size|padding)$/.exec(setting.name);
    const column = match ? match[2] as typeof sizes[number] : null;
    const title = match ? (match[1] ? `${match[1][0].toUpperCase()}${match[1].slice(1)} padding` : 'Font size') : setting.title;
    const row = rows.get(title) ?? { title, cells: [] };
    row.cells.push({ setting, column });
    rows.set(title, row);
  }
  return [...rows.values()];
}

/**
 * Renders the previous graphical controls, retained for the Style Editor redesign.
 * The current panel uses a smaller set of controls while its editing workflow is reconsidered.
 * These controls preserve the existing selection and editing behavior, like a set of tools kept aside for reuse.
 * See {@link StyleEditorBack} for the currently available stylesheet editor.
 * @returns Button style controls.
 */
export function StyleEditorControls(): React.JSX.Element {
  const snapshot = useSyncExternalStore(styleHub.subscribe, styleHub.current);
  const parsed = useMemo(() => parseButtonStyle(snapshot.css), [snapshot.css]);
  const notify = useNotifications();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const previousSelection = useRef<ReadonlySet<string>>(selected);
  const anchor = useRef<string | undefined>(undefined);
  const controls = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = selected;
    if (!previous.size || !controls.current) return;
    const deselected = Array.from(controls.current.querySelectorAll<HTMLElement>('.style-editor-row[data-selected="false"]'))
      .filter((row) => Array.from(row.querySelectorAll<HTMLElement>('[data-setting]'))
        .some((cell) => cell.dataset.setting !== undefined && previous.has(cell.dataset.setting)));
    if (!deselected.length) return;
    deselected.forEach((row) => row.classList.add('style-editor-row-deselecting'));
    getComputedStyle(deselected[0]).filter;
    deselected.forEach((row) => row.classList.remove('style-editor-row-deselecting'));
  }, [selected]);

  /** Lists the settings on screen in display order, skipping those inside collapsed groups. @returns Setting names. */
  function visibleNames(): string[] {
    return Array.from(controls.current?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])
      .filter((cell) => !cell.closest('.MuiCollapse-hidden')).map((cell) => cell.dataset.setting!);
  }

  /**
   * Selects a row by its title, or anywhere on a row once selection has begun.
   * Shift extends a range and Command/Control toggles; clicking elsewhere outside a control clears selection.
   * @param event Pointer press in the controls.
   */
  function onControlsPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const row = event.target.closest('.style-editor-controls .style-editor-row');
    const title = event.target.closest('.style-editor-row-title');
    if (!row || (!title && !selected.size)) {
      if (!event.target.closest('button, input, select, textarea, a, [role="slider"], [data-setting], .MuiAccordionSummary-root')) setSelected(new Set());
      return;
    }
    const names = Array.from(row.querySelectorAll<HTMLElement>('[data-setting]')).map((item) => item.dataset.setting!);
    if (!names.length) return;
    if (!event.target.closest('button, input, select, textarea, a, [role="slider"]'))
      event.currentTarget.focus({ preventScroll: true });
    const toggle = event.metaKey || event.ctrlKey;
    if (toggle && !event.shiftKey) {
      const next = new Set(selected);
      const all = names.every((name) => next.has(name));
      for (const name of names) { if (all) next.delete(name); else next.add(name); }
      anchor.current = names[0];
      setSelected(next);
      return;
    }
    const result = clickSelection(visibleNames(), selected, anchor.current, names[0], { shift: event.shiftKey, toggle: false });
    anchor.current = result.anchor;
    const last = names[names.length - 1];
    setSelected(event.shiftKey ? new Set([...result.selected, ...names, last]) : new Set(names));
  }

  /**
   * Copies or pastes the selected settings' values, or clears the selection, unless a text field is being edited.
   * @param event Key press in the controls.
   */
  function onControlsKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      setSelected(new Set());
      anchor.current = undefined;
      return;
    }
    if (event.target instanceof Element && event.target.closest('input, textarea, select')) return;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const chosen = visibleNames().filter((name) => selected.has(name));
    if (command && key === 'c' && chosen.length) {
      event.preventDefault();
      const values = chosen.map((name) => parsed.root ? buttonStyleValue(parsed.root, name) : '').filter((value) => value.trim());
      if (values.length) void navigator.clipboard.writeText(values.join('\n'));
    } else if (command && key === 'v' && chosen.length) {
      event.preventDefault();
      void navigator.clipboard.readText().then((text) => paste(chosen, clipboardValues(text)));
    }
  }

  /**
   * Pastes copied values onto settings, keeping only the values each setting accepts, as one stylesheet edit.
   * @param names Selected setting names in display order.
   * @param values Copied values.
   */
  function paste(names: readonly string[], values: readonly string[]): void {
    const targets = names.flatMap((name) => {
      const setting = buttonStyleSettings.find((candidate) => candidate.name === name);
      return setting ? [{ name, accepts: (value: string) => settingAccepts(setting, value) }] : [];
    });
    let css = snapshot.css;
    try {
      for (const { name, value } of pasteAssignments(targets, values)) {
        const root = parseButtonStyle(css).root;
        const setting = buttonStyleSettings.find((candidate) => candidate.name === name);
        if (root && setting) css = updateButtonStyle(root, setting, value);
      }
      if (css !== snapshot.css) styleHub.change(css);
    } catch (error) {
      notify({ type: 'error', title: 'Style Editor', description: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Updates one CSS variable in the shared stylesheet.
   * @param setting Setting to update.
   * @param value Valid CSS value.
   */
  function change(setting: ButtonStyleSetting, value: string): void {
    if (!parsed.root) return;
    try {
      styleHub.change(updateButtonStyle(parsed.root, setting, value));
    } catch (error) {
      notify({ type: 'error', title: 'Style Editor', description: error instanceof Error ? error.message : String(error) });
    }
  }

  return (
      <div className="style-editor-controls" ref={controls} tabIndex={-1}
        onPointerDown={onControlsPointerDown} onKeyDown={onControlsKeyDown}>
      {!snapshot.ready && <p role="status">Loading application stylesheet...</p>}
      {snapshot.storageError && <p className="style-editor-error" role="alert">{snapshot.storageError}</p>}
      {snapshot.validationError && <p className="style-editor-error" role="alert">
        Fix the CSS on the back of this panel before editing controls. The last valid style remains applied.
      </p>}
      {['General', 'Colors', 'Typography', 'Sizes', 'Padding'].map((group) => (
        <FrayAccordion key={group} title={group} onChange={() => { setSelected(new Set()); anchor.current = undefined; }}>
          {groupRows(group).map((row) => (
            <div className="style-editor-row" key={row.title} data-selected={row.cells.some(({ setting }) => selected.has(setting.name))}
              data-inline={row.cells.length === 1 && (group === 'Colors' || row.cells[0].setting.property === 'font-family' ||
                scrubbingSettings[row.cells[0].setting.name]?.variant === 'value') || undefined}>
              <span className="style-editor-row-title">{row.title}</span>
              {row.cells.map(({ setting, column }) => (
                <div key={setting.name} className="style-editor-cell" data-setting={setting.name} data-column={column ?? undefined}>
                  {column && <span className="style-editor-cell-label" aria-hidden="true">{column}</span>}
                  <Setting setting={setting} value={parsed.root ? buttonStyleValue(parsed.root, setting.name) : ''}
                    disabled={!snapshot.ready || !!snapshot.validationError}
                    onChange={(value) => change(setting, value)} />
                </div>
              ))}
            </div>
          ))}
        </FrayAccordion>
      ))}
      </div>
  );
}

/**
 * Renders button samples shared by the current panel and the retained control fixture.
 * A live preview is needed to see the stylesheet's effects without opening another panel.
 * It displays each variant and size like a sample rack.
 * See {@link StyleEditorBack} for the stylesheet editor.
 * @returns The preview header.
 */
export function StyleEditorHeader(): React.JSX.Element {
  return (
    <div className="style-editor-header">
      <div className="style-editor-preview" aria-label="Button preview">
        {variants.map((variant) => (
          <div className="style-editor-row style-editor-preview-row" key={variant}>
            {sizes.map((size) => <FrayButton key={size} variant={variant} size={size}
              aria-label={`${variant} ${size} button preview`}>Button</FrayButton>)}
            <FrayButton variant={variant} disabled aria-label={`${variant} disabled button preview`}>Button</FrayButton>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Renders the preview and independent minimum-width controls for each button column.
 * Shared stylesheet values remain the fallback until a column is edited.
 * The grouped controls act like adjustable values beneath a sample rack.
 * See {@link StyleEditorHeader} for the samples.
 * @returns The Style Editor front.
 */
export function StyleEditorFront(): React.JSX.Element {
  const snapshot = useSyncExternalStore(styleHub.subscribe, styleHub.current);
  const parsed = useMemo(() => parseButtonStyle(snapshot.css), [snapshot.css]);
  const lastValidRoot = useRef(parsed.root);
  if (parsed.root) lastValidRoot.current = parsed.root;
  const root = parsed.root ?? lastValidRoot.current;
  const notify = useNotifications();
  const titleId = useId();

  /**
   * Saves a column's minimum width without changing the other columns.
   * @param setting Column setting.
   * @param value Valid CSS minimum width.
   */
  function change(setting: ButtonStyleSetting, value: string): void {
    if (!parsed.root) return;
    try {
      styleHub.change(updateButtonStyle(parsed.root, setting, value));
    } catch (error) {
      notify({ type: 'error', title: 'Style Editor', description: error instanceof Error ? error.message : String(error) });
    }
  }

  return (
    <div className="style-editor style-editor-front">
      <StyleEditorHeader />
      {!snapshot.ready && <p role="status">Loading application stylesheet...</p>}
      {snapshot.storageError && <p className="style-editor-error" role="alert">{snapshot.storageError}</p>}
      {snapshot.validationError && <p className="style-editor-error" role="alert">
        Fix the CSS on the back of this panel before editing controls. The last valid style remains applied.
      </p>}
      <div className="style-editor-min-width-group" role="group" aria-labelledby={titleId}>
        <div id={titleId} className="style-editor-min-width-title">Minimum Width</div>
        <div className="style-editor-placeholder-row">
          {columns.map((column) => {
            const setting = buttonStyleSettings.find((candidate) => candidate.name === `--fray-button-${column}-min-width`)!;
            const shared = root ? buttonStyleValue(root, '--fray-button-min-width') || '0px' : '';
            const sizeFallback = column === 'disabled' && root
              ? buttonStyleValue(root, '--fray-button-medium-min-width') || shared : shared;
            const value = root ? buttonStyleValue(root, setting.name) || sizeFallback : '';
            return (
              <div key={column} className="console-command style-editor-placeholder">
                <Setting setting={setting} value={value} statusToggle
                  disabled={!snapshot.ready || !!snapshot.validationError}
                  onChange={(next) => change(setting, next)} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Renders the raw application button stylesheet on the Style Editor's back.
 * @returns Raw CSS editor.
 */
export function StyleEditorBack(): React.JSX.Element {
  const snapshot = useSyncExternalStore(styleHub.subscribe, styleHub.current);
  const notify = useNotifications();
  return (
    <div className="style-editor style-editor-raw">
      <label htmlFor="style-editor-css">Application / Basic Components / fray_button.css</label>
      <textarea id="style-editor-css" value={snapshot.css} disabled={!snapshot.ready} spellCheck={false}
        onChange={(event) => {
          try {
            styleHub.change(event.target.value);
          } catch (error) {
            notify({ type: 'error', title: 'Style Editor', description: error instanceof Error ? error.message : String(error) });
          }
        }} />
      {snapshot.validationError && <p className="style-editor-error" role="alert">
        {snapshot.validationError} The last valid style remains applied.
      </p>}
      {snapshot.storageError && <p className="style-editor-error" role="alert">{snapshot.storageError}</p>}
    </div>
  );
}
