/**
 * Renders Fray's color and gradient picker using the shared color editing engine.
 * @module
 */
import React from 'react';
import { createPortal } from 'react-dom';
import RepeatIcon from '@mui/icons-material/Repeat';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { convert, createPicker, formatColor, gradientAngle, gradientCenter, parseColor, toHexDigits, toSrgb,
  type Color, type PickerMode } from '@orshot/colorshot';
import { NativeContainer } from './native_container';
import { NativeDropdown } from './native_dropdown';
import { NativeScrollableText } from './native_scrollable_text';
import { NativeAngle } from './native_angle';
import { NativeTextField } from './native_text_field';
import { copyNativeMenuTypography, nativeMenuHost, positionNativeMenu } from './native_menu_placement';
import { useNativeMenuMotion } from './native_menu_motion';
import { parseRecentColors, rememberRecentColor } from './color_recent';
import { styleWorkbenchHub } from './style_workbench_hub';

/** Props for the portaled picker and its controlled color engine. */
export interface NativeColorPickerProps {
  label: string;
  value: string;
  modes: readonly PickerMode[];
  alpha: boolean;
  format: 'rgb' | 'hsl';
  onFormatChange: (format: 'rgb' | 'hsl') => void;
  open: boolean;
  anchor: React.RefObject<HTMLElement | null>;
  trigger: React.RefObject<HTMLElement | null>;
  recentEnabled: boolean;
  eyedropper: React.RefObject<(() => void) | null>;
  onClose: () => void;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
  onInteractionEnd: (value: string) => void;
  onRecentError: (message: string) => void;
}

/** Unprefixed hexadecimal colors accepted by the picker. */
const unprefixedHex = /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Edits a hexadecimal color while keeping unfinished text local.
 * Invalid input reverts on blur instead of overwriting the selected color.
 * Like a pencil note, it becomes permanent only after validation; see {@link NativeColorPicker}.
 * @param props Label, value, and validation callback.
 * @returns One accessible input.
 */
function PickerHexInput({ label, value, onCommit }: {
  label: string; value: string; onCommit: (value: string) => string | null;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState(value);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const cancel = React.useRef(false);
  React.useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  return <NativeTextField aria-label={label} className="fray-color-picker-hex" value={draft} aria-invalid={invalid || undefined}
    onFocus={(event) => { setEditing(true); event.currentTarget.select(); }}
    onClick={(event) => event.currentTarget.select()}
    onPaste={(event) => {
      const input = event.currentTarget;
      const text = event.clipboardData.getData('text/plain').trim();
      if (input.selectionStart === 0 && input.selectionEnd === input.value.length && unprefixedHex.test(text)) {
        event.preventDefault();
        setDraft(`#${text}`);
        setInvalid(false);
      }
    }}
    onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
    onBlur={() => {
      if (!cancel.current) setDraft(draft === value ? value : onCommit(draft) ?? value);
      cancel.current = false;
      setEditing(false);
      setInvalid(false);
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const accepted = draft === value ? value : onCommit(draft);
        if (accepted !== null) { setDraft(accepted); cancel.current = true; event.currentTarget.blur(); }
        else setInvalid(true);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        setDraft(value);
        cancel.current = true;
        event.currentTarget.blur();
      }
    }} />;
}

/**
 * Opens a Fray-styled color surface, preserving the engine's live/commit boundary.
 * A portal avoids clipped panels and a shared container keeps the picker consistent with menus.
 * Color and gradient controls work like a palette and its adjustable paint stops.
 * The rail adds stops by click or Insert; a stop can be removed by right-click or Delete.
 * See {@link createPicker} for color conversion and gradient serialization.
 * @param props Picker state, allowed modes, placement, and callbacks.
 * @returns The portaled picker while it is opening or visible.
 */
export function NativeColorPicker({ label, value, modes, alpha, format, onFormatChange, open, anchor, trigger, recentEnabled, eyedropper: eyedropperAction,
  onClose, onChange, onComplete, onInteractionEnd, onRecentError }: NativeColorPickerProps): React.ReactPortal | null {
  const callbacks = React.useRef({ onChange, onComplete, onInteractionEnd });
  callbacks.current = { onChange, onComplete, onInteractionEnd };
  const emitted = React.useRef(value);
  const pendingLive = React.useRef(false);
  const engineCallbacks = React.useMemo(() => ({
    onChange: (next: string) => { pendingLive.current = true; emitted.current = next; callbacks.current.onChange(next); },
    onChangeComplete: (next: string) => { pendingLive.current = false; emitted.current = next; callbacks.current.onComplete(next); },
  }), []);
  const [store] = React.useState(() => createPicker({ value, modes, ...engineCallbacks }));
  const state = React.useSyncExternalStore(store.subscribe, store.getState);
  const workbench = React.useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.currentIfInitialized);
  const [error, setError] = React.useState('');
  const panel = React.useRef<HTMLDivElement>(null);
  const numericGesture = React.useRef({ active: false, changed: false });
  const areaPointer = React.useRef<number | null>(null);
  const stopPositionGesture = React.useRef({ active: false, changed: false });
  const stopDrag = React.useRef<{ id: string; pointerId: number; offset: number } | null>(null);
  const [stopDragOrder, setStopDragOrder] = React.useState<string[] | null>(null);
  const recentSession = React.useRef({ open: false, color: '', pending: '' });
  const shown = useNativeMenuMotion(anchor, panel, open, 'fill', [], '', Infinity, true);
  React.useLayoutEffect(() => { store.setOptions({ modes, ...engineCallbacks }); }, [store, modes, engineCallbacks]);
  React.useEffect(() => { if (value !== emitted.current) { emitted.current = value; store.setValue(value); } }, [store, value]);
  React.useEffect(() => {
    if (!open && pendingLive.current) {
      areaPointer.current = null;
      finish(true);
    }
  }, [open]);
  React.useEffect(() => {
    const session = recentSession.current;
    if (open && !session.open) {
      session.open = true;
      session.color = formatColor(store.getState().color, 'hex');
      session.pending = '';
    } else if (!open && session.open) {
      session.open = false;
      if (recentEnabled && session.pending) {
        try {
          rememberRecentColor(session.pending);
          onRecentError('');
        } catch (problem) {
          onRecentError(problem instanceof Error ? problem.message : String(problem));
        }
      }
      session.pending = '';
    }
  }, [open, recentEnabled, onRecentError, store]);
  React.useLayoutEffect(() => {
    if (!shown || !anchor.current || !panel.current) return;
    const control = anchor.current;
    const menu = panel.current;
    const place = (): void => {
      if (!control.isConnected) { onClose(); return; }
      if (menu.parentElement) copyNativeMenuTypography(getComputedStyle(control), menu.parentElement);
      positionNativeMenu(control, menu, menu.scrollHeight);
    };
    place();
    window.addEventListener('resize', place);
    const observer = new ResizeObserver(place);
    observer.observe(control);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      delete control.dataset.menuSide;
      delete control.dataset.menuJoin;
      delete control.dataset.menuOutlineJoin;
      delete control.dataset.menuRowRight;
    };
  }, [shown, anchor, onClose]);
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || trigger.current?.contains(event.target) || panel.current?.contains(event.target)) return;
      const lists = panel.current?.querySelectorAll<HTMLElement>('[aria-controls]') ?? [];
      if (Array.from(lists).some((item) => document.getElementById(item.getAttribute('aria-controls') ?? '')?.contains(event.target as Node))) return;
      onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, onClose, trigger]);

  /**
   * Completes an interaction and tracks changed colors for the next picker close.
   * The engine suppresses redundant commits, so unchanged live edits still need an end notification.
   * Geometry-only edits do not add a color; see {@link rememberRecentColor}.
   * @param remember Whether the interaction edited a color rather than gradient geometry.
   */
  function finish(remember = false): void {
    store.commit();
    if (pendingLive.current) {
      pendingLive.current = false;
      callbacks.current.onInteractionEnd(store.getState().value);
    }
    if (!remember) return;
    const color = formatColor(store.getState().color, 'hex');
    const session = recentSession.current;
    if (color !== session.color) session.pending = color;
    session.color = color;
  }
  /**
   * Adds a stop only when its displayed percentage is unoccupied.
   * A single marker per position keeps the rail usable like a map with distinct pins.
   * See {@link moveGradientStop} for moving existing markers.
   * @param offset Requested position from zero to one.
   */
  function addGradientStop(offset: number): void {
    const position = Math.round(offset * 100);
    if (store.getState().offsets.some((item) => Math.round(item * 100) === position)) return;
    store.addStop(position / 100);
    finish();
  }
  /**
   * Moves a stop while preserving distinct positions when only two remain.
   * The last pair cannot merge without producing an invalid gradient.
   * Other collisions are resolved on release; see {@link resolveStopOverlap}.
   * @param id Stop being moved.
   * @param offset Requested position from zero to one.
   */
  function moveGradientStop(id: string, offset: number): void {
    const current = store.getState();
    const position = Math.round(offset * 100);
    if (current.stops.length <= 2 && current.stops.some((stop, index) =>
      stop.id !== id && Math.round(current.offsets[index] * 100) === position)) return;
    store.moveStop(id, position / 100);
  }
  /**
   * Merges stops at a moved marker's position, retaining the moved marker.
   * Waiting until release allows a marker to pass others without deleting them.
   * If the last two would overlap, the moved marker returns to a nearby free percentage.
   * See {@link moveGradientStop} for the two-stop guard.
   * @param id Stop whose final position is being resolved.
   */
  function resolveStopOverlap(id: string): void {
    let current = store.getState();
    const selected = current.stops.findIndex((stop) => stop.id === id);
    if (selected < 0) return;
    const position = Math.round(current.offsets[selected] * 100);
    const collisions = current.stops.filter((stop, index) =>
      stop.id !== id && Math.round(current.offsets[index] * 100) === position);
    for (const stop of collisions) {
      if (current.stops.length <= 2) break;
      store.removeStop(stop.id);
      current = store.getState();
    }
    if (current.stops.some((stop, index) => stop.id !== id && Math.round(current.offsets[index] * 100) === position)) {
      const occupied = new Set(current.offsets.map((offset) => Math.round(offset * 100)));
      for (let distance = 1; distance <= 100; distance++) {
        const available = [position - distance, position + distance].find((candidate) =>
          candidate >= 0 && candidate <= 100 && !occupied.has(candidate));
        if (available !== undefined) { store.moveStop(id, available / 100); break; }
      }
    }
  }
  /**
   * Resolves a scrubbed stop position when its pointer gesture finishes.
   * The selected marker stays authoritative through the gesture; see {@link resolveStopOverlap}.
   */
  function finishStopPositionGesture(): void {
    const changed = stopPositionGesture.current.changed;
    stopPositionGesture.current = { active: false, changed: false };
    if (!changed) return;
    const id = store.getState().selectedStopId;
    if (!id) throw new Error('Cannot finish moving a gradient stop without a selection.');
    resolveStopOverlap(id);
    finish();
  }
  /**
   * Applies a pointer location to the saturation and brightness plane.
   * Coordinates are clamped to the plane, like moving a marker across a color chart.
   * The chosen hue is retained even when the previous color was achromatic.
   * @param event Pointer interacting with the plane.
   */
  function setArea(event: React.PointerEvent<HTMLDivElement>): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    store.setHsva({ h: pickerHsva.h, s: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      v: 1 - Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) });
  }
  /**
   * Finishes the color-plane gesture even when the pointer is cancelled or capture is lost.
   * The last visible color is retained, matching the numeric controls.
   * @param event Pointer ending the gesture.
   */
  function finishArea(event: React.PointerEvent<HTMLDivElement>): void {
    if (areaPointer.current !== event.pointerId) return;
    areaPointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    finish(true);
  }
  /**
   * Updates one color channel while retaining all other channels and opacity.
   * Achromatic colors retain the hue and black-point saturation chosen in the picker.
   * @param index Channel index.
   * @param text User-supplied channel.
   */
  function channel(index: number, text: string): void {
    const number = Number(text);
    const current = store.getState();
    const source = convert(current.color, format === 'hsl' ? 'hsl' : 'srgb');
    const next: Color = { ...source, coords: [...source.coords] };
    if (format === 'hsl') {
      if (!Number.isFinite(next.coords[0])) next.coords[0] = current.hsva.h;
      if (current.hsva.v === 0 && current.color.space !== 'hsl') next.coords[1] = current.hsva.s * 100;
    }
    next.coords[index] = format === 'hsl' ? number : number / 255;
    store.setColor(next);
    colorChanged();
  }
  /**
   * Completes typed edits immediately and defers drag commits until release.
   * Scrollable Text emits live updates while its pointer is captured; see {@link finishNumericGesture}.
   */
  function colorChanged(): void {
    if (numericGesture.current.active) numericGesture.current.changed = true;
    else finish(true);
  }
  /**
   * Completes a numeric drag after its final live value has been applied.
   * The shared Scrollable Text control reports movement independently of persistence.
   */
  function finishNumericGesture(): void {
    const changed = numericGesture.current.changed;
    numericGesture.current = { active: false, changed: false };
    if (changed) finish(true);
  }
  /**
   * Selects a color from the screen through Chromium's native eyedropper.
   * Cancellation leaves the existing color unchanged.
   */
  async function eyedropper(): Promise<void> {
    const EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } = Reflect.get(window, 'EyeDropper');
    if (typeof EyeDropper !== 'function') {
      setError('Screen color picking is not available on this platform.');
      return;
    }
    try {
      const result = await new EyeDropper().open();
      const color = parseColor(result.sRGBHex);
      if (!color) throw new Error('The selected screen color is invalid.');
      store.setColor(color.color, { keepAlpha: true });
      finish(true);
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === 'AbortError') return;
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }
  React.useLayoutEffect(() => {
    eyedropperAction.current = () => { void eyedropper(); };
    return () => { eyedropperAction.current = null; };
  });
  if (!shown) return null;
  const rgb = toSrgb(state.color).map((part) => String(Math.round(part * 255)));
  const hslCoords = [...convert(state.color, 'hsl').coords];
  if (!Number.isFinite(hslCoords[0])) hslCoords[0] = state.hsva.h;
  if (state.hsva.v === 0 && state.color.space !== 'hsl') hslCoords[1] = state.hsva.s * 100;
  // Black has no unique HSV saturation, so retain the chosen HSL saturation for the plane.
  const pickerHsva = { ...state.hsva,
    h: Number.isFinite(hslCoords[0]) ? hslCoords[0] : 0,
    s: state.hsva.v === 0 && state.color.space === 'hsl' ? hslCoords[1] / 100 : state.hsva.s };
  const hsl = hslCoords.map((part) => String(Math.round((Number.isFinite(part) ? part : 0) * 100) / 100));
  const currentChannels = format === 'hsl' ? hsl : rgb;
  let recent: readonly string[] = [];
  let recentError = recentEnabled ? workbench?.error ?? '' : '';
  if (recentEnabled && workbench) {
    try { recent = parseRecentColors(workbench.drafts); }
    catch (problem) { recentError = problem instanceof Error ? problem.message : String(problem); }
  }
  const center = state.gradient ? gradientCenter(state.gradient) : null;
  // Moving a range input in the DOM during its native drag interrupts the gesture.
  const renderedStops = stopDragOrder ? [...state.stops].sort((a, b) => {
    const aIndex = stopDragOrder.indexOf(a.id);
    const bIndex = stopDragOrder.indexOf(b.id);
    return (aIndex < 0 ? Infinity : aIndex) - (bIndex < 0 ? Infinity : bIndex);
  }) : state.stops;
  return createPortal(<div className="fray-color-picker-portal">
    <NativeContainer ref={panel} variant="fray-container-autocomplete-list" className="fray-native-color-picker"
      role="dialog" aria-label={`${label} picker`} onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose(); trigger.current?.focus(); }
      }}>
      {(modes.length > 1 || state.mode === 'radial') && <div className="fray-color-picker-row fray-color-picker-mode">
        {modes.length > 1 && <NativeDropdown label={`${label} fill type`} listClassName="fray-color-picker-nested-menu"
          value={state.mode} options={modes.map((mode) => ({ value: mode, label: mode }))}
          onChange={(next) => { const mode = modes.find((item) => item === next); if (mode) { store.setMode(mode); finish(); } }} />}
        {state.mode === 'radial' && state.gradient && <>
          <NativeDropdown label={`${label} radial shape`} listClassName="fray-color-picker-nested-menu" value={state.gradient.shape ?? 'ellipse'}
            options={['circle', 'ellipse'].map((item) => ({ value: item, label: item }))}
            onChange={(next) => { if (next === 'circle' || next === 'ellipse') { store.setShape(next); finish(); } }} />
          <NativeDropdown label={`${label} radial size`} listClassName="fray-color-picker-nested-menu" value={state.gradient.size ?? 'farthest-corner'}
            options={['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'].map((item) => ({ value: item, label: item }))}
            onChange={(next) => { store.setSize(next); finish(); }} />
        </>}
      </div>}
      {state.gradient && <>
        <div className="fray-color-picker-stops" aria-label={`${label} gradient stops`}
          style={{ '--fray-stop-gradient': `linear-gradient(90deg, ${state.stops.map((stop, index) => `${stop.color} ${state.offsets[index] * 100}%`).join(', ')})` } as React.CSSProperties}
          tabIndex={0} role="group" aria-keyshortcuts="Insert"
          aria-description="Click the rail or press Insert to add a stop. Right-click a stop or press Delete on a focused stop to remove it."
          onKeyDown={(event) => {
            if (event.key === 'Insert') { event.preventDefault(); addGradientStop(.5); }
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget || event.detail === 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const radius = Number.parseFloat(getComputedStyle(event.currentTarget).getPropertyValue('--fray-gradient-stop-size')) / 2;
            const trackWidth = rect.width - 2 * radius;
            if (trackWidth > 0) {
              addGradientStop(Math.max(0, Math.min(1, (event.clientX - rect.left - radius) / trackWidth)));
            }
          }}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
          {renderedStops.map((stop) => {
            const index = state.stops.findIndex((item) => item.id === stop.id);
            return <input key={stop.id} type="range" min="0" max="100" step="1"
            style={{ '--fray-stop-color': stop.color } as React.CSSProperties}
            aria-label={`${label} stop ${index + 1} position`} value={Math.round(state.offsets[index] * 100)}
            data-selected={state.selectedStopId === stop.id} aria-keyshortcuts="Delete Backspace"
            onFocus={() => {
              store.selectStop(stop.id);
              recentSession.current.color = formatColor(store.getState().color, 'hex');
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (state.stops.length > 2) { store.removeStop(stop.id); finish(); }
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Delete' || event.key === 'Backspace') && state.stops.length > 2) {
                event.preventDefault();
                event.stopPropagation();
                store.removeStop(stop.id);
                finish();
              }
            }}
            onChange={(event) => { store.selectStop(stop.id); moveGradientStop(stop.id, Number(event.target.value) / 100); }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              stopDrag.current = { id: stop.id, pointerId: event.pointerId, offset: state.offsets[index] };
              setStopDragOrder(state.stops.map((item) => item.id));
            }}
            onPointerUp={(event) => {
              if (stopDrag.current?.id !== stop.id || stopDrag.current.pointerId !== event.pointerId) return;
              stopDrag.current = null;
              resolveStopOverlap(stop.id);
              setStopDragOrder(null);
              finish();
            }}
            onPointerCancel={(event) => {
              const drag = stopDrag.current;
              if (!drag || drag.id !== stop.id || drag.pointerId !== event.pointerId) return;
              stopDrag.current = null;
              moveGradientStop(drag.id, drag.offset);
              setStopDragOrder(null);
              finish();
            }}
            onKeyUp={() => { resolveStopOverlap(stop.id); finish(); }} />;
          })}
        </div>
        <div className="fray-color-picker-row"
          onPointerDownCapture={(event) => {
            if (event.target instanceof Element && event.target.closest('.fray-color-picker-stop-position'))
              stopPositionGesture.current = { active: true, changed: false };
          }}
          onPointerUpCapture={finishStopPositionGesture} onPointerCancelCapture={finishStopPositionGesture}
          onLostPointerCapture={finishStopPositionGesture}>
          <NativeScrollableText className="fray-color-picker-stop-position" aria-label={`${label} selected stop position`}
            value={`${Math.round((state.offsets[state.stops.findIndex((stop) => stop.id === state.selectedStopId)] ?? 0) * 100)}%`}
            rules={{ units: ['%'], min: 0, max: 100, step: 1 }}
            onChange={(text) => {
              if (!state.selectedStopId) throw new Error('Cannot move a gradient stop without a selection.');
              moveGradientStop(state.selectedStopId, Number.parseFloat(text) / 100);
              if (stopPositionGesture.current.active) stopPositionGesture.current.changed = true;
              else { resolveStopOverlap(state.selectedStopId); finish(); }
            }} />
          {(state.mode === 'linear' || state.mode === 'conic') && <NativeAngle label={`${label} angle`}
            value={Math.round(gradientAngle(state.gradient))} showValue
            onValueChange={(next) => { store.setAngle(next); finish(); }} />}
          {state.mode !== 'linear' && center && (['x', 'y'] as const).map((axis) => <label className="fray-color-picker-center" key={axis}>{axis.toUpperCase()}
            <NativeScrollableText className="fray-color-picker-center-value" aria-label={`${label} center ${axis}`}
              value={`${Math.round(center[axis])}%`}
              rules={{ units: ['%'], min: 0, max: 100, step: 1, decimals: 10 }}
              onChange={(text) => {
                const n = Number.parseFloat(text);
                store.setCenter(axis === 'x' ? n : center.x, axis === 'y' ? n : center.y);
                finish();
              }} />
          </label>)}
          <button type="button" className="fray-color-picker-reverse" aria-label={`${label} reverse gradient`}
            onClick={() => { store.reverse(); finish(); }}><SwapHorizIcon fontSize="inherit" /></button>
          <button type="button" className="fray-color-picker-repeat" aria-label={`${label} repeat gradient`} aria-pressed={state.gradient.repeating}
            onClick={() => { store.setRepeating(!state.gradient!.repeating); finish(); }}><RepeatIcon fontSize="inherit" /></button>
        </div>
      </>}
      <div className="fray-color-picker-content">
      <div className="fray-color-picker-plane">
        <div className="fray-color-picker-area" role="slider" tabIndex={0} aria-label={`${label} saturation and brightness`}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pickerHsva.s * 100)}
          aria-valuetext={`${Math.round(pickerHsva.s * 100)}% saturation, ${Math.round(pickerHsva.v * 100)}% brightness`}
          style={{ backgroundColor: `hsl(${pickerHsva.h} 100% 50%)` }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            areaPointer.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            setArea(event);
          }}
          onPointerMove={(event) => { if (areaPointer.current === event.pointerId) setArea(event); }}
          onPointerUp={finishArea} onPointerCancel={finishArea} onLostPointerCapture={finishArea}
          onKeyDown={(event) => {
            const dx = event.key === 'ArrowRight' ? .01 : event.key === 'ArrowLeft' ? -.01 : 0;
            const dy = event.key === 'ArrowUp' ? .01 : event.key === 'ArrowDown' ? -.01 : 0;
            if (dx || dy) { event.preventDefault(); store.setHsva({ h: pickerHsva.h, s: Math.max(0, Math.min(1, pickerHsva.s + dx)),
              v: Math.max(0, Math.min(1, pickerHsva.v + dy)) }); finish(true); }
          }}>
          <span style={{ left: `${pickerHsva.s * 100}%`, top: `${(1 - pickerHsva.v) * 100}%` }} />
        </div>
        <input type="range" className="fray-color-picker-hue" aria-label={`${label} hue`} min="0" max="360"
          value={pickerHsva.h}
          onChange={(event) => store.setHsva({ h: Number(event.target.value), s: pickerHsva.s })}
          onPointerUp={() => finish(true)} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
          onKeyUp={() => finish(true)} />
      </div>
      <div className="fray-color-picker-details">
      <div className="fray-color-picker-palettes">
        <div className="fray-color-picker-palette">
          <span>Recent</span>
          <div className="fray-color-picker-swatches" role="group" aria-label={`${label} recent colors`}>
            {recent.slice(0, 6).map((color) => <button key={color} type="button" aria-label={`Recent color ${color}`}
              style={{ background: color }} onClick={() => { store.applySwatch(color); finish(true); }} />)}
            {Array.from({ length: Math.max(0, 6 - recent.length) }, (_, index) =>
              <span className="fray-color-picker-empty-swatch" key={index} aria-hidden="true" />)}
          </div>
        </div>
        <div className="fray-color-picker-palette">
          <span>Theme</span>
          <div className="fray-color-picker-swatches" role="group" aria-label={`${label} theme colors`}>
            {Array.from({ length: 6 }, (_, index) =>
              <span className="fray-color-picker-empty-swatch" key={index} aria-hidden="true" />)}
          </div>
        </div>
      </div>
      <div className="fray-color-picker-row fray-color-picker-channels" data-format={format}>
        <NativeDropdown label={`${label} channel format`} listClassName="fray-color-picker-nested-menu" value={format}
          options={[{ value: 'rgb', label: 'RGB' }, { value: 'hsl', label: 'HSL' }]}
          onChange={(next) => { if (next === 'rgb' || next === 'hsl') onFormatChange(next); }} />
        <div className="fray-color-picker-channel-values">
        {currentChannels.map((number, index) => <label className="fray-color-picker-scrubbable fray-color-picker-channel" key={`${format}:${index}`}
          onPointerDownCapture={() => { numericGesture.current = { active: true, changed: false }; }}
          onPointerUpCapture={finishNumericGesture} onPointerCancelCapture={finishNumericGesture}
          onLostPointerCapture={finishNumericGesture}>
          <span>{(format === 'hsl' ? ['Hue', 'Saturation', 'Lightness'] : ['Red', 'Green', 'Blue'])[index]}</span>
          <NativeScrollableText
            aria-label={`${label} ${format === 'hsl' ? ['hue channel', 'saturation', 'lightness'][index] : ['red', 'green', 'blue'][index]}`}
            value={number} rules={{ units: [''], min: 0, max: format === 'hsl' ? index === 0 ? 360 : 100 : 255,
              step: 1, decimals: format === 'hsl' ? 2 : 0, strictUnits: true }}
            onChange={(text) => channel(index, text)} />
        </label>)}
        {alpha && <label className="fray-color-picker-scrubbable fray-color-picker-channel fray-color-picker-opacity"
          onPointerDownCapture={() => { numericGesture.current = { active: true, changed: false }; }}
          onPointerUpCapture={finishNumericGesture} onPointerCancelCapture={finishNumericGesture}
          onLostPointerCapture={finishNumericGesture}>
          <span>Alpha</span>
          <NativeScrollableText aria-label={`${label} opacity`} value={`${Math.round(state.color.alpha * 100)}%`}
            rules={{ units: ['%'], min: 0, max: 100, step: 1 }}
            onChange={(text) => { store.setHsva({ h: pickerHsva.h, s: pickerHsva.s, a: Number.parseFloat(text) / 100 }); colorChanged(); }} />
        </label>}
        </div>
      </div>
      <div className="fray-color-picker-hex-row">
        <span>HEX</span>
        <PickerHexInput label={`${label} hex`} value={`#${toHexDigits(state.color)}`}
          onCommit={(text) => {
            const trimmed = text.trim();
            const input = unprefixedHex.test(trimmed) ? `#${trimmed}` : trimmed;
            const hex = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(input);
            const rgba = /^rgba\s*\([^)]*\)$/i.test(input) || /^rgb\s*\([^)]*\/[^)]*\)$/i.test(input);
            if (!hex && !rgba) return null;
            const hasAlpha = rgba || (hex && (input.length === 5 || input.length === 9));
            if (hasAlpha && !alpha) return null;
            const parsed = parseColor(input);
            if (!parsed) return null;
            store.setColor(parsed.color, { keepAlpha: !hasAlpha }); finish(true);
            return `#${toHexDigits(parsed.color)}`;
          }} />
      </div>
      </div>
      </div>
      {(error || recentError) && <span role="alert">{error || `Could not load recent colors: ${recentError}`}</span>}
    </NativeContainer>
  </div>, nativeMenuHost(anchor.current));
}
