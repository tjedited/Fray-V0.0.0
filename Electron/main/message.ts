/**
 * Encodes and decodes Main's Fray frames and loads protocol types from the shared protobuf schema.
 * Main needs the same frame and protobuf contract as the Engine while routers inspect only routing fields.
 * This module validates and encodes a fixed prefix, protobuf header, and opaque payload, like packing
 * an addressed parcel with a label and contents. See {@link buildFrame} and {@link parseFrame}.
 * @module
 */
import * as path from 'node:path';
import * as protobuf from 'protobufjs';
import type { DecodedHeader, HeaderFields, Prefix, PrefixFields } from '../shared/types';
import type { TrackingIds } from '../shared/receipt';
import { formatProcessInstance } from '../shared/process_instance';

// A frame is three separate sections:
//   [routing prefix: fixed binary] [Header: protobuf] [payload: opaque bytes]
// Routers read only the prefix. The header is parsed once by the receiving process.
/** Version byte expected at the start of every Fray routing prefix. */
export const PREFIX_VERSION = 0;
/** Protocol version expected in the protobuf header. */
export const PROTOCOL_VERSION = 0;
/** Number of bytes in the fixed-size routing prefix. */
export const PREFIX_SIZE = 40;
// Largest allowed prefix length field (header + payload), checked before any buffer is allocated. Matches the Engine.
/** Maximum combined header and payload size accepted for one frame. */
export const MAX_FRAME_LENGTH = 16 * 1024 * 1024;

// Both main/ and its build output sit one level below Electron/, so the schema is found the same way.
/** Loaded protobuf schema shared with the Engine for Fray message encoding. */
const root = protobuf.loadSync(path.join(__dirname, '..', '..', 'Schemas', 'fray.proto'));
/** Protobuf definition used to encode and decode frame headers. */
const Header = root.lookupType('fray.Header');
/** Protobuf definition for peer health and queue reports. */
export const HealthReport = root.lookupType('fray.HealthReport');
/** Protobuf definition for structured log entries. */
export const LogEntry = root.lookupType('fray.LogEntry');
/** Protobuf definition for receipts that confirm a stamped message arrived. */
export const Receipt = root.lookupType('fray.Receipt');
/** Protobuf definition identifying a window for an Engine window command. */
export const WindowTarget = root.lookupType('fray.WindowTarget');
/** Protobuf definition for live native window settings. */
export const WindowSettings = root.lookupType('fray.WindowSettings');
/** Protobuf definition for independently persisted native window dimensions. */
export const WindowSizes = root.lookupType('fray.WindowSizes');
/** Protobuf definition for Main's startup failure announcement. */
export const StartupFailure = root.lookupType('fray.StartupFailure');
/** Protobuf definition for interactive prompt requests. */
export const PromptRequest = root.lookupType('fray.PromptRequest');
/** Protobuf definition for interactive prompt responses. */
export const PromptResponse = root.lookupType('fray.PromptResponse');

// Enum name -> number objects, generated from the same schema as the engine.
/** Process-kind enum values used to identify frame endpoints. */
export const ProcessKind = root.lookupEnum('fray.ProcessKind').values;
/** Payload encoding enum values carried in message headers. */
export const PayloadType = root.lookupEnum('fray.PayloadType').values;
/** Message-content enum values carried in message headers. */
export const MessageType = root.lookupEnum('fray.MessageType').values;
/** Command identifiers used by the frame routing protocol. */
export const Command = root.lookupEnum('fray.Command').values;
/** Category discriminator for command and protocol-message identifiers. */
export const MessageCategory = root.lookupEnum('fray.MessageCategory').values;
/** Identifiers for protocol notifications such as readiness. */
export const MessageNotice = root.lookupEnum('fray.MessageNotice').values;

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

/** Command category and the commands the Engine never logs or shows as entries, as the receipt and redirect rules need them. */
export const TRACKING: TrackingIds = {
    commandCategory: MessageCategory.MESSAGE_CATEGORY_COMMAND,
    untracked: [Command.COMMAND_LOG_ENTRY, Command.COMMAND_LOG_PAGE_REQUEST, Command.COMMAND_LOG_PAGE, Command.COMMAND_CONSOLE_ADD,
        Command.COMMAND_CONSOLE_UPDATE, Command.COMMAND_NOTIFY],
    engineKind: ProcessKind.PROCESS_KIND_ENGINE,
    broadcastKind: ProcessKind.PROCESS_KIND_BROADCAST,
};

/** Human-readable names for known process kinds. */
const PROCESS_NAMES: Record<number, string> = {
    [ProcessKind.PROCESS_KIND_ENGINE]: 'Engine',
    [ProcessKind.PROCESS_KIND_ENGINE_PLUGIN]: 'Engine Plugin',
    [ProcessKind.PROCESS_KIND_ELECTRON_MAIN]: 'Electron Main',
    [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER]: 'Electron Renderer',
    [ProcessKind.PROCESS_KIND_UI_PLUGIN]: 'UI Plugin',
    [ProcessKind.PROCESS_KIND_BROADCAST]: 'Everyone',
    [ProcessKind.PROCESS_KIND_MULTICAST]: 'Multiple recipients',
};

/** Return the display name for a process kind, or `Unknown` if it is unmapped.
 * @param kind Numeric ProcessKind value to describe.
 * @returns The human-readable process name.
 */
export function processName(kind: number): string {
    return PROCESS_NAMES[kind] || 'Unknown';
}

/** Names a process instance in readiness diagnostics.
 * @param kind Process kind.
 * @param id Process instance ID.
 * @returns The diagnostic label for that instance.
 */
export function processInstanceName(kind: number, id: number): string {
    const role = kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ? 'renderer'
        : kind === ProcessKind.PROCESS_KIND_ENGINE_PLUGIN || kind === ProcessKind.PROCESS_KIND_UI_PLUGIN
            ? 'plugin' : 'singleton';
    return formatProcessInstance(processName(kind), id, role);
}

/** Encode the fixed routing prefix with all integer fields in big-endian order.
 * Routers need stable routing metadata without parsing the payload.
 * This writes the fixed field layout and validates the UID and category, like filling out a parcel label.
 * See {@link decodePrefix} for the reverse operation.
 * @param p Prefix fields plus the encoded total and header lengths.
 * @returns A buffer containing exactly one encoded routing prefix.
 * @throws If the UID or category is invalid, or a numeric field cannot be written.
 */
export function encodePrefix(p: PrefixFields & { length: number; headerLength: number }): Buffer {
    const buf = Buffer.alloc(PREFIX_SIZE);
    buf.writeUInt8(PREFIX_VERSION, 0);
    buf.writeUInt8(p.destinationKind, 1);
    buf.writeUInt32BE(p.destinationId || 0, 2);
    buf.writeUInt8(p.senderKind, 6);
    buf.writeUInt32BE(p.senderId || 0, 7);
    buf.writeUInt32BE(p.operationId || 0, 11);
    buf.writeUInt32BE(p.length, 15);
    buf.writeUInt32BE(p.headerLength, 19);
    if (p.uid !== undefined) {
        if (!/^[0-9a-f]{32}$/i.test(p.uid)) throw new Error('Message UID must contain 32 hexadecimal characters.');
        buf.set(Buffer.from(p.uid, 'hex'), 23);
    }
    const category = p.category ?? MessageCategory.MESSAGE_CATEGORY_COMMAND;
    if (category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
        throw new Error(`Invalid message category ${category}.`);
    buf.writeUInt8(category, 39);
    return buf;
}

/**
 * Decode and validate the routing prefix at the start of a buffer.
 * Before allocating or routing a frame, callers need to reject unsupported versions and unsafe lengths.
 * It reads the big-endian fields and checks category and bounds, like inspecting the parcel label first.
 * See {@link encodePrefix} for the corresponding layout.
 * @param buf Buffer whose first bytes contain a routing prefix.
 * @returns The decoded prefix fields.
 * @throws If the buffer is too short, the version is unsupported, or the lengths are inconsistent.
 */
export function decodePrefix(buf: Buffer): Prefix {
    if (buf.length < PREFIX_SIZE) throw new Error('Message is shorter than the routing prefix.');
    const version = buf.readUInt8(0);
    if (version !== PREFIX_VERSION) throw new Error(`Unsupported message prefix version ${version}.`);

    const prefix: Prefix = {
        version,
        destinationKind: buf.readUInt8(1),
        destinationId: buf.readUInt32BE(2),
        senderKind: buf.readUInt8(6),
        senderId: buf.readUInt32BE(7),
        operationId: buf.readUInt32BE(11),
        length: buf.readUInt32BE(15),
        headerLength: buf.readUInt32BE(19),
        uid: buf.subarray(23, 39).toString('hex'),
        category: buf.readUInt8(39),
    };
    if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.category !== MessageCategory.MESSAGE_CATEGORY_MESSAGE)
        throw new Error(`Invalid message category ${prefix.category}.`);
    if (prefix.headerLength > prefix.length) throw new Error('Message header is longer than the message.');
    if (prefix.length > MAX_FRAME_LENGTH)
        throw new Error(`Message length ${prefix.length} exceeds the maximum of ${MAX_FRAME_LENGTH} bytes.`);
    return prefix;
}

/** Encode a protobuf header and opaque payload into a complete frame.
 * Callers need an interoperable frame with validated metadata and a bounded body.
 * The function verifies the header, encodes it, checks the combined size, and concatenates the parts,
 * like packing a parcel after checking its label. See {@link parseFrame} for decoding.
 * @param prefix Routing and sender fields for the frame.
 * @param header Header fields to validate and encode.
 * @param payload Opaque body bytes appended after the header; defaults to empty.
 * @returns The complete prefix, header, and payload buffer.
 * @throws If the UID or header is invalid or the encoded body exceeds the frame limit.
 */
export function buildFrame(prefix: PrefixFields, header: HeaderFields, payload: Uint8Array = Buffer.alloc(0)): Buffer {
    if (header.protocolVersion !== undefined && header.protocolVersion !== PROTOCOL_VERSION)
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
        payloadBuf,
    ]);
}

/** Validate and decode a complete frame; the returned payload is a view, not a copy.
 * The receiving process needs verified lengths and protocol metadata before reading a payload.
 * It checks the prefix, decodes the protobuf header, and returns a slice of the original buffer,
 * like opening a parcel while retaining the original wrapping. See {@link buildFrame} for encoding.
 * @param frame Complete frame buffer to parse.
 * @returns The decoded routing prefix, header, and payload view.
 * @throws If frame lengths, the encoded header, or its protocol version are invalid.
 */
export function parseFrame(frame: Buffer): { prefix: Prefix; header: DecodedHeader; payload: Buffer } {
    const prefix = decodePrefix(frame);
    if (frame.length !== PREFIX_SIZE + prefix.length) throw new Error('Message length does not match its prefix.');

    const headerEnd = PREFIX_SIZE + prefix.headerLength;
    const header = Header.toObject(Header.decode(frame.subarray(PREFIX_SIZE, headerEnd)), { defaults: true, longs: String }) as DecodedHeader;
    if (header.protocolVersion !== PROTOCOL_VERSION)
        throw new Error(`Unsupported message protocol version ${header.protocolVersion}.`);
    return { prefix, header, payload: frame.subarray(headerEnd) };
}
