/**
 * Calculates responsive Console metadata and message column sizes.
 * @module
 */
/** Shared metadata columns, ordered by how much room is available. */
export type ConsoleColumnMode = 'both' | 'source';

/** Smallest message width preferred before the metadata columns collapse. */
const MESSAGE_WIDTH = 280;

/**
 * Copies rendered typography to a Console text-measurement canvas.
 * Font spacing affects available column space just as much as the font itself.
 * This calibrates the ruler to match the text; see {@link consoleColumns}.
 * @param context Canvas context used to measure text.
 * @param element Element whose typography is being measured.
 */
export function configureConsoleTextMeasurement(context: CanvasRenderingContext2D, element: Element): void {
  const style = getComputedStyle(element);
  context.font = style.font;
  context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
  context.wordSpacing = style.wordSpacing === 'normal' ? '0px' : style.wordSpacing;
}

/**
 * Chooses a metadata layout for a given message width.
 * @param bodyWidth Available width for the message and metadata.
 * @param sourceWidth Width of the process indicator.
 * @param timeWidth Width of the widest timestamp.
 * @param inset Space between columns and the metadata mask.
 * @param titleWidth Width of the title on one line; the message keeps this much room so it does not wrap early.
 * @returns The mode and reserved metadata width.
 */
export function consoleColumns(
  bodyWidth: number,
  sourceWidth: number,
  timeWidth: number,
  inset: number,
  titleWidth = 0,
): { mode: ConsoleColumnMode; reserve: number } {
  // Collapse before the message runs out of room, leaving one inset for resize updates.
  const messageWidth = Math.max(MESSAGE_WIDTH, Math.ceil(titleWidth)) + inset;
  const sourceReserve = sourceWidth + inset;
  const bothReserve = sourceReserve + timeWidth + inset;
  if (bodyWidth >= messageWidth + bothReserve) return { mode: 'both', reserve: bothReserve };
  return { mode: 'source', reserve: sourceReserve };
}

/**
 * Keeps shared columns unless an individual title needs a more compact layout.
 * @param shared Shared Console layout.
 * @param individual Layout needed by this entry, if measured.
 * @returns The more compact layout.
 */
export function consoleEntryColumns(
  shared: { mode: ConsoleColumnMode; reserve: number },
  individual?: { mode: ConsoleColumnMode; reserve: number },
): { mode: ConsoleColumnMode; reserve: number } {
  const order: Record<ConsoleColumnMode, number> = { both: 0, source: 1 };
  return individual && order[individual.mode] > order[shared.mode] ? individual : shared;
}
