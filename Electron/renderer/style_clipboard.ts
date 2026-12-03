/**
 * Converts clipboard text into assignments for editable style settings.
 * @module
 */
/** A setting a paste may land on, in display order. */
export interface PasteTarget {
  name: string;
  /** Whether the setting can take the value, by its CSS property and any unit rules. */
  accepts: (value: string) => boolean;
}

/**
 * Splits clipboard text into candidate values, one per non-empty line.
 * @param text Clipboard text.
 * @returns The trimmed values in order.
 */
export function clipboardValues(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/**
 * Decides which copied values land on which selected settings. A single target takes the first value it accepts;
 * with several targets each value goes to the target in the same position, and values a target cannot accept are skipped.
 * @param targets Selected settings in display order.
 * @param values Copied values in order.
 * @returns The settings to change and their new values.
 */
export function pasteAssignments(targets: readonly PasteTarget[], values: readonly string[]): { name: string; value: string }[] {
  if (targets.length === 1) {
    const value = values.find((candidate) => targets[0].accepts(candidate));
    return value === undefined ? [] : [{ name: targets[0].name, value }];
  }
  return targets.flatMap((target, index) =>
    index < values.length && target.accepts(values[index]) ? [{ name: target.name, value: values[index] }] : []);
}
