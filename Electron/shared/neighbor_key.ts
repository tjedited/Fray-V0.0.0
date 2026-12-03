/**
 * Converts process-kind and instance identities to and from numeric router-map keys.
 * @module
 */
/** Combine a process kind and 32-bit instance ID into a safe integer for router maps.
 * @param kind Process kind, represented by one byte.
 * @param id Instance ID from the routing prefix.
 * @returns Unique numeric neighbor key.
 */
export function neighborKey(kind: number, id: number): number {
  return id * 256 + kind;
}

/** Split a router-map key into its protocol identity.
 * @param key Key returned by neighborKey.
 * @returns Process kind and instance ID.
 */
export function neighborIdentity(key: number): { kind: number; id: number } {
  return { kind: key % 256, id: Math.floor(key / 256) };
}
