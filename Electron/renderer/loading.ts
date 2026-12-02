import { IPCManager } from './ipc_manager';
import { createMessageHandler } from './message_handler';
import { BuildInfo, Command, LogEntry, LogEntryKind, MessageCategory, MessageType, PayloadType, ProcessKind } from './message_schema';
import { buildFrame, processName } from './message';
import { createFrameBuilder } from '../shared/frame_builder';
import { LOADING_WINDOW_ID } from '../shared/window_ids';
import type { IncomingMessage } from '../shared/types';

const bridge = window.frayBridge;
if (!bridge) throw new Error('Loading window connection is unavailable: renderer bridge is missing.');
const buildName = document.getElementById('build-name');
const buildVersion = document.getElementById('build-version');
const startupLogs = document.querySelector<HTMLElement>('.startup-logs');
if (!buildName || !buildVersion || !startupLogs) throw new Error('Loading window content elements are missing.');
const loadingBridge = bridge;
const nameElement = buildName;
const versionElement = buildVersion;
const logElement = startupLogs;
const frames = createFrameBuilder(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 1, buildFrame, processName, LOADING_WINDOW_ID);
let showIntentSent = false;

let ipc: IPCManager;
const messages = createMessageHandler((frame) => ipc.send(frame), (status) => console.error(status),
  undefined, bridge.windowId, false);

/** Applies Engine build information to the loading window and delegates other messages to the shared handler.
 * @param incoming Decoded message delivered by the Renderer router.
 * @sideEffects Updates loading-window text or logs a malformed command.
 */
function onMessage(incoming: IncomingMessage<Uint8Array>): void {
  const { prefix, header, payload } = incoming;
  if (prefix.category === MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.operationId === Command.COMMAND_LOG_ENTRY) {
    try {
      if (prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE || prefix.senderId !== 0 ||
          header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF || header.messageType !== MessageType.MESSAGE_TYPE_LOG_ENTRY ||
          !((prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.destinationId === LOADING_WINDOW_ID) ||
            (prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST &&
             header.recipients.some((recipient) => recipient.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
               recipient.id === LOADING_WINDOW_ID))))
        throw new Error('Unexpected log format or sender.');
      const entry = LogEntry.decode(payload);
      if (entry.kind === LogEntryKind.LOG_ENTRY_KIND_LINE || entry.kind === LogEntryKind.LOG_ENTRY_KIND_SESSION) {
        logElement.textContent = `[${processName(entry.process)}] [${entry.level}] ${entry.text.replace(/[\r\n]+/g, ' ')}`;
      }
      messages.onMessage(incoming);
    } catch (error) {
      console.error(`Invalid startup log: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
  if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND || prefix.operationId !== Command.COMMAND_LOADING_BUILD_INFO) {
    messages.onMessage(incoming);
    return;
  }
  try {
    if (loadingBridge.windowId !== LOADING_WINDOW_ID || prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE ||
        prefix.senderId !== 0 || prefix.destinationKind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ||
        prefix.destinationId !== LOADING_WINDOW_ID || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
        header.messageType !== MessageType.MESSAGE_TYPE_BUILD_INFO)
      throw new Error('Unexpected build information format or sender.');
    const info = BuildInfo.decode(payload);
    if (!info.name.trim() || !info.version.trim()) throw new Error('Build name or version is empty.');
    nameElement.textContent = info.name;
    versionElement.textContent = `version ${info.version}`;
    if (!showIntentSent) {
      ipc.send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LOADING_READY_TO_SHOW }));
      showIntentSent = true;
    }
  } catch (error) {
    console.error(`Invalid loading build information: ${error instanceof Error ? error.message : String(error)}`);
  }
}

ipc = new IPCManager(bridge, onMessage, messages.onReady, messages.onPeerReady);
