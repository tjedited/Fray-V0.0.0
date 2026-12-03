/**
 * Routes renderer messages on a worker thread and tracks neighbor readiness and health.
 * @module
 */
import { buildFrame, decodePrefix, parseFrame, PREFIX_SIZE, processName, processInstanceName, isCommand, isNotice, isControl, TRACKING } from './message';
import { routeMessage } from './message_router';
import { Command, HealthReport, LogEntry, MessageCategory, MessageNotice, MessageType, PayloadType, ProcessKind, Receipt } from './message_schema';
import { OutgoingRouter } from '../shared/outgoing_router';
import { NeighborMonitor } from '../shared/neighbor_monitor';
import { encodeQueueHealth, parseHealthReport } from '../shared/health';
import { createFrameBuilder } from '../shared/frame_builder';
import type { FrameOptions } from '../shared/frame_builder';
import { neighborKey } from '../shared/neighbor_key';
import { validateRecipients } from '../shared/multicast';
import { MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_LOG, needsEngine, receiptDue, type ReceiptDue } from '../shared/receipt';
import type { Prefix } from '../shared/types';

/** Worker-global messaging surface narrowed to APIs used by this router worker. */
const worker = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  close(): void;
};
/** Process-kind identity used for frames originating from this renderer. */
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
/** Builds router-originated protocol frames with this worker's sender identity. */
let frames: { build(options: FrameOptions): Uint8Array };
/** Instance identity received from the UI thread before routing starts. */
let windowId = -1;
/** Latest UI-thread heartbeat sequence received by this worker. */
let heartbeat = 0;
/** Count of meaningful frames processed since worker startup. */
let processedCount = 0;
/** Worker-local timestamp used to report age of the last meaningful progress. */
let lastProgress = performance.now();

/** Router-owned readiness and outbound queues; UI and other processes do not share this state. */
const outgoing = new OutgoingRouter<ArrayBuffer>((_kind, frame) => {
  worker.postMessage({ type: 'outgoing', frame }, [frame]);
});

/** Sends a small readiness or health-control frame from this worker. @param kind Destination process kind. @param operationId Control command id. @param destinationId Destination process instance id. @param payload Optional protobuf body. @sideEffects Posts encoded bytes to Electron Main; does not wait for delivery. */
function control(kind: number, operationId: number, destinationId = 0, payload: Uint8Array = new Uint8Array()): void {
  const frame = frames.build({ destination: kind, destinationId, operation: operationId, payload,
      payloadType: operationId === Command.COMMAND_PONG ? PayloadType.PAYLOAD_TYPE_PROTOBUF : PayloadType.PAYLOAD_TYPE_NONE,
      messageType: operationId === Command.COMMAND_PONG
        ? MessageType.MESSAGE_TYPE_HEALTH_REPORT : MessageType.MESSAGE_TYPE_NONE,
      flags: MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE });
  worker.postMessage({ type: 'outgoing', frame: frame.buffer }, [frame.buffer]);
}

/** Confirms to the Engine that a stamped message addressed to this renderer arrived. @param due UID, flags and project of the received message. @sideEffects Queues a MSG_RECEIPT for the Engine like any other frame; the Engine logs it and tells the Console, and nothing waits for either. */
function sendReceipt(due: ReceiptDue): void {
  const frame = frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: MessageNotice.MSG_RECEIPT,
    category: MessageCategory.MESSAGE_CATEGORY_MESSAGE, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
    payload: Receipt.encode({ uid: due.uid, flags: due.flags, sender: due.sender, destination: due.destination, operation: due.operation }).finish(), messageType: MessageType.MESSAGE_TYPE_RECEIPT,
    targetProject: due.targetProject, ttlMs: 5000 });
  send(frame.buffer as ArrayBuffer);
}

/** Builds a health report after sweeping expired outgoing messages. @returns Encoded health-report protobuf payload. @sideEffects Updates router queues via sweep; runs on the router worker thread. */
function healthPayload(): Uint8Array {
  outgoing.sweep();
  return HealthReport.encode(HealthReport.fromObject({
    processedCount, heartbeat, progressAgeMs: Math.floor(performance.now() - lastProgress),
    queues: encodeQueueHealth(outgoing.queueHealth()),
  })).finish();
}

/** Counts meaningful router work and records its latest progress time. @param prefix Operation being processed; liveness/control traffic is excluded. @sideEffects Updates worker-local health counters only. */
function noteProgress(prefix: Prefix): void {
  if (isControl(prefix)) return;
  processedCount++;
  lastProgress = performance.now();
}

/** Monitors Electron Main readiness and updates this worker's outgoing router state. */
const monitor = new NeighborMonitor(
  (kind, command) => {
    if (command === 'probe') console.info(`Sending readiness probe to ${processInstanceName(kind, 0)}.`);
    control(kind, command === 'probe' ? Command.COMMAND_REQUEST_READY : Command.COMMAND_PING);
  },
  (kind) => outgoing.state(kind),
  (kind, state) => {
    if (state === 'ready') {
      if (outgoing.markReady(kind)) worker.postMessage({ type: 'peer-ready', kind });
    } else {
      outgoing.setState(kind, state);
      if (state === 'down' || state === 'unreachable') outgoing.discardQueue(kind);
      if (state !== 'probing') console.warn(`${processName(kind)} is ${state.toUpperCase()}.`);
    }
  },
);
/** One-second worker-thread maintenance tick for outbound queues and neighbor probes. */
let monitorTimer: ReturnType<typeof setInterval> | undefined;
/** Validates the frame envelope and decodes its routing prefix. @param buffer Transferred frame buffer. @returns Byte view and decoded prefix. @throws If prefix or frame length is invalid. */
function readFrame(buffer: ArrayBuffer): { frame: Uint8Array; prefix: Prefix } {
  const frame = new Uint8Array(buffer);
  const prefix = decodePrefix(frame);
  if (frame.length !== PREFIX_SIZE + prefix.length) throw new Error('Message length does not match its prefix.');
  return { frame, prefix };
}

/** Routes a frame received from Electron Main, updating peer health and readiness as needed. @param buffer Transferred frame bytes. @sideEffects May respond to PING, deliver queued frames, and post decoded messages to the UI thread; never waits on another process. */
function receive(buffer: ArrayBuffer): void {
  const { frame, prefix } = readFrame(buffer);
  const { header, payload } = parseFrame(frame);
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST) {
    validateRecipients(header.recipients);
    if (prefix.destinationId !== 0 || !header.recipients.some((recipient) => recipient.kind === SELF && recipient.id === windowId))
      throw new Error('Cannot route multicast: renderer is not an addressed recipient.');
  } else if (routeMessage(prefix, windowId) !== 'electron-renderer') {
    throw new Error(`Cannot route message: unsupported destination kind=${prefix.destinationKind} id=${prefix.destinationId}.`);
  }
  const sender = prefix.senderKind;
  noteProgress(prefix);
  const due = receiptDue(prefix, header, SELF, isControl(prefix), TRACKING, windowId);
  if (due) sendReceipt(due);
  if (isCommand(prefix, Command.COMMAND_PONG)) {
    if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
        header.messageType !== MessageType.MESSAGE_TYPE_HEALTH_REPORT)
      throw new Error('Invalid health report type.');
    const report = HealthReport.decode(payload);
    monitor.report(sender, parseHealthReport(HealthReport.toObject(report, { defaults: true, longs: String })));
  }
  monitor.observe(sender, isNotice(prefix, MessageNotice.MSG_READY));
  const senderKey = neighborKey(sender, prefix.senderId);
  if (isNotice(prefix, MessageNotice.MSG_READY) && (sender !== SELF || prefix.senderId !== windowId) &&
      sender !== ProcessKind.PROCESS_KIND_BROADCAST && outgoing.state(senderKey) !== 'degraded' &&
      outgoing.markReady(senderKey)) {
    worker.postMessage({ type: 'peer-ready', kind: sender, id: prefix.senderId });
  }
  if (isCommand(prefix, Command.COMMAND_PING))
    control(sender, Command.COMMAND_PONG, prefix.senderId, healthPayload());
  worker.postMessage({ type: 'message', prefix, header, frame: buffer }, [buffer]);
}

/** Routes a frame from the UI thread, bypassing readiness queues for control traffic.
 * Mirrors Main's router: an unstamped, tracked, non-control message goes to the Engine first, even when it is addressed to this
 * renderer, because only the Engine stamps, logs and announces messages. The Engine relays it on once it has done so.
 * @param buffer Transferred frame bytes.
 * @sideEffects Sends immediately or queues by destination and ttl; runs on the router worker and does not wait for delivery.
 */
function send(buffer: ArrayBuffer): void {
  const { frame, prefix } = readFrame(buffer);
  const { header } = parseFrame(frame);
  const multicast = prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST;
  if (multicast) {
    validateRecipients(header.recipients);
    if (prefix.destinationId !== 0 || isControl(prefix)) throw new Error('Invalid multicast routing or control operation.');
  }
  const kind = multicast || needsEngine(prefix, header.flags, isControl(prefix), TRACKING)
    ? ProcessKind.PROCESS_KIND_ENGINE : prefix.destinationKind;
  if (kind === SELF && prefix.destinationId === windowId) {
    if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND || prefix.senderKind !== SELF ||
        (prefix.operationId !== Command.COMMAND_PROMPT_REQUEST && prefix.operationId !== Command.COMMAND_PROMPT_RESPONSE))
      throw new Error('Cannot send this message to the renderer itself.');
    noteProgress(prefix);
    worker.postMessage({ type: 'message', prefix, header, frame: buffer }, [buffer]);
    return;
  }
  noteProgress(prefix);
  if (kind === ProcessKind.PROCESS_KIND_BROADCAST || isControl(prefix)) {
    worker.postMessage({ type: 'outgoing', frame: buffer }, [buffer]);
    return;
  }
  // A log line about a log line would never end.
  const destinationId = kind === prefix.destinationKind ? prefix.destinationId : 0;
  if (!outgoing.send(neighborKey(kind, destinationId), buffer, header.ttlMs) &&
      !isCommand(prefix, Command.COMMAND_LOG_ENTRY)) {
    const text = `${processInstanceName(kind, destinationId)} is not ready; the message is waiting.`;
    console.info(text);
    const diagnostic = frames.build({
      destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LOG_ENTRY,
      payload: LogEntry.encode(LogEntry.fromObject({ level: 'INF', text })).finish(),
      payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_LOG_ENTRY,
      flags: MESSAGE_FLAG_NO_CONSOLE, ttlMs: 5000,
    });
    send(Uint8Array.from(diagnostic).buffer);
  }
}

/** Handles UI-thread control and frame-transfer messages on the router worker. @param data Worker message payload. @sideEffects Processes frames, stops the timer, or reports errors to the UI thread; does not block on peers. */
worker.onmessage = ({ data }) => {
  if (data.type === 'initialize') {
    if (windowId !== -1 || !Number.isInteger(data.windowId) || data.windowId < 0 || data.windowId > 0xffffffff) {
      worker.postMessage({ type: 'error', message: 'Invalid renderer window initialization.' });
      return;
    }
    windowId = data.windowId;
    frames = createFrameBuilder(SELF, 2, buildFrame, processName, windowId);
    monitor.start(ProcessKind.PROCESS_KIND_ELECTRON_MAIN);
    monitorTimer = setInterval(() => { outgoing.sweep(); monitor.tick(); }, 1000);
    worker.postMessage({ type: 'ready' });
    return;
  }
  if (data.type === 'shutdown') {
    clearInterval(monitorTimer);
    worker.postMessage({ type: 'stopped' });
    worker.close();
    return;
  }
  if (data.type === 'heartbeat') {
    heartbeat = data.heartbeat;
    return;
  }
  if (data.type !== 'frame' && data.type !== 'send') return;
  if (windowId < 0) {
    worker.postMessage({ type: 'error', message: 'Renderer worker is not initialized.' });
    return;
  }
  try {
    if (data.type === 'frame') receive(data.frame);
    else send(data.frame);
  } catch (error) {
    worker.postMessage({ type: 'error', message: (error as Error).message });
  }
};
