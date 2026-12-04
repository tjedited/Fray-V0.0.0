/**
 * Runs Main's message router on a worker thread.
 * Routing and peer health must remain independent of Main's UI event loop and remote execution.
 * This worker tracks neighbors, queues outgoing frames, validates and routes traffic between Main,
 * renderers, and the Engine, like a dispatch desk holding parcels until a route is ready.
 * See {@link routeFrame} for routing and {@link routeMulticast} for multicast handling.
 * @module
 */
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import * as message from './message';
import { routeMessage, type Target } from './message_router';
import { OutgoingRouter } from '../shared/outgoing_router';
import { NeighborMonitor } from '../shared/neighbor_monitor';
import { encodeQueueHealth, parseHealthReport } from '../shared/health';
import { neighborIdentity, neighborKey } from '../shared/neighbor_key';
import { createFrameBuilder } from '../shared/frame_builder';
import { validateRecipients } from '../shared/multicast';
import { MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_LOG, isUnstamped, needsEngine, receiptDue, type ReceiptDue } from '../shared/receipt';
import type { DecodedHeader, Prefix } from '../shared/types';

/** Protocol identifiers used by this routing worker. */
const { ProcessKind, Command } = message;
/** Process kind placed on frames originated by this Main-owned router. */
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
/** Parent port used to exchange routed frames and health events with Main. */
const parent = parentPort!;
/** Port used to send and receive frames from the TCP network worker. */
const networkPort: MessagePort = workerData.port;
/** Stops routing network frames after the network worker reports a malformed one. */
let invalid = false;
/** Tracks whether this router has announced an active Engine connection. */
let engineConnected = false;
/** Builder that gives Main-originated frames their source identity and message IDs. */
const frames = createFrameBuilder(SELF, 2, message.buildFrame, message.processName);
/** Most recent heartbeat counter received from Main. */
let heartbeat = 0;
/** Number of routed data frames included in health reports. */
let processedCount = 0;
/** Monotonic time of the last counted routing progress. */
let lastProgress = performance.now();

// Where a frame came from: the Engine, the renderer, or Electron Main itself.
/** Origin category used to prevent frames being routed back to their source. */
type Source = 'network' | 'renderer' | 'local';

/** Process-kind lookup for destinations accepted by the outgoing queue. */
const TARGET_KINDS: Record<string, number> = {
    engine: ProcessKind.PROCESS_KIND_ENGINE,
    'electron-renderer': ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
};

// This thread is the router, so it alone owns the table of which neighbors are ready and the queue of messages
// waiting for each. Everything else learns about changes through messages.
/** Router-thread-owned readiness table and per-neighbor outgoing queues.
 * The callback transfers ready frames to Main for asynchronous forwarding.
 */
const outgoing = new OutgoingRouter<ArrayBuffer>((neighbor, bytes) => {
    const { kind, id } = neighborIdentity(neighbor);
    forward(kind === ProcessKind.PROCESS_KIND_ENGINE ? 'engine' : 'electron-renderer', bytes, false,
        kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? id : undefined);
});

/** Build and route an immediate protocol-control frame from this worker.
 * @param kind Destination process kind.
 * @param operationId Control command identifier.
 * @param destinationId Optional recipient ID, defaulting to the process-wide ID.
 * @param payload Optional control payload bytes.
 * @returns Nothing; transfers the frame asynchronously to the selected destination.
 */
function control(kind: number, operationId: number, destinationId = 0, payload: Uint8Array = new Uint8Array()): void {
    const bytes = Uint8Array.from(frames.build({ destination: kind, destinationId, operation: operationId, payload,
        payloadType: operationId === Command.COMMAND_PONG
            ? message.PayloadType.PAYLOAD_TYPE_PROTOBUF : message.PayloadType.PAYLOAD_TYPE_NONE,
        messageType: operationId === Command.COMMAND_PONG
            ? message.MessageType.MESSAGE_TYPE_HEALTH_REPORT : message.MessageType.MESSAGE_TYPE_NONE,
        flags: MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE,
    }));
    routeFrame(bytes.buffer, 'local');
}

/** Confirm to the Engine that a stamped message addressed to this process arrived.
 * The Engine logs the receipt and tells the Console; this process does not wait for either.
 * @param due UID, flags and project of the message that was received.
 * @returns Nothing; the receipt is queued for the Engine like any other frame.
 */
function sendReceipt(due: ReceiptDue): void {
    const payload = message.Receipt.encode(message.Receipt.fromObject({
        uid: due.uid, flags: due.flags, sender: due.sender, destination: due.destination, operation: due.operation,
    })).finish();
    const bytes = Uint8Array.from(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: message.MessageNotice.MSG_RECEIPT,
        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE, payload,
        payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: message.MessageType.MESSAGE_TYPE_RECEIPT,
        targetProject: due.targetProject, ttlMs: 5000,
    }));
    routeFrame(bytes.buffer, 'local');
}

/** Decide whether an unstamped message must reach the Engine before its destination.
 * The Engine stamps it, logs it, shows it in the Console, and relays it on. Only messages this process
 * originates or the Renderer sends are redirected; anything already stamped, or arriving from the Engine, goes straight on.
 * @param frame Complete frame bytes.
 * @param prefix Decoded routing prefix of the frame.
 * @param source Where the frame entered this router.
 * @returns True when the frame should go to the Engine instead of its addressed process.
 */
function redirectsToEngine(frame: Buffer, prefix: Prefix, source: Source): boolean {
    if (source === 'network' || !isUnstamped(prefix)) return false;
    try {
        return needsEngine(prefix, message.parseFrame(frame).header.flags, message.isControl(prefix), message.TRACKING);
    } catch {
        return false;
    }
}

/** Sweep expired queued frames and encode this router's current health report.
 * @returns Protobuf-encoded counters and outgoing-queue health.
 */
function healthPayload(): Uint8Array {
    outgoing.sweep();
    return message.HealthReport.encode(message.HealthReport.fromObject({
        processedCount, heartbeat, progressAgeMs: Math.floor(performance.now() - lastProgress),
        queues: encodeQueueHealth(outgoing.queueHealth()),
    })).finish();
}

/** Tracks peer health and readiness entirely inside the routing worker. */
const monitor = new NeighborMonitor(
    /** Send probes and pings through this router without waiting for peer responses.
     * @param kind Neighbor process kind to probe.
     * @param command Monitor control action to send.
     */
    (neighbor, command) => {
        const { kind, id } = neighborIdentity(neighbor);
        if (command === 'probe') log('info', `Sending readiness probe to ${message.processInstanceName(kind, id)}.`);
        control(kind, command === 'probe' ? Command.COMMAND_REQUEST_READY : Command.COMMAND_PING, id);
    },
    /** Read this router's current readiness state for a neighbor.
     * @param kind Neighbor process kind.
     * @returns Current state held by the local outgoing router.
     */
    (kind) => outgoing.state(kind),
    /** Apply monitor state changes and notify Main when peer availability changes.
     * @param kind Neighbor process kind.
     * @param state New monitor state for that neighbor.
     */
    (neighbor, state) => {
        const { kind, id } = neighborIdentity(neighbor);
        if (state === 'ready') {
            if (outgoing.markReady(neighbor)) parent.postMessage({ type: 'peer-ready', kind, id });
        } else {
            outgoing.setState(neighbor, state);
            if (state === 'down' || state === 'unreachable') {
                if (kind !== ProcessKind.PROCESS_KIND_ENGINE) outgoing.discardQueue(neighbor);
                parent.postMessage({ type: 'peer-unavailable', kind, id });
            }
            if (state !== 'probing') log('warn', `${message.processName(kind)} is ${state.toUpperCase()}.`);
        }
    },
);
/** Periodic task that expires queued frames and advances peer-health monitoring. */
/** Periodic task that expires queued frames and advances peer-health monitoring.
 * @returns Nothing; timer work runs on this worker's event loop without blocking Main.
 */
const monitorTimer = setInterval(() => { outgoing.sweep(); monitor.tick(); }, 1000);
monitorTimer.unref();

/** Mark the Engine unreachable and notify Main when the network worker disconnects.
 * @returns Nothing; availability changes are posted to Main asynchronously.
 */
function networkEnded(): void {
    const engine = ProcessKind.PROCESS_KIND_ENGINE;
    if (outgoing.state(engine) !== 'unreachable') {
        outgoing.setState(engine, 'unreachable');
        parent.postMessage({ type: 'peer-unavailable', kind: engine });
    }
    if (engineConnected) {
        engineConnected = false;
        parent.postMessage({ type: 'network-disconnected' });
    }
}

/** Transfer a frame to Main for Engine forwarding or Renderer delivery.
 * @param destination Local delivery target selected by the router.
 * @param bytes Frame bytes transferred to the parent process.
 * @param broadcast Whether a Renderer delivery may be skipped when unavailable.
 * @param id Renderer instance selected by the router, if applicable.
 * @returns Nothing; transfers bytes to Main without waiting for delivery.
 */
function forward(destination: Target, bytes: ArrayBuffer, broadcast: boolean, id?: number): void {
    parent.postMessage({ type: 'forward', destination, frame: bytes, broadcast, id }, [bytes]);
}

/** Route a multicast frame through the Engine or fan it out to local recipients.
 * @param bytes Complete frame bytes.
 * @param frame Buffer view of the frame.
 * @param prefix Decoded routing fields.
 * @param source Where the frame entered this router.
 * @returns Nothing; deliveries are queued independently without waiting.
 */
function routeMulticast(bytes: ArrayBuffer, frame: Buffer, prefix: Prefix, source: Source): void {
    let incoming: ReturnType<typeof message.parseFrame>;
    try {
        incoming = message.parseFrame(frame);
        validateRecipients(incoming.header.recipients);
        if (prefix.destinationId !== 0 || message.isControl(prefix))
            throw new Error('Invalid multicast routing or control operation.');
        for (const recipient of incoming.header.recipients)
            if ((recipient.kind !== ProcessKind.PROCESS_KIND_ENGINE &&
                 recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
                 recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER) ||
                (recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && recipient.id !== 0))
                throw new Error(`Unsupported multicast recipient ${recipient.kind}:${recipient.id}.`);
    } catch (error) {
        parent.postMessage({ type: 'error', message: `Invalid multicast: ${(error as Error).message}` });
        return;
    }
    processedCount++;
    lastProgress = performance.now();
    if (source !== 'network') {
        if (!outgoing.send(neighborKey(ProcessKind.PROCESS_KIND_ENGINE, 0), bytes, incoming.header.ttlMs) &&
            !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
            log('info', 'Engine is not ready; the message is waiting.', true);
        return;
    }
    for (const recipient of incoming.header.recipients) {
        if (recipient.kind === SELF) {
            const due = receiptDue(prefix, incoming.header, SELF, false, message.TRACKING);
            if (due) sendReceipt(due);
            const copy = bytes.slice(0);
            parent.postMessage({ type: 'message', prefix, header: incoming.header, frame: copy }, [copy]);
        } else if (recipient.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER) {
            const copy = bytes.slice(0);
            if (!outgoing.send(neighborKey(recipient.kind, recipient.id), copy, incoming.header.ttlMs) &&
                !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
                log('info', `${message.processInstanceName(recipient.kind, recipient.id)} is not ready; the message is waiting.`, true);
        }
    }
}

/** Send a router diagnostic to Main for local printing.
 * @param level Severity used by Main when printing the line.
 * @param text Diagnostic text without a process prefix.
 * @param logOnly Whether to persist the line without showing it in the Console.
 * @returns Nothing; Main prints the diagnostic when its message event runs.
 */
function log(level: 'info' | 'warn', text: string, logOnly = false): void {
    parent.postMessage({ type: 'log', level, message: text, logOnly });
}

// Relayed frames are not inspected beyond their time to live; the process they are for rejects a bad header itself.
/** Read a frame's TTL for queueing without rejecting or relaying its header.
 * @param frame Complete frame bytes to inspect.
 * @returns Header TTL in milliseconds, or zero when parsing fails.
 */
function timeToLive(frame: Buffer): number {
    try {
        return message.parseFrame(frame).header.ttlMs;
    } catch {
        return 0;
    }
}

// A READY from a neighbor marks it ready and delivers whatever was waiting for it.
/** Update neighbor readiness when a nonlocal peer sends a READY frame.
 * @param prefix Decoded routing fields identifying the announcing peer.
 * @param source Where this frame entered the router.
 * @returns Nothing; readiness updates are held locally and announced asynchronously.
 */
function noteReadiness(prefix: Prefix, source: Source): void {
    const sender = prefix.senderKind;
    const neighbor = neighborKey(sender, prefix.senderId);
    if (source === 'local' || !message.isNotice(prefix, message.MessageNotice.MSG_READY) ||
        sender === SELF || sender === ProcessKind.PROCESS_KIND_BROADCAST) return;
    if (outgoing.state(neighbor) !== 'degraded' && outgoing.markReady(neighbor))
        parent.postMessage({ type: 'peer-ready', kind: sender, id: prefix.senderId });
}

/** Validate, inspect, queue, and dispatch one frame in the router worker.
 * A single routing path enforces the same length, readiness, and Engine-stamping rules for each source.
 * It validates the prefix, handles multicast and local control messages, and transfers or queues frames,
 * like inspecting and sorting parcels before placing them on outgoing routes.
 * Network-origin errors can invalidate the network connection; a queued or transferred frame is not an
 * acknowledgement of delivery. See {@link redirectsToEngine} and {@link routeMulticast}.
 * @param bytes Complete frame bytes received from Main, Renderer, or network worker.
 * @param source Origin category used for validation and loop prevention.
 * @returns Nothing; dispatch is posted asynchronously to the relevant process/worker.
 */
function routeFrame(bytes: ArrayBuffer, source: Source): void {
    let frame: Buffer;
    let prefix: Prefix;
    try {
        frame = Buffer.from(bytes);
        prefix = message.decodePrefix(frame);
        if (frame.length !== message.PREFIX_SIZE + prefix.length)
            throw new Error('Message length does not match its prefix.');
    } catch (error) {
        parent.postMessage({ type: 'error', message: `Invalid message frame: ${(error as Error).message}` });
        if (source === 'network') {
            invalid = true;
            networkPort.postMessage({ type: 'invalid' });
        }
        return;
    }
    if (prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST) {
        routeMulticast(bytes, frame, prefix, source);
        return;
    }
    // Frames from the network came from the Engine, so none of them can be sent back to it.
    let targets = routeMessage(prefix).filter((target) => !(target === 'engine' && source === 'network'));
    // A self-addressed message is filtered out above, but it still goes to the Engine to be stamped and logged.
    const addressable = prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN ||
        prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    // Likewise the Engine hands a stamped self-addressed message back to its sender.
    if (targets.length === 0 && source === 'network' && addressable &&
        (prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER || prefix.destinationId === 0))
        targets = [prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN ? 'electron-main' : 'electron-renderer'];
    if ((targets.length > 0 || addressable) && redirectsToEngine(frame, prefix, source)) targets = ['engine'];
    if (targets.length === 0) {
        parent.postMessage({
            type: 'error',
            message: `Cannot route message: unsupported destination kind=${prefix.destinationKind} id=${prefix.destinationId}.`,
        });
        return;
    }
    // Readiness messages and broadcasts always go out at once, because they are how readiness is learned.
    // Everything else waits in the queue until its destination is ready.
    const broadcast = prefix.destinationKind === ProcessKind.PROCESS_KIND_BROADCAST;
    const queued = !broadcast && !message.isControl(prefix);
    let incoming: { prefix: Prefix; header: DecodedHeader; payload: Buffer } | null = null;
    if (targets.includes('electron-main')) {
        try {
            incoming = message.parseFrame(frame);
        } catch (error) {
            parent.postMessage({ type: 'error', message: `Invalid message header: ${(error as Error).message}` });
            if (source === 'network') {
                invalid = true;
                networkPort.postMessage({ type: 'invalid' });
            }
            return;
        }
    }
    if (!message.isControl(prefix)) {
        processedCount++;
        lastProgress = performance.now();
    }
    if (incoming && source !== 'local') {
        const due = receiptDue(prefix, incoming.header, SELF, false, message.TRACKING);
        if (due) sendReceipt(due);
    }
    if (source !== 'local') {
        if (incoming && message.isCommand(prefix, Command.COMMAND_PONG)) {
            try {
                if (incoming.header.payloadType !== message.PayloadType.PAYLOAD_TYPE_PROTOBUF ||
                    incoming.header.messageType !== message.MessageType.MESSAGE_TYPE_HEALTH_REPORT)
                    throw new Error('Unexpected health report type.');
                const decoded = message.HealthReport.decode(incoming.payload);
                monitor.report(neighborKey(prefix.senderKind, prefix.senderId), parseHealthReport(message.HealthReport.toObject(decoded,
                    { defaults: true, longs: String })));
            } catch (error) {
                parent.postMessage({ type: 'error', message: `Invalid health report: ${(error as Error).message}` });
            }
        }
        if (incoming || message.isNotice(prefix, message.MessageNotice.MSG_READY))
            monitor.observe(neighborKey(prefix.senderKind, prefix.senderId), message.isNotice(prefix, message.MessageNotice.MSG_READY));
        noteReadiness(prefix, source);
        if (incoming && message.isCommand(prefix, Command.COMMAND_PING))
            control(prefix.senderKind, Command.COMMAND_PONG, prefix.senderId, healthPayload());
    }
    // Every delivery but the last gets its own copy, because posting an ArrayBuffer transfers it away.
    targets.forEach((target, index) => {
        const bytesToSend = index === targets.length - 1 ? bytes : bytes.slice(0);
        if (target === 'electron-main') {
            parent.postMessage({
                type: 'message',
                prefix: incoming!.prefix,
                header: incoming!.header,
                frame: bytesToSend,
            }, [bytesToSend]);
        } else if (queued) {
            // A log line about a log line would never end.
            const kind = TARGET_KINDS[target];
            const id = kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? prefix.destinationId : 0;
            if (!outgoing.send(neighborKey(kind, id), bytesToSend, incoming ? incoming.header.ttlMs : timeToLive(frame)) &&
                !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
                log('info', `${message.processInstanceName(kind, id)} is not ready; the message is waiting.`, true);
        } else {
            forward(target, bytesToSend, broadcast);
        }
    });
}

/** Handle TCP-worker connection state and complete frames in this routing thread.
 * @param event Network-worker event type and frame bytes when a frame is available.
 * @returns Nothing; state and routing updates are handled locally in this worker.
 */
networkPort.on('message', (event: { type: string; frame: ArrayBuffer }) => {
    if (event.type === 'connected') {
        invalid = false;
        engineConnected = true;
        monitor.start(ProcessKind.PROCESS_KIND_ENGINE);
        parent.postMessage({ type: 'network-connected' });
        return;
    }
    if (event.type === 'end') {
        networkEnded();
        return;
    }
    if (event.type === 'frame' && !invalid) routeFrame(event.frame, 'network');
});

/** Handle Main's frame, heartbeat, readiness, network, and shutdown messages.
 * @param event Command fields posted by Main over the worker parent port.
 * @returns Nothing; responses and routing are posted asynchronously over worker ports.
 */
parent.on('message', (event: { type: string; frame: ArrayBuffer; source?: Source; kind: number; id?: number; heartbeat: number }) => {
    if (event.type === 'frame') {
        routeFrame(event.frame, event.source ?? 'renderer');
    } else if (event.type === 'heartbeat') {
        heartbeat = event.heartbeat;
    } else if (event.type === 'not-ready') {
        outgoing.markNotReady(neighborKey(event.kind, event.id ?? 0));
        if (event.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER)
            monitor.start(neighborKey(event.kind, event.id ?? 0));
    } else if (event.type === 'forget-neighbor') {
        const neighbor = neighborKey(event.kind, event.id ?? 0);
        monitor.stop(neighbor);
        outgoing.markNotReady(neighbor);
        outgoing.discardQueue(neighbor);
    } else if (event.type === 'network-ended') {
        networkEnded();
    } else if (event.type === 'shutdown') {
        clearInterval(monitorTimer);
        networkPort.close();
        parent.close();
    }
});
