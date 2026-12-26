/** The router thread's single source of truth about which neighbors are ready, plus the messages waiting for them.
 * Only the router thread may touch it, and nothing here waits on a neighbor. A message for a neighbor that is not
 * ready stays in its queue until the neighbor says it is ready, its time to live runs out, or the neighbor is declared
 * down and its queue is discarded. Mirrors Engine/fray/ipc/outgoing_router.hpp.
 * @module
 */

interface Entry<TFrame> {
  frame: TFrame;
  queuedAt: number;
  /** Monotonic deadline in milliseconds, or null when the message never expires. */
  expires: number | null;
}

/** Locally observed readiness and health; only ready neighbors receive queued frames. */
export type NeighborState = 'unknown' | 'probing' | 'ready' | 'suspect' | 'degraded' | 'down' | 'unreachable';

/** Snapshot of one nonempty outgoing queue. */
export interface QueueHealth {
  /** Instance-aware key identifying the destination. */
  destination: number;
  /** Number of frames waiting for the destination. */
  depth: number;
  /** Time in milliseconds since the oldest frame was queued. */
  oldestAgeMs: number;
}

/**
 * Maintains local neighbor state and outgoing queues on the router thread.
 * Frames are delivered only to ready neighbors; no operation waits for a remote process.
 * @typeParam TFrame - Frame value passed to the delivery callback.
 */
export class OutgoingRouter<TFrame> {
  private readonly states = new Map<number, NeighborState>();
  private readonly queues = new Map<number, Entry<TFrame>[]>();

  /**
   * Creates a router with no known neighbors.
   * @param deliver Synchronously sends a frame to a ready neighbor.
   * @param now Monotonic millisecond clock used for queue ages and expiration.
   */
  constructor(
    private readonly deliver: (neighbor: number, frame: TFrame) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Checks whether a neighbor is ready. @param neighbor Instance-aware destination key. @returns True only in the ready state. */
  isReady(neighbor: number): boolean {
    return this.state(neighbor) === 'ready';
  }

  /** Reads locally recorded readiness. @param neighbor Instance-aware destination key. @returns The state, or unknown if none was recorded. */
  state(neighbor: number): NeighborState {
    return this.states.get(neighbor) ?? 'unknown';
  }

  /** Changes a neighbor's state; setting ready also flushes its queue. @param neighbor Instance-aware destination key. @param state New state. @returns Whether the state changed. */
  setState(neighbor: number, state: NeighborState): boolean {
    if (state === 'ready') return this.markReady(neighbor);
    if (this.state(neighbor) === state) return false;
    this.states.set(neighbor, state);
    return true;
  }

  /** Counts waiting frames. @param neighbor Instance-aware destination key. @returns Queue length, or zero when absent. */
  queued(neighbor: number): number {
    return this.queues.get(neighbor)?.length ?? 0;
  }

  /** Summarizes each nonempty queue. @returns Destination, depth and oldest age for each queue. */
  queueHealth(): QueueHealth[] {
    const now = this.now();
    return [...this.queues].map(([destination, queue]) => ({
      destination, depth: queue.length, oldestAgeMs: Math.max(0, Math.floor(now - queue[0].queuedAt)),
    }));
  }

  /**
   * Marks the neighbor ready and delivers its waiting messages in order, skipping any that expired.
   * @param neighbor Instance-aware destination key.
   * @returns True only when the neighbor was not already ready.
   */
  markReady(neighbor: number): boolean {
    if (this.isReady(neighbor)) return false;
    this.states.set(neighbor, 'ready');
    const waiting = this.queues.get(neighbor);
    this.queues.delete(neighbor);
    const now = this.now();
    for (const entry of waiting ?? [])
      if (entry.expires === null || entry.expires > now) this.deliver(neighbor, entry.frame);
    return true;
  }

  /** Clears recorded readiness; subsequent frames are queued. @param neighbor Instance-aware destination key. @returns Whether it was ready. */
  markNotReady(neighbor: number): boolean {
    const wasReady = this.isReady(neighbor);
    this.states.delete(neighbor);
    return wasReady;
  }

  /**
   * For a neighbor declared down or unreachable: what was waiting for it may no longer make sense, so it is dropped.
   * @param neighbor Instance-aware destination key.
   * @returns The number of frames discarded.
   */
  discardQueue(neighbor: number): number {
    const discarded = this.queued(neighbor);
    this.queues.delete(neighbor);
    return discarded;
  }

  /**
   * Delivers now if the neighbor is ready, otherwise queues. A ttlMs of 0 means the message never expires.
   * @param neighbor Instance-aware destination key.
   * @param frame Frame to deliver or queue.
   * @param ttlMs Queue lifetime in milliseconds; zero means no expiration.
   * @returns True when delivered immediately, false when queued.
   */
  send(neighbor: number, frame: TFrame, ttlMs: number): boolean {
    if (this.isReady(neighbor)) {
      this.deliver(neighbor, frame);
      return true;
    }
    this.sweep();
    const queue = this.queues.get(neighbor) ?? [];
    const queuedAt = this.now();
    queue.push({ frame, queuedAt, expires: ttlMs > 0 ? queuedAt + ttlMs : null });
    this.queues.set(neighbor, queue);
    return false;
  }

  /** Drops expired frames from all queues. @returns The number of frames discarded. */
  sweep(): number {
    const now = this.now();
    let dropped = 0;
    for (const [neighbor, queue] of this.queues) {
      const kept = queue.filter((entry) => entry.expires === null || entry.expires > now);
      dropped += queue.length - kept.length;
      if (kept.length) this.queues.set(neighbor, kept);
      else this.queues.delete(neighbor);
    }
    return dropped;
  }
}
