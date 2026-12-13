/**
 * Renders Fray's color and gradient picker using the shared color editing engine.
 * @module
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { convert, createPicker, formatColor, gradientAngle, gradientCenter, parseColor, toHexDigits, toSrgb,
  type Color, type PickerMode } from '@orshot/colorshot';
import { NativeContainer } from './native_container';
import { NativeDropdown } from './native_dropdown';
import { NativeScrollableText } from './native_scrollable_text';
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
  format: 'hex' | 'rgb' | 'hsl';
  onFormatChange: (format: 'hex' | 'rgb' | 'hsl') => void;
  open: boolean;
  anchor: React.RefObject<HTMLElement | null>;
  trigger: React.RefObject<HTMLElement | null>;
  recentEnabled: boolean;
  eyedropper: React.RefObject<(() => void) | null>;
  onClose: () => void;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
  onRecentError: (message: string) => void;
}

/**
 * Edits one numeric or textual picker value while keeping unfinished text local.
 * Invalid input reverts on blur instead of overwriting the selected color.
 * Like a pencil note, it becomes permanent only after validation; see {@link NativeColorPicker}.
 * @param props Label, value, optional class, and validation callback.
 * @returns One accessible input.
 */
function PickerInput({ label, value, className, onCommit }: {
  label: string; value: string; className?: string; onCommit: (value: string) => boolean;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState(value);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const cancel = React.useRef(false);
  React.useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  return <input aria-label={label} className={className} value={draft} aria-invalid={invalid || undefined}
    onFocus={() => setEditing(true)} onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
    onBlur={() => {
      if (!cancel.current && draft !== value && !onCommit(draft)) setDraft(value);
      cancel.current = false;
      setEditing(false);
      setInvalid(false);
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (draft === value || onCommit(draft)) { cancel.current = true; event.currentTarget.blur(); }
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
 * See {@link createPicker} for color conversion and gradient serialization.
 * @param props Picker state, allowed modes, placement, and callbacks.
 * @returns The portaled picker while it is opening or visible.
 */
export function NativeColorPicker({ label, value, modes, alpha, format, onFormatChange, open, anchor, trigger, recentEnabled, eyedropper: eyedropperAction,
  onClose, onChange, onComplete, onRecentError }: NativeColorPickerProps): React.ReactPortal | null {
  const callbacks = React.useRef({ onChange, onComplete });
  callbacks.current = { onChange, onComplete };
  const emitted = React.useRef(value);
  const engineCallbacks = React.useMemo(() => ({
    onChange: (next: string) => { emitted.current = next; callbacks.current.onChange(next); },
    onChangeComplete: (next: string) => { emitted.current = next; callbacks.current.onComplete(next); },
  }), []);
  const [store] = React.useState(() => createPicker({ value, modes, ...engineCallbacks }));
  const state = React.useSyncExternalStore(store.subscribe, store.getState);
  const workbench = React.useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.currentIfInitialized);
  const [error, setError] = React.useState('');
  const panel = React.useRef<HTMLDivElement>(null);
  const numericGesture = React.useRef({ active: false, changed: false });
  const recentSession = React.useRef({ open: false, color: '', pending: '' });
  const shown = useNativeMenuMotion(anchor, panel, open, 'fill', [], '', Infinity, true);
  React.useLayoutEffect(() => { store.setOptions({ modes, ...engineCallbacks }); }, [store, modes, engineCallbacks]);
  React.useEffect(() => { if (value !== emitted.current) { emitted.current = value; store.setValue(value); } }, [store, value]);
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
   * Geometry-only edits do not add a color; see {@link rememberRecentColor}.
   * @param remember Whether the interaction edited a color rather than gradient geometry.
   */
  function finish(remember = false): void {
    store.commit();
    if (!remember) return;
    const color = formatColor(store.getState().color, 'hex');
    const session = recentSession.current;
    if (color !== session.color) session.pending = color;
    session.color = color;
  }
  /**
   * Applies a pointer location to the saturation and brightness plane.
   * Coordinates are clamped to the plane, like moving a marker across a color chart.
   * @param event Pointer interacting with the plane.
   */
  function setArea(event: React.PointerEvent<HTMLDivElement>): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    store.setHsva({ s: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      v: 1 - Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) });
  }
  /**
   * Updates one color channel while retaining all other channels and opacity.
   * @param index Channel index.
   * @param text User-supplied channel.
   */
  function channel(index: number, text: string): void {
    const number = Number(text);
    const source = convert(store.getState().color, format === 'hsl' ? 'hsl' : 'srgb');
    const next: Color = { ...source, coords: [...source.coords] };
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
  const hsl = convert(state.color, 'hsl').coords.map((part) => String(Math.round((Number.isFinite(part) ? part : 0) * 100) / 100));
  const currentChannels = format === 'hsl' ? hsl : rgb;
  let recent: readonly string[] = [];
  let recentError = recentEnabled ? workbench?.error ?? '' : '';
  if (recentEnabled && workbench) {
    try { recent = parseRecentColors(workbench.drafts); }
    catch (problem) { recentError = problem instanceof Error ? problem.message : String(problem); }
  }
  const center = state.gradient ? gradientCenter(state.gradient) : null;
  return createPortal(<div className="fray-color-picker-portal">
    <NativeContainer ref={panel} variant="fray-container-autocomplete-list" className="fray-native-color-picker"
      role="dialog" aria-label={`${label} picker`} onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose(); trigger.current?.focus(); }
      }}>
      {modes.length > 1 && <div className="fray-color-picker-row">
        <NativeDropdown label={`${label} fill type`} listClassName="fray-color-picker-nested-menu"
          value={state.mode} options={modes.map((mode) => ({ value: mode, label: mode }))}
          onChange={(next) => { const mode = modes.find((item) => item === next); if (mode) { store.setMode(mode); finish(); } }} />
      </div>}
      {state.gradient && <>
        <div className="fray-color-picker-row">
          {(state.mode === 'linear' || state.mode === 'conic') && <label>Angle
            <PickerInput label={`${label} angle`} value={String(Math.round(gradientAngle(state.gradient)))}
              onCommit={(text) => { const n = Number(text); if (!text.trim() || !Number.isFinite(n)) return false; store.setAngle(n); finish(); return true; }} />
          </label>}
          {state.mode === 'radial' && <div className="fray-color-picker-radial-geometry">
            <NativeDropdown label={`${label} radial shape`} listClassName="fray-color-picker-nested-menu" value={state.gradient.shape ?? 'ellipse'}
              options={['ellipse', 'circle'].map((item) => ({ value: item, label: item }))}
              onChange={(next) => { if (next === 'circle' || next === 'ellipse') { store.setShape(next); finish(); } }} />
            <NativeDropdown label={`${label} radial size`} listClassName="fray-color-picker-nested-menu" value={state.gradient.size ?? 'farthest-corner'}
              options={['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'].map((item) => ({ value: item, label: item }))}
              onChange={(next) => { store.setSize(next); finish(); }} />
          </div>}
        </div>
        <div className="fray-color-picker-stops" aria-label={`${label} gradient stops`}
          style={{ background: `linear-gradient(90deg, ${state.stops.map((stop, index) => `${stop.color} ${state.offsets[index] * 100}%`).join(', ')})` }}
          onDoubleClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            if (rect.width) { store.addStop(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))); finish(); }
          }}>
          {state.stops.map((stop, index) => <input key={stop.id} type="range" min="0" max="100" step="1"
            style={{ '--fray-stop-color': stop.color } as React.CSSProperties}
            aria-label={`${label} stop ${index + 1} position`} value={Math.round(state.offsets[index] * 100)}
            onFocus={() => {
              store.selectStop(stop.id);
              recentSession.current.color = formatColor(store.getState().color, 'hex');
            }}
            onChange={(event) => { store.selectStop(stop.id); store.moveStop(stop.id, Number(event.target.value) / 100); }}
            onPointerUp={() => finish()} onKeyUp={() => finish()} />)}
        </div>
        <div className="fray-color-picker-row">
          <PickerInput label={`${label} selected stop position`}
            value={`${Math.round((state.offsets[state.stops.findIndex((stop) => stop.id === state.selectedStopId)] ?? 0) * 100)}%`}
            onCommit={(text) => {
              if (!/^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.test(text)) return false;
              const n = Number(text.trim().replace(/%$/, ''));
              if (n < 0 || n > 100 || !state.selectedStopId) return false;
              store.moveStop(state.selectedStopId, n / 100); finish(); return true;
            }} />
          <button type="button" aria-label={`${label} add stop`} onClick={() => { store.addStop(.5); finish(); }}>+</button>
          <button type="button" aria-label={`${label} remove stop`} disabled={state.stops.length <= 2}
            onClick={() => { store.removeStop(); finish(); }}>−</button>
          <button type="button" aria-label={`${label} reverse gradient`} onClick={() => { store.reverse(); finish(); }}>↔</button>
          <button type="button" aria-label={`${label} repeat gradient`} aria-pressed={state.gradient.repeating}
            onClick={() => { store.setRepeating(!state.gradient!.repeating); finish(); }}>⟳</button>
        </div>
        {state.mode !== 'linear' && center && <div className="fray-color-picker-row">
          {(['x', 'y'] as const).map((axis) => <label key={axis}>{axis.toUpperCase()}
            <PickerInput label={`${label} center ${axis}`} value={String(Math.round(center[axis]))}
              onCommit={(text) => {
                const n = Number(text);
                if (!text.trim() || !Number.isFinite(n) || n < 0 || n > 100) return false;
                store.setCenter(axis === 'x' ? n : center.x, axis === 'y' ? n : center.y);
                finish();
                return true;
              }} />
          </label>)}
        </div>}
      </>}
      <div className="fray-color-picker-plane">
        <div className="fray-color-picker-area" role="slider" tabIndex={0} aria-label={`${label} saturation and brightness`}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state.hsva.s * 100)}
          aria-valuetext={`${Math.round(state.hsva.s * 100)}% saturation, ${Math.round(state.hsva.v * 100)}% brightness`}
          style={{ backgroundColor: `hsl(${Number.isFinite(state.hsva.h) ? state.hsva.h : 0} 100% 50%)` }}
          onPointerDown={(event) => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); setArea(event); }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setArea(event); }}
          onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { event.currentTarget.releasePointerCapture(event.pointerId); finish(true); } }}
          onKeyDown={(event) => {
            const dx = event.key === 'ArrowRight' ? .01 : event.key === 'ArrowLeft' ? -.01 : 0;
            const dy = event.key === 'ArrowUp' ? .01 : event.key === 'ArrowDown' ? -.01 : 0;
            if (dx || dy) { event.preventDefault(); store.setHsva({ s: Math.max(0, Math.min(1, state.hsva.s + dx)),
              v: Math.max(0, Math.min(1, state.hsva.v + dy)) }); finish(true); }
          }}>
          <span style={{ left: `${state.hsva.s * 100}%`, top: `${(1 - state.hsva.v) * 100}%` }} />
        </div>
        <input type="range" className="fray-color-picker-hue" aria-label={`${label} hue`} min="0" max="360"
          value={Number.isFinite(state.hsva.h) ? state.hsva.h : 0}
          onChange={(event) => store.setHsva({ h: Number(event.target.value) })} onPointerUp={() => finish(true)} onKeyUp={() => finish(true)} />
      </div>
      <div className="fray-color-picker-row fray-color-picker-channels">
        <NativeDropdown label={`${label} channel format`} listClassName="fray-color-picker-nested-menu" value={format}
          options={[{ value: 'rgb', label: 'RGB' }, { value: 'hsl', label: 'HSL' }, { value: 'hex', label: 'HEX' }]}
          onChange={(next) => { if (next === 'rgb' || next === 'hsl' || next === 'hex') onFormatChange(next); }} />
        {format === 'hex' ? <PickerInput className="fray-color-picker-hex" label={`${label} hex`} value={`#${toHexDigits(state.color)}`}
          onCommit={(text) => {
            if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text.trim())) return false;
            const parsed = parseColor(text);
            if (!parsed) return false;
            store.setColor(parsed.color, { keepAlpha: true }); finish(true); return true;
          }} /> : currentChannels.map((number, index) => <span className="fray-color-picker-scrubbable" key={`${format}:${index}`}
          onPointerDownCapture={() => { numericGesture.current = { active: true, changed: false }; }}
          onPointerUpCapture={finishNumericGesture} onPointerCancelCapture={finishNumericGesture}
          onLostPointerCapture={finishNumericGesture}>
          <NativeScrollableText
            aria-label={`${label} ${format === 'hsl' ? ['hue channel', 'saturation', 'lightness'][index] : ['red', 'green', 'blue'][index]}`}
            value={number} rules={{ units: [''], min: 0, max: format === 'hsl' ? index === 0 ? 360 : 100 : 255,
              step: 1, decimals: format === 'hsl' ? 2 : 0, strictUnits: true }}
            onChange={(text) => channel(index, text)} />
        </span>)}
        {alpha && <span className="fray-color-picker-scrubbable"
          onPointerDownCapture={() => { numericGesture.current = { active: true, changed: false }; }}
          onPointerUpCapture={finishNumericGesture} onPointerCancelCapture={finishNumericGesture}
          onLostPointerCapture={finishNumericGesture}>
          <NativeScrollableText aria-label={`${label} opacity`} value={`${Math.round(state.color.alpha * 100)}%`}
            rules={{ units: ['%'], min: 0, max: 100, step: 1 }}
            onChange={(text) => { store.setHsva({ a: Number.parseFloat(text) / 100 }); colorChanged(); }} />
        </span>}
      </div>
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
      {(error || recentError) && <span role="alert">{error || `Could not load recent colors: ${recentError}`}</span>}
    </NativeContainer>
  </div>, nativeMenuHost(anchor.current));
}
