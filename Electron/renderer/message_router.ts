/**
 * Selects local delivery destinations for renderer frames from their routing prefixes.
 * @module
 */
import { ProcessKind } from './message_schema';
import type { Prefix } from '../shared/types';

/** Determines whether a frame is addressed to this renderer instance. @param prefix Decoded routing fields. @param windowId This renderer's instance ID. @returns `electron-renderer` for broadcasts or matching renderer IDs; otherwise `unsupported`. */
export function routeMessage(prefix: Prefix, windowId: number): 'electron-renderer' | 'unsupported' {
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_BROADCAST) return 'electron-renderer';
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.destinationId === windowId)
    return 'electron-renderer';
  return 'unsupported';
}
