/**
 * Translates validated settings for one window into Electron window operations.
 * The same checked settings must work at creation and during live edits without controlling other processes.
 * These helpers prepare native options and apply setters like a local window configuration sheet.
 * See {@link windowCreationOptions} and {@link applyNativeWindowSettings}.
 * @module
 */
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import type { WindowSettings } from '../shared/window_settings';

/**
 * Determines whether Windows exposes Electron's system background materials.
 * Electron requires Windows 11 22H2 or newer for this API.
 * This checks the system build number; see {@link applyNativeWindowSettings}.
 * @param platform Node platform identifier.
 * @param release Operating system release.
 * @returns Whether background materials are supported.
 */
export function supportsWindowMaterial(platform: string, release: string): boolean {
  const parts = release.split('.');
  const build = Number(parts[2]);
  return platform === 'win32' && parts[0] === '10' && parts[1] === '0' && Number.isInteger(build) && build >= 22621;
}

/**
 * Converts the stored CSS-order color into Electron's native background format.
 * Electron's eight-digit hexadecimal format puts alpha first, unlike CSS.
 * The platform default keeps vibrancy transparent and other backgrounds black; see {@link windowCreationOptions}.
 * @param settings Validated shared settings.
 * @param platform Node platform identifier.
 * @returns Electron background color.
 */
export function nativeWindowBackground(settings: Readonly<WindowSettings>, platform: string): string {
  if (!settings.backgroundColor)
    return platform === 'darwin' && settings.vibrancy ? '#00000000' : '#000000';
  const color = settings.backgroundColor;
  return platform === 'darwin' ? `#${color.slice(7, 9)}${color.slice(1, 7)}` : color.slice(0, 7);
}

/**
 * Builds the options needed before a native window exists.
 * Creation-only visual-effect state and platform transparency cannot be changed afterwards.
 * This prepares the window frame before it opens; see {@link applyNativeWindowSettings}.
 * @param settings Validated shared settings.
 * @param platform Node platform identifier.
 * @returns Electron constructor options.
 */
export function windowCreationOptions(settings: Readonly<WindowSettings>, platform: string): BrowserWindowConstructorOptions {
  return {
    transparent: platform === 'darwin',
    backgroundColor: nativeWindowBackground(settings, platform),
    resizable: settings.resizable,
    hasShadow: settings.shadow,
    ...(settings.minWidth ? { minWidth: settings.minWidth } : {}),
    ...(settings.minHeight ? { minHeight: settings.minHeight } : {}),
    ...(settings.maxWidth ? { maxWidth: settings.maxWidth } : {}),
    ...(settings.maxHeight ? { maxHeight: settings.maxHeight } : {}),
    ...(platform === 'darwin' ? { visualEffectState: settings.visualEffectState,
      ...(settings.vibrancy ? { vibrancy: settings.vibrancyMaterial } : {}) } : {}),
    ...(platform === 'darwin' || platform === 'win32' ? { opacity: settings.opacity } : {}),
  };
}

/**
 * Applies the runtime-editable settings to one existing native window.
 * Resetting the old maximum first permits a new minimum above the old limit.
 * Creation-only activity state is left for the next window; see {@link windowCreationOptions}.
 * @param win Existing Electron window.
 * @param settings Validated shared settings.
 * @param platform Node platform identifier.
 * @param release Operating system release.
 */
export function applyNativeWindowSettings(
  win: Pick<BrowserWindow, 'setBackgroundColor' | 'setMaximumSize' | 'setMinimumSize' | 'setResizable' |
    'setHasShadow' | 'setOpacity' | 'setVibrancy' | 'setBackgroundMaterial'>,
  settings: Readonly<WindowSettings>, platform: string, release: string,
): void {
  win.setMaximumSize(0, 0);
  win.setMinimumSize(settings.minWidth, settings.minHeight);
  win.setMaximumSize(settings.maxWidth, settings.maxHeight);
  win.setResizable(settings.resizable);
  win.setHasShadow(settings.shadow);
  win.setBackgroundColor(nativeWindowBackground(settings, platform));
  if (platform === 'darwin') win.setVibrancy(settings.vibrancy ? settings.vibrancyMaterial : null);
  if (platform === 'darwin' || platform === 'win32') win.setOpacity(settings.opacity);
  if (supportsWindowMaterial(platform, release)) win.setBackgroundMaterial(settings.backgroundMaterial);
}
