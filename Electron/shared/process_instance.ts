/**
 * Formats process-instance labels used in readiness and health diagnostics.
 * @module
 */
import { LOADING_WINDOW_ID, MAIN_WINDOW_ID } from './window_ids';

/** Formats an instance-aware process name for readiness diagnostics.
 * @param name Human-readable process kind.
 * @param id Process instance ID.
 * @param role Whether the process is a renderer, plug-in, or singleton.
 * @returns A diagnostic label with an ID for multi-instance processes.
 */
export function formatProcessInstance(name: string, id: number, role: 'renderer' | 'plugin' | 'singleton'): string {
  if (role === 'singleton') return name;
  const label = role === 'renderer'
    ? id === LOADING_WINDOW_ID ? ' (Loading)' : id === MAIN_WINDOW_ID ? ' (Main window)' : ''
    : '';
  return `${name} ${id}${label}`;
}
