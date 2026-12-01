"use strict";
const node_worker_threads = require("node:worker_threads");
const message = require("./message.js");
const message_router = require("./message_router.js");
const outgoing_router = require("./outgoing_router.js");
const neighbor_monitor = require("./shared/neighbor_monitor.js");
const health = require("./shared/health.js");
const frame_builder = require("./shared/frame_builder.js");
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
const outgoing = new outgoing_router.OutgoingRouter((kind, bytes) => forward(kind === ProcessKind.PROCESS_KIND_ENGINE ? "engine" : "electron-renderer", bytes, false));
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
    queues: outgoing.queueHealth()
  })).finish();
}
const monitor = new neighbor_monitor.NeighborMonitor(
  /** Send probes and pings through this router without waiting for peer responses.
   * @param kind Neighbor process kind to probe.
   * @param command Monitor control action to send.
   */
  (kind, command) => {
    if (command === "probe") log("info", `Sending readiness probe to ${message.processName(kind)}.`);
    control(kind, command === "probe" ? Command.COMMAND_REQUEST_READY : Command.COMMAND_PING);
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
  (kind, state) => {
    if (state === "ready") {
      if (outgoing.markReady(kind)) parent.postMessage({ type: "peer-ready", kind });
    } else {
      outgoing.setState(kind, state);
      if (state === "down" || state === "unreachable") {
        if (kind !== ProcessKind.PROCESS_KIND_ENGINE) outgoing.discardQueue(kind);
        parent.postMessage({ type: "peer-unavailable", kind });
      }
      if (state !== "probing") log("warn", `${message.processName(kind)} is ${state.toUpperCase()}.`);
    }
  }
);
monitor.start(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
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
function forward(destination, bytes, broadcast) {
  parent.postMessage({ type: "forward", destination, frame: bytes, broadcast }, [bytes]);
}
function log(level, text) {
  parent.postMessage({ type: "log", level, message: text });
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
  if (source === "local" || !message.isNotice(prefix, message.MessageNotice.MSG_READY) || sender === SELF || sender === ProcessKind.PROCESS_KIND_BROADCAST) return;
  if (outgoing.state(sender) !== "degraded" && outgoing.markReady(sender))
    parent.postMessage({ type: "peer-ready", kind: sender });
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
  let targets = message_router.routeMessage(prefix).filter((target) => !(target === "engine" && source === "network"));
  const addressable = prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN || prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
  if (targets.length === 0 && source === "network" && addressable && prefix.destinationId === 0)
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
        monitor.report(prefix.senderKind, health.parseHealthReport(message.HealthReport.toObject(
          decoded,
          { defaults: true, longs: String }
        )));
      } catch (error) {
        parent.postMessage({ type: "error", message: `Invalid health report: ${error.message}` });
      }
    }
    if (incoming || message.isNotice(prefix, message.MessageNotice.MSG_READY))
      monitor.observe(prefix.senderKind, message.isNotice(prefix, message.MessageNotice.MSG_READY));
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
      if (!outgoing.send(TARGET_KINDS[target], bytesToSend, incoming ? incoming.header.ttlMs : timeToLive(frame)) && !message.isCommand(prefix, Command.COMMAND_LOG_ENTRY))
        log("info", `${message.processName(TARGET_KINDS[target])} is not ready; the message is waiting.`);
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
    outgoing.markNotReady(event.kind);
    if (event.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER)
      monitor.start(event.kind);
  } else if (event.type === "network-ended") {
    networkEnded();
  } else if (event.type === "shutdown") {
    clearInterval(monitorTimer);
    networkPort.close();
    parent.close();
  }
});
//# sourceMappingURL=message_worker.js.map
