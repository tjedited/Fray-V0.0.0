/**
 * Defines the multicast destination and validates explicit recipient identities.
 * @module
 */
import type { Recipient } from './types';

/** Destination-only selector for messages with an explicit recipient list. */
export const MULTICAST_KIND = 7;

/** Validate a multicast recipient list without modifying it.
 * @param recipients Explicit process-kind and instance-ID pairs.
 * @throws If the list is empty, contains invalid identities, or repeats a recipient.
 */
export function validateRecipients(recipients: readonly Recipient[]): void {
  if (!recipients.length) throw new Error('Multicast requires at least one recipient.');
  const seen = new Set<string>();
  for (const { kind, id } of recipients) {
    if (!Number.isInteger(kind) || kind < 1 || kind > 5 ||
        !Number.isInteger(id) || id < 0 || id > 0xffffffff)
      throw new Error('Invalid multicast recipient.');
    const key = `${kind}:${id}`;
    if (seen.has(key)) throw new Error('Duplicate multicast recipient.');
    seen.add(key);
  }
}
