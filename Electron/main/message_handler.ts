/**
 * Handles protocol messages addressed to Main and connects native project pickers to the renderer.
 * Main must validate renderer and Engine input without waiting for another process to execute a request.
 * The handlers track prompts locally, dispatch protocol actions, and run native pickers asynchronously,
 * like a reception desk recording requests and handling responses when they arrive.
 * See {@link createPromptClient} and {@link createMessageHandler}.
 * @module
 */
import { dialog, type BrowserWindow, type IpcMainEvent } from 'electron';
import * as path from 'node:path';
import { lstat, stat } from 'node:fs/promises';
import * as log from './log_functions';
import * as message from './message';
import type { FrameOptions } from '../shared/frame_builder';
import type { IncomingMessage, ProjectSelection, PromptResult } from '../shared/types';
import { MAIN_WINDOW_ID } from '../shared/window_ids';
import { parseWindowSettingsSet, parseWindowSizeVersions, type WindowSettingsSet, type WindowSizeVersions } from '../shared/window_settings';

/** Process identity attached to Electron Main's outgoing frames. */
const SELF = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;

/**
 * Describes a Renderer prompt validated and encoded by Main before dispatch.
 * Keeping allowed choices beside the request lets a later response be checked against the original.
 * The title, buttons, and dismissal policy form a local checklist, like a form with permitted answers.
 * See {@link createPromptClient} for request and response tracking.
 */
export interface PromptRequest {
  /** Short title shown above the prompt choices. */
  title: string;
  /** Optional explanatory text displayed with the title. */
  description?: string;
  /** Allowed user choices; each value is checked against the response. */
  /** Button labels shown to the user and values accepted from the Renderer. */
  buttons: { label: string; value: string }[];
  /** Whether the renderer may return a dismissed result instead of a choice. */
  dismissible?: boolean;
}

/** Create Main-process tracking for prompt requests and validated Renderer responses.
 * A prompt must not block a process while a user considers it.
 * The client stores each request by message ID, validates later replies, and exposes completed results
 * for polling, like a numbered ticket desk. Failed sends remove pending state.
 * See {@link createMessageHandler} for the surrounding protocol handlers.
 * @param frames Builder that assigns routing/header metadata to outgoing frames.
 * @param send Callback that submits a prompt frame to the Renderer; it may throw if IPC is unavailable.
 * @returns Request, response, and cancellation operations backed by Main-local pending state.
 */
export function createPromptClient(
  frames: { build(options: FrameOptions): Buffer },
  send: (frame: Buffer) => void,
): {
  request: (prompt: PromptRequest) => string;
  takeResult: (requestId: string) => PromptResult | undefined;
  onMessage: (incoming: IncomingMessage<Buffer>) => boolean;
  cancel: (reason?: string) => void;
} {
  /** Main-local prompt state keyed by the message ID used as the request ID. */
  const pending = new Map<string, { prompt: PromptRequest; result?: PromptResult }>();
  return {
    /** Validate and send a prompt to Renderer, retaining pending state until its result is taken.
     * @param prompt Title, allowed button choices, and optional dismissal behavior.
     * @returns The generated request ID used to retrieve its eventual result.
     * @throws If the prompt is invalid or the send callback fails.
     */
    request(prompt) {
      if (!prompt.title.trim() || !prompt.buttons.length || prompt.buttons.some((button) => !button.label.trim()))
        throw new Error('Prompt requires a title and labeled buttons.');
      const payload = message.PromptRequest.encode(message.PromptRequest.fromObject(prompt)).finish();
      const frame = frames.build({
        destination: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
        destinationId: MAIN_WINDOW_ID,
        operation: message.Command.COMMAND_PROMPT_REQUEST,
        payload, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: message.MessageType.MESSAGE_TYPE_PROMPT_REQUEST,
      });
      const id = message.parseFrame(frame).header.messageId;
      pending.set(id, { prompt });
      try {
        send(frame);
      } catch (error) {
        pending.delete(id);
        throw error;
      }
      return id;
    },
    /** Remove and return a completed result for a request.
     * @param requestId Message ID returned by request.
     * @returns The result once available, or undefined while pending/unknown.
     */
    takeResult(requestId) {
      const request = pending.get(requestId);
      if (!request?.result) return undefined;
      pending.delete(requestId);
      return request.result;
    },
    /** Validate and record a Renderer prompt response if the command matches.
     * @param prefix Routing fields identifying the response command and sender.
     * @param header Decoded metadata checked for the expected protobuf type.
     * @param payload Encoded PromptResponse bytes.
     * @returns True when handled; false for unrelated command IDs.
     * @throws If sender, payload format, request ID, or selected value is invalid.
     */
    onMessage({ prefix, header, payload }) {
      if (!message.isCommand(prefix, message.Command.COMMAND_PROMPT_RESPONSE)) return false;
      if (prefix.senderKind !== message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ||
          prefix.senderId !== MAIN_WINDOW_ID || header.payloadType !== message.PayloadType.PAYLOAD_TYPE_PROTOBUF ||
          header.messageType !== message.MessageType.MESSAGE_TYPE_PROMPT_RESPONSE)
        throw new Error('Invalid prompt response format or sender.');
      const response = message.PromptResponse.toObject(message.PromptResponse.decode(payload), { defaults: true, longs: String });
      const id = String(response.requestId);
      const request = pending.get(id);
      if (!request || request.result) throw new Error('Unknown prompt response.');
      if (!response.error && (response.dismissed
        ? request.prompt.dismissible === false
        : !request.prompt.buttons.some((button) => button.value === response.value)))
        throw new Error('Prompt response is not an allowed choice.');
      request.result = response.error ? { value: null, error: response.error } :
        { value: response.dismissed ? null : response.value };
      return true;
    },
    /** Mark every unfinished request as failed so callers can observe cancellation.
     * @param reason Error text stored in each pending result.
     * @returns Nothing; completed results are left unchanged.
     */
    cancel(reason = 'Application is shutting down.') {
      for (const request of pending.values())
        if (!request.result) request.result = { value: null, error: reason };
    },
  };
}

/** Bind Main's protocol, prompt, and project-picker handlers to its IPC dependencies.
 * The application needs testable handlers that use its current window, frame builder, and lifecycle state.
 * This factory binds those dependencies to validation, asynchronous picker, prompt, and readiness
 * operations, like assembling a reception desk from supplied services.
 * See {@link createPromptClient} for local prompt tracking.
 * @param frames Builder for Main-originated protocol frames.
 * @param send Callback that routes ordinary frames through Main's IPC manager.
 * @param sendPrompt Callback for prompt frames, defaulting to the ordinary sender.
 * @param getWindow Returns the current BrowserWindow, if one is active.
 * @param isShuttingDown Reports whether coordinated shutdown has started.
 * @param onEngineQuit Starts Main's local teardown after an Engine command.
 * @param onCloseLoading Closes the loading window after an Engine command.
 * @param onShowMain Reveals the application window after an Engine command.
 * @param onWindowCommand Applies an Engine window operation and its startup style registry.
 * @param onWindowSettings Applies validated Renderer window settings.
 * @returns Handlers for readiness, incoming messages, prompts, and project path selection.
 */
export function createMessageHandler(
  frames: { build(options: FrameOptions): Buffer },
  send: (frame: Buffer) => void,
  sendPrompt: (frame: Buffer) => void = send,
  getWindow: () => BrowserWindow | null = () => null,
  isShuttingDown: () => boolean = () => false,
  onEngineQuit: () => void = () => { log.electronError('Cannot shut down: no Engine quit handler is installed.'); },
  onCloseLoading: () => void = () => { log.electronError('Cannot close loading window: no handler is installed.'); },
  onShowMain: () => void = () => { log.electronError('Cannot show main window: no handler is installed.'); },
  onWindowCommand: (operation: number, windowId: number, styleRegistry: string, windowSizes: string) => void = () => {
    log.electronError('Cannot control window: no handler is installed.');
  },
  onWindowSettings: (settings: WindowSettingsSet, versions: WindowSizeVersions) => void = () => {
    log.electronError('Cannot apply window settings: no handler is installed.');
  },
): {
  announceReady: () => void;
  onPeerReady: (kind: number, id: number) => void;
  onMessage: (incoming: IncomingMessage<Buffer>) => void;
  requestPrompt: (prompt: PromptRequest) => string;
  takePromptResult: (requestId: string) => PromptResult | undefined;
  cancelPrompts: (reason?: string) => void;
  onChooseNewProjectPath: (event: IpcMainEvent, previousPath: unknown, defaultFolder: unknown) => void;
  onChooseOpenProjectPath: (event: IpcMainEvent, kind: unknown) => void;
  onChooseApplicationPreferencePath: (event: IpcMainEvent, kind: unknown) => void;
} {
  /** Prompt request/response tracker shared by the returned message handlers. */
  const prompts = createPromptClient(frames, sendPrompt);
  return {
    /** Start a Renderer prompt and return its request ID without waiting for a response.
     * @param prompt Prompt title, choices, and optional dismissal policy.
     * @returns Request ID for later result lookup.
     */
    requestPrompt(prompt) {
      return prompts.request(prompt);
    },
    /** Retrieve and clear a completed prompt result by request ID. */
    takePromptResult: prompts.takeResult,
    /** Cancel unfinished prompt requests, optionally storing a supplied error reason. */
    cancelPrompts: prompts.cancel,
    /** Validate a Renderer request and open Main's asynchronous save dialog.
     * @param event IPC sender identity used to reject requests from other windows.
     * @param previousPath Optional current project path used to choose the dialog directory.
     * @param defaultFolder Configured folder used when there is no previous path.
     * @returns Nothing; sends the selection or error to Renderer after the dialog resolves.
     */
    onChooseNewProjectPath(event, previousPath, defaultFolder) {
      const win = getWindow();
      if (!win || win.isDestroyed() || event.sender !== win.webContents || isShuttingDown())
        return log.electronError('Cannot choose a project path from this renderer.');
      /** Show the save dialog and normalize a selected .fry archive path.
       * @returns Selected project path without a trailing .fry extension, or null on cancel.
       * @throws If the supplied previous path is invalid or the dialog rejects.
       */
      const choose = async (): Promise<string | null> => {
        if (previousPath !== undefined &&
            (typeof previousPath !== 'string' || !path.isAbsolute(previousPath) || previousPath.includes('\0')))
          throw new Error('Cannot choose a project path: invalid previous path.');
        if (defaultFolder !== undefined && defaultFolder !== '' &&
            (typeof defaultFolder !== 'string' || !path.isAbsolute(defaultFolder) || defaultFolder.includes('\0')))
          throw new Error('Cannot choose a project path: invalid default folder.');
        if (previousPath === undefined && typeof defaultFolder === 'string' && defaultFolder &&
            !(await stat(defaultFolder)).isDirectory())
          throw new Error('The default project folder is unavailable.');
        const folder = typeof defaultFolder === 'string' && defaultFolder ? defaultFolder : undefined;
        const result = await dialog.showSaveDialog(win, {
          title: 'New Project',
          buttonLabel: 'Create Project',
          defaultPath: previousPath === undefined ? folder : path.dirname(previousPath),
        });
        if (result.canceled || !result.filePath) return null;
        return result.filePath.endsWith('.fry') ? result.filePath.slice(0, -4) : result.filePath;
      };
      /** Deliver the selected path only while the originating window is still usable. */
      void choose().then((selection) => {
        if (!win.isDestroyed() && !isShuttingDown()) win.webContents.send('fray:new-project-path', { selection });
      }).catch((error: Error) => {
        log.electronError('Cannot choose a project path: %s', error.message);
        if (!win.isDestroyed() && !isShuttingDown()) win.webContents.send('fray:new-project-path', { selection: null, error: error.message });
      });
    },
    /** Opens the selected preferences picker and sends its result independently. @param event IPC sender. @param kind Folder or database picker. */
    onChooseApplicationPreferencePath(event, kind) {
      const win = getWindow();
      if (!win || win.isDestroyed() || event.sender !== win.webContents || isShuttingDown())
        return log.electronError('Cannot choose a preference path from this renderer.');
      if (kind !== 'folder' && kind !== 'database')
        return log.electronError('Cannot choose a preference path: invalid picker type.');
      /** Selects and validates the requested path. @returns Selected path or null on cancel. */
      const choose = async (): Promise<string | null> => {
        const result = await dialog.showOpenDialog(win, {
          title: kind === 'folder' ? 'Choose Default Project Folder' : 'Choose Application Preferences Database',
          properties: [kind === 'folder' ? 'openDirectory' : 'openFile'],
          ...(kind === 'database' ? { filters: [{ name: 'SQLite databases', extensions: ['sqlite', 'db'] }] } : {}),
        });
        if (result.canceled) return null;
        const selected = result.filePaths[0];
        if (!selected || !path.isAbsolute(selected) || selected.includes('\0'))
          throw new Error('The selected path is invalid.');
        const status = await lstat(selected);
        if (kind === 'folder' ? !status.isDirectory() : !status.isFile())
          throw new Error(kind === 'folder' ? 'Select an existing folder.' : 'Select an existing database file.');
        return selected;
      };
      void choose().then((selection) => {
        if (!win.isDestroyed() && !isShuttingDown())
          win.webContents.send('fray:application-preference-path', kind, { selection });
      }).catch((error: Error) => {
        log.electronError('Cannot choose a preference path: %s', error.message);
        if (!win.isDestroyed() && !isShuttingDown())
          win.webContents.send('fray:application-preference-path', kind, { selection: null, error: error.message });
      });
    },
    /** Validate a Renderer request and open Main's asynchronous project picker.
     * @param event IPC sender identity used to reject requests from other windows.
     * @param kind Requested archive, folder, or supported combined picker.
     * @returns Nothing; sends the selection or error to Renderer after filesystem checks.
     */
    onChooseOpenProjectPath(event, kind) {
      const win = getWindow();
      if (!win || win.isDestroyed() || event.sender !== win.webContents || isShuttingDown())
        return log.electronError('Cannot choose a project from this renderer.');
      /** Open the requested picker and verify the selected path's filesystem type.
       * @returns A validated project descriptor, or null when the user cancels.
       * @throws If the picker type or selected path is invalid.
       */
      const choose = async (): Promise<ProjectSelection | null> => {
        if (kind !== 'archive' && kind !== 'folder' && !(kind === 'both' && process.platform === 'darwin'))
          throw new Error('Cannot choose a project: invalid picker type.');
        const properties: ('openFile' | 'openDirectory')[] = kind === 'both'
          ? ['openFile', 'openDirectory'] : [kind === 'archive' ? 'openFile' : 'openDirectory'];
        const result = await dialog.showOpenDialog(win, {
          title: 'Open Project',
          properties,
          ...(kind === 'folder' ? {} : { filters: [{ name: 'Fray projects', extensions: ['fry'] }] }),
        });
        if (result.canceled) return null;
        const selected = result.filePaths[0];
        if (!selected || !path.isAbsolute(selected) || selected.includes('\0'))
          throw new Error('The selected project path is invalid.');
        const status = await lstat(selected);
        if (status.isDirectory() && kind !== 'archive')
          return { path: selected, kind: 'folder' };
        if (status.isFile() && kind !== 'folder' && path.extname(selected) === '.fry')
          return { path: selected.slice(0, -4), kind: 'archive' };
        throw new Error('Select a working folder or a .fry project archive.');
      };
      /** Deliver the selected project only while the originating window is still usable. */
      void choose().then((selection) => {
        if (!win.isDestroyed() && !isShuttingDown()) win.webContents.send('fray:open-project-path', { selection });
      }).catch((error: Error) => {
        log.electronError('Cannot choose a project: %s', error.message);
        if (!win.isDestroyed() && !isShuttingDown()) win.webContents.send('fray:open-project-path', { selection: null, error: error.message });
      });
    },
    /** Broadcast Main's readiness and request readiness reports from peers.
     * @returns Nothing; both frames are submitted without waiting for replies.
     */
    announceReady() {
      send(frames.build({ operation: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        destination: message.ProcessKind.PROCESS_KIND_BROADCAST }));
      send(frames.build({ operation: message.Command.COMMAND_REQUEST_READY, destination: message.ProcessKind.PROCESS_KIND_BROADCAST }));
    },
    /** Reply READY to a newly-ready peer to complete the readiness exchange.
     * Logs which peer connected to Main; each process logs the links it receives, worded from its own side.
     * @param kind ProcessKind reported by the router worker.
     * @param id Ready process instance ID.
     */
    onPeerReady(kind, id) {
      log.electronInfo('%s is connected to Electron Main.', message.processInstanceName(kind, id));
      send(frames.build({ operation: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE, destination: kind, destinationId: id }));
    },
    /** Handle prompt replies, emit frame diagnostics, and answer readiness requests.
     * @param prefix Routing fields for the incoming frame.
     * @param header Decoded protobuf header.
     * @param payload Opaque frame payload bytes.
     * @returns Nothing; protocol replies are submitted asynchronously through send.
     */
    onMessage({ prefix, header, payload }) {
      if ([message.Command.COMMAND_WINDOW_LAUNCH, message.Command.COMMAND_WINDOW_SHOW,
           message.Command.COMMAND_WINDOW_HIDE, message.Command.COMMAND_WINDOW_CLOSE]
          .some((operation) => message.isCommand(prefix, operation))) {
        try {
          if (prefix.senderKind !== message.ProcessKind.PROCESS_KIND_ENGINE || prefix.senderId !== 0 ||
              prefix.destinationKind !== SELF || prefix.destinationId !== 0 ||
              header.payloadType !== message.PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== message.MessageType.MESSAGE_TYPE_WINDOW_TARGET ||
              header.targetProject !== undefined)
            throw new Error('Invalid Engine command or payload type.');
          const target = message.WindowTarget.toObject(message.WindowTarget.decode(payload), { defaults: true });
          if (target.windowId !== 0 && target.windowId !== MAIN_WINDOW_ID)
            throw new Error('Unknown window ID.');
          onWindowCommand(prefix.operationId, target.windowId, target.styleRegistry, target.windowSizes);
        } catch (error) {
          log.electronError('Cannot handle window command: %s', error instanceof Error ? error.message : String(error));
        }
        return;
      }
      if (message.isCommand(prefix, message.Command.COMMAND_WINDOW_SETTINGS)) {
        try {
          if (prefix.senderKind !== message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ||
              prefix.senderId !== MAIN_WINDOW_ID || prefix.destinationKind !== SELF || prefix.destinationId !== 0 ||
              header.payloadType !== message.PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS || header.targetProject !== undefined)
            throw new Error('Invalid window settings sender or payload.');
          const decoded = message.WindowSettings.toObject(message.WindowSettings.decode(payload), { defaults: true });
          const configuration: unknown = JSON.parse(decoded.settings);
          if (!configuration || typeof configuration !== 'object' || !('windows' in configuration) || !('sizeVersions' in configuration))
            throw new Error('Invalid window configuration.');
          onWindowSettings(parseWindowSettingsSet(configuration.windows), parseWindowSizeVersions(configuration.sizeVersions));
        } catch (error) {
          log.electronError('Cannot apply window settings: %s', error instanceof Error ? error.message : String(error));
        }
        return;
      }
      if (message.isCommand(prefix, message.Command.COMMAND_QUIT) ||
          message.isCommand(prefix, message.Command.COMMAND_CLOSE_LOADING_WINDOW) ||
          message.isCommand(prefix, message.Command.COMMAND_SHOW_MAIN_WINDOW)) {
        if (prefix.senderKind !== message.ProcessKind.PROCESS_KIND_ENGINE || prefix.senderId !== 0 ||
            prefix.destinationKind !== SELF || prefix.destinationId !== 0 ||
            header.payloadType !== message.PayloadType.PAYLOAD_TYPE_NONE ||
            header.messageType !== message.MessageType.MESSAGE_TYPE_NONE ||
            header.targetProject !== undefined || payload.length !== 0) {
          log.electronError('Cannot handle window command: invalid Engine command.');
          return;
        }
        if (prefix.operationId === message.Command.COMMAND_QUIT) onEngineQuit();
        else if (prefix.operationId === message.Command.COMMAND_CLOSE_LOADING_WINDOW) onCloseLoading();
        else onShowMain();
        return;
      }
      if (prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND) {
        try {
          if (prompts.onMessage({ prefix, header, payload })) return;
        } catch (error) {
          log.electronError('Cannot handle prompt response: %s', (error as Error).message);
          return;
        }
      }
      if (prefix.category === message.MessageCategory.MESSAGE_CATEGORY_MESSAGE) {
        if (!message.isNotice(prefix, message.MessageNotice.MSG_READY))
          log.electronWarn('Cannot handle protocol message: unknown id=%d.', prefix.operationId);
        return;
      }
      const sender = prefix.senderKind;
      if (prefix.operationId === message.Command.COMMAND_REQUEST_READY && sender !== SELF &&
          sender !== message.ProcessKind.PROCESS_KIND_BROADCAST)
        send(frames.build({ operation: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
          destination: sender, destinationId: prefix.senderId }));
    },
  };
}
