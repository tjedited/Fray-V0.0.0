/**
 * Presents Electron window settings within the Style Editor.
 * Native windows need controls for operating-system properties rather than CSS interaction states.
 * Each variation writes its own settings card for the Main or Loading window.
 * See {@link windowSettingsHub} for persistence and {@link NativeWindowPreview} for its compact preview.
 * @module
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { parseColor, toHexDigits } from '@orshot/colorshot';
import { NativeCheckbox } from './native_checkbox';
import { NativeColorField } from './native_color_field';
import { NativeDropdown } from './native_dropdown';
import { NativeScrollableText } from './native_scrollable_text';
import { buttonVariantHub, finishComponentPropertyGesture, windowSettingsHub } from './component_variant_hub';
import { backgroundMaterials, defaultWindowSizes, vibrancyMaterials, visualEffectStates, type WindowSettings, type WindowVariant } from '../shared/window_settings';
import type { ScrubbingRules } from './scrubbing_value';

/** Window variations refer to independently configured native windows. */
export const nativeWindowVariants = [
  { value: 'main', label: 'Main Window' },
  { value: 'loading', label: 'Loading Window' },
] as const;
const sizeRules: ScrubbingRules = { units: ['px'], min: 0, max: 100000, step: 1, decimals: 0, strictUnits: true };
const dimensionRules: ScrubbingRules = { ...sizeRules, min: 1 };
const opacityRules: ScrubbingRules = { units: ['%'], min: 10, max: 100, step: 1, decimals: 0, strictUnits: true };

/**
 * Displays an indicative window card without pretending to reproduce native vibrancy or material rendering.
 * The actual window applies settings through Main; this card identifies the selected variation.
 * See {@link NativeWindowSettingsEditor} for its properties.
 * @param props.variant Selected Main or Loading variation.
 * @returns Window preview.
 */
export function NativeWindowPreview({ variant }: { variant: WindowVariant }): React.JSX.Element {
  const settings = useSyncExternalStore(windowSettingsHub.subscribe, windowSettingsHub.current)[variant];
  const label = nativeWindowVariants.find((item) => item.value === variant)?.label;
  return <div className="style-editor-native-preview">
    <div className="style-editor-native-preview-items">
      <div className="style-editor-native-preview-item">
        <div className="style-editor-window-preview" style={{
          backgroundColor: settings.backgroundColor || '#000000',
          opacity: settings.opacity,
        }}><span>{label}</span></div>
      </div>
    </div>
  </div>;
}

/**
 * Converts a solid picker color to the registry's CSS-order hexadecimal representation.
 * Native Main can then convert alpha ordering without relying on browser color parsing.
 * This translates the picker's color card; see {@link NativeWindowSettingsEditor}.
 * @param value Picker color.
 * @returns Eight-digit RGBA color.
 */
function colorHex(value: string): string {
  const parsed = parseColor(value);
  if (!parsed) throw new Error('Choose a valid solid background color.');
  const alpha = Math.round(Math.max(0, Math.min(1, parsed.color.alpha)) * 255).toString(16).padStart(2, '0');
  return `#${toHexDigits(parsed.color)}${alpha}`;
}

/**
 * Edits one window variation using platform-specific native controls.
 * Live changes reach Main while the guarded component registry saves the final gesture to Engine history.
 * This is a window settings card rather than CSS; see {@link windowSettingsHub}.
 * @param props.ready Whether the comparison workbench is synchronized.
 * @param props.variant Window variation being edited.
 * @returns Window settings controls.
 */
export function NativeWindowSettingsEditor({ ready, variant }: { ready: boolean; variant: WindowVariant }): React.JSX.Element {
  const settings = useSyncExternalStore(windowSettingsHub.subscribe, windowSettingsHub.current)[variant];
  const registry = useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const [error, setError] = useState('');
  const gesture = useRef<symbol | null>(null);
  const colorGesture = useRef<symbol | null>(null);
  const enabled = ready && registry.ready && !registry.error;
  const mac = window.platform === 'darwin';
  const win = window.platform === 'win32';
  /** Completes any outstanding gesture. @param token Gesture identity. */
  const finish = (token: symbol | null): void => {
    if (token) finishComponentPropertyGesture(token);
  };
  useEffect(() => () => {
    finish(gesture.current);
    finish(colorGesture.current);
  }, []);

  /**
   * Validates and stages a change against the latest registry rather than a stale render.
   * A gesture preserves one history step even while its native result changes live.
   * This edits the selected card; see {@link windowSettingsHub.update}.
   * @param change Replacement fields.
   * @param token Optional active drag identity.
   */
  const update = (change: Partial<WindowSettings>, token?: symbol): void => {
    try {
      windowSettingsHub.update(variant, { ...windowSettingsHub.current()[variant], ...change }, token);
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };
  /** Starts a numeric gesture so its intermediate values do not fill history. */
  const beginGesture = (): void => { gesture.current = Symbol('window-size'); };
  /** Saves the final numeric gesture value. */
  const endGesture = (): void => {
    finish(gesture.current);
    gesture.current = null;
  };
  /** Renders one bounded native size control. @param key Size field. @param label Accessible name. @returns Numeric value control. */
  const sizeControl = (key: 'width' | 'height' | 'minWidth' | 'minHeight' | 'maxWidth' | 'maxHeight', label: string): React.JSX.Element =>
    <div className="style-editor-window-setting" key={key}>
      <span>{label}</span>
      <div onPointerDownCapture={beginGesture} onPointerUpCapture={endGesture} onPointerCancelCapture={endGesture}
        onLostPointerCapture={endGesture}>
        <NativeScrollableText aria-label={label} value={`${settings[key] ?? (key === 'width' || key === 'height' ? defaultWindowSizes[variant][key] : 0)}px`}
          rules={key === 'width' || key === 'height' ? dimensionRules : sizeRules} disabled={!enabled}
          validate={(value) => {
            const number = Number.parseFloat(value);
            const current = windowSettingsHub.current()[variant];
            return key === 'width' ? number >= Math.max(1, current.minWidth) && (!current.maxWidth || number <= current.maxWidth) :
              key === 'height' ? number >= Math.max(1, current.minHeight) && (!current.maxHeight || number <= current.maxHeight) :
              key === 'minWidth' ? !current.maxWidth || number <= current.maxWidth :
              key === 'minHeight' ? !current.maxHeight || number <= current.maxHeight :
              key === 'maxWidth' ? !number || number >= current.minWidth : !number || number >= current.minHeight;
          }}
          onChange={(value) => update({ [key]: Number.parseFloat(value) }, gesture.current ?? undefined)} />
      </div>
    </div>;
  const background = settings.backgroundColor || (mac && settings.vibrancy ? '#00000000' : '#000000ff');

  return <section className="style-editor-native-properties style-editor-window-settings" aria-label="Window settings">
    <p>These settings apply to the {variant === 'main' ? 'Main' : 'Loading'} window. Zero size limits mean no configured limit.</p>
    {(error || registry.error) && <p className="style-editor-error" role="alert">{error || registry.error}</p>}
    <div className="style-editor-window-setting">
      <span>Resizable</span>
      <NativeCheckbox aria-label="Resizable" checked={settings.resizable} disabled={!enabled}
        onChange={(event) => update({ resizable: event.target.checked })} />
    </div>
    {sizeControl('width', 'Width')}
    {sizeControl('height', 'Height')}
    {sizeControl('minWidth', 'Minimum width')}
    {sizeControl('minHeight', 'Minimum height')}
    {sizeControl('maxWidth', 'Maximum width')}
    {sizeControl('maxHeight', 'Maximum height')}
    <div className="style-editor-window-setting">
      <span>Window shadow</span>
      <NativeCheckbox aria-label="Window shadow" checked={settings.shadow} disabled={!enabled}
        onChange={(event) => update({ shadow: event.target.checked })} />
    </div>
    {(mac || win) && <div className="style-editor-window-setting">
      <span>Window opacity</span>
      <div onPointerDownCapture={beginGesture} onPointerUpCapture={endGesture} onPointerCancelCapture={endGesture}
        onLostPointerCapture={endGesture}>
        <NativeScrollableText aria-label="Window opacity" value={`${Math.round(settings.opacity * 100)}%`}
          rules={opacityRules} disabled={!enabled}
          onChange={(value) => update({ opacity: Number.parseFloat(value) / 100 }, gesture.current ?? undefined)} />
      </div>
    </div>}
    {mac && <>
      <div className="style-editor-window-setting">
        <span>Vibrancy</span>
        <NativeCheckbox aria-label="Vibrancy" checked={settings.vibrancy} disabled={!enabled}
          onChange={(event) => update({ vibrancy: event.target.checked })} />
      </div>
      <div className="style-editor-window-setting">
        <span>Vibrancy material</span>
        <NativeDropdown label="Vibrancy material" value={settings.vibrancyMaterial} disabled={!enabled || !settings.vibrancy}
          widthMode="fill" options={vibrancyMaterials.map((value) => ({ value, label: value }))}
          onChange={(value) => {
            const material = vibrancyMaterials.find((item) => item === value);
            if (!material) throw new Error('Unknown vibrancy material.');
            update({ vibrancyMaterial: material });
          }} />
      </div>
      <div className="style-editor-window-setting">
        <span>Vibrancy activity (next window)</span>
        <NativeDropdown label="Vibrancy activity" value={settings.visualEffectState} disabled={!enabled}
          widthMode="fill" options={visualEffectStates.map((value) => ({ value, label: value }))}
          onChange={(value) => {
            const state = visualEffectStates.find((item) => item === value);
            if (!state) throw new Error('Unknown vibrancy activity.');
            update({ visualEffectState: state });
          }} />
      </div>
    </>}
    {win && window.windowCapabilities?.backgroundMaterial && <div className="style-editor-window-setting">
      <span>Windows background material</span>
      <NativeDropdown label="Windows background material" value={settings.backgroundMaterial} disabled={!enabled}
        widthMode="fill" options={backgroundMaterials.map((value) => ({ value, label: value }))}
        onChange={(value) => {
          const material = backgroundMaterials.find((item) => item === value);
          if (!material) throw new Error('Unknown background material.');
          update({ backgroundMaterial: material });
        }} />
    </div>}
    <div className="style-editor-window-setting">
      <span>Use default background</span>
      <NativeCheckbox aria-label="Use default background" checked={!settings.backgroundColor} disabled={!enabled}
        onChange={(event) => update({ backgroundColor: event.target.checked ? '' : background })} />
    </div>
    <div className="style-editor-window-setting">
      <span>Background color</span>
      <NativeColorField label="Window background color" value={background} modes={['solid']} alpha={mac} disabled={!enabled}
        onLiveChange={(value) => {
          try {
            colorGesture.current ??= Symbol('window-color');
            update({ backgroundColor: colorHex(value) }, colorGesture.current);
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : String(problem));
          }
        }}
        onChange={(value) => {
          try {
            update({ backgroundColor: colorHex(value) }, colorGesture.current ?? undefined);
            finish(colorGesture.current);
            colorGesture.current = null;
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : String(problem));
          }
        }} />
    </div>
  </section>;
}
