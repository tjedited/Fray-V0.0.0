/**
 * Builds validated outgoing frames with sender-specific message ID sequences.
 * @module
 */
import type { HeaderFields, PrefixFields, Recipient } from './types';
import { MULTICAST_KIND, validateRecipients } from './multicast';

/** Routing, payload, and protocol-category fields for an outgoing frame. */
export interface FrameOptions {
  /** Process kind addressed by the frame. */
  destination: number;
  /** Operation identifier in the selected category. */
  operation: number;
  /** Operation namespace; defaults to command. */
  category?: number;
  /** Destination instance ID; defaults to zero. */
  destinationId?: number;
  /** Encoded payload bytes; defaults to empty. */
  payload?: Uint8Array;
  /** Payload encoding identifier; required for a nonempty payload. */
  payloadType?: number;
  /** Schema identifier used to interpret the payload; defaults to none. */
  messageType?: number;
  /** Project targeted by the operation, if applicable. */
  targetProject?: string;
  /** Maximum queue time in milliseconds; zero means no expiration. */
  ttlMs?: number;
  /** Header flags (MessageFlag bits); 0 leaves the message logged and shown in the Console. */
  flags?: number;
  /** Explicit recipient instances when destination is multicast. */
  recipients?: Recipient[];
}

const nextMessageIds = new Map<string, number>();

/** Creates a sender-specific frame builder with independent message IDs. @param sender Process kind originating the frames. @param firstMessageId Initial odd or even message ID. @param encode Frame encoder. @param processName Process-kind display name lookup. @param senderId Sender instance ID, defaulting to zero. @returns A builder that validates and constructs outgoing frames. */
export function createFrameBuilder<T extends Uint8Array>(
  sender: number,
  firstMessageId: 1 | 2,
  encode: (prefix: PrefixFields, header: HeaderFields, payload: Uint8Array) => T,
  processName: (kind: number) => string,
  senderId = 0,
): { build(options: FrameOptions): T } {
  if (!Number.isInteger(senderId) || senderId < 0 || senderId > 0xffffffff)
    throw new RangeError(`Invalid senderId: ${senderId}.`);
  const sequence = `${sender}:${senderId}:${firstMessageId}`;

  return {
    /** Validates and builds a sender-stamped frame. @param options Destination, operation, and payload. @returns Encoded frame. @throws If any field is invalid or the payload lacks an encoding. */
    build(options) {
      const { destination, operation, category = 0, destinationId = 0, payload = new Uint8Array(),
        payloadType = 0, messageType = 0, targetProject, ttlMs = 0, flags = 0, recipients = [] } = options;
      for (const [name, value, max] of [
        ['destination', destination, 255],
        ['operation', operation, 0xffffffff],
        ['category', category, 1],
        ['destinationId', destinationId, 0xffffffff],
        ['ttlMs', ttlMs, 0xffffffff],
        ['flags', flags, 0xffffffff],
        ['payloadType', payloadType, 0x7fffffff],
        ['messageType', messageType, 0x7fffffff],
      ] as const) {
        if (!Number.isInteger(value) || value < 0 || value > max)
          throw new RangeError(`Invalid ${name}: ${value}.`);
      }
      if (payload.length && payloadType === 0)
        throw new Error('A nonempty payload requires an explicit payload type.');
      if (destination === MULTICAST_KIND) {
        if (destinationId !== 0) throw new Error('Multicast destination ID must be zero.');
        validateRecipients(recipients);
      }
      else if (recipients.length) throw new Error('Recipients require a multicast destination.');
      const nextMessageId = nextMessageIds.get(sequence) ?? firstMessageId;
      if (!Number.isSafeInteger(nextMessageId))
        throw new RangeError('Message ID sequence exhausted.');

      const frame = encode(
        { destinationKind: destination, destinationId, senderKind: sender, senderId, operationId: operation, category },
        { protocolVersion: 0, messageId: nextMessageId, timestamp: Date.now(),
          senderName: processName(sender), destinationName: processName(destination),
          payloadType, messageType, targetProject, ttlMs, flags, recipients },
        payload,
      );
      nextMessageIds.set(sequence, nextMessageId + 2);
      return frame;
    },
  };
}
