/**
 * Keeps recent picker colors in the Engine-backed Style Editor scratchpad.
 * @module
 */
import { colorKey, parseColor } from '@orshot/colorshot';
import { styleWorkbenchHub } from './style_workbench_hub';
import { initialStyleWorkbenchDrafts } from './style_workbench_state';

/**
 * Reads the shared color history without discarding malformed saved data.
 * Every picker uses the same small list, like a shared palette of recent paints.
 * See {@link rememberRecentColor} for persistence.
 * @param text Serialized workbench scratchpad.
 * @returns Recently used colors, newest first.
 */
export function parseRecentColors(text: string): readonly string[] {
  const document: unknown = JSON.parse(text || initialStyleWorkbenchDrafts);
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1)
    throw new Error('Invalid recent color history.');
  if (!('recentColors' in document)) return [];
  if (!Array.isArray(document.recentColors) || document.recentColors.length > 18 ||
      document.recentColors.some((color: unknown) => typeof color !== 'string' || !parseColor(color)))
    throw new Error('Invalid recent color history.');
  return document.recentColors;
}

/**
 * Stores a completed solid color in the shared Engine-backed workbench.
 * Equivalent color notations share one slot and old entries fall off the end.
 * The existing scratchpad stays intact; see {@link parseRecentColors}.
 * @param color Completed CSS color.
 */
export function rememberRecentColor(color: string): void {
  if (!parseColor(color)) throw new Error('Cannot remember an invalid color.');
  const current = styleWorkbenchHub.current();
  const document: unknown = JSON.parse(current.drafts || initialStyleWorkbenchDrafts);
  const colors = parseRecentColors(current.drafts);
  if (!document || typeof document !== 'object') throw new Error('Invalid recent color history.');
  const key = colorKey(color);
  const recentColors = [color, ...colors.filter((item) => colorKey(item) !== key)].slice(0, 18);
  styleWorkbenchHub.update(current.columns, JSON.stringify({ ...document, recentColors }));
}
