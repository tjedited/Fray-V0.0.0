/**
 * Wraps basic UI components with Fray styling hooks and exposes their component props.
 * @module
 */
import React from 'react';
import { constrainScrubbingNumber, formatScrubbingParts, normalizeScrubbingText, splitScrubbingText, type ScrubbingRules } from './scrubbing_value';
import { NativeScrollableText } from './native_scrollable_text';
import { NativeSlider } from './native_slider';
import type { DropdownOption } from './native_dropdown';

/** Joins a component's stable style hook with the caller's classes. @param hook Fray class. @param className Caller classes. @returns Combined classes. */
function classes(hook: string, className?: string): string {
  return className ? `${hook} ${className}` : hook;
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
  /** Text shown when the value is unset. */
  placeholder?: string;
  /** Additional validation for formatted values. */
  validate?: (value: string) => boolean;
  /** Optional keyword suggestions when editing the numeric value. */
  keywords?: readonly DropdownOption[];
  /** Whether keyword choices should expose an autocomplete dropdown. */
  showKeywordSuggestions?: boolean;
  /** Size the keyword-enabled value to its content or fill its parent. */
  widthMode?: 'options' | 'fill';
  /** Whether the shown value comes from the cascade rather than an authored declaration. */
  implicit?: boolean;
  /** Preserves unfinished valid text when the value control is removed. */
  onUncommittedDraft?: (value: string) => void;
  /** Content shown between the bar and the value in the "bar-value" variant; the bar shrinks to make room. */
  adornment?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * Renders a native numeric editing composition.
 * The "bar-value" composition combines a native slider and Scrollable Text; "value" shows only the latter.
 * Combining both controls keeps numeric properties editable by dragging or typing.
 * See {@link NativeSlider} for the standalone native bar.
 * @param props Scrubbing slider props.
 * @returns The slider.
 */
export function FraySlider(props: FrayScrubbingSliderProps): React.JSX.Element {
  const { variant, value, rules, onValueChange, strip = true, adornment, disabled, placeholder, validate, keywords,
    showKeywordSuggestions, widthMode, implicit, onUncommittedDraft, className, 'aria-label': label } = props;
  if (variant === 'value') {
    return <NativeScrollableText value={value} rules={rules} onChange={onValueChange} disabled={disabled}
      placeholder={placeholder} validate={validate} keywords={keywords} showKeywordSuggestions={showKeywordSuggestions}
      widthMode={widthMode} implicit={implicit} onUncommittedDraft={onUncommittedDraft}
      className={classes('fray-slider-value', className)} aria-label={label} />;
  }
  const shown = normalizeScrubbingText(value, rules);
  const parts = splitScrubbingText(shown);
  return (
    <span className={classes('fray-slider-with-value', className)}>
      <NativeSlider className="fray-slider" aria-label={label} disabled={disabled} strip={strip}
        value={parts?.number ?? rules.min ?? 0} min={rules.min ?? 0} max={rules.max ?? 100} step={rules.step}
        onValueChange={(next) => {
          if (parts) onValueChange(formatScrubbingParts({ number: constrainScrubbingNumber(next, rules), unit: parts.unit }));
        }} />
      {adornment}
      <NativeScrollableText value={value} rules={rules} onChange={onValueChange} disabled={disabled}
        placeholder={placeholder} validate={validate} keywords={keywords} showKeywordSuggestions={showKeywordSuggestions}
        widthMode={widthMode} implicit={implicit} onUncommittedDraft={onUncommittedDraft}
        className="fray-slider-value" aria-label={label ? `${label} value` : undefined} />
    </span>
  );
}
