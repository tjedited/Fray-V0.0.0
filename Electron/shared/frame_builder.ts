import type { HeaderFields, PrefixFields } from './types';

/** Routing, payload, and protocol-category fields for an outgoing frame. */
export interface FrameOptions {
  destination: number;
  /** Operation identifier in the selected category. */
  operation: number;
  /** Operation namespace; defaults to command. */
  category?: number;
  destinationId?: number;
  payload?: Uint8Array;
  payloadType?: number;
  messageType?: number;
  targetProject?: string;
  ttlMs?: number;
  /** Header flags (MessageFlag bits); 0 leaves the message logged and shown in the Console. */
  flags?: number;
}

const nextMessageIds = new Map<string, number>();

/** Creates a sender-specific frame builder with independent message IDs. @param sender Process kind originating the frames. @param firstMessageId Initial odd or even message ID. @param encode Frame encoder. @param processName Process-kind display name lookup. @returns A builder that validates and constructs outgoing frames. */
export function createFrameBuilder<T extends Uint8Array>(
  sender: number,
  firstMessageId: 1 | 2,
  encode: (prefix: PrefixFields, header: HeaderFields, payload: Uint8Array) => T,
  processName: (kind: number) => string,
): { build(options: FrameOptions): T } {
  const sequence = `${sender}:${firstMessageId}`;

  return {
    /** Validates and builds a sender-stamped frame. @param options Destination, operation, and payload. @returns Encoded frame. @throws If any field is invalid or the payload lacks an encoding. */
    build(options) {
      const { destination, operation, category = 0, destinationId = 0, payload = new Uint8Array(),
        payloadType = 0, messageType = 0, targetProject, ttlMs = 0, flags = 0 } = options;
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
      const nextMessageId = nextMessageIds.get(sequence) ?? firstMessageId;
      if (!Number.isSafeInteger(nextMessageId))
        throw new RangeError('Message ID sequence exhausted.');

      const frame = encode(
        { destinationKind: destination, destinationId, senderKind: sender, operationId: operation, category },
        { protocolVersion: 0, messageId: nextMessageId, timestamp: Date.now(),
          senderName: processName(sender), destinationName: processName(destination),
          payloadType, messageType, targetProject, ttlMs, flags },
        payload,
      );
      nextMessageIds.set(sequence, nextMessageId + 2);
      return frame;
    },
  };
}
