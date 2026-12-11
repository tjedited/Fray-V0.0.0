/**
 * Validates the appearance and size limits of Fray's native windows.
 * The Engine stores these settings with application styles, while Main applies them to windows.
 * Separate checked documents allow the Main and Loading windows to be styled independently.
 * See {@link windowSettingsFromRegistry} for reading the shared style registry.
 * @module
 */

/** Native appearance and size controls for one window variation. */
export interface WindowSettings {
  version: 1;
  /** Empty selects the platform's default background; otherwise CSS-order RGBA hexadecimal. */
  backgroundColor: string;
  /** Whether macOS vibrancy is enabled. */
  vibrancy: boolean;
  /** macOS vibrancy material. */
  vibrancyMaterial: VibrancyMaterial;
  /** macOS material activity behavior, applied when a window is created. */
  visualEffectState: VisualEffectState;
  /** Windows 11 system background material. */
  backgroundMaterial: BackgroundMaterial;
  /** Window opacity, from 0.1 to 1. */
  opacity: number;
  /** Whether the operating system draws a window shadow. */
  shadow: boolean;
  /** Whether the user can resize the window. */
  resizable: boolean;
  /** Saved outer width in pixels, or absent to use the packaged window size. */
  width?: number;
  /** Saved outer height in pixels, or absent to use the packaged window size. */
  height?: number;
  /** Minimum outer width, in pixels; zero means no configured limit. */
  minWidth: number;
  /** Minimum outer height, in pixels; zero means no configured limit. */
  minHeight: number;
  /** Maximum outer width, in pixels; zero means no configured limit. */
  maxWidth: number;
  /** Maximum outer height, in pixels; zero means no configured limit. */
  maxHeight: number;
}

/** Native window variation identifiers. */
export type WindowVariant = 'main' | 'loading';
/** Settings indexed by the window they control. */
export type WindowSettingsSet = Record<WindowVariant, Readonly<WindowSettings>>;
/** Counters identifying native resize observations for each window. */
export type WindowSizeVersions = Record<WindowVariant, number>;

/** Packaged outer dimensions used before a window has a saved size. */
export const defaultWindowSizes: Readonly<Record<WindowVariant, Readonly<{ width: number; height: number }>>> = Object.freeze({
  main: Object.freeze({ width: 1280, height: 720 }),
  loading: Object.freeze({ width: 576, height: 336 }),
});

/**
 * Reads the independently persisted normal window sizes.
 * The empty initial document leaves packaged or registry sizes in place until the first resize.
 * Both cards are checked together; see {@link windowSettingsFromRegistry}.
 * @param contents Engine-owned size document.
 * @returns Both sizes, or null for a new installation.
 */
export function parseSavedWindowSizes(contents: string): Record<WindowVariant, { width: number; height: number }> | null {
  const value: unknown = JSON.parse(contents);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid saved window sizes.');
  if (Object.keys(value).length === 0) return null;
  if (!('main' in value) || !('loading' in value)) throw new Error('Invalid saved window sizes.');
  /** Validates one window's saved dimensions. @param item Untrusted size. @returns Checked dimensions. */
  const size = (item: unknown): { width: number; height: number } => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !('width' in item) || !('height' in item) ||
        typeof item.width !== 'number' || !Number.isInteger(item.width) || item.width < 1 || item.width > 100000 ||
        typeof item.height !== 'number' || !Number.isInteger(item.height) || item.height < 1 || item.height > 100000)
      throw new Error('Invalid saved window size.');
    return { width: item.width, height: item.height };
  };
  return { main: size(value.main), loading: size(value.loading) };
}

/** macOS materials supported by Electron's runtime vibrancy setter. */
export const vibrancyMaterials = [
  'titlebar', 'selection', 'menu', 'popover', 'sidebar', 'header', 'sheet',
  'window', 'hud', 'fullscreen-ui', 'tooltip', 'content', 'under-window', 'under-page',
] as const;
/** A supported macOS vibrancy material. */
export type VibrancyMaterial = typeof vibrancyMaterials[number];
/** macOS material activity policies accepted at window creation. */
export const visualEffectStates = ['followWindow', 'active', 'inactive'] as const;
/** A supported macOS material activity policy. */
export type VisualEffectState = typeof visualEffectStates[number];
/** Windows system materials supported by Electron. */
export const backgroundMaterials = ['auto', 'none', 'mica', 'acrylic', 'tabbed'] as const;
/** A supported Windows system background material. */
export type BackgroundMaterial = typeof backgroundMaterials[number];

/** Defaults preserve the existing appearance while allowing both windows to be resized. */
export const defaultWindowSettings: Readonly<WindowSettings> = Object.freeze({
  version: 1, backgroundColor: '', vibrancy: true, vibrancyMaterial: 'under-window',
  visualEffectState: 'active', backgroundMaterial: 'none', opacity: 1, shadow: true, resizable: true,
  minWidth: 0, minHeight: 0, maxWidth: 0, maxHeight: 0,
});

/** Packaged defaults for each independent window variation. */
export const defaultWindowSettingsSet: Readonly<WindowSettingsSet> = Object.freeze({
  main: defaultWindowSettings,
  loading: defaultWindowSettings,
});

/**
 * Checks a complete saved window settings document before it can affect a native window.
 * Size bounds and the opacity floor keep invalid or inaccessible windows out of the saved registry.
 * This checks the whole instruction card; see {@link windowSettingsFromRegistry}.
 * @param value Untrusted settings value.
 * @returns A validated, independent settings object.
 */
export function parseWindowSettings(value: unknown): WindowSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid window settings.');
  const item: Record<string, unknown> = { ...value };
  /** Reads a bounded integer size. @param name Size field name. @returns Validated pixel value. */
  const size = (name: string): number => {
    const number = item[name];
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > 100000)
      throw new Error(`Invalid window ${name}.`);
    return number;
  };
  const minWidth = size('minWidth');
  const minHeight = size('minHeight');
  const maxWidth = size('maxWidth');
  const maxHeight = size('maxHeight');
  const width = item.width === undefined ? undefined : size('width');
  const height = item.height === undefined ? undefined : size('height');
  if (item.version !== 1 || typeof item.backgroundColor !== 'string' ||
      !/^(?:|#[0-9a-f]{8})$/i.test(item.backgroundColor) ||
      typeof item.vibrancy !== 'boolean' || typeof item.vibrancyMaterial !== 'string' ||
      !vibrancyMaterials.some((candidate) => candidate === item.vibrancyMaterial) ||
      typeof item.visualEffectState !== 'string' ||
      !visualEffectStates.some((candidate) => candidate === item.visualEffectState) ||
      typeof item.backgroundMaterial !== 'string' ||
      !backgroundMaterials.some((candidate) => candidate === item.backgroundMaterial) ||
      typeof item.opacity !== 'number' || !Number.isFinite(item.opacity) || item.opacity < 0.1 || item.opacity > 1 ||
      typeof item.shadow !== 'boolean' || typeof item.resizable !== 'boolean' ||
      width === 0 || height === 0 ||
      (maxWidth !== 0 && maxWidth < minWidth) || (maxHeight !== 0 && maxHeight < minHeight))
    throw new Error('Invalid window settings.');
  const vibrancyMaterial = vibrancyMaterials.find((candidate) => candidate === item.vibrancyMaterial);
  const visualEffectState = visualEffectStates.find((candidate) => candidate === item.visualEffectState);
  const backgroundMaterial = backgroundMaterials.find((candidate) => candidate === item.backgroundMaterial);
  if (!vibrancyMaterial || !visualEffectState || !backgroundMaterial) throw new Error('Invalid window material.');
  return {
    version: 1, backgroundColor: item.backgroundColor.toLowerCase(), vibrancy: item.vibrancy,
    vibrancyMaterial, visualEffectState, backgroundMaterial, opacity: item.opacity,
    shadow: item.shadow, resizable: item.resizable, minWidth, minHeight, maxWidth, maxHeight,
    ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }),
  };
}

/**
 * Validates a complete set of independent native window settings.
 * Each variation must have its own valid document so an edit cannot replace another window's settings.
 * This checks both cards in the filing cabinet; see {@link windowSettingsFromRegistry}.
 * @param value Untrusted settings set.
 * @returns Independent validated settings for both windows.
 */
export function parseWindowSettingsSet(value: unknown): WindowSettingsSet {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('main' in value) || !('loading' in value))
    throw new Error('Invalid window settings set.');
  return { main: parseWindowSettings(value.main), loading: parseWindowSettings(value.loading) };
}

/**
 * Validates native size counters supplied with a window configuration.
 * Main uses them to reject older size commands without blocking other settings.
 * This checks the labels on both cards; see {@link parseWindowSettingsSet}.
 * @param value Untrusted counter set.
 * @returns Validated counters.
 */
export function parseWindowSizeVersions(value: unknown): WindowSizeVersions {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('main' in value) || !('loading' in value) ||
      typeof value.main !== 'number' || !Number.isSafeInteger(value.main) || value.main < 0 ||
      typeof value.loading !== 'number' || !Number.isSafeInteger(value.loading) || value.loading < 0)
    throw new Error('Invalid window size versions.');
  return { main: value.main, loading: value.loading };
}

/**
 * Reads window settings from the Engine-owned component style registry.
 * A registry without a window entry uses the packaged settings until the user edits them.
 * This opens both window cards in the style catalog; see {@link parseWindowSettingsSet}.
 * @param contents Complete serialized style registry.
 * @returns Validated settings for both window variations.
 */
export function windowSettingsFromRegistry(contents: string): WindowSettingsSet {
  const registry: unknown = JSON.parse(contents);
  if (!registry || typeof registry !== 'object' || Array.isArray(registry) ||
      !('version' in registry) || registry.version !== 1 ||
      !('variants' in registry) || !Array.isArray(registry.variants))
    throw new Error('Invalid component style registry.');
  return 'window' in registry ? parseWindowSettingsSet(registry.window) :
    { main: { ...defaultWindowSettings }, loading: { ...defaultWindowSettings } };
}
