/**
 * Electron Main's application entry point.
 * The desktop shell must keep native window lifecycle separate from the Engine's application authority.
 * Main owns windows and menus, starts IPC workers, validates renderer requests, and reacts to Engine
 * lifecycle commands, like a front desk coordinating a workshop without directing its internal work.
 * See {@link connectToEngine} for IPC startup and {@link beginShutdown} for local teardown.
 * @module
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell } from 'electron';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { release } from 'node:os';
import * as log from './log_functions';
import { IPCManager } from './ipc_manager';
import { ThreadManager } from './thread_manager';
import * as message from './message';
import { createMessageHandler } from './message_handler';
import { createFrameBuilder } from '../shared/frame_builder';
import type { DragDropListMenuAction, Prefix, RendererState, WindowSizeReport } from '../shared/types';
import { LOADING_WINDOW_ID, MAIN_WINDOW_ID } from '../shared/window_ids';
import { MESSAGE_FLAG_NO_LOG, MESSAGE_FLAG_NO_CONSOLE } from '../shared/receipt';
import { defaultWindowSettingsSet, defaultWindowSizes, parseSavedWindowSizes, windowSettingsFromRegistry,
  type WindowSettingsSet, type WindowSizeVersions, type WindowVariant } from '../shared/window_settings';
import { applyNativeWindowSettings, supportsWindowMaterial, windowCreationOptions } from './window_settings';

/** Process identifiers used by Electron Main's routing and validation. */
const { ProcessKind } = message;
/** Process kind assigned to frames originated by this Main process. */
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
/** Startup announcements do not create Console or log entries. */
const SILENT_FLAGS = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;

/** Fray's application icon, shared by its windows and macOS Dock. */
const applicationIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets',
  process.platform === 'darwin' ? 'fray-icon-macos.png' : 'fray-icon.png'));
app.setName('Fray');
process.title = 'Fray';

/** Startup diagnostic emitted before the Engine IPC connection is established. */
log.electronInfo("Starting Electron.");
if (applicationIcon.isEmpty()) log.electronError('Cannot load the Fray application icon.');

// The engine spawns Electron and passes the port it is listening on.
/** Engine TCP port supplied by the Engine process at launch. */
const enginePort = Number(process.env.FRAY_ENGINE_PORT);
/** Main-process registry for the router and network worker threads. */
const threads = new ThreadManager();
/** IPC coordinator once created; absent before startup or after initialization failure. */
let ipc: IPCManager | null = null;
/** Whether coordinated application shutdown has started. */
let shuttingDown = false;
/** Whether renderer and IPC shutdown both finished and app.quit may proceed. */
let shutdownComplete = false;
/** Main-process frame builder with its own local message ID sequence. */
const frames = createFrameBuilder(SELF, 1, message.buildFrame, message.processName);
/** Active application window, if created and not yet closed. */
let window: BrowserWindow | null = null;
/** Temporary window displayed while the application starts. */
let loadingWindow: BrowserWindow | null = null;
/** Latest locally applied settings for each native window. */
let windowSettings: Readonly<WindowSettingsSet> = defaultWindowSettingsSet;
/** Startup registry is consumed only once so later launches cannot overwrite live edits. */
let windowSettingsLoaded = false;
/** Counters and latest observations prevent older size commands from reversing a native resize. */
const windowSizeVersions: WindowSizeVersions = { main: 0, loading: 0 };
const latestWindowSizes = new Map<WindowVariant, WindowSizeReport>();
/** Loading renderer lifecycle and bounded shutdown state. */
let loadingState: RendererState | 'gone' = 'starting';
/** Worker names most recently reported by the loading renderer. */
let loadingThreads: string[] = [];
/** Whether shutdown was requested from the loading renderer. */
let loadingShutdownRequested = false;
/** Whether loading-window teardown has finished. */
let loadingShutdownFinished = false;
/** Deadline for forcing the loading window closed during shutdown. */
let loadingShutdownTimer: NodeJS.Timeout | undefined;
/** Whether the Engine has commanded the main window to be shown. */
let mainShowRequested = false;
/** Whether the main window has rendered or failed its first load. */
let mainDisplayReady = false;
/** Whether the application window has already been shown. */
let mainShown = false;
/** Latest validated lifecycle state reported by the renderer process. */
let rendererState: RendererState | 'gone' = 'starting';
/** Worker names most recently reported by the renderer for shutdown tracking. */
let rendererThreads: string[] = [];
/** Prevents duplicate renderer shutdown requests for the current page lifecycle. */
let rendererShutdownRequested = false;
/** Whether renderer workers have reported clean termination or the renderer is gone. */
let rendererShutdownFinished = false;
/** Whether the Engine requested destruction of the application window. */
let mainCloseRequested = false;
/** Whether Main's router and network workers have completed shutdown. */
let ipcShutdownFinished = false;
/** Deadline timer after which a renderer that has not stopped is forced closed. */
let rendererShutdownTimer: NodeJS.Timeout | undefined;

/** Quit Electron only after both renderer and IPC shutdown paths have completed.
 * The application must keep its local resources alive while their shutdown is in progress.
 * It checks the loading, application renderer, and IPC completion flags before quitting, like
 * closing the front desk after each local team has signed out. See {@link beginShutdown}.
 * @returns Nothing; app.quit is called only after both completion flags are set.
 */
function finishShutdown(): void {
  if (!shuttingDown || !rendererShutdownFinished || !loadingShutdownFinished || !ipcShutdownFinished || shutdownComplete) return;
  shutdownComplete = true;
  app.quit();
}

/** Mark renderer shutdown complete, clear its deadline, and re-check overall shutdown.
 * @returns Nothing; may call finishShutdown when IPC is also done.
 */
function finishRendererShutdown(): void {
  rendererShutdownFinished = true;
  clearTimeout(rendererShutdownTimer);
  rendererShutdownTimer = undefined;
  if (mainCloseRequested) {
    const win = window;
    window = null;
    rendererState = 'gone';
    ipc?.forgetNeighbor(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, MAIN_WINDOW_ID);
    if (win && !win.isDestroyed()) win.destroy();
  }
  finishShutdown();
}

/** Submit a Main-originated frame to the router; it routes or queues without waiting for delivery.
 * @param frame Complete encoded frame to route.
 * @returns Nothing; failures are logged locally.
 */
function send(frame: Buffer): void {
  if (!ipc || shuttingDown) {
    log.electronWarn('Cannot send: IPC is not available.');
    return;
  }
  try {
    ipc.send(frame);
  } catch (error) {
    log.electronWarn('Cannot send: %s', (error as Error).message);
  }
}

/** Announce an application-window startup failure to the Engine without waiting for it.
 * @param error Human-readable cause.
 * @returns Nothing.
 */
function reportStartupFailure(error: string): void {
  if (shuttingDown || mainShown) return;
  const payload = message.StartupFailure.encode(message.StartupFailure.fromObject({ error })).finish();
  send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_STARTUP_FAILED,
    payload, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_STARTUP_FAILURE, flags: SILENT_FLAGS }));
}

/** Report a failed loading window through the Engine and a native fallback.
 * @param error Human-readable cause.
 * @returns Nothing; the user may request the normal Engine-controlled quit.
 */
function reportLoadingFailure(error: string): void {
  if (shuttingDown || loadingShutdownTimer) return;
  reportStartupFailure(error);
  dialog.showMessageBox({ type: 'error', title: 'Fray startup failed', message: error,
    buttons: ['Quit'], noLink: true }).then(() => app.quit()).catch((failure: unknown) => {
    log.electronError('Cannot show startup failure: %s', failure instanceof Error ? failure.message : String(failure));
  });
}

/** Main's protocol, prompt, and project-picker handlers bound to the active IPC dependencies. */
const messages = createMessageHandler(frames, send, (frame) => {
  if (!ipc || shuttingDown) throw new Error('Cannot send prompt: IPC is not available.');
  ipc.send(frame);
}, () => window, () => shuttingDown, beginShutdown, closeLoadingWindow, requestMainWindow, handleWindowCommand,
  applyWindowSettings);

/**
 * Applies each changed settings revision to the matching window if it exists.
 * Loading may already have closed, so its settings are retained for its next creation.
 * This updates the local windows without waiting on another process; see {@link handleWindowCommand}.
 * @param settings Validated settings from the application Renderer.
 * @param versions Last native size observations known to the Renderer.
 */
function applyWindowSettings(settings: WindowSettingsSet, versions: WindowSizeVersions): void {
  const previous = windowSettings;
  const resolved = { ...settings };
  for (const variant of ['main', 'loading'] as const) {
    if (versions[variant] < windowSizeVersions[variant]) {
      const { width: _width, height: _height, ...other } = settings[variant];
      resolved[variant] = { ...other,
        ...(previous[variant].width === undefined ? {} : { width: previous[variant].width }),
        ...(previous[variant].height === undefined ? {} : { height: previous[variant].height }) };
    }
  }
  windowSettings = resolved;
  for (const [variant, win] of [['main', window], ['loading', loadingWindow]] as const) {
    if (!win || win.isDestroyed() || JSON.stringify(previous[variant]) === JSON.stringify(resolved[variant])) continue;
    applyNativeWindowSettings(win, resolved[variant], process.platform, release());
    const width = windowSettings[variant].width ?? defaultWindowSizes[variant].width;
    const height = windowSettings[variant].height ?? defaultWindowSizes[variant].height;
    const [actualWidth, actualHeight] = win.getSize();
    if (actualWidth !== width || actualHeight !== height) win.setSize(width, height);
    observeWindowSize(win, variant);
  }
  if ((['main', 'loading'] as const).some((variant) =>
    (previous[variant].width ?? defaultWindowSizes[variant].width) !==
      (windowSettings[variant].width ?? defaultWindowSizes[variant].width) ||
    (previous[variant].height ?? defaultWindowSizes[variant].height) !==
      (windowSettings[variant].height ?? defaultWindowSizes[variant].height)))
    sendWindowSizes();
}

/**
 * Submits both current normal sizes to Engine without recording a history step.
 * The complete pair keeps inactive windows independent, like two measurements on one card.
 * See {@link observeWindowSize} for native changes.
 */
function sendWindowSizes(): void {
  const sizes = {
    mainWidth: windowSettings.main.width ?? defaultWindowSizes.main.width,
    mainHeight: windowSettings.main.height ?? defaultWindowSizes.main.height,
    loadingWidth: windowSettings.loading.width ?? defaultWindowSizes.loading.width,
    loadingHeight: windowSettings.loading.height ?? defaultWindowSizes.loading.height,
  };
  const payload = message.WindowSizes.encode(message.WindowSizes.fromObject(sizes)).finish();
  send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_WINDOW_SIZES,
    payload, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SIZES, flags: MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE }));
}

/**
 * Records a native normal-size change and independently informs the application Renderer.
 * Maximized and fullscreen dimensions must not replace the size restored next launch.
 * The counter rejects delayed commands, like a newer measurement superseding an old note.
 * See {@link applyWindowSettings} for applying editor changes.
 * @param win Native window being measured.
 * @param variant Matching window variation.
 */
function observeWindowSize(win: BrowserWindow, variant: WindowVariant): void {
  if (win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
  const [width, height] = win.getSize();
  const current = windowSettings[variant];
  if (width === (current.width ?? defaultWindowSizes[variant].width) &&
      height === (current.height ?? defaultWindowSizes[variant].height)) return;
  if (!Number.isInteger(width) || width < 1 || width > 100000 ||
      !Number.isInteger(height) || height < 1 || height > 100000) {
    log.electronError('Cannot record native window size: invalid dimensions.');
    return;
  }
  windowSettings = { ...windowSettings, [variant]: { ...current, width, height } };
  sendWindowSizes();
  const report: WindowSizeReport = { variant, width, height, revision: ++windowSizeVersions[variant] };
  latestWindowSizes.set(variant, report);
  if (rendererState === 'ready' && window && !window.isDestroyed())
    window.webContents.send('fray:window-size', report);
}

/** Finish loading-window teardown after its workers stop or its deadline expires. @returns Nothing. */
function finishLoadingShutdown(): void {
  if (loadingShutdownFinished) return;
  loadingShutdownFinished = true;
  clearTimeout(loadingShutdownTimer);
  ipc?.forgetNeighbor(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, LOADING_WINDOW_ID);
  const win = loadingWindow;
  loadingWindow = null;
  loadingState = 'gone';
  if (win && !win.isDestroyed()) win.destroy();
  showMainWindowIfReady();
  finishShutdown();
}

/** Request loading renderer shutdown without waiting for it. @returns Nothing. */
function requestLoadingShutdown(): void {
  if (!loadingWindow || loadingWindow.isDestroyed() || loadingState === 'stopped' || loadingState === 'gone' ||
      (loadingState === 'failed' && loadingThreads.length === 0)) {
    finishLoadingShutdown();
    return;
  }
  if (!loadingShutdownRequested && (loadingState === 'ready' || loadingState === 'failed')) {
    loadingShutdownRequested = true;
    loadingWindow.webContents.send('fray:shutdown');
  }
}

/** Close the loading window on the Engine's command after requesting its worker shutdown. @returns Nothing. */
function closeLoadingWindow(): void {
  if (loadingShutdownFinished || loadingShutdownTimer) return;
  loadingShutdownTimer = setTimeout(() => {
    log.electronError('Loading renderer did not shut down within 1000ms; forcing the window closed.');
    finishLoadingShutdown();
  }, 1000);
  requestLoadingShutdown();
}

/** Show the application after loading closes, its first frame is ready, and the Engine has commanded it.
 * @returns Nothing.
 */
function showMainWindowIfReady(): void {
  if (mainShown || shuttingDown || (loadingShutdownTimer && !loadingShutdownFinished) || !mainShowRequested || !mainDisplayReady ||
      !window || window.isDestroyed()) return;
  mainShown = true;
  log.electronInfo('Showing the window.');
  window.show();
}

/** Record the Engine's show command without waiting for the renderer. */
function requestMainWindow(): void {
  if (shuttingDown) return;
  mainShowRequested = true;
  showMainWindowIfReady();
}

/** Gracefully close the application window after an Engine command.
 * @returns Nothing; the renderer reports shutdown asynchronously or is closed after the deadline.
 */
function closeMainWindow(): void {
  if (!window || window.isDestroyed()) {
    log.electronWarn('Cannot close main window: it does not exist.');
    return;
  }
  if (mainCloseRequested) return;
  mainCloseRequested = true;
  mainShowRequested = false;
  mainShown = false;
  if (rendererState === 'stopped' || rendererState === 'gone' ||
      (rendererState === 'failed' && rendererThreads.length === 0)) {
    finishRendererShutdown();
    return;
  }
  rendererShutdownTimer = setTimeout(() => {
    log.electronError('Renderer did not shut down within 1000ms; forcing the window closed.');
    finishRendererShutdown();
  }, 1000);
  requestRendererShutdown();
}

/** Apply an Engine-issued operation to one of the known window instances.
 * @param operation Window lifecycle command.
 * @param windowId Loading or application window ID.
 * @param styleRegistry Engine-owned startup registry supplied for launch.
 * @param windowSizes Engine-owned normal dimensions supplied for launch.
 * @returns Nothing; window creation and teardown continue asynchronously.
 */
function handleWindowCommand(operation: number, windowId: number, styleRegistry: string, windowSizes: string): void {
  if (shuttingDown) {
    log.electronWarn('Cannot control window during shutdown.');
    return;
  }
  const isLoading = windowId === LOADING_WINDOW_ID;
  const win = isLoading ? loadingWindow : window;
  if (operation === message.Command.COMMAND_WINDOW_LAUNCH) {
    if (win && !win.isDestroyed()) {
      log.electronWarn('Cannot launch window %d: it already exists.', windowId);
      return;
    }
    try {
      if (!windowSettingsLoaded) {
        const saved = parseSavedWindowSizes(windowSizes);
        const styles = windowSettingsFromRegistry(styleRegistry);
        windowSettings = saved ? {
          main: { ...styles.main, ...saved.main }, loading: { ...styles.loading, ...saved.loading },
        } : styles;
        if (saved) {
          for (const variant of ['main', 'loading'] as const)
            latestWindowSizes.set(variant, { variant, ...saved[variant], revision: ++windowSizeVersions[variant] });
        }
        windowSettingsLoaded = true;
      }
      if (isLoading) createLoadingWindow();
      else createMainWindow();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      log.electronError('Cannot launch window %d: %s', windowId, detail);
      if (isLoading) {
        reportLoadingFailure(`Loading window failed to launch: ${detail}`);
        finishLoadingShutdown();
      } else {
        reportStartupFailure(`Application window failed to launch: ${detail}`);
      }
    }
    return;
  }
  if (!win || win.isDestroyed()) {
    log.electronWarn('Cannot control window %d: it does not exist.', windowId);
    return;
  }
  if ((isLoading && loadingShutdownTimer && !loadingShutdownFinished) || (!isLoading && mainCloseRequested)) {
    log.electronWarn('Cannot control window %d: it is closing.', windowId);
    return;
  }
  if (operation === message.Command.COMMAND_WINDOW_CLOSE) {
    if (isLoading) closeLoadingWindow();
    else closeMainWindow();
  } else if (operation === message.Command.COMMAND_WINDOW_SHOW) {
    if (isLoading) win.show();
    else requestMainWindow();
  } else if (operation === message.Command.COMMAND_WINDOW_HIDE) {
    if (!isLoading) {
      mainShowRequested = false;
      mainShown = false;
    }
    win.hide();
  }
}

// Every line Main prints about itself is also sent to the Engine, which stores it and shows it in the console.
// Lines logged before IPC exists wait here and go out once it does. A line that cannot be sent, for instance during
// shutdown, is only printed: warning about it would be a log line about a log line.
/** Maximum number of startup log frames retained before IPC becomes available. */
const MAX_HELD_LOG_LINES = 200;
/** Main-process log frames buffered until the router worker can accept them. */
const heldLogFrames: Buffer[] = [];

/** Drain pre-IPC log frames into the router without blocking Main.
 * @returns Nothing; frames are submitted in order and failed submission stops the drain.
 */
function sendHeldLogFrames(): void {
  for (const frame of heldLogFrames.splice(0)) {
    try {
      ipc?.send(frame);
    } catch {
      return;
    }
  }
}

/** Forward Main log lines to the Engine when possible, buffering only startup output.
 * @param level Severity label supplied by the logger.
 * @param text Formatted log message to persist and display in the Engine console.
 * @param consoleVisible Whether the line may be shown in the Console.
 * @returns Nothing; does not wait for the router or Engine to handle the log frame.
 */
log.setSink((level, text, consoleVisible) => {
  const frame = frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_LOG_ENTRY,
    payload: message.LogEntry.encode(message.LogEntry.fromObject({ level, text })).finish(),
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY,
    flags: consoleVisible ? 0 : MESSAGE_FLAG_NO_CONSOLE,
    ttlMs: 5000,
  });
  if (!ipc) {
    if (!shuttingDown && heldLogFrames.length < MAX_HELD_LOG_LINES) heldLogFrames.push(frame);
    return;
  }
  try {
    ipc.send(frame);
  } catch {
    // Printed already; nothing else to do.
  }
});

/** Start a Renderer prompt and receive its request ID without waiting for a response. */
export const requestPrompt = messages.requestPrompt;
/** Retrieve a completed prompt result previously requested through requestPrompt. */
export const takePromptResult = messages.takePromptResult;

/** Start worker-backed IPC, then announce Main readiness after the network connects.
 * Main needs to receive local events without treating a submitted message as remote execution.
 * It constructs IPCManager, drains buffered logs, and registers connection, readiness, message, and
 * forwarding handlers, like opening a dispatch desk before announcing it is available.
 * See {@link sendToRenderer} for renderer delivery.
 * @returns Nothing; connection and readiness notifications arrive asynchronously.
 */
function connectToEngine(): void {
  if (!enginePort) {
    log.electronError("FRAY_ENGINE_PORT is not set; start Electron through the engine.");
    return;
  }
  log.electronInfo("Starting IPC threads.");
  ipc = new IPCManager('127.0.0.1', enginePort, threads);
  sendHeldLogFrames();
  /** Announce Main readiness only after the network worker confirms Engine connectivity. */
  ipc.on('connected', () => {
    if (shuttingDown) return;
    messages.announceReady();
  });
  // A neighbor that has just become ready is answered with our own READY, so it need not ask. Only a change triggers
  // this, so the exchange ends after one reply each way. Until connected, Main is not ready and announces on connect.
  ipc.on('peer-ready', messages.onPeerReady);
  /** Cancel prompts when the Renderer peer becomes unavailable.
   * @param kind ProcessKind reported unavailable by the router worker.
   */
  ipc.on('peer-unavailable', (kind, id) => {
    if (kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && id === MAIN_WINDOW_ID)
      messages.cancelPrompts('Renderer is unavailable.');
  });
  ipc.on('message', messages.onMessage);
  /** Pass routed frames to the window; broadcast delivery may skip an unavailable Renderer.
   * @param frame Complete routed frame bytes.
   * @param broadcast Whether a missing Renderer may be silently skipped.
   */
  ipc.on('renderer-frame', (frame, broadcast, id) => sendToRenderer(frame, broadcast, id));
}

/** Forward a routed frame to the ready Renderer; unavailable broadcast recipients are silently skipped.
 * @param frame Complete frame bytes received from the router worker.
 * @param broadcast Whether a missing Renderer is an expected broadcast skip.
 * @param destinationId Instance selected by the router for multicast, or undefined for direct frames.
 * @returns Nothing; sends through the window's asynchronous webContents IPC channel.
 */
function sendToRenderer(frame: Uint8Array | ArrayBuffer, broadcast = false, destinationId?: number): void {
  let prefix: Prefix;
  try {
    prefix = message.decodePrefix(Buffer.from(frame instanceof ArrayBuffer ? new Uint8Array(frame) : frame));
  } catch (error) {
    log.electronError('Cannot forward invalid renderer frame: %s', (error as Error).message);
    return;
  }
  const targetId = destinationId ?? prefix.destinationId;
  const candidates = [
    { id: LOADING_WINDOW_ID, win: loadingWindow, state: loadingState },
    { id: MAIN_WINDOW_ID, win: window, state: rendererState },
  ];
  for (const candidate of candidates) {
    if (broadcast && prefix.senderKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.senderId === candidate.id) continue;
    if (!broadcast && targetId !== candidate.id) continue;
    if (candidate.id === LOADING_WINDOW_ID && loadingShutdownTimer) continue;
    if (!candidate.win || candidate.win.isDestroyed() || candidate.state !== 'ready' || shuttingDown) {
      if (!broadcast && candidate.win && !candidate.win.isDestroyed() && !shuttingDown &&
          candidate.state === 'starting' && prefix.senderKind === SELF &&
          message.isCommand(prefix, message.Command.COMMAND_REQUEST_READY)) {
        log.electronLogOnlyInfo('Readiness probe skipped: renderer %d is starting.', candidate.id);
        continue;
      }
      if (!broadcast) log.electronWarn('Cannot forward frame: renderer %d is not ready.', candidate.id);
      continue;
    }
    candidate.win.webContents.send('fray:frame', new Uint8Array(frame));
  }
  if (!broadcast && !candidates.some((candidate) => candidate.id === targetId))
    log.electronWarn('Cannot forward frame: renderer %d does not exist.', targetId);
}

/** Send one coordinated shutdown request to an active renderer page.
 * @returns Nothing; the renderer reports completion over IPC later.
 */
function requestRendererShutdown(): void {
  if (!window || window.isDestroyed() || rendererState === 'stopped' || rendererState === 'gone')
    return;
  if (!rendererShutdownRequested && (rendererState === 'ready' || rendererState === 'failed')) {
    rendererShutdownRequested = true;
    window.webContents.send('fray:shutdown');
  }
}

/** Validate the sending window and byte payload before routing renderer frames.
 * @param event Electron IPC event used to verify the sender is the active window.
 * @param frame Untrusted IPC value that must be a Uint8Array frame.
 */
ipcMain.on('fray:frame', (event, frame: unknown) => {
  const senderId = event.sender === loadingWindow?.webContents ? LOADING_WINDOW_ID :
    event.sender === window?.webContents ? MAIN_WINDOW_ID : undefined;
  if (senderId === undefined) {
    log.electronError('Rejected frame from an unknown renderer.');
    return;
  }
  if (!(frame instanceof Uint8Array)) {
    log.electronError('Rejected renderer frame: expected bytes.');
    return;
  }
  try {
    const prefix = message.decodePrefix(Buffer.from(frame));
    if (prefix.senderKind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId !== senderId)
      throw new Error('sender identity does not match the window.');
  } catch (error) {
    log.electronError('Rejected renderer frame: %s', (error as Error).message);
    return;
  }
  if (!ipc || shuttingDown) {
    log.electronError('Cannot route renderer frame: IPC is not available.');
    return;
  }
  try {
    ipc.routeRendererFrame(frame);
  } catch (error) {
    log.electronError('Cannot route renderer frame: %s', (error as Error).message);
  }
});

/** Route Renderer save-dialog requests through the validated Main message handler. */
ipcMain.on('fray:choose-new-project-path', messages.onChooseNewProjectPath);
ipcMain.on('fray:choose-application-preference-path', messages.onChooseApplicationPreferencePath);
/** Route Renderer project-picker requests through the validated Main message handler. */
ipcMain.on('fray:choose-open-project-path', messages.onChooseOpenProjectPath);

/** Validate the Renderer origin and target before revealing an existing absolute path.
 * @param event Electron IPC event used to verify the sender window.
 * @param target Untrusted path value to validate before calling the operating system.
 */
ipcMain.on('fray:reveal-path', (event, target: unknown) => {
  if (!window || event.sender !== window.webContents) {
    log.electronError('Rejected reveal request from an unknown renderer.');
    return;
  }
  if (typeof target !== 'string' || !path.isAbsolute(target) || !existsSync(target)) {
    log.electronError('Rejected reveal request: expected an existing absolute path.');
    return;
  }
  shell.showItemInFolder(target);
});

/** Longest selected text Main accepts for a native copy menu, in characters. */
const maxEntryMenuText = 1_000_000;

/** Pop up the native context menu for selected Console entries; Copy writes the text without any reply to the Renderer.
 * @param event Electron IPC event used to verify the sender window.
 * @param text Untrusted text of the selected entries.
 */
ipcMain.on('fray:entry-menu', (event, text: unknown) => {
  if (!window || event.sender !== window.webContents) {
    log.electronError('Rejected entry menu request from an unknown renderer.');
    return;
  }
  if (typeof text !== 'string' || text.length > maxEntryMenuText) {
    log.electronError('Rejected entry menu request: expected text of a sane length.');
    return;
  }
  Menu.buildFromTemplate([
    { label: 'Copy', enabled: text.length > 0, click: () => clipboard.writeText(text) },
    { label: 'Select All', click: () => window?.webContents.send('fray:console-select-all') },
  ]).popup({ window });
});

/**
 * Shows native clipboard, CSS mode, and reset actions for one Style Editor property selection.
 * Menu identities route independent actions back to the originating grid, not a pending request callback.
 * Like a labeled work order, the action names its destination; see the preload's showStylePropertyMenu.
 * @param event IPC sender.
 * @param id Untrusted menu identity.
 * @param text Untrusted selected values.
 * @param canPaste Whether the selection can receive values.
 * @param editCss Whether the mode action switches to CSS.
 * @param textEditing Whether the menu targets editable text.
 * @param canReset Whether selected values can be reset.
 * @param colorMenu Optional color field identity and active channel format.
 */
ipcMain.on('fray:style-property-menu', (event, id: unknown, text: unknown, canPaste: unknown, editCss: unknown,
  textEditing: unknown, canReset: unknown, colorMenu: unknown) => {
  const owner = window;
  if (!owner || event.sender !== owner.webContents) {
    log.electronError('Rejected property menu request from an unknown renderer.');
    return;
  }
  if (typeof id !== 'string' || !id || id.length > 128 ||
      typeof text !== 'string' || text.length > maxEntryMenuText || typeof canPaste !== 'boolean' ||
      typeof editCss !== 'boolean' || typeof textEditing !== 'boolean' || typeof canReset !== 'boolean' ||
      (colorMenu !== undefined && !validColorFormatMenu(colorMenu))) {
    log.electronError('Rejected property menu request: invalid identity, values, or menu state.');
    return;
  }
  const clipboardItems: Electron.MenuItemConstructorOptions[] = textEditing ? [
    { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
    { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
  ] : [
    { label: 'Copy', enabled: text.length > 0, click: () => clipboard.writeText(text) },
    { label: 'Paste', enabled: canPaste,
      click: () => {
        void clipboard.readText().then((value) => {
          if (!owner.isDestroyed()) owner.webContents.send('fray:style-property-menu-action', id, 'paste', value);
        }).catch((problem: unknown) => log.electronError(`Could not read property clipboard: ${String(problem)}`));
      } },
    { label: 'Select All', click: () => {
      if (!owner.isDestroyed()) owner.webContents.send('fray:style-property-menu-action', id, 'select-all', '');
    } },
  ];
  Menu.buildFromTemplate([
    ...clipboardItems,
    { type: 'separator' },
    { label: editCss ? 'Edit CSS' : 'Use Graphical Control', click: () => {
      if (!owner.isDestroyed()) owner.webContents.send('fray:style-property-menu-action', id, 'toggle-css', '');
    } },
    { label: 'Reset', enabled: canReset, click: () => {
      if (!owner.isDestroyed()) owner.webContents.send('fray:style-property-menu-action', id, 'reset', '');
    } },
    ...(validColorFormatMenu(colorMenu) ? [{ type: 'separator' as const }, colorFormatMenu(owner, colorMenu)] : []),
  ]).popup({ window: owner });
});

/**
 * Shows reusable slot-list actions addressed to the originating renderer list.
 * Main does not wait for list operations; the selected action is independently delivered.
 * This routes a labeled menu choice; see the preload's showDragDropListMenu.
 * @param event IPC sender.
 * @param id Untrusted menu identity.
 * @param canDelete Whether selected slots can be deleted.
 * @param canCreateItem Whether the target slot can be filled.
 * @param canCreateSlot Whether a slot can be inserted.
 * @param insertKind Item kind for insertion actions, or null.
 */
ipcMain.on('fray:drag-drop-list-menu', (event, id: unknown, canDelete: unknown, canCreateItem: unknown,
  canCreateSlot: unknown, insertKind: unknown) => {
  const owner = window;
  if (!owner || event.sender !== owner.webContents || typeof id !== 'string' || !id || id.length > 256 ||
      typeof canDelete !== 'boolean' || typeof canCreateItem !== 'boolean' || typeof canCreateSlot !== 'boolean' ||
      (insertKind !== null && insertKind !== 'item' && insertKind !== 'layer')) {
    log.electronError('Rejected invalid drag-and-drop list menu request.');
    return;
  }
  /** Delivers an independently addressed action while its renderer exists. @param action Chosen list operation. */
  const send = (action: DragDropListMenuAction): void => {
    if (!owner.isDestroyed()) owner.webContents.send('fray:drag-drop-list-menu-action', id, action);
  };
  Menu.buildFromTemplate([
    ...(insertKind ? [
      { label: `Add ${insertKind} above`, click: () => send('insert-before') },
      { label: `Add ${insertKind} below`, click: () => send('insert-after') },
      { type: 'separator' as const },
    ] : []),
    { label: 'Add item', enabled: canCreateItem, click: () => send('create-item') },
    { label: 'Insert slot', enabled: canCreateSlot, click: () => send('create-slot') },
    { type: 'separator' },
    { label: 'Select All', click: () => send('select-all') },
    { label: 'Delete', enabled: canDelete, click: () => send('delete') },
  ]).popup({ window: owner });
});

/**
 * Validates a color format menu request from the renderer.
 * Native menu actions need a bounded identity and known choice, like a labeled ticket.
 * See {@link colorFormatMenu} for the resulting actions.
 * @param value Untrusted request.
 * @returns Whether the request is valid.
 */
function validColorFormatMenu(value: unknown): value is { id: string; format: 'rgb' | 'hsl' } {
  return !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' &&
    value.id.length > 0 && value.id.length <= 128 && 'format' in value &&
    (value.format === 'rgb' || value.format === 'hsl');
}

/**
 * Builds the shared format submenu without awaiting the selected action.
 * Each item returns its field identity independently, like the property menu.
 * See {@link validColorFormatMenu} for input validation.
 * @param owner Owning window.
 * @param request Validated identity and current format.
 * @returns Native submenu.
 */
function colorFormatMenu(owner: Electron.BrowserWindow, request: { id: string; format: 'rgb' | 'hsl' }): Electron.MenuItemConstructorOptions {
  return { label: 'Color format', submenu: (['rgb', 'hsl'] as const).map((format) => ({
    label: format.toUpperCase(), type: 'radio' as const, checked: format === request.format,
    click: () => { if (!owner.isDestroyed()) owner.webContents.send('fray:color-field-format', request.id, format); },
  })) };
}

ipcMain.on('fray:color-field-format-menu', (event, id: unknown, format: unknown) => {
  const owner = window;
  const request = { id, format };
  if (!owner || event.sender !== owner.webContents || !validColorFormatMenu(request)) {
    log.electronError('Rejected invalid color format menu request.');
    return;
  }
  Menu.buildFromTemplate([colorFormatMenu(owner, request)]).popup({ window: owner });
});

/** Number of numbered panels exposed in the application menu. */
const panelCount = 5;

/** Validate panel state and synchronize the corresponding native menu items; the console is available without a project.
 * @param event Electron IPC event used to verify the sender window.
 * @param report Reported enabled state and one-based visible panel numbers, or null.
 */
ipcMain.on('fray:panel-menu', (event, report: { enabled: boolean; visible: number[]; styleEditorVisible: boolean } | null) => {
  if (!window || event.sender !== window.webContents) {
    log.electronError('Rejected panel menu state from an unknown renderer.');
    return;
  }
  if (!report || typeof report.enabled !== 'boolean' || typeof report.styleEditorVisible !== 'boolean' || !Array.isArray(report.visible) ||
      !report.visible.every((n) => Number.isInteger(n) && n >= 1 && n <= panelCount)) {
    log.electronError('Rejected invalid panel menu state.');
    return;
  }
  const menu = Menu.getApplicationMenu();
  const projectPreferences = menu?.getMenuItemById('project-preferences');
  if (projectPreferences) projectPreferences.enabled = report.enabled;
  const styleEditor = menu?.getMenuItemById('style-editor');
  if (styleEditor) styleEditor.checked = report.styleEditorVisible;
  for (let n = 1; n <= panelCount; n++) {
    const item = menu?.getMenuItemById(`panel-${n}`);
    if (!item) continue;
    item.enabled = report.enabled || n === 1;
    item.checked = item.enabled && report.visible.includes(n);
  }
});

/** Validate renderer lifecycle reports and advance coordinated shutdown state.
 * @param event Electron IPC event used to verify the sender window.
 * @param report Renderer state and active worker names, or null.
 */
ipcMain.on('fray:renderer-state', (event, report: { state: RendererState; threads: string[] } | null) => {
  const isLoading = !!loadingWindow && event.sender === loadingWindow.webContents;
  if (!isLoading && (!window || event.sender !== window.webContents)) {
    log.electronError('Rejected state from an unknown renderer.');
    return;
  }
  if (!report || !['starting', 'ready', 'stopping', 'stopped', 'failed'].includes(report.state) ||
      !Array.isArray(report.threads) || !report.threads.every((name) => typeof name === 'string')) {
    log.electronError('Rejected invalid renderer thread state.');
    return;
  }
  if (isLoading) {
    loadingState = report.state;
    loadingThreads = report.threads;
    if (loadingState === 'failed' && !loadingShutdownTimer && !shuttingDown) {
      log.electronError('Loading Renderer messaging failed.');
      reportLoadingFailure('Loading window messaging failed.');
      finishLoadingShutdown();
      return;
    }
    if (loadingState !== 'ready') ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, LOADING_WINDOW_ID);
    if (loadingState === 'stopped' && loadingThreads.length) {
      log.electronError('Loading renderer reported stopped with threads still running: %s.', loadingThreads.join(', '));
      loadingState = 'failed';
    }
    if (loadingShutdownTimer) requestLoadingShutdown();
    return;
  }
  rendererState = report.state;
  if (rendererState === 'ready' && window && !window.isDestroyed())
    for (const size of latestWindowSizes.values()) window.webContents.send('fray:window-size', size);
  if (rendererState === 'failed') reportStartupFailure('Application Renderer messaging failed.');
  if (rendererState !== 'ready') ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, MAIN_WINDOW_ID);
  rendererThreads = report.threads;
  if (rendererState === 'stopped') {
    if (rendererThreads.length) {
      log.electronError('Renderer reported stopped with threads still running: %s.', rendererThreads.join(', '));
      rendererState = 'failed';
    } else {
      finishRendererShutdown();
    }
  }
  if (rendererState === 'failed' && (shuttingDown || mainCloseRequested) && rendererThreads.length === 0) {
    log.electronError('Renderer threads stopped after a failure; shutdown was not clean.');
    finishRendererShutdown();
  }
  if (shuttingDown || mainCloseRequested) requestRendererShutdown();
});

/** Create the loading window hidden; navigation and renderer startup proceed asynchronously.
 * macOS vibrancy blurs the desktop beneath the transparent loading surface, while
 * other platforms keep an opaque black backdrop. See the loading renderer for its content.
 * @returns Nothing.
 */
function createLoadingWindow(): void {
  loadingState = 'starting';
  loadingThreads = [];
  loadingShutdownRequested = false;
  loadingShutdownFinished = false;
  loadingShutdownTimer = undefined;
  ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, LOADING_WINDOW_ID);
  const win = new BrowserWindow({
    width: windowSettings.loading.width ?? defaultWindowSizes.loading.width,
    height: windowSettings.loading.height ?? defaultWindowSizes.loading.height,
    frame: false,
    closable: false,
    show: false,
    ...windowCreationOptions(windowSettings.loading, process.platform),
    icon: applicationIcon.isEmpty() ? undefined : applicationIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--fray-window-id=${LOADING_WINDOW_ID}`,
        ...(supportsWindowMaterial(process.platform, release()) ? ['--fray-window-material'] : [])],
      backgroundThrottling: false,
    },
  });
  try {
    applyNativeWindowSettings(win, windowSettings.loading, process.platform, release());
  } catch (error) {
    win.destroy();
    throw error;
  }
  loadingWindow = win;
  win.on('resize', () => observeWindowSize(win, 'loading'));
  observeWindowSize(win, 'loading');
  win.webContents.on('render-process-gone', (_event, details) => {
    if (loadingWindow !== win) return;
    log.electronError('Loading renderer process exited (%s).', details.reason);
    reportLoadingFailure(`Loading window process exited (${details.reason}).`);
    loadingState = 'gone';
    finishLoadingShutdown();
  });
  win.loadURL('http://localhost:5173/loading.html').catch((error: Error) => {
    if (loadingWindow !== win) return;
    log.electronError('Loading window failed to load: %s', error.message);
    reportLoadingFailure(`Loading window failed to load: ${error.message}`);
    loadingState = 'gone';
    finishLoadingShutdown();
  });
}

/** Create the application window hidden and install its renderer lifecycle listeners.
 * macOS vibrancy reveals the desktop through the workspace and title bar while
 * panels retain their backgrounds; see {@link createLoadingWindow}.
 * @returns Nothing; navigation and readiness callbacks complete asynchronously.
 */
function createMainWindow(): void {
  rendererState = 'starting';
  rendererThreads = [];
  rendererShutdownRequested = false;
  rendererShutdownFinished = false;
  mainCloseRequested = false;
  mainShowRequested = false;
  mainShown = false;
  mainDisplayReady = false;
  ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, MAIN_WINDOW_ID);
  const win = new BrowserWindow({
    width: windowSettings.main.width ?? defaultWindowSizes.main.width,
    height: windowSettings.main.height ?? defaultWindowSizes.main.height,
    frame: false,
    ...windowCreationOptions(windowSettings.main, process.platform),
    show: false,
    icon: applicationIcon.isEmpty() ? undefined : applicationIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--fray-window-id=${MAIN_WINDOW_ID}`,
        ...(supportsWindowMaterial(process.platform, release()) ? ['--fray-window-material'] : [])],
      backgroundThrottling: false
    }
  })
  try {
    applyNativeWindowSettings(win, windowSettings.main, process.platform, release());
  } catch (error) {
    win.destroy();
    throw error;
  }
  if (process.platform === 'darwin') {
    win.setWindowButtonVisibility(true);
  }
  window = win;
  win.on('resize', () => observeWindowSize(win, 'main'));
  observeWindowSize(win, 'main');
  /** Mark the first frame ready; the Engine may not yet have commanded the window to appear. */
  win.once('ready-to-show', () => {
    if (window !== win || shuttingDown || rendererState === 'failed' || rendererState === 'gone') return;
    mainDisplayReady = true;
    send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_MAIN_FRAME_READY,
      flags: SILENT_FLAGS }));
    showMainWindowIfReady();
  });
  /** Mirror renderer console output locally, avoiding forwarding renderer lines twice.
   * @param event Console level and text emitted by the renderer web contents.
   */
  win.webContents.on('console-message', (event) => {
    // The renderer sends its own log lines to the Engine, so Main does not echo them.
    if (/^\[RND\] \[(\w+)\] /.test(event.message)) return;
    if (event.level === 'error') log.electronError('Renderer: %s', event.message);
    else if (event.level === 'warning') log.electronWarn('Renderer: %s', event.message);
    // Other info/debug output (Vite HMR, React DevTools hint) is development noise, not Fray logs.
  });
  /** Intercept native close until renderer and IPC shutdown are complete.
   * @param event Close event whose default action is prevented until shutdown completes.
   */
  win.on('close', (event) => {
    if (!shutdownComplete) {
      event.preventDefault();
      app.quit();
    }
  });
  /** Treat renderer process loss as an unclean but completed renderer shutdown.
   * @param _event Electron event object, unused because the process has already exited.
   * @param details Chromium's reason for renderer-process termination.
   */
  win.webContents.on('render-process-gone', (_event, details) => {
    if (window !== win) return;
    messages.cancelPrompts('Renderer process exited.');
    log.electronError('Renderer process exited (%s); its threads could not report a clean shutdown.', details.reason);
    reportStartupFailure(`Application Renderer exited (${details.reason}).`);
    rendererState = 'gone';
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, MAIN_WINDOW_ID);
    finishRendererShutdown();
  });
  /** Reset renderer lifecycle tracking for a new main-frame navigation.
   * @param _event Electron navigation event, unused here.
   * @param _url Navigated URL, unused because only main-frame status matters.
   * @param isSameDocument Whether navigation kept the current document.
   * @param isMainFrame Whether this navigation belongs to the top-level frame.
   */
  win.webContents.on('did-start-navigation', (_event, _url, isSameDocument, isMainFrame) => {
    if (window !== win) return;
    if (!isMainFrame || isSameDocument) return;
    messages.cancelPrompts('Renderer navigated.');
    if (rendererState !== 'starting' && rendererState !== 'stopped' && rendererState !== 'gone')
      log.electronWarn('Renderer navigated without a coordinated worker shutdown.');
    rendererState = 'starting';
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, MAIN_WINDOW_ID);
    rendererThreads = [];
    rendererShutdownRequested = false;
    rendererShutdownFinished = false;
  });
  /** Mark renderer shutdown complete if the native window disappears unexpectedly.
   * @returns Nothing; may complete coordinated application shutdown.
   */
  win.on('closed', () => {
    if (window !== win) return;
    if (rendererState !== 'stopped' && rendererState !== 'gone') {
      log.electronError('Renderer window was destroyed before its threads reported a clean shutdown.');
      rendererState = 'gone';
      finishRendererShutdown();
    }
  });
  /** Show a failed main-frame load and finish startup shutdown if no renderer workers exist.
   * @param _event Electron load event, unused here.
   * @param code Chromium load failure code.
   * @param description Human-readable load failure reason.
   * @param _url Failed URL, unused because only the main frame is handled.
   * @param isMainFrame Whether the failed load belongs to the top-level frame.
   */
  win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (window !== win) return;
    if (!isMainFrame) return;
    log.electronError('Renderer failed to load (%d): %s.', code, description);
    reportStartupFailure(`Application window failed to load (${code}): ${description}`);
    mainDisplayReady = true;
    showMainWindowIfReady();
    if (rendererState === 'starting' && rendererThreads.length === 0) {
      rendererState = 'gone';
      finishRendererShutdown();
    }
  });
  win.loadURL('http://localhost:5173');
}

/** Start Main's local teardown after receiving the Engine's independent close command.
 * Main must close its own windows and workers while keeping the Engine in charge of application shutdown.
 * It requests renderer shutdown, installs a one-second force-close deadline, and closes IPC asynchronously,
 * like closing a front desk after local staff have left or a deadline expires. See {@link finishShutdown}.
 * @returns Nothing; renderer and worker shutdown proceed asynchronously.
 */
function beginShutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  closeLoadingWindow();
  messages.cancelPrompts();
  if (!window || window.isDestroyed() || rendererState === 'stopped' || rendererState === 'gone')
    finishRendererShutdown();
  if (rendererState === 'failed' && rendererThreads.length === 0) {
    log.electronError('Renderer threads stopped after a failure; shutdown was not clean.');
    finishRendererShutdown();
  }
  if (!rendererShutdownFinished && !rendererShutdownTimer) {
    /** Force-close the renderer after the bounded graceful-shutdown interval. */
    rendererShutdownTimer = setTimeout(() => {
      log.electronError('Renderer did not shut down within 1000ms; forcing the window closed.');
      rendererState = 'gone';
      if (window && !window.isDestroyed()) window.destroy();
      finishRendererShutdown();
    }, 1000);
  }
  requestRendererShutdown();
  /** Close Main's IPC workers asynchronously after the Engine's command. */
  Promise.resolve().then(() => {
    if (!ipc) return;
    return ipc.close();
  /** Record an asynchronous IPC shutdown failure without blocking app exit. */
  }).catch((err) => {
    log.electronError("Failed to stop IPC threads: %s", (err as Error).message);
  /** Mark IPC shutdown settled and re-evaluate whether Electron can quit. */
  }).finally(() => {
    ipcShutdownFinished = true;
    finishShutdown();
  });
}

/** Send the user's close action to the Engine without closing the window.
 * @param event Quit event whose default action is prevented until Engine commands local teardown.
 * @returns Nothing; sending does not wait for delivery or a response.
 */
app.on('before-quit', (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  if (shuttingDown) return;
  if (!ipc) {
    log.electronError('Cannot request shutdown: Engine IPC is unavailable.');
    return;
  }
  if (!ipc.connected)
    log.electronWarn('Engine is disconnected; the shutdown command will be queued locally.');
  log.electronInfo('Requesting Engine shutdown.');
  send(frames.build({ operation: message.Command.COMMAND_QUIT, destination: ProcessKind.PROCESS_KIND_ENGINE }));
});

/** Forward an undo/redo menu action to the ready Renderer.
 * @param direction History operation requested by the native menu.
 * @returns Nothing; sends a webContents event without waiting for history processing.
 */
const sendHistoryStep = (direction: 'undo' | 'redo'): void => {
  if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
    log.electronWarn(`Cannot ${direction}: renderer is not ready.`);
    return;
  }
  window.webContents.send('fray:history-step', direction);
};

/** Build the native menus and connect to the Engine after Electron startup.
 * @returns Nothing from the callback; Electron invokes it after its readiness promise resolves.
 */
app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    if (!app.dock) log.electronError('Cannot set the Fray Dock icon: Dock is unavailable.');
    else if (!applicationIcon.isEmpty()) app.dock.setIcon(applicationIcon);
  }
  /** Native application menu entries that forward project/history/panel commands to Renderer. */
  const menu: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        /** Forward the New Project menu action when Renderer is ready. */
        { label: 'New Project', click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot create project: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:new-project');
        } },
        /** Forward the Open Project menu action when Renderer is ready. */
        { label: 'Open Project', click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot open project: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:open-project');
        } },
        /** Open the built-in application preferences panel. */
        { label: 'Application Preferences', click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot open application preferences: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:application-preferences');
        } },
        /** Open preferences for the renderer's active project. */
        { id: 'project-preferences', label: 'Project Preferences', enabled: false, click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot open project preferences: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:project-preferences');
        } },
        /** Forward a non-packaging project close request when Renderer is ready. */
        { label: 'Close Project', click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot close project: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:close-project', false);
        } },
        /** Forward a packaging project close request when Renderer is ready. */
        { label: 'Package Project', click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot package project: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:close-project', true);
        } }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        // Custom items rather than roles so the renderer decides between text editing and project history.
        /** Send undo through the renderer's project-history path rather than Electron's text role. */
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => sendHistoryStep('undo') },
        /** Send redo through the renderer's project-history path rather than Electron's text role. */
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => sendHistoryStep('redo') },
        { type: 'separator' },
        // Roles give focused text fields the platform's clipboard and select-all shortcuts.
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Panel',
      /** Build menu items for the Console and numbered panels.
       * @param _ Unused array slot; only the panel index determines each item.
       * @param index Zero-based panel index; the first item opens the Console.
       */
      submenu: [...Array.from({ length: panelCount }, (_, index) => ({
        id: `panel-${index + 1}`,
        label: index === 0 ? 'Console' : `Panel ${index + 1}`,
        type: 'checkbox' as const,
        enabled: false,
        checked: false,
        /** Forward this panel's one-based number to Renderer when it is ready. */
        click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot toggle panel: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:toggle-panel', index + 1);
        }
      })), {
        id: 'style-editor',
        label: 'Style Editor',
        type: 'checkbox',
        checked: false,
        /** Opens the built-in application Style Editor. */
        click: () => {
          if (!window || window.isDestroyed() || rendererState !== 'ready' || shuttingDown) {
            log.electronWarn('Cannot open Style Editor: renderer is not ready.');
            return;
          }
          window.webContents.send('fray:style-editor');
        },
      }]
    }
  ];
  if (process.platform === 'darwin') {
    menu.unshift({ label: app.name, submenu: [{ role: 'quit' }] });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
  connectToEngine();
})

/** Leave window lifecycle authority with the Engine when all native windows have closed.
 * @returns Nothing; Main stays available for later window commands.
 */
app.on('window-all-closed', () => {
  log.electronInfo('All windows are closed.');
});