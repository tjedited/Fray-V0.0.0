import type { LogLine } from './log_hub';

const processNames: Record<number, string> = {
  0: 'Unspecified',
  1: 'Engine',
  2: 'Engine plug-in',
  3: 'Electron Main',
  4: 'Electron Renderer',
  5: 'Electron plug-in',
  6: 'Everyone',
};

/**
 * Names a recorded source process without hiding unknown process identifiers.
 * @param process Numeric process kind.
 * @returns Display name for the process.
 */
export function processName(process: number): string {
  return processNames[process] ?? `Process ${process}`;
}

/**
 * Checks a persisted line against the search and selected source and severity filters.
 * @param line Engine-stamped log entry.
 * @param search Case-insensitive search text.
 * @param processes Selected source process kinds, or an empty set for all.
 * @param levels Selected severity labels, or an empty set for all.
 * @returns Whether the entry matches every active filter.
 */
export function matchesConsoleLine(line: LogLine, search: string, processes: ReadonlySet<number>, levels: ReadonlySet<string>): boolean {
  if (processes.size && !processes.has(line.process)) return false;
  if (levels.size && !levels.has(line.level)) return false;
  const timestamp = new Date(Number(line.arrivedUs / 1000n));
  const fields = [line.text, line.level, line.project, line.thread, line.process, processName(line.process),
    line.arrivedUs, timestamp.toLocaleString()];
  return fields.some((field) => String(field).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
}
