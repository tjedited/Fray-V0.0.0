/**
 * Renders an editable numeric value that can be adjusted by dragging.
 * @module
 */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { scrollableTextVariantHub } from './component_variant_hub';
import { NativeTextField } from './native_text_field';
import { NativeDropdown, type DropdownOption } from './native_dropdown';
import { constrainScrubbingNumber, formatScrubbingParts, normalizeScrubbingText, parseScrubbingText, splitScrubbingText, type ScrubbingParts, type ScrubbingRules } from './scrubbing_value';
import * as log from './log_manager';

/** Value, behavior, and appearance of a Scrollable Text control. */
export interface NativeScrollableTextProps {
  /** Current numeric value and unit. */
  value: string;
  /** Accepted units, range, step, and precision. */
  rules: ScrubbingRules;
  /** Receives each accepted value. */
  onChange: (value: string) => void;
  /** Registered built-in or custom appearance. */
  variant?: 'fray-scrollable-text-default' | (string & {});
  /** Whether value editing is disabled. */
  disabled?: boolean;
  /** Text shown when the value is unset. */
  placeholder?: string;
  /** Additional validation for the formatted value. */
  validate?: (value: string) => boolean;
  /** Optional nonnumeric choices displayed beside the scrubbable value. */
  keywords?: readonly DropdownOption[];
  /** Whether the displayed value comes from the Default state or CSS defaults. */
  implicit?: boolean;
  /** Preserves an unfinished valid typed value when the control is removed. */
  onUncommittedDraft?: (value: string) => void;
  /** Additional caller or preview class. */
  className?: string;
  /** Accessible name of the value. */
  'aria-label'?: string;
  /** Simulated interaction states for the Style Editor preview. */
  previewState?: {
    hover?: boolean;
    pressed?: boolean;
    focused?: boolean;
    keyboardFocus?: boolean;
  };
}

/**
 * Displays a numeric value that can be dragged or clicked to type.
 * Numeric properties need compact editing without sacrificing units or range limits.
 * The value acts like a draggable dial and switches to a Text Field for direct entry.
 * See {@link NativeTextField} for the independently editable input appearance.
 * @param props Value, rules, appearance, and change handler.
 * @returns The interactive numeric value.
 */
export function NativeScrollableText({ value: stored, rules, onChange, variant = 'fray-scrollable-text-default',
  disabled, placeholder, validate, keywords, implicit, onUncommittedDraft, className, previewState, ...aria }: NativeScrollableTextProps): React.JSX.Element {
  const snapshot = useSyncExternalStore(scrollableTextVariantHub.subscribe, scrollableTextVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown scrollable text variant: ${variant}. Using Fray Scrollable Text Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-scrollable-text-default';
  const customized = resolved.startsWith('custom-');
  const value = normalizeScrubbingText(stored, rules);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const pendingDraft = useRef<{ text: string; valid: boolean } | null>(null);
  const draftHandler = useRef(onUncommittedDraft);
  draftHandler.current = onUncommittedDraft;
  useLayoutEffect(() => () => {
    if (pendingDraft.current?.valid) draftHandler.current?.(pendingDraft.current.text);
  }, []);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: ScrubbingParts; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const hook = className ? `fray-scrubbing-value ${className}` : 'fray-scrubbing-value';

  /**
   * Formats an acceptable draft without changing the saved value.
   * The rules and caller validation together guard the value, like a filter before the registry.
   * See {@link parseScrubbingText} for unit and range handling.
   * @param text Typed text.
   * @returns Formatted value, or null if invalid.
   */
  function acceptedDraft(text: string): string | null {
    const raw = splitScrubbingText(text);
    const parts = parseScrubbingText(text, rules);
    if (!raw || !parts) return null;
    if (validate && !validate(formatScrubbingParts({ number: raw.number, unit: parts.unit }))) return null;
    return formatScrubbingParts(parts);
  }

  /**
   * Commits valid text or restores the stored value after cancellation or an invalid blur.
   * Enter keeps invalid text editable; blur discards it like an abandoned pencil note.
   * See {@link acceptedDraft} for validation.
   * @param commit Whether to attempt a commit.
   * @param revertInvalid Whether an invalid entry should be discarded.
   */
  function finish(commit: boolean, revertInvalid = false): void {
    if (!commit) {
      pendingDraft.current = null;
      setInvalid(false);
      setEditing(false);
      return;
    }
    const next = acceptedDraft(draft);
    if (next === null) {
      if (revertInvalid || !validate) {
        pendingDraft.current = null;
        setInvalid(false);
        setEditing(false);
      } else setInvalid(true);
      return;
    }
    setInvalid(false);
    setEditing(false);
    pendingDraft.current = null;
    onChange(next);
  }

  if (editing) {
    return (
      <NativeTextField variant="fray-text-field-scrollable-text" autoFocus disabled={disabled}
          className={`${hook} fray-scrubbing-value-input`} value={draft} {...aria}
          aria-invalid={invalid}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finish(true);
            if (event.key === 'Escape') finish(false);
          }}
          onChange={(event) => {
            const text = event.target.value;
            const valid = acceptedDraft(text) !== null;
            pendingDraft.current = { text, valid };
            setDraft(text);
            setInvalid(!!validate && !valid);
          }}
          onBlur={() => finish(true, true)} />
    );
  }

  const keyword = !!keywords?.some((option) => option.value === value);
  const button = (
    <button type="button" className={hook} disabled={disabled} {...aria}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}
      onPointerDown={(event) => {
        const start = value === '' || keyword || (implicit && !splitScrubbingText(value))
          ? { number: 0, unit: rules.units[0] ?? '' } : splitScrubbingText(value);
        if (!start || event.button !== 0 || drag.current) return;
        suppressClick.current = false;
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
        if (next !== value && (!validate || validate(next))) onChange(next);
      }}
      onPointerUp={(event) => {
        const state = drag.current;
        if (!state || state.pointerId !== event.pointerId) return;
        drag.current = null;
        suppressClick.current = state.moved;
        if (!state.moved) { setDraft(value); setEditing(true); }
      }}
      onPointerCancel={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onLostPointerCapture={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onClick={(event) => {
        const suppressed = suppressClick.current && event.detail > 0;
        suppressClick.current = false;
        if (!suppressed) { setDraft(value); setEditing(true); }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { setDraft(value); setEditing(true); }
      }}>
      {value || placeholder}
    </button>
  );
  if (!keywords?.length) return button;
  return <span className="fray-scrubbing-with-keywords">{button}
    <NativeDropdown label={`${aria['aria-label'] ?? 'Value'} keywords`} value={keyword ? value : ''}
      options={keywords} disabled={disabled} iconOnly className="fray-scrubbing-keywords" notifyOnReselect={implicit}
      onChange={onChange} />
  </span>;
}
