/**
 * Encodes and decodes renderer frames and exposes routing and protocol helpers.
 * @module
 */
import { Header, ProcessKind, PayloadType, MessageType, Command, MessageCategory, MessageNotice } from './message_schema';

import type { DecodedHeader, HeaderFields, Prefix, PrefixFields } from '../shared/types';
import type { TrackingIds } from '../shared/receipt';
import { formatProcessInstance } from '../shared/process_instance';

export { ProcessKind, PayloadType, MessageType, Command };
/** Wire version for the fixed-size renderer routing prefix. */
export const PREFIX_VERSION = 0;
/** Protocol version expected in the protobuf header. */
export const PROTOCOL_VERSION = 0;
/** Prefix size in bytes; field offsets are defined in buildFrame/decodePrefix. */
export const PREFIX_SIZE = 40;
/** Maximum encoded header-plus-payload length in bytes, shared with the Engine and Electron Main. */
export const MAX_FRAME_LENGTH = 16 * 1024 * 1024;

/** Tests a decoded prefix against a command identifier. @param prefix Routing prefix. @param id Command identifier. @returns Whether both category and identifier match. */
export function isCommand(prefix: Prefix, id: number): boolean {
  return prefix.category === MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.operationId === id;
}

/** Tests a decoded prefix against a protocol-message identifier. @param prefix Routing prefix. @param id Message identifier. @returns Whether both category and identifier match. */
export function isNotice(prefix: Prefix, id: number): boolean {
  return prefix.category === MessageCategory.MESSAGE_CATEGORY_MESSAGE && prefix.operationId === id;
}

/** Recognizes readiness and health control frames. @param prefix Routing prefix. @returns Whether the frame is readiness or health control traffic. */
export function isControl(prefix: Prefix): boolean {
  return isNotice(prefix, MessageNotice.MSG_READY) || isCommand(prefix, Command.COMMAND_REQUEST_READY) ||
    isCommand(prefix, Command.COMMAND_PING) || isCommand(prefix, Command.COMMAND_PONG);
}

/** Command category and the commands the Engine never logs or shows as entries, as the receipt rule needs them. */
export const TRACKING: TrackingIds = {
  commandCategory: MessageCategory.MESSAGE_CATEGORY_COMMAND,
  untracked: [Command.COMMAND_LOG_ENTRY, Command.COMMAND_LOG_PAGE_REQUEST, Command.COMMAND_LOG_PAGE, Command.COMMAND_CONSOLE_ADD,
    Command.COMMAND_CONSOLE_UPDATE, Command.COMMAND_NOTIFY],
  engineKind: ProcessKind.PROCESS_KIND_ENGINE,
  broadcastKind: ProcessKind.PROCESS_KIND_BROADCAST,
};

/** Display labels used for process kinds in diagnostics and message headers. */
const PROCESS_NAMES: Record<number, string> = {
  [ProcessKind.PROCESS_KIND_ENGINE]: 'Engine',
  [ProcessKind.PROCESS_KIND_ENGINE_PLUGIN]: 'Engine Plugin',
  [ProcessKind.PROCESS_KIND_ELECTRON_MAIN]: 'Electron Main',
  [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER]: 'Electron Renderer',
  [ProcessKind.PROCESS_KIND_ELECTRON_PLUGIN]: 'Electron Plugin',
  [ProcessKind.PROCESS_KIND_BROADCAST]: 'Everyone',
  [ProcessKind.PROCESS_KIND_MULTICAST]: 'Multiple recipients',
};

/** Converts a process-kind value to its diagnostic name. @param kind Numeric process kind from the wire protocol. @returns Human-readable label, or `Unknown` for an unmapped value. */
export function processName(kind: number): string {
  return PROCESS_NAMES[kind] || 'Unknown';
}

/** Names a process instance in readiness diagnostics. @param kind Process kind. @param id Process instance ID. @returns The diagnostic label for that instance. */
export function processInstanceName(kind: number, id: number): string {
  const role = kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? 'renderer'
    : kind === ProcessKind.PROCESS_KIND_ENGINE_PLUGIN || kind === ProcessKind.PROCESS_KIND_ELECTRON_PLUGIN
      ? 'plugin' : 'singleton';
  return formatProcessInstance(processName(kind), id, role);
}

/** Decodes and validates the fixed routing prefix at the start of a frame. @param bytes Frame bytes, possibly a view into a larger buffer. @returns Parsed routing fields. @throws If the prefix is truncated, unsupported, or declares invalid lengths. */
export function decodePrefix(bytes: Uint8Array): Prefix {
  const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.length < PREFIX_SIZE) throw new Error('Message is shorter than the routing prefix.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = view.getUint8(0);
  if (version !== PREFIX_VERSION) throw new Error(`Unsupported message prefix version ${version}.`);
  const prefix: Prefix = {
    version,
    destinationKind: view.getUint8(1),
    destinationId: view.getUint32(2),
    senderKind: view.getUint8(6),
    senderId: view.getUint32(7),
    operationId: view.getUint32(11),
    length: view.getUint32(15),
    headerLength: view.getUint32(19),
    uid: Array.from(data.subarray(23, 39), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    category: view.getUint8(39),
  };
  if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
    throw new Error(`Invalid message category ${prefix.category}.`);
  if (prefix.headerLength > prefix.length) throw new Error('Message header is longer than the message.');
  if (prefix.length > MAX_FRAME_LENGTH)
    throw new Error(`Message length ${prefix.length} exceeds the maximum of ${MAX_FRAME_LENGTH} bytes.`);
  return prefix;
}

/** Encodes routing prefix, protobuf header, and payload into one wire frame. @param prefix Routing identities, operation, and category. @param header Validated protocol header fields. @param payload Optional body bytes. @returns Newly allocated frame bytes. @throws If the UID or header is invalid or the frame exceeds the protocol size limit. */
export function buildFrame(prefix: PrefixFields, header: HeaderFields, payload: Uint8Array = new Uint8Array()): Uint8Array {
  if (header.protocolVersion !== undefined && header.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(`Unsupported message protocol version ${header.protocolVersion}.`);
  const value = Header.fromObject(header);
  const problem = Header.verify(value);
  if (problem) throw new Error(`Invalid message header: ${problem}`);
  const headerBytes = Header.encode(value).finish();
  if (headerBytes.length + payload.length > MAX_FRAME_LENGTH)
    throw new Error(`Message exceeds the maximum of ${MAX_FRAME_LENGTH} bytes.`);
  const frame = new Uint8Array(PREFIX_SIZE + headerBytes.length + payload.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, PREFIX_VERSION);
  view.setUint8(1, prefix.destinationKind);
  view.setUint32(2, prefix.destinationId || 0);
  view.setUint8(6, prefix.senderKind);
  view.setUint32(7, prefix.senderId || 0);
  view.setUint32(11, prefix.operationId || 0);
  view.setUint32(15, headerBytes.length + payload.length);
  view.setUint32(19, headerBytes.length);
  if (prefix.uid !== undefined) {
    if (!/^[0-9a-f]{32}$/i.test(prefix.uid)) throw new Error('Message UID must contain 32 hexadecimal characters.');
    for (let i = 0; i < 16; i++) frame[23 + i] = parseInt(prefix.uid.slice(i * 2, i * 2 + 2), 16);
  }
  const category = prefix.category ?? MessageCategory.MESSAGE_CATEGORY_COMMAND;
  if (category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
    throw new Error(`Invalid message category ${category}.`);
  view.setUint8(39, category);
  frame.set(headerBytes, PREFIX_SIZE);
  frame.set(payload, PREFIX_SIZE + headerBytes.length);
  return frame;
}

/** Validates and decodes a complete frame into routing prefix, header, and payload view. @param frame Complete encoded frame. @returns Decoded prefix/header and a payload view into the original frame. @throws If frame lengths, encoded header, or its protocol version are invalid. */
export function parseFrame(frame: Uint8Array): { prefix: Prefix; header: DecodedHeader; payload: Uint8Array } {
  const prefix = decodePrefix(frame);
  if (frame.length !== PREFIX_SIZE + prefix.length) throw new Error('Message length does not match its prefix.');
  const headerEnd = PREFIX_SIZE + prefix.headerLength;
  const header = Header.toObject(Header.decode(frame.subarray(PREFIX_SIZE, headerEnd)), { defaults: true, longs: String }) as DecodedHeader;
  if (header.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(`Unsupported message protocol version ${header.protocolVersion}.`);
  return { prefix, header, payload: frame.subarray(headerEnd) };
}
