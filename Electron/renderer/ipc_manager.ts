/**
 * Connects the renderer UI thread to its message worker and the preload IPC bridge.
 * @module
 */
import { PREFIX_SIZE } from './message';
import { ThreadManager } from './thread_manager';
import type { FrayBridge, IncomingMessage } from '../shared/types';

/** Renderer-thread IPC facade; routing/queueing runs in a dedicated message worker. */
export class IPCManager {
  /** True after the router worker announces initialization. */
  private ready = false;
  /** Blocks new incoming and outgoing work while the worker is stopping. */
  private closing = false;
  /** Shared completion promise so concurrent close calls await the same shutdown. */
  private closePromise?: Promise<void>;
  /** Registry used to report and stop renderer workers. */
  private readonly threads: ThreadManager;
  /** Dedicated worker that routes frames and queues them until peers are ready. */
  private readonly worker: Worker;
  /** Renderer heartbeat timer id. */
  private readonly heartbeatTimer: number;
  /** Removes the preload frame listener during shutdown. */
  private readonly removeFrame: () => void;
  /** Removes the preload shutdown listener during shutdown. */
  private readonly removeShutdown: () => void;

  /** Starts the message worker, forwards bridge frames, and installs shutdown hooks. @param bridge Electron preload bridge used for frame transport and runtime status. @param onMessage Callback for frames routed to this renderer. @param onReady Called when the message worker initializes. @param onPeerReady Called when a peer becomes ready. @sideEffects Starts a Worker and heartbeat timer; setup does not wait for peers. */
  constructor(
    private readonly bridge: FrayBridge,
    onMessage: (message: IncomingMessage<Uint8Array>) => void,
    onReady: () => void = () => {},
    onPeerReady: (kind: number, id: number) => void = () => {},
  ) {
    this.threads = new ThreadManager((names) => bridge.reportState(
      this.closing ? 'stopping' : this.ready ? 'ready' : 'starting', names));
    let worker: Worker;
    try {
      worker = new Worker(new URL('./message_worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      bridge.reportState('failed', []);
      throw error;
    }
    this.worker = this.threads.spawn('renderer-messages', worker);
    this.worker.postMessage({ type: 'initialize', windowId: bridge.windowId });
    let heartbeat = 0;
    /** Sends the latest renderer-thread heartbeat to the router worker. */
    const beat = () => this.worker.postMessage({ type: 'heartbeat', heartbeat: ++heartbeat });
    beat();
    this.heartbeatTimer = window.setInterval(beat, 1000);
    /** Handles worker readiness, routed frames, outgoing bytes, peer readiness, and worker errors. @param data Worker message payload. @sideEffects Calls supplied callbacks or Electron bridge synchronously; does not wait for downstream processes. */
    this.worker.addEventListener('message', ({ data }) => {
      if (data.type === 'ready') {
        if (this.closing) return;
        this.ready = true;
        bridge.reportState('ready', this.threads.runningNames());
        onReady();
      } else if (data.type === 'message') {
        const frame = new Uint8Array(data.frame);
        onMessage({ prefix: data.prefix, header: data.header,
          payload: frame.subarray(PREFIX_SIZE + data.prefix.headerLength) });
      } else if (data.type === 'outgoing') {
        if (!this.closing) bridge.sendFrame(new Uint8Array(data.frame));
      } else if (data.type === 'peer-ready') {
        onPeerReady(data.kind, data.id ?? 0);
      } else if (data.type === 'error') {
        console.error(`Message thread: ${data.message}`);
      }
    });
    this.worker.addEventListener('error', () => bridge.reportState('failed', this.threads.runningNames()));
    this.removeFrame = bridge.onFrame((frame) => {
      if (this.closing) {
        console.error('Cannot receive frame: renderer IPC is closing.');
        return;
      }
      const bytes = Uint8Array.from(frame);
      this.worker.postMessage({ type: 'frame', frame: bytes.buffer }, [bytes.buffer]);
    });
    this.removeShutdown = bridge.onShutdown(() => {
      this.close().catch((error) => {
        console.error(`Failed to stop renderer threads: ${(error as Error).message}`);
        bridge.reportState('failed', this.threads.runningNames());
      });
    });
  }

  /** Transfers a frame to the router worker and returns immediately. @param frame Encoded frame bytes. @sideEffects Copies/transfers bytes to the worker, which sends when the destination is ready or ttl expires; no response is awaited. */
  send(frame: Uint8Array): void {
    if (this.closing) throw new Error('Cannot send: renderer IPC is closing.');
    const bytes = Uint8Array.from(frame);
    this.worker.postMessage({ type: 'send', frame: bytes.buffer }, [bytes.buffer]);
  }

  /** Stops the renderer worker and removes bridge listeners once shutdown completes. @returns Shared promise for completed shutdown. @sideEffects Stops heartbeat and awaits the worker stopped acknowledgement; idempotent while closing. */
  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    clearInterval(this.heartbeatTimer);
    this.closePromise = (async () => {
      await this.threads.stopAll();
      this.removeFrame();
      this.removeShutdown();
      this.bridge.reportState('stopped', this.threads.runningNames());
    })();
    return this.closePromise;
  }
}
