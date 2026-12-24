/**
 * Renders an adjustable angle dial and optional numeric value.
 * @module
 */
import React from 'react';
import { angleVariantHub } from './component_variant_hub';
import { NativeScrollableText } from './native_scrollable_text';
import * as log from './log_functions';

/** Controlled angle dial, optional numeric editor, and registered appearance. */
export interface NativeAngleProps {
  /** Current angle in degrees; zero points up and increases clockwise. */
  value: number;
  /** Receives each accepted angle in degrees. */
  onValueChange: (value: number) => void;
  /** Accessible name shared by the dial and numeric editor. */
  label: string;
  /** Shows Scrollable Text to the right of the dial. */
  showValue?: boolean;
  /** Disables both controls. */
  disabled?: boolean;
  /** Registered built-in or custom dial appearance. */
  variant?: 'fray-angle-default' | (string & {});
  /** Extra dial class, used by the Style Editor preview. */
  className?: string;
  /** Simulated interaction states for the Style Editor preview. */
  previewState?: { hover?: boolean; pressed?: boolean; focused?: boolean; keyboardFocus?: boolean };
}

/**
 * Presents a circular direction control with optional numeric editing.
 * Angles need both direct visual manipulation and accessible precise entry.
 * Pointer coordinates turn the needle like a compass; keyboard arrows adjust by one degree.
 * See {@link NativeScrollableText} for the optional adjacent value.
 * @param props Controlled value, change handler, and appearance.
 * @returns The dial and optional numeric editor.
 */
export function NativeAngle({ value, onValueChange, label, showValue = false, disabled, variant = 'fray-angle-default',
  className, previewState }: NativeAngleProps): React.JSX.Element {
  const snapshot = React.useSyncExternalStore(angleVariantHub.subscribe, angleVariantHub.current);
  const found = snapshot.variants.find((candidate) => candidate.id === variant);
  React.useEffect(() => {
    if (snapshot.ready && !found) log.electronError(`Unknown angle variant: ${variant}. Using Fray Angle Default.`);
  }, [found, snapshot.ready, variant]);
  const resolved = found?.id ?? 'fray-angle-default';
  const angle = ((value % 360) + 360) % 360;
  const pointerCenter = React.useRef<{ x: number; y: number } | null>(null);
  /**
   * Converts the pointer's position around the dial into a clockwise angle.
   * The center has no direction, so it leaves the value unchanged.
   * @param event Pointer interacting with the dial.
   */
  function setFromPointer(event: React.PointerEvent<HTMLButtonElement>): void {
    if (!pointerCenter.current) return;
    const x = event.clientX - pointerCenter.current.x;
    const y = event.clientY - pointerCenter.current.y;
    if (x === 0 && y === 0) return;
    onValueChange((Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360);
  }
  return <span className="fray-angle-control">
    <button type="button" role="slider" aria-label={`${label} dial`} aria-valuemin={0} aria-valuemax={359}
      aria-valuenow={angle} aria-valuetext={`${angle} degrees`} disabled={disabled}
      className={className ? `fray-native-angle ${className}` : 'fray-native-angle'}
      data-fray-variant={resolved} data-fray-custom={resolved.startsWith('custom-') ? '' : undefined}
      data-preview-hover={previewState?.hover ? '' : undefined}
      data-preview-pressed={previewState?.pressed ? '' : undefined}
      data-preview-focused={previewState?.focused ? '' : undefined}
      data-preview-keyboard-focus={previewState?.keyboardFocus ? '' : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        pointerCenter.current = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
        event.currentTarget.setPointerCapture(event.pointerId);
        setFromPointer(event);
      }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setFromPointer(event); }}
      onLostPointerCapture={() => { pointerCenter.current = null; }}
      onKeyDown={(event) => {
        const delta = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 :
          event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0;
        if (delta) {
          event.preventDefault();
          onValueChange((angle + delta + 360) % 360);
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          onValueChange(event.key === 'Home' ? 0 : 359);
        }
      }}>
      <span className="fray-native-angle-indicator" style={{ transform: `rotate(${angle}deg)` }} />
    </button>
    {showValue && <NativeScrollableText aria-label={label} disabled={disabled} value={`${value}°`}
      rules={{ units: ['°'], step: 1, decimals: 10 }}
      onChange={(text) => onValueChange(Number.parseFloat(text))} />}
  </span>;
}
