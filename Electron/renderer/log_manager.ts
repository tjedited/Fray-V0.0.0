/* log_manager.ts */

type Sink = (level: string, message: string) => void;
let sink: Sink | undefined;
let inSink = false;

/** Receives every line the renderer logs about itself after it prints. A line logged while the sink runs is printed only. */
export function setSink(next: Sink | undefined): void {
  sink = next;
}

function printf(level: string, message: string): void {
  const print = level === 'ERR' || level === 'FTL' ? console.error : level === 'WRN' ? console.warn : console.info;
  print(`[RND] [${level}] ${message}`);
  if (sink && !inSink) {
    inSink = true;
    try {
      sink(level, message);
    } finally {
      inSink = false;
    }
  }
}

export const electronInfo = (message: string): void => printf('INF', message);
export const electronWarn = (message: string): void => printf('WRN', message);
export const electronError = (message: string): void => printf('ERR', message);
export const electronFatal = (message: string): void => printf('FTL', message);
