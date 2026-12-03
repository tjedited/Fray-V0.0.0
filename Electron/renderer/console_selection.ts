/**
 * Computes Console selection changes for individual and range gestures.
 * @module
 */
/**
 * Collects every entry between two entries in list order, inclusive.
 * @param ids Selectable entry uids in display order.
 * @param from Uid where the selection started.
 * @param to Uid the selection extends to.
 * @returns The uids from one end to the other; just `to` when `from` is not in the list.
 */
export function rangeBetween(ids: readonly string[], from: string, to: string): Set<string> {
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (b < 0) return new Set();
  if (a < 0) return new Set([to]);
  return new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
}

/** Gesture modifiers that decide how a click changes the selection. */
export interface SelectionModifiers {
  /** Shift extends from the anchor. */
  shift: boolean;
  /** Command on macOS or Control elsewhere toggles one entry. */
  toggle: boolean;
}

/**
 * Applies a click on an entry to the selection, Finder and VS Code style.
 * @param ids Selectable entry uids in display order.
 * @param selected Current selection.
 * @param anchor Uid the last plain or toggle click landed on, if any.
 * @param target Uid that was clicked.
 * @param modifiers Held modifier keys.
 * @returns The new selection and the anchor to use for the next range.
 */
export function clickSelection(
  ids: readonly string[],
  selected: ReadonlySet<string>,
  anchor: string | undefined,
  target: string,
  modifiers: SelectionModifiers,
): { selected: Set<string>; anchor: string } {
  if (modifiers.shift && anchor !== undefined) return { selected: rangeBetween(ids, anchor, target), anchor };
  if (modifiers.toggle) {
    const next = new Set(selected);
    if (!next.delete(target)) next.add(target);
    return { selected: next, anchor: target };
  }
  return { selected: new Set([target]), anchor: target };
}
