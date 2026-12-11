"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const path = require("node:path");
const protobuf = require("protobufjs");
const process_instance = require("./shared/process_instance.js");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const protobuf__namespace = /* @__PURE__ */ _interopNamespaceDefault(protobuf);
const PREFIX_VERSION = 0;
const PROTOCOL_VERSION = 0;
const PREFIX_SIZE = 40;
const MAX_FRAME_LENGTH = 16 * 1024 * 1024;
const root = protobuf__namespace.loadSync(path__namespace.join(__dirname, "..", "..", "Schemas", "fray.proto"));
const Header = root.lookupType("fray.Header");
const HealthReport = root.lookupType("fray.HealthReport");
const LogEntry = root.lookupType("fray.LogEntry");
const Receipt = root.lookupType("fray.Receipt");
const WindowTarget = root.lookupType("fray.WindowTarget");
const WindowSettings = root.lookupType("fray.WindowSettings");
const WindowSizes = root.lookupType("fray.WindowSizes");
const StartupFailure = root.lookupType("fray.StartupFailure");
const PromptRequest = root.lookupType("fray.PromptRequest");
const PromptResponse = root.lookupType("fray.PromptResponse");
const ProcessKind = root.lookupEnum("fray.ProcessKind").values;
const PayloadType = root.lookupEnum("fray.PayloadType").values;
const MessageType = root.lookupEnum("fray.MessageType").values;
const Command = root.lookupEnum("fray.Command").values;
const MessageCategory = root.lookupEnum("fray.MessageCategory").values;
const MessageNotice = root.lookupEnum("fray.MessageNotice").values;
function isCommand(prefix, id) {
  return prefix.category === MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.operationId === id;
}
function isNotice(prefix, id) {
  return prefix.category === MessageCategory.MESSAGE_CATEGORY_MESSAGE && prefix.operationId === id;
}
function isControl(prefix) {
  return isNotice(prefix, MessageNotice.MSG_READY) || isCommand(prefix, Command.COMMAND_REQUEST_READY) || isCommand(prefix, Command.COMMAND_PING) || isCommand(prefix, Command.COMMAND_PONG);
}
const TRACKING = {
  commandCategory: MessageCategory.MESSAGE_CATEGORY_COMMAND,
  untracked: [
    Command.COMMAND_LOG_ENTRY,
    Command.COMMAND_LOG_PAGE_REQUEST,
    Command.COMMAND_LOG_PAGE,
    Command.COMMAND_CONSOLE_ADD,
    Command.COMMAND_CONSOLE_UPDATE,
    Command.COMMAND_NOTIFY
  ],
  engineKind: ProcessKind.PROCESS_KIND_ENGINE,
  broadcastKind: ProcessKind.PROCESS_KIND_BROADCAST
};
const PROCESS_NAMES = {
  [ProcessKind.PROCESS_KIND_ENGINE]: "Engine",
  [ProcessKind.PROCESS_KIND_ENGINE_PLUGIN]: "Engine Plugin",
  [ProcessKind.PROCESS_KIND_ELECTRON_MAIN]: "Electron Main",
  [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER]: "Electron Renderer",
  [ProcessKind.PROCESS_KIND_UI_PLUGIN]: "UI Plugin",
  [ProcessKind.PROCESS_KIND_BROADCAST]: "Everyone",
  [ProcessKind.PROCESS_KIND_MULTICAST]: "Multiple recipients"
};
function processName(kind) {
  return PROCESS_NAMES[kind] || "Unknown";
}
function processInstanceName(kind, id) {
  const role = kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? "renderer" : kind === ProcessKind.PROCESS_KIND_ENGINE_PLUGIN || kind === ProcessKind.PROCESS_KIND_UI_PLUGIN ? "plugin" : "singleton";
  return process_instance.formatProcessInstance(processName(kind), id, role);
}
function encodePrefix(p) {
  const buf = Buffer.alloc(PREFIX_SIZE);
  buf.writeUInt8(PREFIX_VERSION, 0);
  buf.writeUInt8(p.destinationKind, 1);
  buf.writeUInt32BE(p.destinationId || 0, 2);
  buf.writeUInt8(p.senderKind, 6);
  buf.writeUInt32BE(p.senderId || 0, 7);
  buf.writeUInt32BE(p.operationId || 0, 11);
  buf.writeUInt32BE(p.length, 15);
  buf.writeUInt32BE(p.headerLength, 19);
  if (p.uid !== void 0) {
    if (!/^[0-9a-f]{32}$/i.test(p.uid)) throw new Error("Message UID must contain 32 hexadecimal characters.");
    buf.set(Buffer.from(p.uid, "hex"), 23);
  }
  const category = p.category ?? MessageCategory.MESSAGE_CATEGORY_COMMAND;
  if (category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
    throw new Error(`Invalid message category ${category}.`);
  buf.writeUInt8(category, 39);
  return buf;
}
function decodePrefix(buf) {
  if (buf.length < PREFIX_SIZE) throw new Error("Message is shorter than the routing prefix.");
  const version = buf.readUInt8(0);
  if (version !== PREFIX_VERSION) throw new Error(`Unsupported message prefix version ${version}.`);
  const prefix = {
    version,
    destinationKind: buf.readUInt8(1),
    destinationId: buf.readUInt32BE(2),
    senderKind: buf.readUInt8(6),
    senderId: buf.readUInt32BE(7),
    operationId: buf.readUInt32BE(11),
    length: buf.readUInt32BE(15),
    headerLength: buf.readUInt32BE(19),
    uid: buf.subarray(23, 39).toString("hex"),
    category: buf.readUInt8(39)
  };
  if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
    throw new Error(`Invalid message category ${prefix.category}.`);
  if (prefix.headerLength > prefix.length) throw new Error("Message header is longer than the message.");
  if (prefix.length > MAX_FRAME_LENGTH)
    throw new Error(`Message length ${prefix.length} exceeds the maximum of ${MAX_FRAME_LENGTH} bytes.`);
  return prefix;
}
function buildFrame(prefix, header, payload = Buffer.alloc(0)) {
  if (header.protocolVersion !== void 0 && header.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(`Unsupported message protocol version ${header.protocolVersion}.`);
  const problem = Header.verify(header);
  if (problem) throw new Error(`Invalid message header: ${problem}`);
  const headerBytes = Header.encode(Header.create(header)).finish();
  const payloadBuf = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  if (headerBytes.length + payloadBuf.length > MAX_FRAME_LENGTH)
    throw new Error(`Message exceeds the maximum of ${MAX_FRAME_LENGTH} bytes.`);
  return Buffer.concat([
    encodePrefix({ ...prefix, length: headerBytes.length + payloadBuf.length, headerLength: headerBytes.length }),
    headerBytes,
    payloadBuf
  ]);
}
function parseFrame(frame) {
  const prefix = decodePrefix(frame);
  if (frame.length !== PREFIX_SIZE + prefix.length) throw new Error("Message length does not match its prefix.");
  const headerEnd = PREFIX_SIZE + prefix.headerLength;
  const header = Header.toObject(Header.decode(frame.subarray(PREFIX_SIZE, headerEnd)), { defaults: true, longs: String });
  if (header.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(`Unsupported message protocol version ${header.protocolVersion}.`);
  return { prefix, header, payload: frame.subarray(headerEnd) };
}
exports.Command = Command;
exports.HealthReport = HealthReport;
exports.LogEntry = LogEntry;
exports.MAX_FRAME_LENGTH = MAX_FRAME_LENGTH;
exports.MessageCategory = MessageCategory;
exports.MessageNotice = MessageNotice;
exports.MessageType = MessageType;
exports.PREFIX_SIZE = PREFIX_SIZE;
exports.PREFIX_VERSION = PREFIX_VERSION;
exports.PROTOCOL_VERSION = PROTOCOL_VERSION;
exports.PayloadType = PayloadType;
exports.ProcessKind = ProcessKind;
exports.PromptRequest = PromptRequest;
exports.PromptResponse = PromptResponse;
exports.Receipt = Receipt;
exports.StartupFailure = StartupFailure;
exports.TRACKING = TRACKING;
exports.WindowSettings = WindowSettings;
exports.WindowSizes = WindowSizes;
exports.WindowTarget = WindowTarget;
exports.buildFrame = buildFrame;
exports.decodePrefix = decodePrefix;
exports.encodePrefix = encodePrefix;
exports.isCommand = isCommand;
exports.isControl = isControl;
exports.isNotice = isNotice;
exports.parseFrame = parseFrame;
exports.processInstanceName = processInstanceName;
exports.processName = processName;
//# sourceMappingURL=message.js.map
