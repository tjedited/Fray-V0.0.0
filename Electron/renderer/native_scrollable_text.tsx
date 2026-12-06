/**
 * Renders an editable numeric value that can be adjusted by dragging.
 * @module
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { scrollableTextVariantHub } from './component_variant_hub';
import { NativeTextField } from './native_text_field';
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
  disabled, className, previewState, ...aria }: NativeScrollableTextProps): React.JSX.Element {
  const snapshot = useSyncExternalStore(scrollableTextVariantHub.subscribe, scrollableTextVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown scrollable text variant: ${variant}. Using Fray Scrollable Text Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-scrollable-text-default';
  const customized = resolved.startsWith('custom-') || snapshot.builtInOverrides.some((item) => item.id === resolved);
  const value = normalizeScrubbingText(stored, rules);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: ScrubbingParts; moved: boolean } | null>(null);
  const hook = className ? `fray-scrubbing-value ${className}` : 'fray-scrubbing-value';

  /** Commits valid typed text and leaves edit mode. @param commit Whether to keep the text. */
  function finish(commit: boolean): void {
    setEditing(false);
    const parts = commit ? parseScrubbingText(draft, rules) : null;
    if (parts) onChange(formatScrubbingParts(parts));
  }

  if (editing) {
    return (
      <NativeTextField variant="fray-text-field-scrollable-text" autoFocus disabled={disabled}
        className={`${hook} fray-scrubbing-value-input fray-text-field-bare`} value={draft} {...aria}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') finish(true);
          if (event.key === 'Escape') finish(false);
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)} />
    );
  }

  return (
    <button type="button" className={hook} disabled={disabled} {...aria}
      data-fray-variant={resolved} data-fray-custom={customized ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}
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
