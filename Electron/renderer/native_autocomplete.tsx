/**
 * Renders editable text with searchable, virtualized suggestions.
 * @module
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { autocompleteVariantHub, containerVariantHub } from './component_variant_hub';
import { NativeContainer } from './native_container';
import { NativeTextField, type NativeTextFieldVariant } from './native_text_field';
import { copyNativeMenuTypography, nativeMenuHost, positionNativeMenu } from './native_menu_placement';
import { useNativeMenuMotion } from './native_menu_motion';
import { useNativeMenuEdit } from './native_menu_edit';
import * as log from './log_functions';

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
  /** Called after the input receives focus. */
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  /** Called after suggestion keyboard handling. */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** Focus the input when mounted. */
  autoFocus?: boolean;
  /** Whether interaction is disabled. */
  disabled?: boolean;
  /** Whether the text is invalid. */
  invalid?: boolean;
  /** Keeps exact typed text visible while the input is focused, even if the caller normalizes it. */
  preserveInputWhileFocused?: boolean;
  /** Placeholder for an empty value. */
  placeholder?: string;
  /** Size to the current text when closed or fill the available parent width. */
  widthMode?: 'options' | 'fill';
  /** Registered built-in or custom variant. */
  variant?: 'fray-autocomplete-default' | (string & {});
  /** Additional input class. */
  className?: string;
  /** Optional Text Field appearance for the editable input. */
  textFieldVariant?: NativeTextFieldVariant;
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
 * Clicking toggles suggestions while native text selection and typing remain available.
 * Arrows preview suggestions through the caller's serializer; closing saves the final menu edit.
 * The input and shared list Containers have independently editable appearances.
 * See {@link autocompleteVariantHub} and {@link containerVariantHub}.
 * @param props Text, suggestions, callbacks, and variant.
 * @returns An editable combobox and its suggestion list.
 */
export function NativeAutocomplete({ label, value, options, onChange, onSelect, onBlur, onFocus, onKeyDown, autoFocus, disabled = false,
  invalid, preserveInputWhileFocused = false, placeholder, widthMode = 'options', variant = 'fray-autocomplete-default',
  className, textFieldVariant, previewState }: NativeAutocompleteProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(autocompleteVariantHub.subscribe, autocompleteVariantHub.current);
  const containers = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown autocomplete variant: ${variant}. Using Fray Autocomplete Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-autocomplete-default';
  const customized = resolved.startsWith('custom-');
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const measure = React.useRef<HTMLDivElement>(null);
  const pointerStart = React.useRef<{ x: number; y: number } | null>(null);
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(-1);
  const [focused, setFocused] = React.useState(false);
  const [typedValue, setTypedValue] = React.useState(value);
  const lastValue = React.useRef(value);
  const pendingTypedChange = React.useRef(false);
  const displayedValue = preserveInputWhileFocused && focused ? typedValue : value;
  const [view, setView] = React.useState({ top: 0, height: 240, rowHeight: 28, paddingTop: 0 });
  const visible = open && !disabled;
  const preview = useNativeMenuEdit(visible);
  const shown = useNativeMenuMotion(input, list, visible, widthMode, options, displayedValue || placeholder || '', 240, true);
  const matches = React.useMemo(() => {
    const needle = query.trim().replace(/^["']/, '').toLocaleLowerCase();
    return needle ? options.filter((option) => option.toLocaleLowerCase().includes(needle)) : options;
  }, [options, query]);
  const first = Math.max(0, Math.floor((view.top - view.paddingTop) / view.rowHeight) - overscan);
  const last = Math.max(0, Math.min(matches.length, Math.ceil((view.top - view.paddingTop + view.height) / view.rowHeight) + overscan));

  React.useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  React.useLayoutEffect(() => {
    if (!preserveInputWhileFocused || !focused) {
      if (typedValue !== value) setTypedValue(value);
    } else if (value !== lastValue.current && !pendingTypedChange.current) setTypedValue(value);
    pendingTypedChange.current = false;
    lastValue.current = value;
  });
  React.useLayoutEffect(() => {
    if (!shown) return;
    /** Positions the popup and preserves legacy input-specific list overrides. */
    function position(): void {
      const field = input.current;
      const menu = list.current;
      const sample = measure.current;
      if (!field || !menu || !sample || !menu.parentElement) return;
      if (!field.isConnected || !field.getClientRects().length) { setOpen(false); return; }
      const style = getComputedStyle(field);
      for (const property of listProperties) menu.style.setProperty(property, style.getPropertyValue(property));
      copyNativeMenuTypography(style, menu.parentElement);
      for (const [property, legacy] of [
        ['background', '--fray-autocomplete-list-background'], ['color', '--fray-autocomplete-list-color'],
        ['border-color', '--fray-autocomplete-list-border'], ['border-radius', '--fray-autocomplete-list-radius'],
      ]) menu.style.setProperty(property, style.getPropertyValue(legacy));
      menu.toggleAttribute('data-legacy-option-padding', !!style.getPropertyValue('--fray-autocomplete-option-padding').trim());
      menu.toggleAttribute('data-legacy-option-highlight', !!style.getPropertyValue('--fray-autocomplete-option-highlight').trim());
      menu.toggleAttribute('data-legacy-radius', !!style.getPropertyValue('--fray-autocomplete-list-radius').trim());
      const legacyHeight = style.getPropertyValue('--fray-autocomplete-row-height').trim();
      menu.toggleAttribute('data-legacy-row-height', !!legacyHeight);
      if (legacyHeight) {
        const parsed = /^\d+(?:\.\d+)?px$/.test(legacyHeight) ? Number.parseFloat(legacyHeight) : 28;
        menu.style.setProperty('--fray-autocomplete-row-height', `${parsed > 0 ? parsed : 28}px`);
      }
      const sampleStyle = getComputedStyle(sample);
      const measured = Number.parseFloat(sampleStyle.height) + (sampleStyle.boxSizing === 'border-box' ? 0 :
        Number.parseFloat(sampleStyle.paddingTop) + Number.parseFloat(sampleStyle.paddingBottom) +
        Number.parseFloat(sampleStyle.borderTopWidth) + Number.parseFloat(sampleStyle.borderBottomWidth));
      const rowHeight = measured > 0 ? measured : 28;
      positionNativeMenu(field, menu, matches.length * rowHeight, 240);
      const paddingTop = Number.parseFloat(getComputedStyle(menu).paddingTop);
      setView((old) => old.top === menu.scrollTop && old.height === menu.clientHeight &&
        old.rowHeight === rowHeight && old.paddingTop === paddingTop ?
        old : { top: menu.scrollTop, height: menu.clientHeight, rowHeight, paddingTop });
    }
    position();
    window.addEventListener('resize', position);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    });
    if (input.current) observer.observe(input.current);
    if (measure.current) observer.observe(measure.current);
    if (list.current) observer.observe(list.current);
    const field = input.current;
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', position);
      if (field) {
        delete field.dataset.menuSide;
        delete field.dataset.menuJoin;
        delete field.dataset.menuOutlineJoin;
        delete field.dataset.menuRowRight;
      }
    };
  }, [shown, matches.length, snapshot, containers, previewState, invalid]);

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

  React.useLayoutEffect(() => {
    const menu = list.current;
    if (!visible || !menu || active < 0 || active >= matches.length) return;
    /** Reveals the active virtual row as the list unfolds, keeping the panel's scroll position intact. */
    function reveal(): void {
      if (!menu || !menu.clientHeight) return;
      const top = view.paddingTop + active * view.rowHeight;
      if (top < menu.scrollTop) menu.scrollTop = top;
      else if (top + view.rowHeight > menu.scrollTop + menu.clientHeight)
        menu.scrollTop = top + view.rowHeight - menu.clientHeight;
      setView((old) => old.top === menu.scrollTop ? old : { ...old, top: menu.scrollTop });
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [visible, shown, active, matches.length, view.paddingTop, view.rowHeight]);

  /** Opens all suggestions at the current value without replacing the editable text. */
  function show(): void {
    setQuery('');
    setActive(options.findIndex((option) =>
      option.toLocaleLowerCase() === displayedValue.trim().toLocaleLowerCase()));
    setOpen(true);
  }

  /**
   * Previews a suggestion while retaining input focus, optionally closing its menu.
   * Persistence owners save the final ticket on close; see {@link useNativeMenuEdit}.
   * @param option Chosen suggestion.
   * @param close Whether this choice confirms and closes the list.
   */
  function choose(option: string, close = true): void {
    if (preserveInputWhileFocused) {
      setTypedValue(option);
      pendingTypedChange.current = true;
    }
    preview(() => onSelect(option));
    input.current?.focus();
    if (close) setOpen(false);
  }

  /** Previews arrow-key choices while leaving ordinary text editing intact. @param event Input key event. */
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
      active < 0 ? matches.length - 1 : Math.min(matches.length - 1, Math.max(0, active - 1));
    setActive(next);
    choose(matches[next], false);
  }

  const Input = textFieldVariant ? NativeTextField : 'input';
  return <>
    <span className="fray-native-autocomplete-control" data-width-mode={widthMode}>
    <Input {...(textFieldVariant ? { variant: textFieldVariant } : {})} ref={input} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={visible}
      aria-controls={visible ? `${id}-list` : undefined}
      aria-activedescendant={visible && active >= first && active < last ? `${id}-option-${active}` : undefined}
      aria-invalid={invalid} value={displayedValue} disabled={disabled} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus}
      onFocus={(event) => {
        if (preserveInputWhileFocused) { setFocused(true); setTypedValue(value); }
        if (autoFocus) show();
        onFocus?.(event);
      }}
      onPointerDown={(event) => { pointerStart.current = { x: event.clientX, y: event.clientY }; }}
      onClick={(event) => {
        const start = pointerStart.current;
        pointerStart.current = null;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
        if (visible) setOpen(false); else show();
      }}
      onChange={(event) => {
        const next = event.target.value;
        if (preserveInputWhileFocused) {
          setTypedValue(next);
          pendingTypedChange.current = true;
        }
        if (visible || document.activeElement === event.currentTarget) preview(() => onChange(next));
        else onChange(next);
        setQuery(next);
        setActive(-1);
        if (list.current) list.current.scrollTop = 0;
        setView((old) => ({ ...old, top: 0 }));
        if (document.activeElement === event.currentTarget) setOpen(true);
      }}
      onKeyDown={(event) => { keyDown(event); onKeyDown?.(event); }} onBlur={() => {
        setOpen(false);
        if (preserveInputWhileFocused) setFocused(false);
        onBlur?.();
      }}
      className={className ? `fray-native-autocomplete ${className}` : 'fray-native-autocomplete'}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined} />
    <span className="fray-native-menu-indicator" aria-hidden="true" />
    </span>
    {shown && createPortal(<div className="fray-native-menu-portal"><NativeContainer ref={list} variant="fray-container-autocomplete-list"
      id={`${id}-list`} className="fray-native-autocomplete-list" role="listbox"
      aria-label={label} aria-hidden={!visible || undefined} onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        setView((old) => old.top === top ? old : { ...old, top });
      }}>
      <NativeContainer ref={measure} variant="fray-container-autocomplete-option" aria-hidden="true"
        className="fray-native-autocomplete-option fray-native-autocomplete-measure">Sample</NativeContainer>
      <div className="fray-native-menu-content">
      {!matches.length && <NativeContainer variant="fray-container-autocomplete-option" role="presentation"
        className="fray-native-autocomplete-option">No matches</NativeContainer>}
      <div role="presentation" style={{ height: first * view.rowHeight }} />
      {matches.slice(first, last).map((option, offset) => {
        const index = first + offset;
        return <NativeContainer key={`${index}:${option}`} variant="fray-container-autocomplete-option"
          id={`${id}-option-${index}`} role="option"
          aria-selected={index === active} aria-setsize={matches.length} aria-posinset={index + 1}
          data-active={index === active ? '' : undefined} className="fray-native-autocomplete-option"
          style={{ height: view.rowHeight, boxSizing: 'border-box' }} onPointerMove={() => setActive(index)}
          onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>{option}</NativeContainer>;
      })}
      <div role="presentation" style={{ height: (matches.length - last) * view.rowHeight }} />
      </div>
    </NativeContainer></div>, nativeMenuHost(input.current))}
  </>;
}
