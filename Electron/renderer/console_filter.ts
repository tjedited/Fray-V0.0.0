/**
 * Filters Console log lines and command entries by text, process, and severity.
 * @module
 */
import type { LogLine } from './log_hub';
import type { ConsoleCommand } from './console_hub';

const processNames: Record<number, string> = {
  0: 'Unspecified',
  1: 'Fray Engine',
  2: 'Engine Plug-in',
  3: 'Fray Main',
  4: 'Fray Render',
  5: 'UI Plug-in',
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
  const fields = [line.text, line.level, line.source.id, line.source.type, line.thread, line.process, processName(line.process),
    line.arrivedUs, timestamp.toLocaleString()];
  return fields.some((field) => String(field).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
}

/**
 * Checks a command entry against the search and selected source filters.
 * Commands have no severity, so any selected severity hides them.
 * @param entry Engine-owned command entry.
 * @param search Case-insensitive search text.
 * @param processes Selected source process kinds, or an empty set for all.
 * @param levels Selected severity labels, or an empty set for all.
 * @returns Whether the entry matches every active filter.
 */
export function matchesConsoleCommand(entry: ConsoleCommand, search: string, processes: ReadonlySet<number>, levels: ReadonlySet<string>): boolean {
  if (levels.size) return false;
  if (processes.size && !processes.has(entry.sender)) return false;
  const fields = [entry.title, entry.detail, entry.source.id, entry.source.type, processName(entry.sender), processName(entry.destination),
    Math.floor(entry.timestampUs / 1000), new Date(entry.timestampUs / 1000).toLocaleString()];
  return fields.some((field) => String(field).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
}
