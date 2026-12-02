import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { gsap } from 'gsap';
import CssIcon from '@mui/icons-material/Css';
import CssOutlinedIcon from '@mui/icons-material/CssOutlined';
import { FrayAccordion, FrayButton, FrayIconButton, FraySlider, FrayTextField } from './basic_components';
import { parseScrubbingText, type ScrubbingRules } from './scrubbing_value';
import { buttonStyleSettings, buttonStyleValue, parseButtonStyle, updateButtonStyle, type ButtonStyleSetting } from './button_style';
import { styleHub } from './style_hub';
import { useNotifications } from './notifications';

/**
 * Renders one editable :root setting, retaining incomplete field input locally. A CSS toggle beside it swaps a graphical control (select or scrubbing value) for free-form CSS.
 * @param setting CSS setting.
 * @param value Current stylesheet value.
 * @param disabled Whether editing is unavailable.
 * @param onChange Applies a validated setting value.
 * @returns A setting control.
 */
function Setting({ setting, value, disabled, onChange }: {
  setting: ButtonStyleSetting;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}): React.JSX.Element {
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
    setError('');
    onChange(next);
  }

  const transforms = ['none', 'capitalize', 'uppercase', 'lowercase', 'full-width'];
  const isTransform = setting.property === 'text-transform';
  const scrubbing = scrubbingSettings[setting.name] ?? null;
  const scrubRules = scrubbing?.rules ?? null;
  const hasGraphical = isTransform || scrubRules !== null;
  // A value the graphical control cannot show can only be edited as CSS.
  const representable = isTransform ? transforms.includes(draft)
    : scrubRules !== null && parseScrubbingText(draft, scrubRules) !== null;
  const showCss = !hasGraphical || custom || !representable;
  const compact = scrubRules !== null && (showCss || scrubbing?.variant === 'value');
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
  }, [inside]);

  useEffect(() => {
    if (revealed) unfurl.current?.play();
    else unfurl.current?.reverse();
  }, [revealed]);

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
    <div className={`style-editor-setting${scrubRules ? ' style-editor-setting-scrubbing' : ''}${compact ? ' style-editor-setting-compact' : ''}`}
      onFocus={(event) => setFocused(event.target.matches(':focus-visible'))} onBlur={() => setFocused(false)}>
      {inside ? null : toggle}
      <div className="style-editor-setting-control"
        onMouseEnter={() => setOverInput(true)} onMouseLeave={() => setOverInput(false)}>
        {isTransform && !showCss ? (
          <select id={`style-${setting.name}`} aria-label={setting.title} value={draft} disabled={disabled}
            onChange={(event) => change(event.target.value)}>
            {transforms.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        ) : scrubRules && !showCss ? (
          <FraySlider variant={scrubbing?.variant ?? 'value'} aria-label={setting.title} value={draft} rules={scrubRules} disabled={disabled}
            adornment={scrubbing?.variant === 'bar-value' ? toggle : undefined} onValueChange={change} />
        ) : (
          <FrayTextField id={`style-${setting.name}`} className="style-editor-css-field" value={draft} size="small" bare={!!scrubRules} fullWidth={!scrubRules} disabled={disabled}
            placeholder="Not set" error={!!error} helperText={scrubRules ? undefined : error || undefined}
            slotProps={{ htmlInput: { 'aria-label': setting.title, title: error || undefined } }}
            onChange={(event) => change(event.target.value)}
            onBlur={() => { if (!draft.trim()) { setDraft(value); setError(''); } }} />
        )}
      </div>
    </div>
  );
}

/** Settings edited with a slider variation, and the units and limits each accepts. */
const scrubbingSettings: Record<string, { variant: 'value' | 'bar-value'; rules: ScrubbingRules }> = {
  '--fray-button-disabled-opacity': { variant: 'bar-value', rules: { units: ['%'], min: 0, max: 100, step: 1, decimals: 2, plainScale: 100 } },
  '--fray-button-min-width': { variant: 'value', rules: { units: ['px', '%'], min: 0, step: 1, decimals: 2 } },
  '--fray-button-border-radius': { variant: 'value', rules: { units: ['px', '%'], min: 0, step: 1, decimals: 2 } },
  '--fray-button-border-width': { variant: 'value', rules: { units: ['px'], min: 0, step: 1, decimals: 2 } },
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

/** Renders the shared column titles. @returns The column heading row. */
function ColumnHeadings(): React.JSX.Element {
  return (
    <div className="style-editor-row style-editor-columns" aria-hidden="true">
      <span />
      {columns.map((column) => <span key={column}>{column}</span>)}
    </div>
  );
}

/**
 * Renders the button preview and graphical controls on the Style Editor's front.
 * @returns Button style settings.
 */
export function StyleEditorFront(): React.JSX.Element {
  const snapshot = useSyncExternalStore(styleHub.subscribe, styleHub.current);
  const parsed = useMemo(() => parseButtonStyle(snapshot.css), [snapshot.css]);
  const notify = useNotifications();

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
    <div className="style-editor style-editor-front">
      <div className="style-editor-header">
      <h3>Application / Basic Components / Button</h3>
      <ColumnHeadings />
      <div className="style-editor-preview" aria-label="Button preview">
        {variants.map((variant) => (
          <div className="style-editor-row style-editor-preview-row" key={variant}>
            <span className="style-editor-row-title">{variant}</span>
            {sizes.map((size) => <FrayButton key={size} variant={variant} size={size}>Button</FrayButton>)}
            <FrayButton variant={variant} disabled>Button</FrayButton>
          </div>
        ))}
      </div>
      </div>
      <div className="style-editor-controls">
      {!snapshot.ready && <p role="status">Loading application stylesheet...</p>}
      {snapshot.storageError && <p className="style-editor-error" role="alert">{snapshot.storageError}</p>}
      {snapshot.validationError && <p className="style-editor-error" role="alert">
        Fix the CSS on the back of this panel before editing controls. The last valid style remains applied.
      </p>}
      <p>These controls edit top-level <code>:root</code> variables. Other CSS rules may override them.</p>
      {['General', 'Colors', 'Typography', 'Sizes', 'Padding'].map((group) => (
        <FrayAccordion key={group} title={group} defaultExpanded>
          {groupRows(group).map((row) => (
            <div className="style-editor-row" key={row.title}>
              <span className="style-editor-row-title">{row.title}</span>
              {row.cells.map(({ setting, column }) => (
                <div key={setting.name} className="style-editor-cell"
                  style={{ gridColumn: column ? columns.indexOf(column) + 2 : '2 / -1' }}>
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
