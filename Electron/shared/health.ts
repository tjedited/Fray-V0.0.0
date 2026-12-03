/**
 * Validates protocol health reports and converts queue destinations to and from router keys.
 * @module
 */
import type { HealthReport } from './neighbor_monitor';
import type { QueueHealth } from './outgoing_router';
import { neighborIdentity, neighborKey } from './neighbor_key';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uint64(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
}

/** Validate a decoded protocol health report and form router-map keys for its destinations.
 * @param value Decoded protobuf object.
 * @returns Validated health report with instance-aware queue destinations.
 * @throws If the report or a queue is malformed.
 */
export function parseHealthReport(value: unknown): HealthReport {
  if (!record(value) || !uint64(value.processedCount) || !uint64(value.progressAgeMs) ||
      !uint64(value.heartbeat) || !Array.isArray(value.queues))
    throw new Error('Invalid health report.');
  const queues = value.queues.map((queue: unknown) => {
    if (!record(queue) || typeof queue.destination !== 'number' || !Number.isInteger(queue.destination) ||
        queue.destination < 0 || queue.destination > 255 ||
        typeof queue.destinationId !== 'number' || !Number.isInteger(queue.destinationId) ||
        queue.destinationId < 0 || queue.destinationId > 0xffffffff ||
        !uint64(queue.depth) || !uint64(queue.oldestAgeMs))
      throw new Error('Invalid health queue.');
    return { destination: neighborKey(queue.destination, queue.destinationId),
      depth: queue.depth, oldestAgeMs: queue.oldestAgeMs };
  });
  return { processedCount: value.processedCount, progressAgeMs: value.progressAgeMs,
    heartbeat: value.heartbeat, queues };
}

/** Convert router-map keys to protocol kind and instance fields for health reports.
 * @param queues Local outgoing queue snapshots.
 * @returns Queue snapshots with their destination instance IDs.
 */
export function encodeQueueHealth(queues: QueueHealth[]): {
  destination: number; destinationId: number; depth: number; oldestAgeMs: number;
}[] {
  return queues.map((queue) => {
    const { kind, id } = neighborIdentity(queue.destination);
    return { destination: kind, destinationId: id, depth: queue.depth, oldestAgeMs: queue.oldestAgeMs };
  });
}
