/**
 * Renders editable select-only dropdowns with portaled option lists.
 * @module
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { containerVariantHub, dropdownVariantHub } from './component_variant_hub';
import { NativeContainer } from './native_container';
import { copyNativeMenuTypography, nativeMenuHost, positionNativeMenu } from './native_menu_placement';
import { useNativeMenuMotion } from './native_menu_motion';
import * as log from './log_functions';

/** One selectable dropdown option. */
export interface DropdownOption {
  /** Stable value returned to the caller. */
  value: string;
  /** Visible option text. */
  label: string;
  /** Whether this option cannot be selected. */
  disabled?: boolean;
}

/** Controlled value and appearance of a Dropdown Menu. */
export type NativeDropdownProps = {
  /** Accessible control name. */
  label: string;
  /** Available choices, in display order. */
  options: readonly DropdownOption[];
  /** Whether interaction is disabled. */
  disabled?: boolean;
  /** Text shown when a single selection is empty. */
  placeholder?: string;
  /** Show only the dropdown indicator while retaining the accessible label. */
  iconOnly?: boolean;
  /** Size to the selected option when closed or fill the available parent width. */
  widthMode?: 'options' | 'fill';
  /** Registered built-in or custom variant. */
  variant?: 'fray-dropdown-default' | (string & {});
  /** Additional class on the trigger. */
  className?: string;
  /** Additional class on the portaled option list. */
  listClassName?: string;
  /** Simulated trigger states for the Style Editor. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
} & (
  | { /** Single selection. */ multiple?: false; /** Selected value. */ value: string;
      /** Notify when the selected option is chosen again. */ notifyOnReselect?: boolean;
      /** Receives the selected value. */ onChange: (value: string) => void }
  | { /** Multiple independent selections. */ multiple: true; /** Selected values. */ value: readonly string[];
      /** Receives all selected values. */ onChange: (values: string[]) => void }
);

const listProperties = [
  '--fray-dropdown-list-background', '--fray-dropdown-list-color', '--fray-dropdown-list-border',
  '--fray-dropdown-list-radius', '--fray-dropdown-list-padding', '--fray-dropdown-list-shadow',
  '--fray-dropdown-option-padding', '--fray-dropdown-option-color', '--fray-dropdown-option-highlight',
  '--fray-dropdown-option-selected', '--fray-dropdown-option-disabled-opacity',
] as const;

/**
 * Renders a controlled single- or multi-select combobox and an independently styled option list.
 * The trigger fits its selection when closed or fills its parent, while a portaled list avoids clipping.
 * Shared Container variants style its options.
 * Keyboard navigation moves a highlight like a native select; see {@link containerVariantHub}.
 * @param props Current value, choices, callbacks, and variant.
 * @returns A dropdown trigger and, when open, its list.
 */
export function NativeDropdown(props: NativeDropdownProps): React.JSX.Element {
  const { label, value, options, disabled = false, placeholder, iconOnly = false, widthMode = 'options',
    variant = 'fray-dropdown-default', className, listClassName, previewState } = props;
  const snapshot = React.useSyncExternalStore(dropdownVariantHub.subscribe, dropdownVariantHub.current);
  const containers = React.useSyncExternalStore(containerVariantHub.subscribe, containerVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown dropdown variant: ${variant}. Using Fray Dropdown Menu Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-dropdown-default';
  const customized = resolved.startsWith('custom-');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(typeof value === 'string' ? value : value[0] ?? '');
  const trigger = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const typeahead = React.useRef({ text: '', time: 0 });
  const id = React.useId();
  const selectedValues = typeof value === 'string' ? [value] : value;
  const selected = selectedValues.map((item) => options.find((option) => option.value === item)?.label ?? item);
  const activeIndex = options.findIndex((option) => option.value === active && !option.disabled);
  const visible = open && !disabled;
  const displayed = props.multiple ? selected.join(', ') || 'Select' : selected[0] || placeholder || props.value;
  const labels = React.useMemo(() => options.map((option) => option.label), [options]);
  const shown = useNativeMenuMotion(trigger, list, visible, iconOnly ? 'fill' : widthMode,
    labels, displayed, Infinity, !iconOnly);

  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  React.useLayoutEffect(() => {
    if (!shown) return;
    /** Positions the list and preserves any legacy trigger-specific list overrides. */
    function position(): void {
      const button = trigger.current;
      const menu = list.current;
      if (!button || !menu || !menu.parentElement) return;
      if (!button.isConnected || !button.getClientRects().length) { setOpen(false); return; }
      const style = getComputedStyle(button);
      for (const property of listProperties) menu.style.setProperty(property, style.getPropertyValue(property));
      copyNativeMenuTypography(style, menu.parentElement);
      for (const [property, legacy] of [
        ['background', '--fray-dropdown-list-background'], ['color', '--fray-dropdown-list-color'],
        ['border-color', '--fray-dropdown-list-border'], ['border-radius', '--fray-dropdown-list-radius'],
        ['padding', '--fray-dropdown-list-padding'], ['box-shadow', '--fray-dropdown-list-shadow'],
      ]) menu.style.setProperty(property, style.getPropertyValue(legacy));
      for (const suffix of ['padding', 'color', 'highlight', 'selected', 'disabled-opacity'])
        menu.toggleAttribute(`data-legacy-option-${suffix}`, !!style.getPropertyValue(`--fray-dropdown-option-${suffix}`).trim());
      menu.toggleAttribute('data-legacy-radius', !!style.getPropertyValue('--fray-dropdown-list-radius').trim());
      positionNativeMenu(button, menu, menu.scrollHeight, Infinity, !iconOnly);
    }
    position();
    window.addEventListener('resize', position);
    const observer = new ResizeObserver(position);
    if (trigger.current) observer.observe(trigger.current);
    const button = trigger.current;
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      if (button) {
        delete button.dataset.menuSide;
        delete button.dataset.menuJoin;
        delete button.dataset.menuOutlineJoin;
        delete button.dataset.menuRowRight;
      }
    };
  }, [shown, snapshot, containers, previewState, options, iconOnly]);

  React.useEffect(() => {
    if (!visible) return;
    /** Closes the list on an outside pointer press. @param event Pointer event. */
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !list.current?.contains(event.target))
        setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [visible]);

  React.useEffect(() => {
    if (visible && activeIndex >= 0)
      document.getElementById(`${id}-option-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [visible, activeIndex, id]);

  /** Opens with the selected or first enabled choice highlighted. */
  function show(): void {
    setActive(options.find((option) => selectedValues.includes(option.value) && !option.disabled)?.value ??
      options.find((option) => !option.disabled)?.value ?? '');
    setOpen(true);
  }

  /** Selects a valid option and returns focus to the trigger. @param option Chosen option. */
  function choose(option: DropdownOption): void {
    if (option.disabled) return;
    if (props.multiple) {
      props.onChange(props.value.includes(option.value)
        ? props.value.filter((item) => item !== option.value) : [...props.value, option.value]);
    } else {
      setOpen(false);
      if (option.value !== props.value || props.notifyOnReselect) props.onChange(option.value);
    }
    trigger.current?.focus();
  }

  /** Handles native-like navigation and selection. @param event Trigger key event. */
  function keyDown(event: React.KeyboardEvent<HTMLButtonElement>): void {
    const enabled = options.filter((option) => !option.disabled);
    if (event.key === 'Escape' && visible) { event.preventDefault(); setOpen(false); return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (visible) { const choice = options[activeIndex]; if (choice) choose(choice); }
      else show();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!enabled.length) return;
      if (!visible) { show(); return; }
      const index = enabled.findIndex((option) => option.value === active);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 :
        event.key === 'ArrowDown' ? Math.min(enabled.length - 1, index + 1) : Math.max(0, index - 1);
      setActive(enabled[next].value);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const now = Date.now();
      const text = now - typeahead.current.time < 700 ? typeahead.current.text + event.key : event.key;
      typeahead.current = { text: text.toLocaleLowerCase(), time: now };
      const match = enabled.find((option) => option.label.toLocaleLowerCase().startsWith(typeahead.current.text));
      if (match) { setActive(match.value); setOpen(true); }
    }
  }

  return <>
    <button ref={trigger} type="button" value={typeof value === 'string' ? value : undefined} role="combobox" aria-label={label} aria-expanded={visible}
      aria-controls={visible ? `${id}-list` : undefined}
      aria-activedescendant={visible && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
      aria-haspopup="listbox" disabled={disabled} onKeyDown={keyDown}
      onClick={() => { if (visible) setOpen(false); else show(); }}
      onBlur={(event) => { if (!list.current?.contains(event.relatedTarget)) setOpen(false); }}
      className={className ? `fray-native-dropdown ${className}` : 'fray-native-dropdown'}
      data-width-mode={widthMode}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}>
      <span className="fray-native-menu-indicator" aria-hidden="true" />
      {!iconOnly && <span className="fray-native-dropdown-content">
        <span className="fray-native-dropdown-value">
          {displayed}
        </span>
      </span>}
    </button>
    {shown && createPortal(<div className="fray-native-menu-portal"><NativeContainer ref={list} variant="fray-container-autocomplete-list"
      id={`${id}-list`} className={listClassName ? `fray-native-dropdown-list ${listClassName}` : 'fray-native-dropdown-list'}
      role="listbox" aria-label={label}
      aria-hidden={!visible || undefined} aria-multiselectable={props.multiple || undefined}>
      <div className="fray-native-menu-content">
      {options.map((option, index) => <NativeContainer key={option.value} variant="fray-container-autocomplete-option"
        id={`${id}-option-${index}`}
        role="option" data-value={option.value} aria-selected={selectedValues.includes(option.value)} aria-disabled={option.disabled || undefined}
        data-active={index === activeIndex ? '' : undefined} className="fray-native-dropdown-option"
        onPointerMove={() => { if (!option.disabled) setActive(option.value); }}
        onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>{option.label}</NativeContainer>)}
      </div>
    </NativeContainer></div>, nativeMenuHost(trigger.current))}
  </>;
}
