/**
 * Coordinates Main's network and message-router workers and exposes their events to the application.
 * Main needs to route traffic without tying socket work to the application event loop.
 * IPCManager owns the local router and network workers, while TCPClient reconstructs complete frames
 * from the Engine byte stream and retries initial connections, like a dispatcher and a separate courier.
 * See {@link IPCManager} for worker lifecycle and {@link TCPClient} for stream handling.
 * @module
 */
import * as net from 'node:net';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';
import { MessageChannel, type Worker } from 'node:worker_threads';
import * as log from './log_functions';
import * as message from './message';
import { ThreadManager } from './thread_manager';
import type { DecodedHeader, IncomingMessage, Prefix } from '../shared/types';

/**
 * Supplies optional callbacks for the TCP client's connection and frame lifecycle.
 * These hooks separate socket reconstruction from the worker's routing decisions.
 * The client invokes each configured callback on its local event loop, like a courier reporting
 * arrivals and connection changes. See {@link TCPClient} for registration and retry behavior.
 */
export interface TCPClientHandlers {
    /** Receives each complete frame reconstructed from the TCP byte stream. */
    onFrame?: (frame: Buffer) => void;
    /** Runs after a TCP connection is established. */
    onConnect?: () => void;
    /** Runs once the client connection is finished or abandoned. */
    onClose?: () => void;
    /** Receives a connection or socket error message. */
    onError?: (error: string) => void;
}

/**
 * Defines local events emitted by IPCManager as its workers report state and frames.
 * Typed event arguments give the application a consistent boundary for worker notifications.
 * The router's messages are translated into these events, like a dispatcher sorting incoming notices.
 * See {@link IPCManager} for the worker-to-event bridge.
 */
export interface IPCManagerEvents {
    /** Emitted when the Engine TCP connection becomes active. */
    connected: [];
    /** Emitted when the Engine TCP connection is lost or closed. */
    disconnected: [];
    /** Delivers an incoming, decoded message addressed to Main. */
    message: [IncomingMessage<Buffer>];
    /** A frame to hand to the renderer. `broadcast` frames are sent only if the renderer can take them. */
    'renderer-frame': [ArrayBuffer, boolean, number | undefined];
    /** A neighbor became ready, as seen by the router thread. */
    'peer-ready': [number, number];
    /** A neighbor became unreachable or unavailable, as reported by the router. */
    'peer-unavailable': [number, number];
}

/**
 * Reconstructs and sends Fray frames over the Engine TCP socket in the network worker.
 * TCP is a byte stream, so prefixes and payloads may arrive in pieces or several frames per chunk.
 * The client validates each completed prefix before allocating its frame and retries refused initial
 * connections within a deadline, like assembling parcels from a conveyor belt.
 * See {@link IPCManager} for the application-facing worker coordinator.
 */
export class TCPClient {
    /** Underlying Node socket, exposed for worker-level invalid-frame teardown. */
    readonly client = new net.Socket();
    /** True only while the socket has an active TCP connection. */
    connected = false;
    /** Wall-clock start used to bound initial connection retries. */
    private readonly startTime = Date.now();
    /** Accumulates a prefix when the stream delivers it in partial chunks. */
    private readonly prefixBuffer = Buffer.alloc(message.PREFIX_SIZE);
    /** Number of prefix bytes currently accumulated. */
    private prefixBytes = 0;
    /** In-progress complete frame, allocated only after its prefix is validated. */
    private frame: Buffer | null = null;
    /** Number of bytes currently accumulated in the in-progress frame. */
    private frameBytes = 0;
    /** Callback invoked with each complete frame reconstructed from TCP data. */
    private readonly onFrame?: (frame: Buffer) => void;
    /** Callback invoked when the TCP socket connects. */
    private readonly onConnect?: () => void;
    /** Callback invoked once the client finishes closing. */
    private readonly onClose?: () => void;
    /** Callback invoked with a socket or connection error message. */
    private readonly onError?: (error: string) => void;
    /** Prevents retry scheduling after close has been requested. */
    private stopping = false;
    /** Guards the close callback against duplicate socket events. */
    private finished = false;
    /** Pending timer for an initial connection-retry attempt. */
    private retryTimer: NodeJS.Timeout | null = null;

    /**
     * Create the client and immediately begin connecting to the configured endpoint.
     * @param host Hostname or IP address to connect to.
     * @param port TCP port to connect to.
     * @param timeoutMs Maximum initial connection-retry window in milliseconds.
     * @param retryDelayMs Delay between refused-connection retries in milliseconds.
     * @param handlers Optional callbacks invoked synchronously by socket event handlers.
     * @returns Nothing; connection attempts proceed asynchronously on the network worker's event loop.
     */
    constructor(
        private readonly host: string,
        private readonly port: number,
        private readonly timeoutMs = 10000,
        private readonly retryDelayMs = 500,
        handlers: TCPClientHandlers = {},
    ) {
        this.onFrame = handlers.onFrame;
        this.onConnect = handlers.onConnect;
        this.onClose = handlers.onClose;
        this.onError = handlers.onError;

        /** Reassemble stream chunks into complete validated-length frames before invoking onFrame.
         * @param data Newly received TCP bytes, possibly containing partial or multiple frames.
         * @returns Nothing; each complete frame is delivered to the configured callback.
         */
        this.client.on('data', (data: Buffer) => {
            let offset = 0;
            while (offset < data.length) {
                if (!this.frame) {
                    const count = Math.min(message.PREFIX_SIZE - this.prefixBytes, data.length - offset);
                    data.copy(this.prefixBuffer, this.prefixBytes, offset, offset + count);
                    this.prefixBytes += count;
                    offset += count;
                    if (this.prefixBytes < message.PREFIX_SIZE) break;
                    let prefix: Prefix;
                    try {
                        prefix = message.decodePrefix(this.prefixBuffer);
                    } catch (err) {
                        log.electronError('Invalid message prefix: %s', (err as Error).message);
                        this.client.destroy();
                        return;
                    }
                    this.frame = Buffer.allocUnsafeSlow(message.PREFIX_SIZE + prefix.length);
                    this.prefixBuffer.copy(this.frame);
                    this.frameBytes = message.PREFIX_SIZE;
                }
                const count = Math.min(this.frame.length - this.frameBytes, data.length - offset);
                data.copy(this.frame, this.frameBytes, offset, offset + count);
                this.frameBytes += count;
                offset += count;
                if (this.frameBytes < this.frame.length) break;
                const frame = this.frame;
                this.frame = null;
                this.prefixBytes = 0;
                if (this.onFrame) this.onFrame(frame);
            }
        });

        /** Clear connection state and notify completion after the socket closes.
         * @returns Nothing; invokes onClose when no retry is pending.
         */
        this.client.on('close', () => {
            if (this.prefixBytes || this.frame)
                log.electronError('Connection closed with an incomplete message frame.');
            const wasConnected = this.connected;
            this.connected = false;
            if (wasConnected || !this.retryTimer) log.electronInfo('Connection closed');
            if (!this.retryTimer) this.finish();
        });

        /** Retry refused initial connects until timeout; other errors destroy the socket.
         * @param err Socket error details used to classify retries and report failures.
         * @returns Nothing; socket state changes and callbacks are handled asynchronously.
         */
        this.client.on('error', (err: NodeJS.ErrnoException) => {
            if (err.code === 'ECONNREFUSED' && !this.connected && !this.stopping) {
                if (Date.now() - this.startTime < this.timeoutMs) {
                    /** Retry the configured endpoint after the fixed delay unless close was requested. */
                    this.retryTimer = setTimeout(() => {
                        this.retryTimer = null;
                        if (!this.stopping) this.tryConnect();
                    }, this.retryDelayMs);
                } else {
                    log.electronError(`TCP Client Error: Connection refused, timed out after ${this.timeoutMs}ms`);
                    if (this.onError) this.onError(err.message);
                    this.client.destroy();
                }
            } else {
                log.electronError('TCP Client Error: %s', err.message);
                if (this.onError) this.onError(err.message);
                this.client.destroy();
            }
        });

        /** Record a successful TCP connection and notify the configured callback.
         * @returns Nothing; invokes onConnect synchronously from the socket event.
         */
        this.client.on('connect', () => {
            this.connected = true;
            log.electronInfo(`Connected to TCP server on ${this.port}`);
            if (this.onConnect) this.onConnect();
        });

        this.tryConnect();
    }

    /** Start a TCP connection attempt; completion is reported asynchronously.
     * @returns Nothing; socket events report success or failure.
     */
    tryConnect(): void {
        this.client.connect(this.port, this.host);
    }

    /** Write a complete Fray frame to the connected Engine socket.
     * @param frame Complete encoded frame bytes.
     * @returns Nothing; does not wait for the remote process to handle the frame.
     * @throws If the client is not connected.
     */
    send(frame: Buffer): void {
        if (!this.connected) throw new Error('Cannot send: TCP client is not connected.');
        this.client.write(frame);
    }

    /** Stop retries and close the socket, invoking the close callback when finished.
     * @returns Nothing; socket shutdown completes asynchronously.
     */
    close(): void {
        log.electronInfo("Client connection ending.");
        this.stopping = true;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        if (this.connected) this.client.end();
        else {
            this.client.destroy();
            this.finish();
        }
    }

    /** Invoke the optional close callback no more than once.
     * @returns Nothing; callback exceptions propagate from the socket event handler.
     */
    private finish(): void {
        if (this.finished) return;
        this.finished = true;
        if (this.onClose) this.onClose();
    }
}

/**
 * Coordinates Main's message-router and TCP network workers and reports their events.
 * Separating routing and network work keeps Main responsive and lets local routing survive network loss.
 * The constructor connects workers through a message channel and relays their events, like a dispatcher
 * linking an office to a courier. Frame submission does not confirm delivery or execution.
 * See {@link ThreadManager} for local worker ownership and {@link IPCManager.close} for shutdown.
 */
export class IPCManager extends EventEmitter<IPCManagerEvents> {
    /** Whether the network worker has reported an active Engine connection. */
    connected = false;
    /** Prevents new frame submissions once coordinated shutdown begins. */
    private closing = false;
    /** Cached shutdown operation so repeated close calls share its completion. */
    private closePromise: Promise<void> | null = null;
    /** Worker that routes frames and owns readiness and outgoing queues. */
    private readonly router: Worker;
    /** Worker that owns the TCP client and streams frames to/from the Engine. */
    private readonly network: Worker;
    /** Timer that reports Main liveness to the router worker. */
    private readonly heartbeatTimer: NodeJS.Timeout;

    /** Start router and network workers and bridge their messages into Main.
     * @param host Engine TCP hostname or address.
     * @param port Engine TCP listening port.
     * @param threads Worker manager used to own and stop these threads.
     * @returns Nothing; startup and connection happen asynchronously.
     */
    constructor(host: string, port: number, private readonly threads = new ThreadManager()) {
        super();
        const { port1, port2 } = new MessageChannel();
        this.router = threads.spawn('electron-messages', path.join(__dirname, 'message_worker.js'),
            { port: port1 }, [port1]);
        /** Local counter included in periodic liveness messages to the router. */
        let heartbeat = 0;
        /** Post one incremented heartbeat to the router worker without waiting for a response. */
        const beat = () => this.router.postMessage({ type: 'heartbeat', heartbeat: ++heartbeat });
        beat();
        this.heartbeatTimer = setInterval(beat, 1000);
        this.heartbeatTimer.unref();
        this.network = threads.spawn('network', path.join(__dirname, 'network_worker.js'),
            { host, port, routerPort: port2 }, [port2]);
        /** Translate network-worker errors into Main-process diagnostics.
         * @param event Worker message type and optional error text.
         */
        this.network.on('message', (event: { type: string; message?: string }) => {
            if (event.type === 'error') {
                log.electronError('Network thread: %s', event.message);
            }
        });
        /** Translate router-worker messages into IPCManager events or network-worker sends.
         * @param event Routed message, frame, peer state, or diagnostic posted by the router.
         */
        this.router.on('message', (event: { type: string; prefix: Prefix; header: DecodedHeader; frame: ArrayBuffer; destination?: string; broadcast?: boolean; kind?: number; id?: number; level?: string; message?: string; logOnly?: boolean }) => {
            if (event.type === 'message') {
                const frame = Buffer.from(event.frame);
                this.emit('message', {
                    prefix: event.prefix,
                    header: event.header,
                    payload: frame.subarray(message.PREFIX_SIZE + event.prefix.headerLength),
                });
            } else if (event.type === 'forward') {
                if (event.destination === 'engine') {
                    if (!this.closing && this.network.threadId !== -1)
                        this.network.postMessage({ type: 'send', frame: Buffer.from(event.frame) });
                    else if (!this.closing) log.electronError('Cannot forward frame: network thread is not available.');
                } else {
                    this.emit('renderer-frame', event.frame, event.broadcast === true, event.id);
                }
            } else if (event.type === 'peer-ready') {
                this.emit('peer-ready', event.kind!, event.id ?? 0);
            } else if (event.type === 'peer-unavailable') {
                this.emit('peer-unavailable', event.kind!, event.id ?? 0);
            } else if (event.type === 'network-connected') {
                this.connected = true;
                this.emit('connected');
            } else if (event.type === 'network-disconnected') {
                this.connected = false;
                this.emit('disconnected');
            } else if (event.type === 'log') {
                if (event.level === 'warn') log.electronWarn('Message thread: %s', event.message);
                else if (event.logOnly) log.electronLogOnlyInfo('Message thread: %s', event.message);
                else log.electronInfo('Message thread: %s', event.message);
            } else if (event.type === 'error') {
                log.electronError('Message thread: %s', event.message);
            }
        });
        /** Worker handles checked for unexpected exits and shut down as one IPC group. */
        const workers: [string, Worker][] = [['network', this.network], ['electron-messages', this.router]];
        for (const [name, worker] of workers) {
            /** Preserve local routing after network loss, or close IPC after router loss.
             * @returns Nothing; unexpected router exit starts asynchronous IPC shutdown.
             */
            worker.on('exit', () => {
                if (!this.closing) {
                    if (name === 'network') {
                        this.connected = false;
                        this.router.postMessage({ type: 'network-ended' });
                        log.electronWarn('Network thread stopped; Main and Renderer routing remains available.');
                    } else {
                        log.electronWarn('Thread %s stopped; closing IPC.', name);
                        void this.close();
                    }
                }
            });
        }
    }

    /** Hand a frame to the router thread; return immediately while it routes or queues the frame.
     * @param frame Complete encoded frame to route.
     * @returns Nothing; no delivery acknowledgement is returned.
     * @throws If IPC shutdown has begun.
     */
    send(frame: Buffer): void {
        if (this.closing) throw new Error('Cannot send: IPC is closing.');
        const bytes = Uint8Array.from(frame);
        this.router.postMessage({ type: 'frame', source: 'local', frame: bytes.buffer }, [bytes.buffer]);
    }

    /** Tell the router that a neighbor is unavailable so later frames can be queued again.
     * @param kind ProcessKind of the neighbor whose readiness was lost.
     * @param id Instance ID of the neighbor.
     * @returns Nothing; the state change is posted asynchronously to the router worker.
     */
    markNotReady(kind: number, id = 0): void {
        if (!this.closing) this.router.postMessage({ type: 'not-ready', kind, id });
    }

    /** Remove a closed neighbor and discard its queued frames. @param kind Process kind. @param id Instance ID. @returns Nothing. */
    forgetNeighbor(kind: number, id: number): void {
        if (!this.closing) this.router.postMessage({ type: 'forget-neighbor', kind, id });
    }

    /** Submit a renderer-originated frame to the router worker without waiting for delivery.
     * @param frame Complete encoded frame bytes from the renderer.
     * @returns Nothing; routing and any Engine forwarding are asynchronous.
     * @throws If IPC shutdown has begun.
     */
    routeRendererFrame(frame: Uint8Array): void {
        if (this.closing) throw new Error('Cannot route frame: IPC is closing.');
        const bytes = Uint8Array.from(frame);
        this.router.postMessage({ type: 'frame', frame: bytes.buffer }, [bytes.buffer]);
    }

    /** Begin idempotent worker shutdown, optionally sending a final Engine frame.
     * @param finalFrame Optional final frame sent only if the network is connected.
     * @returns Promise that settles when workers stop or are force-terminated.
     */
    close(finalFrame: Buffer | null = null): Promise<void> {
        if (this.closePromise) return this.closePromise;
        this.closing = true;
        clearInterval(this.heartbeatTimer);
        this.closePromise = this.stop(finalFrame);
        return this.closePromise;
    }

    /** Ask both workers to stop, wait at most one second, then terminate any remaining workers.
     * @param finalFrame Optional frame for the connected Engine before shutdown.
     * @returns Promise that settles after worker shutdown and connection-state notification.
     */
    private async stop(finalFrame: Buffer | null): Promise<void> {
        this.network.postMessage({ type: 'shutdown', frame: this.connected ? finalFrame : null });
        this.router.postMessage({ type: 'shutdown' });
        let timer: NodeJS.Timeout | undefined;
        /** Resolve false when worker shutdown exceeds its local one-second deadline.
         * @param resolve Promise resolver used to signal that the bounded wait expired.
         */
        const timeout = new Promise<boolean>((resolve) => {
            /** Signal timeout only; the worker termination path is handled below. */
            timer = setTimeout(() => resolve(false), 1000);
        });
        /** Worker names participating in this bounded shutdown wait. */
        const names = ['network', 'electron-messages'];
        /** Resolve true when both named threads exit before the timeout.
         * @returns Whether graceful worker exit beat the timeout.
         */
        const stopped = await Promise.race([this.threads.wait(names).then(() => true), timeout]);
        clearTimeout(timer);
        if (!stopped) {
            log.electronWarn('Waiting on threads: %s; terminating.',
                this.threads.runningNames().filter((name) => names.includes(name)).join(', '));
            await this.threads.terminate(names);
        }
        if (this.connected) {
            this.connected = false;
            this.emit('disconnected');
        }
    }
}
