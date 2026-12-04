/**
 * Runs the Engine TCP connection on a worker thread.
 * Socket retries and stream assembly must not block Main's application event loop.
 * The worker uses TCPClient and relays complete frames and connection events to the router, while
 * reporting errors to Main, like a courier connecting the dispatcher to the Engine.
 * See {@link TCPClient} for framing and connection behavior.
 * @module
 */
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { TCPClient } from './ipc_manager';

/** Parent port used to receive lifecycle/send commands and report network errors. */
const parent = parentPort!;
/** Port connecting this network worker to the message-router worker. */
const routerPort: MessagePort = workerData.routerPort;
/** TCP client instance for the Engine connection. */
let client: TCPClient;
/** Whether the TCP connection is currently established. */
let connected = false;
/** Whether shutdown has been requested and reconnection must stop. */
let stopping = false;
/** Prevents duplicate worker-port cleanup. */
let stopped = false;
/** Scheduled reconnect attempt, if one is pending. */
let retryTimer: NodeJS.Timeout | undefined;

/** Close worker ports once and let the worker event loop finish.
 * Shutdown must not close ports repeatedly after multiple socket events.
 * A local guard closes both channels once, like closing both ends of a courier's desk.
 * See {@link connect} for the close callback that invokes this operation.
 * @returns Nothing; port closure causes the worker to exit naturally.
 */
function finish(): void {
    if (stopped) return;
    stopped = true;
    routerPort.close();
    parent.close();
}

/** Create a TCP client; its callbacks relay connection events and frames to the router.
 * Network work needs to report independently to the router and Main.
 * The callbacks transfer frames, signal connectivity, report errors, and schedule reconnects unless
 * stopping, like a courier reopening a route after a break. See {@link finish} for final cleanup.
 * @returns Nothing; TCP connection and retries proceed asynchronously.
 */
function connect(): void {
    client = new TCPClient(workerData.host, workerData.port, 10000, 500, {
        /** Notify the router that the Engine TCP link is active. */
        onConnect: () => {
            connected = true;
            routerPort.postMessage({ type: 'connected' });
        },
        /** Transfer each reconstructed frame to the router worker.
         * @param frame Complete TCP frame buffer, transferred rather than copied.
         * @returns Nothing; the transferred frame is received asynchronously by the router.
         */
        onFrame: (frame: Buffer) => routerPort.postMessage({ type: 'frame', frame: frame.buffer }, [frame.buffer as ArrayBuffer]),
        /** Report socket errors to Main for diagnostic logging.
         * @param error Error text from TCPClient.
         * @returns Nothing; Main logs the error after receiving the worker message.
         */
        onError: (error: string) => parent.postMessage({ type: 'error', message: error }),
        /** Notify the router of disconnect and schedule reconnection unless stopping. */
        onClose: () => {
            if (connected) {
                connected = false;
                routerPort.postMessage({ type: 'end' });
            }
            if (stopping) finish();
            else retryTimer = setTimeout(connect, 500);
        },
    });
}

connect();

/** Handle router feedback that requires dropping the current TCP connection. */
routerPort.on('message', (event: { type: string }) => {
    if (event.type === 'invalid') client.client.destroy();
});

/** Process Main's send and shutdown commands without waiting on the router or Engine. */
parent.on('message', (event: { type: string; frame?: ArrayBuffer }) => {
    if (event.type === 'send' || event.type === 'shutdown') {
        if (event.frame) {
            // A frame can still arrive after the socket closed, before the router learns the Engine is gone (a log line about the
            // disconnect, for instance). Dropping it is fine: the router reports the Engine's state and nothing waits for delivery.
            if (client.connected) client.send(Buffer.from(event.frame));
        }
        if (event.type === 'shutdown') {
            stopping = true;
            clearTimeout(retryTimer);
            client.close();
            if (!connected) finish();
        }
    }
});
