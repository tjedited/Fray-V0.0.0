"use strict";
const node_worker_threads = require("node:worker_threads");
const message = require("./message.js");
const message_router = require("./message_router.js");
const outgoing_router = require("./outgoing_router.js");
const neighbor_monitor = require("./shared/neighbor_monitor.js");
const health = require("./shared/health.js");
const neighbor_key = require("./shared/neighbor_key.js");
const frame_builder = require("./shared/frame_builder.js");
const multicast = require("./shared/multicast.js");
const receipt = require("./shared/receipt.js");
const { ProcessKind, Command } = message;
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
const parent = node_worker_threads.parentPort;
const networkPort = node_worker_threads.workerData.port;
let invalid = false;
let engineConnected = false;
const frames = frame_builder.createFrameBuilder(SELF, 2, message.buildFrame, message.processName);
let heartbeat = 0;
let processedCount = 0;
let lastProgress = performance.now();
const TARGET_KINDS = {
  engine: ProcessKind.PROCESS_KIND_ENGINE,
  "electron-renderer": ProcessKind.PROCESS_KIND_ELECTRON_RENDERER
};
const outgoing = new outgoing_router.OutgoingRouter((neighbor, bytes) => {
  const { kind, id } = neighbor_key.neighborIdentity(neighbor);
  forward(
    kind === ProcessKind.PROCESS_KIND_ENGINE ? "engine" : "electron-renderer",
    bytes,
    false,
    kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? id : void 0
  );
});
function control(kind, operationId, destinationId = 0, payload = new Uint8Array()) {
  const bytes = Uint8Array.from(frames.build({
    destination: kind,
    destinationId,
    operation: operationId,
    payload,
    payloadType: operationId === Command.COMMAND_PONG ? message.PayloadType.PAYLOAD_TYPE_PROTOBUF : message.PayloadType.PAYLOAD_TYPE_NONE,
    messageType: operationId === Command.COMMAND_PONG ? message.MessageType.MESSAGE_TYPE_HEALTH_REPORT : message.MessageType.MESSAGE_TYPE_NONE,
    flags: receipt.MESSAGE_FLAG_NO_LOG | receipt.MESSAGE_FLAG_NO_CONSOLE
  }));
  routeFrame(bytes.buffer, "local");
}
function sendReceipt(due) {
  const payload = message.Receipt.encode(message.Receipt.fromObject({
    uid: due.uid,
    flags: due.flags,
    sender: due.sender,
    destination: due.destination,
    operation: due.operation
  })).finish();
  const bytes = Uint8Array.from(frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE,
    operation: message.MessageNotice.MSG_RECEIPT,
    category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
    payload,
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_RECEIPT,
    targetProject: due.targetProject,
    ttlMs: 5e3
  }));
  routeFrame(bytes.buffer, "local");
}
function redirectsToEngine(frame, prefix, source) {
  if (source === "network" || !receipt.isUnstamped(prefix)) return false;
  try {
    return receipt.needsEngine(prefix, message.parseFrame(frame).header.flags, message.isControl(prefix), message.TRACKING);
  } catch {
    return false;
  }
}
function healthPayload() {
  outgoing.sweep();
  return message.HealthReport.encode(message.HealthReport.fromObject({
    processedCount,
    heartbeat,
    progressAgeMs: Math.floor(performance.now() - lastProgress),
    queues: health.encodeQueueHealth(outgoing.queueHealth())
  })).finish();
}
const monitor = new neighbor_monitor.NeighborMonitor(
  /** Send probes and pings through this router without waiting for peer responses.
   * @param kind Neighbor process kind to probe.
   * @param command Monitor control action to send.
   */
  (neighbor, command) => {
    const { kind, id } = neighbor_key.neighborIdentity(neighbor);
    if (command === "probe") log("info", `Sending readiness probe to ${message.processInstanceName(kind, id)}.`);
    control(kind, command === "probe" ? Command.COMMAND_REQUEST_READY : Command.COMMAND_PING, id);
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
    const { kind, id } = neighbor_key.neighborIdentity(neighbor);
    if (state === "ready") {
      if (outgoing.markReady(neighbor)) parent.postMessage({ type: "peer-ready", kind, id });
    } else {
      outgoing.setState(neighbor, state);
      if (state === "down" || state === "unreachable") {
        if (kind !== ProcessKind.PROCESS_KIND_ENGINE) outgoing.discardQueue(neighbor);
        parent.postMessage({ type: "peer-unavailable", kind, id });
      }
      if (state !== "probing") log("warn", `${message.processName(kind)} is ${state.toUpperCase()}.`);
    }
  }
);
const monitorTimer = setInterval(() => {
  outgoing.sweep();
  monitor.tick();
}, 1e3);
monitorTimer.unref();
function networkEnded() {
  const engine = ProcessKind.PROCESS_KIND_ENGINE;
  if (outgoing.state(engine) !== "unreachable") {
    outgoing.setState(engine, "unreachable");
    parent.postMessage({ type: "peer-unavailable", kind: engine });
  }
  if (engineConnected) {
    engineConnected = false;
    parent.postMessage({ type: "network-disconnected" });
  }
}
function forward(destination, bytes, broadcast, id) {
  parent.postMessage({ type: "forward", destination, frame: bytes, broadcast, id }, [bytes]);
}
function routeMulticast(bytes, frame, prefix, source) {
  let incoming;
  try {
    incoming = message.parseFrame(frame);
    multicast.validateRecipients(incoming.header.recipients);
    if (prefix.destinationId !== 0 || message.isControl(prefix))
      throw new Error("Invalid multicast routing or control operation.");
    for (const recipient of incoming.header.recipients)
      if (recipient.kind !== ProcessKind.PROCESS_KIND_ENGINE && recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_MAIN && recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER || recipient.kind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && recipient.id !== 0)
        throw new Error(`Unsupported multicast recipient ${recipient.kind}:${recipient.id}.`);
  } catch (error) {
    parent.postMessage({ type: "error", message: `Invalid multicast: ${error.message}` });
    return;
  }
  processedCount++;
  lastProgress = performance.now();
  if (source !== "network") {
    if (!outgoing.send(neighbor_key.neighborKey(ProcessKind.PROCESS_KIND_ENGINE, 0), bytes, incoming.header.ttlMs) && !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
      log("info", "Engine is not ready; the message is waiting.", true);
    return;
  }
  for (const recipient of incoming.header.recipients) {
    if (recipient.kind === SELF) {
      const due = receipt.receiptDue(prefix, incoming.header, SELF, false, message.TRACKING);
      if (due) sendReceipt(due);
      const copy = bytes.slice(0);
      parent.postMessage({ type: "message", prefix, header: incoming.header, frame: copy }, [copy]);
    } else if (recipient.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER) {
      const copy = bytes.slice(0);
      if (!outgoing.send(neighbor_key.neighborKey(recipient.kind, recipient.id), copy, incoming.header.ttlMs) && !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
        log("info", `${message.processInstanceName(recipient.kind, recipient.id)} is not ready; the message is waiting.`, true);
    }
  }
}
function log(level, text, logOnly = false) {
  parent.postMessage({ type: "log", level, message: text, logOnly });
}
function timeToLive(frame) {
  try {
    return message.parseFrame(frame).header.ttlMs;
  } catch {
    return 0;
  }
}
function noteReadiness(prefix, source) {
  const sender = prefix.senderKind;
  const neighbor = neighbor_key.neighborKey(sender, prefix.senderId);
  if (source === "local" || !message.isNotice(prefix, message.MessageNotice.MSG_READY) || sender === SELF || sender === ProcessKind.PROCESS_KIND_BROADCAST) return;
  if (outgoing.state(neighbor) !== "degraded" && outgoing.markReady(neighbor))
    parent.postMessage({ type: "peer-ready", kind: sender, id: prefix.senderId });
}
function routeFrame(bytes, source) {
  let frame;
  let prefix;
  try {
    frame = Buffer.from(bytes);
    prefix = message.decodePrefix(frame);
    if (frame.length !== message.PREFIX_SIZE + prefix.length)
      throw new Error("Message length does not match its prefix.");
  } catch (error) {
    parent.postMessage({ type: "error", message: `Invalid message frame: ${error.message}` });
    if (source === "network") {
      invalid = true;
      networkPort.postMessage({ type: "invalid" });
    }
    return;
  }
  if (prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST) {
    routeMulticast(bytes, frame, prefix, source);
    return;
  }
  let targets = message_router.routeMessage(prefix).filter((target) => !(target === "engine" && source === "network"));
  const addressable = prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN || prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
  if (targets.length === 0 && source === "network" && addressable && (prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER || prefix.destinationId === 0))
    targets = [prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN ? "electron-main" : "electron-renderer"];
  if ((targets.length > 0 || addressable) && redirectsToEngine(frame, prefix, source)) targets = ["engine"];
  if (targets.length === 0) {
    parent.postMessage({
      type: "error",
      message: `Cannot route message: unsupported destination kind=${prefix.destinationKind} id=${prefix.destinationId}.`
    });
    return;
  }
  const broadcast = prefix.destinationKind === ProcessKind.PROCESS_KIND_BROADCAST;
  const queued = !broadcast && !message.isControl(prefix);
  let incoming = null;
  if (targets.includes("electron-main")) {
    try {
      incoming = message.parseFrame(frame);
    } catch (error) {
      parent.postMessage({ type: "error", message: `Invalid message header: ${error.message}` });
      if (source === "network") {
        invalid = true;
        networkPort.postMessage({ type: "invalid" });
      }
      return;
    }
  }
  if (!message.isControl(prefix)) {
    processedCount++;
    lastProgress = performance.now();
  }
  if (incoming && source !== "local") {
    const due = receipt.receiptDue(prefix, incoming.header, SELF, false, message.TRACKING);
    if (due) sendReceipt(due);
  }
  if (source !== "local") {
    if (incoming && message.isCommand(prefix, Command.COMMAND_PONG)) {
      try {
        if (incoming.header.payloadType !== message.PayloadType.PAYLOAD_TYPE_PROTOBUF || incoming.header.messageType !== message.MessageType.MESSAGE_TYPE_HEALTH_REPORT)
          throw new Error("Unexpected health report type.");
        const decoded = message.HealthReport.decode(incoming.payload);
        monitor.report(neighbor_key.neighborKey(prefix.senderKind, prefix.senderId), health.parseHealthReport(message.HealthReport.toObject(
          decoded,
          { defaults: true, longs: String }
        )));
      } catch (error) {
        parent.postMessage({ type: "error", message: `Invalid health report: ${error.message}` });
      }
    }
    if (incoming || message.isNotice(prefix, message.MessageNotice.MSG_READY))
      monitor.observe(neighbor_key.neighborKey(prefix.senderKind, prefix.senderId), message.isNotice(prefix, message.MessageNotice.MSG_READY));
    noteReadiness(prefix, source);
    if (incoming && message.isCommand(prefix, Command.COMMAND_PING))
      control(prefix.senderKind, Command.COMMAND_PONG, prefix.senderId, healthPayload());
  }
  targets.forEach((target, index) => {
    const bytesToSend = index === targets.length - 1 ? bytes : bytes.slice(0);
    if (target === "electron-main") {
      parent.postMessage({
        type: "message",
        prefix: incoming.prefix,
        header: incoming.header,
        frame: bytesToSend
      }, [bytesToSend]);
    } else if (queued) {
      const kind = TARGET_KINDS[target];
      const id = kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? prefix.destinationId : 0;
      if (!outgoing.send(neighbor_key.neighborKey(kind, id), bytesToSend, incoming ? incoming.header.ttlMs : timeToLive(frame)) && !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
        log("info", `${message.processInstanceName(kind, id)} is not ready; the message is waiting.`, true);
    } else {
      forward(target, bytesToSend, broadcast);
    }
  });
}
networkPort.on("message", (event) => {
  if (event.type === "connected") {
    invalid = false;
    engineConnected = true;
    monitor.start(ProcessKind.PROCESS_KIND_ENGINE);
    parent.postMessage({ type: "network-connected" });
    return;
  }
  if (event.type === "end") {
    networkEnded();
    return;
  }
  if (event.type === "frame" && !invalid) routeFrame(event.frame, "network");
});
parent.on("message", (event) => {
  if (event.type === "frame") {
    routeFrame(event.frame, event.source ?? "renderer");
  } else if (event.type === "heartbeat") {
    heartbeat = event.heartbeat;
  } else if (event.type === "not-ready") {
    outgoing.markNotReady(neighbor_key.neighborKey(event.kind, event.id ?? 0));
    if (event.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER)
      monitor.start(neighbor_key.neighborKey(event.kind, event.id ?? 0));
  } else if (event.type === "forget-neighbor") {
    const neighbor = neighbor_key.neighborKey(event.kind, event.id ?? 0);
    monitor.stop(neighbor);
    outgoing.markNotReady(neighbor);
    outgoing.discardQueue(neighbor);
  } else if (event.type === "network-ended") {
    networkEnded();
  } else if (event.type === "shutdown") {
    clearInterval(monitorTimer);
    networkPort.close();
    parent.close();
  }
});
//# sourceMappingURL=message_worker.js.map
