/* network_worker.js */
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { TCPClient } from './ipc_manager';

const parent = parentPort!;
const routerPort: MessagePort = workerData.routerPort;
let client: TCPClient;
let connected = false;
let stopping = false;
let stopped = false;
let retryTimer: NodeJS.Timeout | undefined;

function finish(): void {
    if (stopped) return;
    stopped = true;
    routerPort.close();
    parent.close();
}

function connect(): void {
    client = new TCPClient(workerData.host, workerData.port, 10000, 500, {
        onConnect: () => {
            connected = true;
            routerPort.postMessage({ type: 'connected' });
        },
        onFrame: (frame: Buffer) => routerPort.postMessage({ type: 'frame', frame: frame.buffer }, [frame.buffer as ArrayBuffer]),
        onError: (error: string) => parent.postMessage({ type: 'error', message: error }),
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

routerPort.on('message', (event: { type: string }) => {
    if (event.type === 'invalid') client.client.destroy();
});

parent.on('message', (event: { type: string; frame?: ArrayBuffer }) => {
    if (event.type === 'send' || event.type === 'shutdown') {
        if (event.frame) {
            if (client.connected) client.send(Buffer.from(event.frame));
            else parent.postMessage({ type: 'error', message: 'Cannot send: TCP client is not connected.' });
        }
        if (event.type === 'shutdown') {
            stopping = true;
            clearTimeout(retryTimer);
            client.close();
            if (!connected) finish();
        }
    }
});
