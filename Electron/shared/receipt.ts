/**
 * Applies shared message-tracking, Engine-stamping, and receipt rules.
 * @module
 */

import type { DecodedHeader, Prefix } from './types';
import { MULTICAST_KIND } from './multicast.ts';

/** Header flag: leave the message out of the disk log. Mirrors MessageFlag in fray.proto. */
export const MESSAGE_FLAG_NO_LOG = 1;
/** Header flag: leave the message out of the Console. Mirrors MessageFlag in fray.proto. */
export const MESSAGE_FLAG_NO_CONSOLE = 2;

/** Identifiers of commands that are never tracked, plus the category of commands. */
export interface TrackingIds {
  /** Value of MESSAGE_CATEGORY_COMMAND. */
  commandCategory: number;
  /** Commands that carry log and Console traffic; tracking them would make every line produce another. */
  untracked: readonly number[];
  /** Value of PROCESS_KIND_ENGINE; messages addressed to it need no redirect. */
  engineKind: number;
  /** Value of PROCESS_KIND_BROADCAST; broadcasts are never redirected. */
  broadcastKind: number;
}

/** Whether a message gets a disk log record, a Console entry, or both.
 * @param prefix Decoded routing prefix.
 * @param flags Header flags (MessageFlag bits).
 * @param control Whether the frame is readiness or health control traffic.
 * @param ids Command category and the commands that are never tracked.
 * @returns True for commands that have not opted out of both the log and the Console.
 */
export function isTracked(prefix: Prefix, flags: number, control: boolean, ids: TrackingIds): boolean {
  if (prefix.category !== ids.commandCategory || control || ids.untracked.includes(prefix.operationId)) return false;
  return (flags & (MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE)) !== (MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE);
}

/** Whether the frame still has to be stamped by the Engine, which is where it is logged and shown in the Console.
 * @param prefix Decoded routing prefix.
 * @returns True when the UID is all zero.
 */
export function isUnstamped(prefix: Prefix): boolean {
  return /^0+$/.test(prefix.uid);
}

/** Whether a router must send a message to the Engine before delivering it, even when the message is addressed to the router's own process.
 * Every non-Engine router applies this same rule, because only the Engine stamps, logs and announces messages.
 * @param prefix Decoded routing prefix.
 * @param flags Header flags (MessageFlag bits).
 * @param control Whether the frame is readiness or health control traffic.
 * @param ids Command category, never-tracked commands and the Engine and broadcast kinds.
 * @returns True when the message is unstamped, tracked, and not already addressed to the Engine or everyone.
 */
export function needsEngine(prefix: Prefix, flags: number, control: boolean, ids: TrackingIds): boolean {
  return isUnstamped(prefix) && prefix.destinationKind !== ids.engineKind && prefix.destinationKind !== ids.broadcastKind &&
    isTracked(prefix, flags, control, ids);
}

/** What a destination process confirms to the Engine. */
export interface ReceiptDue {
  /** UID of the message that was received. */
  uid: string;
  /** The message's header flags, so the Engine can honor them without looking the message up. */
  flags: number;
  /** Project the message targeted, so the Engine logs the receipt next to the command. */
  targetProject?: string;
  /** Process kind that sent the message, so the Engine can describe it if it no longer holds an entry. */
  sender: number;
  /** Process kind the message was addressed to. */
  destination: number;
  /** Command id of the message. */
  operation: number;
}

/** Decide whether a process that just received a message must confirm it to the Engine.
 * @param prefix Decoded routing prefix.
 * @param header Decoded header of the same message.
 * @param self Process kind of the receiving process; broadcasts are not confirmed.
 * @param control Whether the frame is readiness or health control traffic.
 * @param ids Command category and the commands that are never tracked.
 * @param selfId Instance ID of the receiving process.
 * @returns The receipt to send, or null when the message is untracked, unstamped, or not addressed to this instance.
 */
export function receiptDue(
  prefix: Prefix,
  header: DecodedHeader,
  self: number,
  control: boolean,
  ids: TrackingIds,
  selfId = 0,
): ReceiptDue | null {
  const addressed = prefix.destinationKind === self && prefix.destinationId === selfId ||
    prefix.destinationKind === MULTICAST_KIND && header.recipients.some((recipient) =>
      recipient.kind === self && recipient.id === selfId);
  if (!addressed || isUnstamped(prefix) || !isTracked(prefix, header.flags, control, ids)) return null;
  return {
    uid: prefix.uid, flags: header.flags, targetProject: header.targetProject || undefined,
    sender: prefix.senderKind, destination: prefix.destinationKind, operation: prefix.operationId,
  };
}
