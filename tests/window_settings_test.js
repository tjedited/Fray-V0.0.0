import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultWindowSettings, defaultWindowSizes, parseSavedWindowSizes, parseWindowSettings, parseWindowSettingsSet, parseWindowSizeVersions, windowSettingsFromRegistry } from '../Electron/shared/window_settings.ts';
import { applyNativeWindowSettings, nativeWindowBackground, supportsWindowMaterial, windowCreationOptions } from '../Electron/main/window_settings.ts';

test('window variations retain independent settings in the registry', () => {
  const defaults = windowSettingsFromRegistry('{"version":1,"variants":[]}');
  assert.deepEqual(defaults, { main: defaultWindowSettings, loading: defaultWindowSettings });
  assert.notStrictEqual(defaults.main, defaults.loading);
  const settings = {
    main: { ...defaultWindowSettings, vibrancy: false, backgroundColor: '#12345678', minWidth: 300 },
    loading: { ...defaultWindowSettings, vibrancy: true, maxWidth: 1000, opacity: 0.4 },
  };
  assert.deepEqual(windowSettingsFromRegistry(JSON.stringify({ version: 1, variants: [], window: settings })), settings);
  assert.throws(() => parseWindowSettingsSet({ main: settings.main }));
  assert.throws(() => parseWindowSettingsSet({ ...settings, loading: { ...settings.loading, opacity: 0 } }));
  assert.throws(() => parseWindowSettingsSet(settings.main));
});

test('invalid window settings cannot hide a window or invert size limits', () => {
  for (const change of [
    { opacity: 0 }, { opacity: Number.NaN }, { minWidth: 600, maxWidth: 599 },
    { minHeight: -1 }, { maxWidth: 1.5 }, { backgroundColor: '#xyz' },
    { vibrancyMaterial: 'unknown' }, { resizable: 'yes' },
    { width: 0 }, { height: -1 }, { width: 1.5 }, { height: 100001 },
  ]) assert.throws(() => parseWindowSettings({ ...defaultWindowSettings, ...change }));
  assert.doesNotThrow(() => parseWindowSettings({ ...defaultWindowSettings, minWidth: 600, maxWidth: 0 }));
});

test('window dimensions and native resize revisions are independently validated', () => {
  const windows = { main: { ...defaultWindowSettings, width: 1024, height: 768 },
    loading: { ...defaultWindowSettings, width: 640, height: 400 } };
  assert.deepEqual(windowSettingsFromRegistry(JSON.stringify({ version: 1, variants: [], window: windows })), windows);
  assert.deepEqual(defaultWindowSizes, { main: { width: 1280, height: 720 }, loading: { width: 576, height: 336 } });
  assert.equal(parseSavedWindowSizes('{}'), null);
  assert.deepEqual(parseSavedWindowSizes(JSON.stringify({ main: { width: 1024, height: 768 },
    loading: { width: 640, height: 400 } })), { main: { width: 1024, height: 768 }, loading: { width: 640, height: 400 } });
  for (const sizes of ['null', '{"main":{"width":1,"height":1}}',
    '{"main":{"width":0,"height":1},"loading":{"width":1,"height":1}}'])
    assert.throws(() => parseSavedWindowSizes(sizes));
  assert.deepEqual(parseWindowSizeVersions({ main: 2, loading: 0 }), { main: 2, loading: 0 });
  for (const versions of [{ main: -1, loading: 0 }, { main: 0.5, loading: 0 }, { main: 1 }])
    assert.throws(() => parseWindowSizeVersions(versions));
});

test('native window options preserve color order and creation-only macOS effects', () => {
  const settings = { ...defaultWindowSettings, backgroundColor: '#12345678', visualEffectState: 'inactive' };
  assert.equal(nativeWindowBackground(settings, 'darwin'), '#78123456');
  assert.equal(nativeWindowBackground(settings, 'win32'), '#123456');
  assert.equal(windowCreationOptions(settings, 'darwin').visualEffectState, 'inactive');
  assert.equal(windowCreationOptions(settings, 'darwin').vibrancy, 'under-window');
  assert.equal(windowCreationOptions({ ...settings, vibrancy: false }, 'darwin').vibrancy, undefined);
  assert.equal(supportsWindowMaterial('win32', '10.0.22621'), true);
  assert.equal(supportsWindowMaterial('win32', '10.0.22000'), false);
  assert.equal(supportsWindowMaterial('darwin', '10.0.22621'), false);
});

test('live settings clear old limits and only invoke supported platform methods', () => {
  const calls = [];
  const win = Object.fromEntries(['setBackgroundColor', 'setMaximumSize', 'setMinimumSize', 'setResizable',
    'setHasShadow', 'setOpacity', 'setVibrancy', 'setBackgroundMaterial'].map((name) =>
    [name, (...args) => calls.push([name, ...args])]));
  const settings = { ...defaultWindowSettings, minWidth: 700, maxWidth: 900, vibrancy: false };
  applyNativeWindowSettings(win, settings, 'darwin', '24.0.0');
  assert.deepEqual(calls.slice(0, 3), [
    ['setMaximumSize', 0, 0], ['setMinimumSize', 700, 0], ['setMaximumSize', 900, 0],
  ]);
  assert.ok(calls.some((call) => call[0] === 'setVibrancy' && call[1] === null));
  assert.ok(!calls.some((call) => call[0] === 'setBackgroundMaterial'));
  calls.length = 0;
  applyNativeWindowSettings(win, settings, 'win32', '10.0.22621');
  assert.ok(calls.some((call) => call[0] === 'setBackgroundMaterial' && call[1] === 'none'));
  assert.ok(!calls.some((call) => call[0] === 'setVibrancy'));
});
