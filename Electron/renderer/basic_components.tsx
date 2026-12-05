/**
 * Wraps basic UI components with Fray styling hooks and exposes their component props.
 * @module
 */
import React, { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { constrainScrubbingNumber, formatScrubbingParts, normalizeScrubbingText, parseScrubbingText, splitScrubbingText, type ScrubbingParts, type ScrubbingRules } from './scrubbing_value';
import MuiButton, { type ButtonProps } from '@mui/material/Button';
import MuiIconButton, { type IconButtonProps } from '@mui/material/IconButton';
import MuiCheckbox, { type CheckboxProps } from '@mui/material/Checkbox';
import MuiTextField, { type TextFieldProps } from '@mui/material/TextField';
import MuiLink, { type LinkProps } from '@mui/material/Link';
import MuiPaper, { type PaperProps } from '@mui/material/Paper';
import MuiSlider, { type SliderProps } from '@mui/material/Slider';
import MuiTypography, { type TypographyProps } from '@mui/material/Typography';
import MuiAccordion, { type AccordionProps } from '@mui/material/Accordion';
import MuiAccordionSummary from '@mui/material/AccordionSummary';
import MuiAccordionDetails from '@mui/material/AccordionDetails';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { ColorField, type ColorFieldProps } from '@orshot/colorshot/react';
import MuiAutocomplete, { createFilterOptions, type AutocompleteProps } from '@mui/material/Autocomplete';
import MuiSnackbar, { type SnackbarProps } from '@mui/material/Snackbar';

/** Joins a component's stable style hook with the caller's classes. @param hook Fray class. @param className Caller classes. @returns Combined classes. */
function classes(hook: string, className?: string): string {
  return className ? `${hook} ${className}` : hook;
}

/** Renders an MUI button with Fray's style hook. @param props MUI button props. @returns The button. */
export function FrayButton(props: ButtonProps<'a'> & { href: string; component?: 'a' }): React.JSX.Element;
export function FrayButton<C extends React.ElementType = 'button'>(props: ButtonProps<C> & { component?: C }): React.JSX.Element;
export function FrayButton({ className, ...props }: ButtonProps<React.ElementType>): React.JSX.Element {
  return <MuiButton {...props} className={classes('fray-button', className)} />;
}

/** Renders an MUI icon button with Fray's style hook. @param props MUI icon button props. @returns The icon button. */
export function FrayIconButton(props: IconButtonProps<'a'> & { href: string; component?: 'a' }): React.JSX.Element;
export function FrayIconButton<C extends React.ElementType = 'button'>(props: IconButtonProps<C> & { component?: C }): React.JSX.Element;
export function FrayIconButton({ className, ...props }: IconButtonProps<React.ElementType>): React.JSX.Element {
  return <MuiIconButton {...props} className={classes('fray-icon-button', className)} />;
}

/** Renders an MUI checkbox with Fray's style hook. @param props MUI checkbox props. @returns The checkbox. */
export function FrayCheckbox({ className, ...props }: CheckboxProps): React.JSX.Element {
  return <MuiCheckbox {...props} className={classes('fray-checkbox', className)} />;
}

/**
 * Renders an MUI text field with Fray's style hook. A bare field drops the outline, label space and padding so it reads as plain, content-sized text.
 * @param props MUI text field props, plus bare.
 * @returns The text field.
 */
export function FrayTextField({ className, bare, slotProps, ...props }: TextFieldProps & { bare?: boolean }): React.JSX.Element {
  if (!bare) return <MuiTextField {...props} slotProps={slotProps} className={classes('fray-text-field', className)} />;
  const input = typeof slotProps?.input === 'function' ? undefined : slotProps?.input;
  return <MuiTextField {...props} variant="standard" className={classes('fray-text-field fray-text-field-bare', className)}
    slotProps={{ ...slotProps, input: { ...input, disableUnderline: true } as object }} />;
}

/** Renders an MUI link with Fray's style hook. @param props MUI link props. @returns The link. */
export function FrayLink<C extends React.ElementType = 'a'>({ className, ...props }: LinkProps<C> & { component?: C }): React.JSX.Element {
  return <MuiLink {...props} className={classes('fray-link', className)} />;
}

/** Renders an MUI paper surface with Fray's style hook. @param props MUI paper props. @returns The paper surface. */
export function FrayPaper<C extends React.ElementType = 'div'>({ className, ...props }: PaperProps<C> & { component?: C }): React.JSX.Element {
  return <MuiPaper {...props} className={classes('fray-paper', className)} />;
}

/** Props for the color picker field: Colorshot's field props, where onChange receives only finished changes. */
export type FrayColorFieldProps = Omit<ColorFieldProps, 'onChange' | 'onChangeComplete' | 'value' | 'defaultValue'> & {
  /** Current color or gradient as a CSS string. */
  value: string;
  /** Receives the CSS string once each change is done (not while dragging), so callers can save it. */
  onChange: (value: string) => void;
};

/**
 * Renders a Colorshot color field (a trigger that opens a picker popover) with Fray's style hook; the picker follows the drag live while onChange fires once per finished change.
 * @param props Colorshot field props plus the value and its change handler.
 * @returns The color field.
 */
export function FrayColorField({ value, onChange, className, ...props }: FrayColorFieldProps): React.JSX.Element {
  const [live, setLive] = useState(value);
  const [dragged, setDragged] = useState(false);
  if (!dragged && live !== value) setLive(value);
  return (
    <ColorField {...props} className={classes('fray-color-field', className)} value={live}
      onChange={(next) => { setDragged(true); setLive(next); }}
      onChangeComplete={(next) => { setDragged(false); setLive(next); onChange(next); }} />
  );
}

/** Props for an accordion: MUI's accordion props, with the heading and body given directly. */
export type FrayAccordionProps = Omit<AccordionProps, 'children' | 'title'> & {
  /** Heading shown on the summary bar that toggles the accordion. */
  title: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Renders an MUI accordion with Fray's style hooks, combining its summary and details into one component.
 * @param props MUI accordion props plus the title and body.
 * @returns The accordion.
 */
export function FrayAccordion({ title, children, className, ...props }: FrayAccordionProps): React.JSX.Element {
  return (
    <MuiAccordion disableGutters square elevation={0} {...props} className={classes('fray-accordion', className)}>
      <MuiAccordionSummary className="fray-accordion-summary" expandIcon={<ExpandMoreIcon />}>{title}</MuiAccordionSummary>
      <MuiAccordionDetails className="fray-accordion-details">{children}</MuiAccordionDetails>
    </MuiAccordion>
  );
}

/** Props for the slider variations that show a scrubbing value, which edits text such as "50%" within the rules' units and limits. */
export interface FrayScrubbingSliderProps {
  /** "value" shows only the scrubbing value; "bar-value" shows the bar and dragger with the scrubbing value at the right. */
  variant: 'value' | 'bar-value';
  /** Current value as text, such as "0.4" or "50%". */
  value: string;
  /** Accepted units, limits and step; the bar needs both min and max. */
  rules: ScrubbingRules;
  /** Receives each accepted value as text. */
  onValueChange: (value: string) => void;
  /** Whether the "bar-value" bar highlights the strip to the left of the dragger; defaults to true. */
  strip?: boolean;
  /** Content shown between the bar and the value in the "bar-value" variant; the bar shrinks to make room. */
  adornment?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * Tells scrubbing slider props from plain MUI slider props.
 * @param props Slider props.
 * @returns Whether a scrubbing variation was requested.
 */
function isScrubbingSlider(props: FrayScrubbingSliderProps | SliderProps<React.ElementType>): props is FrayScrubbingSliderProps {
  const variant = (props as { variant?: string }).variant;
  return variant === 'value' || variant === 'bar-value';
}

/**
 * Renders an MUI slider with Fray's style hook. Its variations are the bar and dragger alone (the default), a bar with a scrubbing value at its right (variant "bar-value"), and the scrubbing value alone (variant "value").
 * @param props MUI slider props, or scrubbing slider props when a variant is given.
 * @returns The slider.
 */
export function FraySlider(props: FrayScrubbingSliderProps): React.JSX.Element;
export function FraySlider<C extends React.ElementType = 'span', Value extends number | readonly number[] = number | number[]>(props: SliderProps<C, {}, Value> & { component?: C }): React.JSX.Element;
export function FraySlider(props: FrayScrubbingSliderProps | SliderProps<React.ElementType>): React.JSX.Element {
  if (!isScrubbingSlider(props)) {
    const { className, ...rest } = props;
    return <MuiSlider {...rest} className={classes('fray-slider', className)} />;
  }
  const { variant, value, rules, onValueChange, strip = true, adornment, disabled, className, 'aria-label': label } = props;
  if (variant === 'value') {
    return <ScrubbingValue value={value} rules={rules} onChange={onValueChange} disabled={disabled}
      className={classes('fray-slider-value', className)} aria-label={label} />;
  }
  const shown = normalizeScrubbingText(value, rules);
  const parts = splitScrubbingText(shown);
  return (
    <span className={classes('fray-slider-with-value', className)}>
      <MuiSlider className="fray-slider" aria-label={label} disabled={disabled} track={strip ? 'normal' : false}
        value={parts?.number ?? rules.min ?? 0} min={rules.min ?? 0} max={rules.max ?? 100} step={rules.step}
        onChange={(_event, next) => {
          if (typeof next === 'number' && parts) onValueChange(formatScrubbingParts({ number: constrainScrubbingNumber(next, rules), unit: parts.unit }));
        }} />
      {adornment}
      <ScrubbingValue value={value} rules={rules} onChange={onValueChange} disabled={disabled}
        className="fray-slider-value" aria-label={label ? `${label} value` : undefined} />
    </span>
  );
}

/**
 * Renders a number that looks like a link (a building block of the slider's value variations): drag it (right/up increases, left/down decreases) to scrub, or click it to type.
 * Pointer capture keeps a drag active outside the value, and losing capture or releasing the button ends it.
 * @param props.value Current value as text, such as "0.4" or "50%".
 * @param props.rules Accepted units, limits and step.
 * @param props.onChange Receives each accepted value as text.
 * @returns The scrubbing value.
 */
function ScrubbingValue({ value: stored, rules, onChange, disabled, className, ...aria }: {
  value: string;
  rules: ScrubbingRules;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}): React.JSX.Element {
  const value = normalizeScrubbingText(stored, rules);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: ScrubbingParts; moved: boolean } | null>(null);
  const hook = classes('fray-scrubbing-value', className);

  /** Commits typed text when it is acceptable and leaves edit mode. @param commit Whether to keep the text. */
  function finish(commit: boolean): void {
    setEditing(false);
    const parts = commit ? parseScrubbingText(draft, rules) : null;
    if (parts) onChange(formatScrubbingParts(parts));
  }

  if (editing) {
    return (
      <FrayTextField bare autoFocus className={`${hook} fray-scrubbing-value-input`} value={draft}
        slotProps={{
          htmlInput: {
            ...aria,
            onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
            onKeyDown: (event: React.KeyboardEvent) => {
              if (event.key === 'Enter') finish(true);
              if (event.key === 'Escape') finish(false);
            },
          },
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)} />
    );
  }

  return (
    <button type="button" className={hook} disabled={disabled} {...aria}
      onPointerDown={(event) => {
        const start = splitScrubbingText(value);
        if (!start || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start, moved: false };
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state || state.pointerId !== event.pointerId) return;
        if ((event.buttons & 1) === 0) { drag.current = null; return; }
        const distance = (event.clientX - state.x) - (event.clientY - state.y);
        if (!state.moved && Math.abs(event.clientX - state.x) + Math.abs(event.clientY - state.y) < 3) return;
        state.moved = true;
        const number = constrainScrubbingNumber(state.start.number + distance * rules.step, rules);
        const next = formatScrubbingParts({ number, unit: state.start.unit });
        if (next !== value) onChange(next);
      }}
      onPointerUp={(event) => {
        const state = drag.current;
        if (!state || state.pointerId !== event.pointerId) return;
        drag.current = null;
        if (!state.moved) { setDraft(value); setEditing(true); }
      }}
      onPointerCancel={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onLostPointerCapture={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { setDraft(value); setEditing(true); }
      }}>
      {value}
    </button>
  );
}

/** Renders MUI typography with Fray's style hook. @param props MUI typography props. @returns The typography element. */
export function FrayTypography<C extends React.ElementType = 'span'>({ className, ...props }: TypographyProps<C> & { component?: C }): React.JSX.Element {
  return <MuiTypography {...props} className={classes('fray-typography', className)} />;
}

/** Renders an MUI snackbar with Fray's style hook. @param props MUI snackbar props. @returns the snackbar. */
export function FraySnackbar({ className, ...props }: SnackbarProps): React.JSX.Element {
  return <MuiSnackbar {...props} className={classes('fray-snackbar', className)} />;
}

/** Row height shared by the windowed list and its CSS, in pixels. */
const AUTOCOMPLETE_ROW_HEIGHT = 28;
/** Rows rendered beyond each edge of the visible window. */
const AUTOCOMPLETE_OVERSCAN = 6;
/** Row height the windowed listbox lays out with. */
const RowHeightContext = createContext(AUTOCOMPLETE_ROW_HEIGHT);

/**
 * Listbox that mounts only the options in view, so thousands of options stay cheap.
 * Skipped rows are replaced by padding so the scrollbar still spans the whole list.
 */
const WindowedListbox = React.forwardRef<HTMLUListElement, React.HTMLAttributes<HTMLElement> & { ownerState?: unknown }>(function WindowedListbox(
  // ownerState is MUI-internal and must not reach the DOM.
  { children, style, onScroll, ownerState: _ownerState, ...props },
  ref
) {
  const rowHeight = useContext(RowHeightContext);
  const rows = React.Children.toArray(children);
  const element = useRef<HTMLUListElement | null>(null);
  const [view, setView] = useState({ top: 0, height: 400 });

  /** Records the scroll position and viewport height, updating state only when they changed. */
  const measure = React.useCallback((): void => {
    const list = element.current;
    if (!list) return;
    const next = { top: list.scrollTop, height: Math.min(list.clientHeight || 400, globalThis.innerHeight) };
    setView((old) => (old.top === next.top && old.height === next.height ? old : next));
  }, []);
  useLayoutEffect(() => {
    const list = element.current;
    if (!list) return undefined;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [measure]);

  // The ref must keep its identity: MUI resets the list's scroll position to the top whenever its ref callback is called again.
  const setRef = React.useCallback((node: HTMLUListElement | null) => {
    element.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  const first = Math.max(0, Math.floor(view.top / rowHeight) - AUTOCOMPLETE_OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / rowHeight) + AUTOCOMPLETE_OVERSCAN);
  // Spacer rows stand in for the skipped options so the scrollbar spans the whole list without padding that would distort the measured height.
  return (
    <ul
      {...props}
      ref={setRef}
      onScroll={(event) => { measure(); onScroll?.(event as React.UIEvent<HTMLElement>); }}
      style={{ maxHeight: 'var(--fray-autocomplete-available, 40vh)', overflow: 'auto', ...style }}
    >
      <li role="presentation" aria-hidden="true" data-spacer="top" style={{ height: first * rowHeight }} />
      {rows.slice(first, last)}
      <li role="presentation" aria-hidden="true" data-spacer="bottom" style={{ height: (rows.length - last) * rowHeight }} />
    </ul>
  );
});

/** Props for FrayAutocomplete: MUI Autocomplete with plain string options. Only listed options can be chosen; typed text searches the list and reverts to the chosen option on blur. */
export type FrayAutocompleteProps = Omit<AutocompleteProps<string, false, false, false>, 'options' | 'freeSolo' | 'renderInput' | 'multiple'> & {
  /** Choices offered while typing. */
  options: readonly string[];
  /** Label shown on the text field. */
  label?: string;
  /** Placeholder shown while empty. */
  placeholder?: string;
  /** Attributes for the text input, such as aria-label. */
  inputProps?: React.InputHTMLAttributes<HTMLInputElement>;
  /** Mounts only visible rows; turn off for short lists. Defaults to true. */
  windowed?: boolean;
  /** Height of each row in pixels when windowed. Defaults to 28. */
  rowHeight?: number;
};

/**
 * Renders an MUI Autocomplete combo box with Fray's style hook. Only listed options can be chosen.
 * @param props Autocomplete props plus options, label, placeholder, windowed and rowHeight.
 * @returns The combo box.
 */
export function FrayAutocomplete({
  options, label, placeholder, inputProps, windowed = true, rowHeight = AUTOCOMPLETE_ROW_HEIGHT,
  className, slotProps, onHighlightChange, ...props
}: FrayAutocompleteProps): React.JSX.Element {
  const listbox = useRef<HTMLElement | null>(null);
  const shown = useRef<readonly string[]>(options);
  const filter = useRef(createFilterOptions<string>()).current;
  return (
    <RowHeightContext.Provider value={rowHeight}>
      <MuiAutocomplete<string, false, false, false>
        {...props}
        options={options as string[]}
        className={classes('fray-autocomplete', className)}
        filterOptions={(all, state) => (shown.current = (props.filterOptions ?? filter)(all, state))}
        slots={windowed ? { listbox: WindowedListbox, ...props.slots } : props.slots}
        slotProps={{
          ...slotProps,
          popper: {
            placement: 'bottom-start',
            className: 'fray-autocomplete-popper',
            modifiers: [
              // The list always opens below the field and is capped to the space left beneath it.
              { name: 'flip', enabled: false },
              {
                name: 'fray-available-height',
                enabled: true,
                phase: 'beforeWrite',
                requires: ['computeStyles'],
                fn: ({ state }: { state: { rects: { reference: { y: number; height: number } }; elements: { popper: HTMLElement } } }) => {
                  const below = globalThis.innerHeight - state.rects.reference.y - state.rects.reference.height - 8;
                  state.elements.popper.style.setProperty('--fray-autocomplete-available', `${Math.max(below, AUTOCOMPLETE_ROW_HEIGHT * 3)}px`);
                },
              },
            ],
            ...(typeof slotProps?.popper === 'object' ? slotProps.popper : {}),
          } as object,
          listbox: {
            ...(typeof slotProps?.listbox === 'object' ? slotProps.listbox : {}),
            ref: listbox,
            className: 'fray-autocomplete-listbox',
            style: { ['--fray-autocomplete-row-height' as string]: `${rowHeight}px` },
          } as object,
        }}
        onHighlightChange={(event, option, reason) => {
          onHighlightChange?.(event, option, reason);
          // Keyboard navigation cannot scroll to rows that are not mounted, so scroll to the row by position.
          const list = listbox.current;
          const index = option === null ? -1 : shown.current.indexOf(option);
          if (windowed && reason === 'keyboard' && list && index >= 0) {
            const top = index * rowHeight;
            if (top < list.scrollTop) list.scrollTop = top;
            else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
          }
        }}
        renderInput={(params) => <FrayTextField {...params} label={label} placeholder={placeholder} size={props.size}
          slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, ...inputProps } }} />}
      />
    </RowHeightContext.Provider>
  );
}
