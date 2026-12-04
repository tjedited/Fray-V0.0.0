/**
 * Selects Main, Renderer, and Engine destinations from a decoded routing prefix.
 * A shared destination decision keeps the worker from echoing frames to their origin.
 * It maps process kinds to local route targets and filters the sender, like an address sorter.
 * Renderer broadcasts and different renderer instances remain eligible.
 * See {@link routeMessage} for the routing decision.
 * @module
 */

import { ProcessKind } from './message';
import type { Prefix } from '../shared/types';

/** A process destination that Electron Main can route a frame to. */
export type Target = 'electron-main' | 'electron-renderer' | 'engine';

/** Select valid local recipients for a frame, excluding its originating process.
 * A router needs a consistent first pass before applying readiness and stamping rules.
 * The destination kind selects targets and the sender filter prevents an echo, like sorting addressed mail.
 * Renderer broadcasts and a different renderer ID are exceptions; unsupported destination kinds yield no targets.
 * See {@link senderTarget} for sender-kind mapping.
 * @param prefix Decoded routing fields that identify sender and destination.
 * @returns Every destination to deliver to, or an empty list if unsupported.
 */
export function routeMessage(prefix: Prefix): Target[] {
    const kind = prefix.destinationKind;
    let targets: Target[];
    if (kind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN) targets = ['electron-main'];
    else if (kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER)
        targets = ['electron-renderer'];
    else if (kind === ProcessKind.PROCESS_KIND_ENGINE) targets = ['engine'];
    else if (kind === ProcessKind.PROCESS_KIND_BROADCAST) targets = ['electron-main', 'electron-renderer', 'engine'];
    else return [];
    return targets.filter((target) => target !== senderTarget(prefix.senderKind) ||
        (target === 'electron-renderer' && (kind === ProcessKind.PROCESS_KIND_BROADCAST ||
          prefix.destinationId !== prefix.senderId)));
}

/** Map a process-kind number to its local routing target when supported.
 * Sender exclusion needs to compare protocol identities with route labels.
 * This helper translates the three local kinds, like converting an address to a delivery lane.
 * See {@link routeMessage} for the caller.
 * @param senderKind Numeric process kind from the frame prefix.
 * @returns The matching route target, or null for nonlocal process kinds.
 */
function senderTarget(senderKind: number): Target | null {
    if (senderKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN) return 'electron-main';
    if (senderKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER) return 'electron-renderer';
    if (senderKind === ProcessKind.PROCESS_KIND_ENGINE) return 'engine';
    return null;
}
