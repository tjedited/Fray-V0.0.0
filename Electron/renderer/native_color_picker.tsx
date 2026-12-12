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
import { copyNativeMenuTypography, positionNativeMenu } from './native_menu_placement';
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
  trigger: React.RefObject<HTMLElement | null>;
  recentEnabled: boolean;
  eyedropper: React.RefObject<(() => void) | null>;
  onClose: () => void;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
}

/**
 * Edits one numeric or textual picker value while keeping unfinished text local.
 * Invalid input reverts on blur instead of overwriting the selected color.
 * Like a pencil note, it becomes permanent only after validation; see {@link NativeColorPicker}.
 * @param props Label, value, and validation callback.
 * @returns One accessible input.
 */
function PickerInput({ label, value, onCommit }: {
  label: string; value: string; onCommit: (value: string) => boolean;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState(value);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const cancel = React.useRef(false);
  React.useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  return <input aria-label={label} value={draft} aria-invalid={invalid || undefined}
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
export function NativeColorPicker({ label, value, modes, alpha, format, onFormatChange, open, trigger, recentEnabled, eyedropper: eyedropperAction,
  onClose, onChange, onComplete }: NativeColorPickerProps): React.ReactPortal | null {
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
  const shown = useNativeMenuMotion(trigger, panel, open, 'fill', [], '', Infinity, false, 220);
  React.useLayoutEffect(() => { store.setOptions({ modes, ...engineCallbacks }); }, [store, modes, engineCallbacks]);
  React.useEffect(() => { if (value !== emitted.current) { emitted.current = value; store.setValue(value); } }, [store, value]);
  React.useLayoutEffect(() => {
    if (!shown || !trigger.current || !panel.current) return;
    const control = trigger.current;
    const menu = panel.current;
    const place = (): void => {
      if (!control.isConnected) { onClose(); return; }
      if (menu.parentElement) copyNativeMenuTypography(getComputedStyle(control), menu.parentElement);
      positionNativeMenu(control, menu, menu.scrollHeight, Infinity, false, 220);
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [shown, trigger, onClose]);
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
   * Completes an interaction and optionally files its color in the shared recent palette.
   * A persistence error remains visible rather than masking a failed save.
   * @param remember Whether the interaction edited a color rather than gradient geometry.
   */
  function finish(remember = false): void {
    store.commit();
    if (!recentEnabled || !remember) return;
    try {
      rememberRecentColor(formatColor(store.getState().color, 'hex'));
      setError('');
    } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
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
   * @returns Whether the value is valid.
   */
  function channel(index: number, text: string): boolean {
    if (!/^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.test(text)) return false;
    const number = Number(text.trim().replace(/%$/, ''));
    const max = format === 'hsl' ? index === 0 ? 360 : 100 : 255;
    if (number < 0 || number > max) return false;
    const source = convert(state.color, format === 'hsl' ? 'hsl' : 'srgb');
    const next: Color = { ...source, coords: [...source.coords] };
    next.coords[index] = format === 'hsl' ? number : number / 255;
    store.setColor(next);
    finish(true);
    return true;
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
        <NativeDropdown label={`${label} fill type`} value={state.mode} options={modes.map((mode) => ({ value: mode, label: mode }))}
          onChange={(next) => { const mode = modes.find((item) => item === next); if (mode) { store.setMode(mode); finish(); } }} />
      </div>}
      {state.gradient && <>
        <div className="fray-color-picker-row">
          {(state.mode === 'linear' || state.mode === 'conic') && <label>Angle
            <PickerInput label={`${label} angle`} value={String(Math.round(gradientAngle(state.gradient)))}
              onCommit={(text) => { const n = Number(text); if (!text.trim() || !Number.isFinite(n)) return false; store.setAngle(n); finish(); return true; }} />
          </label>}
          {state.mode === 'radial' && <div className="fray-color-picker-radial-geometry">
            <NativeDropdown label={`${label} radial shape`} value={state.gradient.shape ?? 'ellipse'}
              options={['ellipse', 'circle'].map((item) => ({ value: item, label: item }))}
              onChange={(next) => { if (next === 'circle' || next === 'ellipse') { store.setShape(next); finish(); } }} />
            <NativeDropdown label={`${label} radial size`} value={state.gradient.size ?? 'farthest-corner'}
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
            onFocus={() => store.selectStop(stop.id)}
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
      <div className="fray-color-picker-row">
        <NativeDropdown label={`${label} channel format`} value={format === 'hsl' ? 'hsl' : 'rgb'}
          options={[{ value: 'rgb', label: 'RGB' }, { value: 'hsl', label: 'HSL' }]}
          onChange={(next) => { if (next === 'rgb' || next === 'hsl') onFormatChange(next); }} />
        {currentChannels.map((number, index) => <PickerInput key={`${format}:${index}`}
          label={`${label} ${format === 'hsl' ? ['hue channel', 'saturation', 'lightness'][index] : ['red', 'green', 'blue'][index]}`}
          value={number} onCommit={(text) => channel(index, text)} />)}
      </div>
      <div className="fray-color-picker-row">
        <PickerInput label={`${label} hex`} value={`#${toHexDigits(state.color)}`}
          onCommit={(text) => {
            if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text.trim())) return false;
            const parsed = parseColor(text);
            if (!parsed) return false;
            store.setColor(parsed.color, { keepAlpha: true }); finish(true); return true;
          }} />
        {alpha && <PickerInput label={`${label} opacity`} value={`${Math.round(state.color.alpha * 100)}%`}
          onCommit={(text) => {
            if (!/^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.test(text)) return false;
            const n = Number(text.trim().replace(/%$/, ''));
            if (n < 0 || n > 100) return false;
            store.setHsva({ a: n / 100 }); finish(true); return true;
          }} />}
      </div>
      {recent.length > 0 && <div className="fray-color-picker-recent" aria-label={`${label} recent colors`}>
        {recent.map((color) => <button key={color} type="button" aria-label={`Recent color ${color}`}
          style={{ background: color }} onClick={() => { store.applySwatch(color); finish(true); }} />)}
      </div>}
      {(error || recentError) && <span role="alert">{error || `Could not load recent colors: ${recentError}`}</span>}
    </NativeContainer>
  </div>, document.body);
}
