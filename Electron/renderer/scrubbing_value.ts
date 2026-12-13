/**
 * Parses, constrains, and formats numeric scrubbing values with supported units.
 * @module
 */
/** Numeric limits and accepted units for a scrubbing value. */
export interface ScrubbingRules {
  /** Accepted units; an empty string allows a plain number. */
  units: readonly string[];
  min?: number;
  max?: number;
  /** Amount a drag changes the value per pixel, and the resolution of results. */
  step: number;
  /** Decimal places kept in results; defaults to the step's. */
  decimals?: number;
  /** Multiplier that converts stored unit-less values into the field's unit, such as 100 to show a stored 0.4 as 40%. Typed input is never scaled. */
  plainScale?: number;
  /** Reject units for unitless fields instead of stripping them. */
  strictUnits?: boolean;
}

/** A number paired with its unit. */
export interface ScrubbingParts {
  number: number;
  unit: string;
}

/**
 * Splits text into a number and unit without judging whether the unit is allowed.
 * @param text Text such as "10", "10px", "50%" or "90°".
 * @returns The parts, or null when the text is not numeric.
 */
export function splitScrubbingText(text: string): ScrubbingParts | null {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%°]*)\s*$/i.exec(text);
  return match ? { number: Number(match[1]), unit: match[2].toLowerCase() } : null;
}

/**
 * Rounds to the step's precision and applies the limits.
 * @param value Raw number.
 * @param rules Field rules.
 * @returns The constrained number.
 */
export function constrainScrubbingNumber(value: number, rules: ScrubbingRules): number {
  const decimals = rules.decimals ?? (String(rules.step).split('.')[1] ?? '').length;
  let result = Number(value.toFixed(decimals));
  if (rules.min !== undefined) result = Math.max(rules.min, result);
  if (rules.max !== undefined) result = Math.min(rules.max, result);
  return result;
}

/**
 * Validates typed text against the field's units. A unit-less field drops any unit
 * ("10px" becomes 10) unless strictUnits is set; a field with units rejects
 * units it does not list and defaults a missing unit to its first.
 * @param text Typed or stored text.
 * @param rules Field rules.
 * @param stored Whether the text is a stored value, whose unit-less numbers are scaled by plainScale.
 * @returns The accepted parts, or null when the text must be rejected.
 */
export function parseScrubbingText(text: string, rules: ScrubbingRules, stored = false): ScrubbingParts | null {
  const parts = splitScrubbingText(text);
  if (!parts) return null;
  const plainOnly = rules.units.every((unit) => unit === '');
  let unit = parts.unit;
  if (plainOnly) {
    if (rules.strictUnits && unit) return null;
    unit = '';
  }
  else if (unit === '') {
    unit = rules.units[0];
    if (stored) parts.number *= rules.plainScale ?? 1;
  }
  else if (!rules.units.includes(unit)) return null;
  return { number: constrainScrubbingNumber(parts.number, rules), unit };
}

/**
 * Rewrites a stored value in the field's own unit, such as "0.4" as "40%".
 * @param text Stored text.
 * @param rules Field rules.
 * @returns Normalized text, or the original when it is not acceptable.
 */
export function normalizeScrubbingText(text: string, rules: ScrubbingRules): string {
  const parts = parseScrubbingText(text, rules, true);
  return parts ? formatScrubbingParts(parts) : text;
}

/**
 * Formats parts as text.
 * @param parts Number and unit.
 * @returns Text such as "0.4" or "50%".
 */
export function formatScrubbingParts(parts: ScrubbingParts): string {
  return `${parts.number}${parts.unit}`;
}
