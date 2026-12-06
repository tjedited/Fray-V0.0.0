/**
 * Renders editable text with searchable, virtualized suggestions.
 * @module
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { autocompleteVariantHub } from './component_variant_hub';
import * as log from './log_manager';

/** Controlled text and suggestions for an Autocomplete. */
export interface NativeAutocompleteProps {
  /** Accessible input name. */
  label: string;
  /** Current editable text. */
  value: string;
  /** Suggested values, in display order. */
  options: readonly string[];
  /** Receives text as it is edited. */
  onChange: (value: string) => void;
  /** Receives a chosen suggestion. */
  onSelect: (value: string) => void;
  /** Called when the input loses focus. */
  onBlur?: () => void;
  /** Whether interaction is disabled. */
  disabled?: boolean;
  /** Whether the text is invalid. */
  invalid?: boolean;
  /** Placeholder for an empty value. */
  placeholder?: string;
  /** Registered built-in or custom variant. */
  variant?: 'fray-autocomplete-default' | (string & {});
  /** Additional input class. */
  className?: string;
  /** Simulated interaction states for the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
}

const listProperties = [
  '--fray-autocomplete-list-background', '--fray-autocomplete-list-color', '--fray-autocomplete-list-border',
  '--fray-autocomplete-list-radius', '--fray-autocomplete-option-highlight', '--fray-autocomplete-option-padding',
  '--fray-autocomplete-row-height',
] as const;
const overscan = 6;

/**
 * Displays free-form text alongside a filtered, windowed suggestion list.
 * A portal avoids clipped panels and windowing keeps large font lists responsive.
 * Typing edits the text; choosing a suggestion is separate so callers can serialize it.
 * See {@link autocompleteVariantHub} for the independently editable appearance.
 * @param props Text, suggestions, callbacks, and variant.
 * @returns An editable combobox and its suggestion list.
 */
export function NativeAutocomplete({ label, value, options, onChange, onSelect, onBlur, disabled = false,
  invalid, placeholder, variant = 'fray-autocomplete-default', className, previewState }: NativeAutocompleteProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(autocompleteVariantHub.subscribe, autocompleteVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown autocomplete variant: ${variant}. Using Fray Autocomplete Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-autocomplete-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(-1);
  const [view, setView] = React.useState({ top: 0, height: 240, rowHeight: 28 });
  const visible = open && !disabled;
  const matches = React.useMemo(() => {
    const needle = query.trim().replace(/^["']/, '').toLocaleLowerCase();
    return needle ? options.filter((option) => option.toLocaleLowerCase().includes(needle)) : options;
  }, [options, query]);
  const first = Math.max(0, Math.floor(view.top / view.rowHeight) - overscan);
  const last = Math.min(matches.length, Math.ceil((view.top + view.height) / view.rowHeight) + overscan);

  React.useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  React.useLayoutEffect(() => {
    if (!visible) return;
    /** Positions the popup and copies editable list properties from the input. */
    function position(): void {
      const field = input.current;
      const menu = list.current;
      if (!field || !menu) return;
      if (!field.isConnected || !field.getClientRects().length) { setOpen(false); return; }
      const bounds = field.getBoundingClientRect();
      const style = getComputedStyle(field);
      for (const property of listProperties) menu.style.setProperty(property, style.getPropertyValue(property));
      menu.style.font = style.font;
      const height = style.getPropertyValue('--fray-autocomplete-row-height').trim();
      const parsed = /^\d+(?:\.\d+)?px$/.test(height) ? Number.parseFloat(height) : 28;
      const rowHeight = parsed > 0 ? parsed : 28;
      const below = Math.max(0, innerHeight - bounds.bottom - 8);
      const above = Math.max(0, bounds.top - 8);
      const topSide = below < Math.min(matches.length * rowHeight, 160) && above > below;
      menu.style.maxHeight = `${Math.min(240, topSide ? above : below)}px`;
      menu.style.minWidth = `${Math.min(bounds.width, Math.max(0, innerWidth - 16))}px`;
      menu.style.maxWidth = `${Math.max(0, innerWidth - 16)}px`;
      menu.style.left = `${Math.max(8, Math.min(bounds.left, innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${topSide ? Math.max(8, bounds.top - menu.offsetHeight) : bounds.bottom}px`;
      setView((old) => old.top === menu.scrollTop && old.height === menu.clientHeight && old.rowHeight === rowHeight ?
        old : { top: menu.scrollTop, height: menu.clientHeight, rowHeight });
    }
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    const observer = new ResizeObserver(position);
    if (input.current) observer.observe(input.current);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [visible, matches.length, snapshot, previewState]);

  React.useEffect(() => {
    if (!visible) return;
    /** Closes suggestions when a pointer press lands outside the control. @param event Pointer event. */
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !input.current?.contains(event.target) && !list.current?.contains(event.target))
        setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [visible]);

  /** Opens all suggestions without replacing the existing text. */
  function show(): void {
    setQuery('');
    setActive(-1);
    setOpen(true);
  }

  /** Selects a suggestion while retaining input focus. @param option Chosen suggestion. */
  function choose(option: string): void {
    onSelect(option);
    input.current?.focus();
    setOpen(false);
  }

  /** Navigates or selects suggestions while leaving ordinary text editing intact. @param event Input key event. */
  function keyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && visible) { event.preventDefault(); setOpen(false); return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key === 'Enter' && visible && active >= 0 && active < matches.length) {
      event.preventDefault();
      choose(matches[active]);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (!visible) { show(); return; }
    if (!matches.length) return;
    const next = event.key === 'ArrowDown' ? Math.min(matches.length - 1, active + 1) :
      active < 0 ? matches.length - 1 : Math.max(0, active - 1);
    setActive(next);
    const menu = list.current;
    if (menu) {
      const top = next * view.rowHeight;
      if (top < menu.scrollTop) menu.scrollTop = top;
      else if (top + view.rowHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = top + view.rowHeight - menu.clientHeight;
      setView((old) => ({ ...old, top: menu.scrollTop }));
    }
  }

  return <>
    <input ref={input} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={visible}
      aria-controls={visible ? `${id}-list` : undefined}
      aria-activedescendant={visible && active >= first && active < last ? `${id}-option-${active}` : undefined}
      aria-invalid={invalid} value={value} disabled={disabled} placeholder={placeholder} autoComplete="off"
      onFocus={show} onClick={() => { if (!visible) show(); }}
      onChange={(event) => {
        const next = event.target.value;
        onChange(next);
        setQuery(next);
        setActive(-1);
        if (list.current) list.current.scrollTop = 0;
        setView((old) => ({ ...old, top: 0 }));
        setOpen(true);
      }}
      onKeyDown={keyDown} onBlur={() => { setOpen(false); onBlur?.(); }}
      className={className ? `fray-native-autocomplete ${className}` : 'fray-native-autocomplete'}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined} />
    {visible && createPortal(<div ref={list} id={`${id}-list`} className="fray-native-autocomplete-list" role="listbox"
      aria-label={label} onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        setView((old) => old.top === top ? old : { ...old, top });
      }}>
      {!matches.length && <div role="presentation" className="fray-native-autocomplete-option">No matches</div>}
      <div role="presentation" style={{ height: first * view.rowHeight }} />
      {matches.slice(first, last).map((option, offset) => {
        const index = first + offset;
        return <div key={`${index}:${option}`} id={`${id}-option-${index}`} role="option"
          aria-selected={index === active} aria-setsize={matches.length} aria-posinset={index + 1}
          data-active={index === active ? '' : undefined} className="fray-native-autocomplete-option"
          style={{ height: view.rowHeight }} onPointerMove={() => setActive(index)}
          onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>{option}</div>;
      })}
      <div role="presentation" style={{ height: (matches.length - last) * view.rowHeight }} />
    </div>, document.body)}
  </>;
}
