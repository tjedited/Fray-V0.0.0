/**
 * Prints renderer diagnostics and optionally forwards them to the Engine without recursive forwarding.
 * @module
 */
/** Renderer console logging and optional forwarding to the Engine; sink recursion is suppressed. */

/** Callback used to forward a rendered log line to the Engine. */
type Sink = (level: string, message: string) => void;
/** Optional callback that forwards locally printed renderer logs to the Engine. */
let sink: Sink | undefined;
/** Guards against recursively forwarding logs emitted by the sink itself. */
let inSink = false;

/** Sets the optional Engine-forwarding sink. @param next Sink callback, or undefined to disable forwarding. @sideEffects Replaces module-level sink state; forwarding remains synchronous and reentrant logs are not forwarded. */
export function setSink(next: Sink | undefined): void {
  sink = next;
}

/** Prints a renderer log line and forwards it once when a sink is installed. @param level Short severity label. @param message Log text. @sideEffects Writes to the matching console method and may synchronously invoke the sink. */
function printf(level: string, message: string): void {
  const print = level === 'ERR' || level === 'FTL' ? console.error : level === 'WRN' ? console.warn : console.info;
  print(`[RND] [${level}] ${message}`);
  if (sink && !inSink) {
    inSink = true;
    try {
      sink(level, message);
    } catch {
      // The renderer's IPC may be closing; the line was already printed locally.
    } finally {
      inSink = false;
    }
  }
}

/** Logs informational renderer activity. @param message Text to print and forward. @sideEffects Prints locally and forwards through the configured sink. */
export const electronInfo = (message: string): void => printf('INF', message);
/** Logs a renderer warning. @param message Text to print and forward. @sideEffects Prints locally and forwards through the configured sink. */
export const electronWarn = (message: string): void => printf('WRN', message);
/** Logs a renderer error. @param message Text to print and forward. @sideEffects Prints locally and forwards through the configured sink. */
export const electronError = (message: string): void => printf('ERR', message);
/** Logs a fatal renderer error. @param message Text to print and forward. @sideEffects Prints locally and forwards through the configured sink. */
export const electronFatal = (message: string): void => printf('FTL', message);
