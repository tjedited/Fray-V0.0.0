import { ProcessKind } from './message_schema';
import type { Prefix } from '../shared/types';

/** Determines whether Electron Main should deliver a frame to this renderer instance. @param prefix Decoded routing fields. @returns `electron-renderer` for broadcasts or renderer id zero; otherwise `unsupported`. Does not forward or wait. */
export function routeMessage(prefix: Prefix): 'electron-renderer' | 'unsupported' {
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_BROADCAST) return 'electron-renderer';
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.destinationId === 0)
    return 'electron-renderer';
  return 'unsupported';
}
