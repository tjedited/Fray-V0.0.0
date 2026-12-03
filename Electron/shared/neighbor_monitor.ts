/**
 * Monitors local observations of neighbor readiness and health on the router thread.
 * It requests state changes and sends probes or pings without waiting for a peer.
 * @module
 */
import type { NeighborState } from './outgoing_router';

/** Neighbor-reported health counters and outgoing queues, with 64-bit values represented as decimal strings. */
export interface HealthReport {
  /** Total messages processed by the neighbor. */
  processedCount: string;
  /** Milliseconds since the neighbor last made progress. */
  progressAgeMs: string;
  /** Counter advanced by the neighbor while alive. */
  heartbeat: string;
  /** Queue destination keys, depths, and oldest ages in milliseconds. */
  queues: { destination: number; depth: string; oldestAgeMs: string }[];
}

interface Neighbor {
  since: number;
  lastHeard: number;
  healthExpectedSince: number | null;
  health: HealthReport | null;
  healthReceived: number;
  heartbeatChanged: number;
  queueProgress: number;
}

/**
 * Tracks neighbor liveness and reports requested state transitions.
 * All calls and callbacks run on the router thread; times are monotonic milliseconds.
 */
export class NeighborMonitor {
  private readonly neighbors = new Map<number, Neighbor>();

  /**
   * Creates a monitor with no tracked neighbors.
   * @param send Sends a probe or ping to a neighbor.
   * @param state Reads the router's current state for a neighbor.
   * @param changed Requests a state change from the router.
   * @param now Monotonic millisecond clock, defaulting to performance.now.
   */
  constructor(
    private readonly send: (neighbor: number, command: 'probe' | 'ping') => void,
    private readonly state: (neighbor: number) => NeighborState,
    private readonly changed: (neighbor: number, state: NeighborState) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /**
   * Starts or restarts monitoring and requests the probing state.
   * @param neighbor Instance-aware neighbor key.
   * @returns Nothing; the owner applies requested state changes.
   */
  start(neighbor: number): void {
    const now = this.now();
    this.neighbors.set(neighbor, { since: now, lastHeard: now, healthExpectedSince: null,
      health: null, healthReceived: now, heartbeatChanged: now, queueProgress: now });
    this.setState(neighbor, 'probing');
  }

  /** Stops monitoring a removed neighbor. @param neighbor Neighbor identity to remove. @returns Nothing. */
  stop(neighbor: number): void {
    this.neighbors.delete(neighbor);
  }

  /**
   * Records traffic from a tracked neighbor and updates readiness when applicable.
   * An explicitly ready message starts the expectation of health reports.
   * @param neighbor Instance-aware neighbor key; ignored if not tracked.
   * @param ready Whether the message announced readiness.
   * @returns Nothing; any requested state change is reported through the callback.
   */
  observe(neighbor: number, ready: boolean): void {
    const entry = this.neighbors.get(neighbor);
    if (!entry) return;
    entry.lastHeard = this.now();
    if (ready && entry.healthExpectedSince === null) entry.healthExpectedSince = entry.lastHeard;
    // A request sent during startup is not itself a declaration of readiness.
    const state = this.state(neighbor);
    if (state !== 'degraded' && (ready || state === 'suspect' || state === 'down'))
      this.setState(neighbor, this.isDegraded(entry, entry.lastHeard) ? 'degraded' : 'ready');
  }

  /**
   * Records a tracked neighbor's health report and updates heartbeat and queue-progress observations.
   * @param neighbor Instance-aware neighbor key; ignored if not tracked.
   * @param health Report from the neighbor.
   * @returns Nothing; observations are retained until the next report or restart.
   */
  report(neighbor: number, health: HealthReport): void {
    const entry = this.neighbors.get(neighbor);
    if (!entry) return;
    const now = this.now();
    const previous = entry.health;
    if (!previous || previous.heartbeat !== health.heartbeat) entry.heartbeatChanged = now;
    const queued = health.queues.some((queue) => queue.depth !== '0');
    const wasQueued = previous?.queues.some((queue) => queue.depth !== '0') ?? false;
    if (!queued || !wasQueued || previous?.processedCount !== health.processedCount) entry.queueProgress = now;
    entry.health = health;
    entry.healthReceived = now;
  }

  /**
   * Applies liveness and health timing rules and sends probes or pings.
   * The owner calls this periodically on the router thread.
   * @returns Nothing; sends and state-change requests are made through callbacks.
   */
  tick(): void {
    const now = this.now();
    for (const [neighbor, entry] of this.neighbors) {
      const state = this.state(neighbor);
      if (state === 'probing') {
        if (now - entry.since >= 10000) this.setState(neighbor, 'unreachable');
        else this.send(neighbor, 'probe');
      } else if (state === 'ready' || state === 'suspect' || state === 'degraded' || state === 'down') {
        const silence = now - entry.lastHeard;
        if (silence >= 10000) this.setState(neighbor, 'down');
        else if (silence >= 3000) this.setState(neighbor, 'suspect');
        else if (this.isDegraded(entry, now)) this.setState(neighbor, 'degraded');
        else if (state === 'degraded') this.setState(neighbor, 'ready');
        this.send(neighbor, 'ping');
      }
    }
  }

  private isDegraded(entry: Neighbor, now: number): boolean {
    if (!entry.health) return entry.healthExpectedSince !== null && now - entry.healthExpectedSince >= 3000;
    return now - entry.healthReceived >= 3000 || now - entry.heartbeatChanged >= 3000 ||
      (entry.health.queues.some((queue) => queue.depth !== '0') && now - entry.queueProgress >= 3000);
  }

  private setState(neighbor: number, state: NeighborState): void {
    if (this.state(neighbor) !== state) this.changed(neighbor, state);
  }
}
