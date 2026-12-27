"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const electron = require("electron");
const node_fs = require("node:fs");
const path = require("node:path");
const node_os = require("node:os");
const log_functions = require("./log_functions.js");
const ipc_manager = require("./ipc_manager.js");
const thread_manager = require("./thread_manager.js");
const message = require("./message.js");
const message_handler = require("./message_handler.js");
const frame_builder = require("./shared/frame_builder.js");
const window_ids = require("./shared/window_ids.js");
const receipt = require("./shared/receipt.js");
const window_settings = require("./shared/window_settings.js");
const window_settings$1 = require("./window_settings.js");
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
const { ProcessKind } = message;
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
const SILENT_FLAGS = receipt.MESSAGE_FLAG_NO_LOG | receipt.MESSAGE_FLAG_NO_CONSOLE;
const applicationIcon = electron.nativeImage.createFromPath(path__namespace.join(
  __dirname,
  "..",
  "assets",
  process.platform === "darwin" ? "fray-icon-macos.png" : "fray-icon.png"
));
electron.app.setName("Fray");
process.title = "Fray";
log_functions.electronInfo("Starting Electron.");
if (applicationIcon.isEmpty()) log_functions.electronError("Cannot load the Fray application icon.");
const enginePort = Number(process.env.FRAY_ENGINE_PORT);
const threads = new thread_manager.ThreadManager();
let ipc = null;
let shuttingDown = false;
let shutdownComplete = false;
const frames = frame_builder.createFrameBuilder(SELF, 1, message.buildFrame, message.processName);
let window = null;
let loadingWindow = null;
let windowSettings = window_settings.defaultWindowSettingsSet;
let windowSettingsLoaded = false;
const windowSizeVersions = { main: 0, loading: 0 };
const latestWindowSizes = /* @__PURE__ */ new Map();
let loadingState = "starting";
let loadingThreads = [];
let loadingShutdownRequested = false;
let loadingShutdownFinished = false;
let loadingShutdownTimer;
let mainShowRequested = false;
let mainDisplayReady = false;
let mainShown = false;
let rendererState = "starting";
let rendererThreads = [];
let rendererShutdownRequested = false;
let rendererShutdownFinished = false;
let mainCloseRequested = false;
let ipcShutdownFinished = false;
let rendererShutdownTimer;
function finishShutdown() {
  if (!shuttingDown || !rendererShutdownFinished || !loadingShutdownFinished || !ipcShutdownFinished || shutdownComplete) return;
  shutdownComplete = true;
  electron.app.quit();
}
function finishRendererShutdown() {
  rendererShutdownFinished = true;
  clearTimeout(rendererShutdownTimer);
  rendererShutdownTimer = void 0;
  if (mainCloseRequested) {
    const win = window;
    window = null;
    rendererState = "gone";
    ipc?.forgetNeighbor(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.MAIN_WINDOW_ID);
    if (win && !win.isDestroyed()) win.destroy();
  }
  finishShutdown();
}
function send(frame) {
  if (!ipc || shuttingDown) {
    log_functions.electronWarn("Cannot send: IPC is not available.");
    return;
  }
  try {
    ipc.send(frame);
  } catch (error) {
    log_functions.electronWarn("Cannot send: %s", error.message);
  }
}
function reportStartupFailure(error) {
  if (shuttingDown || mainShown) return;
  const payload = message.StartupFailure.encode(message.StartupFailure.fromObject({ error })).finish();
  send(frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE,
    operation: message.Command.COMMAND_STARTUP_FAILED,
    payload,
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_STARTUP_FAILURE,
    flags: SILENT_FLAGS
  }));
}
function reportLoadingFailure(error) {
  if (shuttingDown || loadingShutdownTimer) return;
  reportStartupFailure(error);
  electron.dialog.showMessageBox({
    type: "error",
    title: "Fray startup failed",
    message: error,
    buttons: ["Quit"],
    noLink: true
  }).then(() => electron.app.quit()).catch((failure) => {
    log_functions.electronError("Cannot show startup failure: %s", failure instanceof Error ? failure.message : String(failure));
  });
}
const messages = message_handler.createMessageHandler(
  frames,
  send,
  (frame) => {
    if (!ipc || shuttingDown) throw new Error("Cannot send prompt: IPC is not available.");
    ipc.send(frame);
  },
  () => window,
  () => shuttingDown,
  beginShutdown,
  closeLoadingWindow,
  requestMainWindow,
  handleWindowCommand,
  applyWindowSettings
);
function applyWindowSettings(settings, versions) {
  const previous = windowSettings;
  const resolved = { ...settings };
  for (const variant of ["main", "loading"]) {
    if (versions[variant] < windowSizeVersions[variant]) {
      const { width: _width, height: _height, ...other } = settings[variant];
      resolved[variant] = {
        ...other,
        ...previous[variant].width === void 0 ? {} : { width: previous[variant].width },
        ...previous[variant].height === void 0 ? {} : { height: previous[variant].height }
      };
    }
  }
  windowSettings = resolved;
  for (const [variant, win] of [["main", window], ["loading", loadingWindow]]) {
    if (!win || win.isDestroyed() || JSON.stringify(previous[variant]) === JSON.stringify(resolved[variant])) continue;
    window_settings$1.applyNativeWindowSettings(win, resolved[variant], process.platform, node_os.release());
    const width = windowSettings[variant].width ?? window_settings.defaultWindowSizes[variant].width;
    const height = windowSettings[variant].height ?? window_settings.defaultWindowSizes[variant].height;
    const [actualWidth, actualHeight] = win.getSize();
    if (actualWidth !== width || actualHeight !== height) win.setSize(width, height);
    observeWindowSize(win, variant);
  }
  if (["main", "loading"].some((variant) => (previous[variant].width ?? window_settings.defaultWindowSizes[variant].width) !== (windowSettings[variant].width ?? window_settings.defaultWindowSizes[variant].width) || (previous[variant].height ?? window_settings.defaultWindowSizes[variant].height) !== (windowSettings[variant].height ?? window_settings.defaultWindowSizes[variant].height)))
    sendWindowSizes();
}
function sendWindowSizes() {
  const sizes = {
    mainWidth: windowSettings.main.width ?? window_settings.defaultWindowSizes.main.width,
    mainHeight: windowSettings.main.height ?? window_settings.defaultWindowSizes.main.height,
    loadingWidth: windowSettings.loading.width ?? window_settings.defaultWindowSizes.loading.width,
    loadingHeight: windowSettings.loading.height ?? window_settings.defaultWindowSizes.loading.height
  };
  const payload = message.WindowSizes.encode(message.WindowSizes.fromObject(sizes)).finish();
  send(frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE,
    operation: message.Command.COMMAND_WINDOW_SIZES,
    payload,
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SIZES,
    flags: receipt.MESSAGE_FLAG_NO_LOG | receipt.MESSAGE_FLAG_NO_CONSOLE
  }));
}
function observeWindowSize(win, variant) {
  if (win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
  const [width, height] = win.getSize();
  const current = windowSettings[variant];
  if (width === (current.width ?? window_settings.defaultWindowSizes[variant].width) && height === (current.height ?? window_settings.defaultWindowSizes[variant].height)) return;
  if (!Number.isInteger(width) || width < 1 || width > 1e5 || !Number.isInteger(height) || height < 1 || height > 1e5) {
    log_functions.electronError("Cannot record native window size: invalid dimensions.");
    return;
  }
  windowSettings = { ...windowSettings, [variant]: { ...current, width, height } };
  sendWindowSizes();
  const report = { variant, width, height, revision: ++windowSizeVersions[variant] };
  latestWindowSizes.set(variant, report);
  if (rendererState === "ready" && window && !window.isDestroyed())
    window.webContents.send("fray:window-size", report);
}
function finishLoadingShutdown() {
  if (loadingShutdownFinished) return;
  loadingShutdownFinished = true;
  clearTimeout(loadingShutdownTimer);
  ipc?.forgetNeighbor(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.LOADING_WINDOW_ID);
  const win = loadingWindow;
  loadingWindow = null;
  loadingState = "gone";
  if (win && !win.isDestroyed()) win.destroy();
  showMainWindowIfReady();
  finishShutdown();
}
function requestLoadingShutdown() {
  if (!loadingWindow || loadingWindow.isDestroyed() || loadingState === "stopped" || loadingState === "gone" || loadingState === "failed" && loadingThreads.length === 0) {
    finishLoadingShutdown();
    return;
  }
  if (!loadingShutdownRequested && (loadingState === "ready" || loadingState === "failed")) {
    loadingShutdownRequested = true;
    loadingWindow.webContents.send("fray:shutdown");
  }
}
function closeLoadingWindow() {
  if (loadingShutdownFinished || loadingShutdownTimer) return;
  loadingShutdownTimer = setTimeout(() => {
    log_functions.electronError("Loading renderer did not shut down within 1000ms; forcing the window closed.");
    finishLoadingShutdown();
  }, 1e3);
  requestLoadingShutdown();
}
function showMainWindowIfReady() {
  if (mainShown || shuttingDown || loadingShutdownTimer && !loadingShutdownFinished || !mainShowRequested || !mainDisplayReady || !window || window.isDestroyed()) return;
  mainShown = true;
  log_functions.electronInfo("Showing the window.");
  window.show();
}
function requestMainWindow() {
  if (shuttingDown) return;
  mainShowRequested = true;
  showMainWindowIfReady();
}
function closeMainWindow() {
  if (!window || window.isDestroyed()) {
    log_functions.electronWarn("Cannot close main window: it does not exist.");
    return;
  }
  if (mainCloseRequested) return;
  mainCloseRequested = true;
  mainShowRequested = false;
  mainShown = false;
  if (rendererState === "stopped" || rendererState === "gone" || rendererState === "failed" && rendererThreads.length === 0) {
    finishRendererShutdown();
    return;
  }
  rendererShutdownTimer = setTimeout(() => {
    log_functions.electronError("Renderer did not shut down within 1000ms; forcing the window closed.");
    finishRendererShutdown();
  }, 1e3);
  requestRendererShutdown();
}
function handleWindowCommand(operation, windowId, styleRegistry, windowSizes) {
  if (shuttingDown) {
    log_functions.electronWarn("Cannot control window during shutdown.");
    return;
  }
  const isLoading = windowId === window_ids.LOADING_WINDOW_ID;
  const win = isLoading ? loadingWindow : window;
  if (operation === message.Command.COMMAND_WINDOW_LAUNCH) {
    if (win && !win.isDestroyed()) {
      log_functions.electronWarn("Cannot launch window %d: it already exists.", windowId);
      return;
    }
    try {
      if (!windowSettingsLoaded) {
        const saved = window_settings.parseSavedWindowSizes(windowSizes);
        const styles = window_settings.windowSettingsFromRegistry(styleRegistry);
        windowSettings = saved ? {
          main: { ...styles.main, ...saved.main },
          loading: { ...styles.loading, ...saved.loading }
        } : styles;
        if (saved) {
          for (const variant of ["main", "loading"])
            latestWindowSizes.set(variant, { variant, ...saved[variant], revision: ++windowSizeVersions[variant] });
        }
        windowSettingsLoaded = true;
      }
      if (isLoading) createLoadingWindow();
      else createMainWindow();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      log_functions.electronError("Cannot launch window %d: %s", windowId, detail);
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
    log_functions.electronWarn("Cannot control window %d: it does not exist.", windowId);
    return;
  }
  if (isLoading && loadingShutdownTimer && !loadingShutdownFinished || !isLoading && mainCloseRequested) {
    log_functions.electronWarn("Cannot control window %d: it is closing.", windowId);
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
const MAX_HELD_LOG_LINES = 200;
const heldLogFrames = [];
function sendHeldLogFrames() {
  for (const frame of heldLogFrames.splice(0)) {
    try {
      ipc?.send(frame);
    } catch {
      return;
    }
  }
}
log_functions.setSink((level, text, consoleVisible) => {
  const frame = frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE,
    operation: message.Command.COMMAND_LOG_ENTRY,
    payload: message.LogEntry.encode(message.LogEntry.fromObject({ level, text })).finish(),
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY,
    flags: consoleVisible ? 0 : receipt.MESSAGE_FLAG_NO_CONSOLE,
    ttlMs: 5e3
  });
  if (!ipc) {
    if (!shuttingDown && heldLogFrames.length < MAX_HELD_LOG_LINES) heldLogFrames.push(frame);
    return;
  }
  try {
    ipc.send(frame);
  } catch {
  }
});
const requestPrompt = messages.requestPrompt;
const takePromptResult = messages.takePromptResult;
function connectToEngine() {
  if (!enginePort) {
    log_functions.electronError("FRAY_ENGINE_PORT is not set; start Electron through the engine.");
    return;
  }
  log_functions.electronInfo("Starting IPC threads.");
  ipc = new ipc_manager.IPCManager("127.0.0.1", enginePort, threads);
  sendHeldLogFrames();
  ipc.on("connected", () => {
    if (shuttingDown) return;
    messages.announceReady();
  });
  ipc.on("peer-ready", messages.onPeerReady);
  ipc.on("peer-unavailable", (kind, id) => {
    if (kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && id === window_ids.MAIN_WINDOW_ID)
      messages.cancelPrompts("Renderer is unavailable.");
  });
  ipc.on("message", messages.onMessage);
  ipc.on("renderer-frame", (frame, broadcast, id) => sendToRenderer(frame, broadcast, id));
}
function sendToRenderer(frame, broadcast = false, destinationId) {
  let prefix;
  try {
    prefix = message.decodePrefix(Buffer.from(frame instanceof ArrayBuffer ? new Uint8Array(frame) : frame));
  } catch (error) {
    log_functions.electronError("Cannot forward invalid renderer frame: %s", error.message);
    return;
  }
  const targetId = destinationId ?? prefix.destinationId;
  const candidates = [
    { id: window_ids.LOADING_WINDOW_ID, win: loadingWindow, state: loadingState },
    { id: window_ids.MAIN_WINDOW_ID, win: window, state: rendererState }
  ];
  for (const candidate of candidates) {
    if (broadcast && prefix.senderKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.senderId === candidate.id) continue;
    if (!broadcast && targetId !== candidate.id) continue;
    if (candidate.id === window_ids.LOADING_WINDOW_ID && loadingShutdownTimer) continue;
    if (!candidate.win || candidate.win.isDestroyed() || candidate.state !== "ready" || shuttingDown) {
      if (!broadcast && candidate.win && !candidate.win.isDestroyed() && !shuttingDown && candidate.state === "starting" && prefix.senderKind === SELF && message.isCommand(prefix, message.Command.COMMAND_REQUEST_READY)) {
        log_functions.electronLogOnlyInfo("Readiness probe skipped: renderer %d is starting.", candidate.id);
        continue;
      }
      if (!broadcast) log_functions.electronWarn("Cannot forward frame: renderer %d is not ready.", candidate.id);
      continue;
    }
    candidate.win.webContents.send("fray:frame", new Uint8Array(frame));
  }
  if (!broadcast && !candidates.some((candidate) => candidate.id === targetId))
    log_functions.electronWarn("Cannot forward frame: renderer %d does not exist.", targetId);
}
function requestRendererShutdown() {
  if (!window || window.isDestroyed() || rendererState === "stopped" || rendererState === "gone")
    return;
  if (!rendererShutdownRequested && (rendererState === "ready" || rendererState === "failed")) {
    rendererShutdownRequested = true;
    window.webContents.send("fray:shutdown");
  }
}
electron.ipcMain.on("fray:frame", (event, frame) => {
  const senderId = event.sender === loadingWindow?.webContents ? window_ids.LOADING_WINDOW_ID : event.sender === window?.webContents ? window_ids.MAIN_WINDOW_ID : void 0;
  if (senderId === void 0) {
    log_functions.electronError("Rejected frame from an unknown renderer.");
    return;
  }
  if (!(frame instanceof Uint8Array)) {
    log_functions.electronError("Rejected renderer frame: expected bytes.");
    return;
  }
  try {
    const prefix = message.decodePrefix(Buffer.from(frame));
    if (prefix.senderKind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId !== senderId)
      throw new Error("sender identity does not match the window.");
  } catch (error) {
    log_functions.electronError("Rejected renderer frame: %s", error.message);
    return;
  }
  if (!ipc || shuttingDown) {
    log_functions.electronError("Cannot route renderer frame: IPC is not available.");
    return;
  }
  try {
    ipc.routeRendererFrame(frame);
  } catch (error) {
    log_functions.electronError("Cannot route renderer frame: %s", error.message);
  }
});
electron.ipcMain.on("fray:choose-new-project-path", messages.onChooseNewProjectPath);
electron.ipcMain.on("fray:choose-application-preference-path", messages.onChooseApplicationPreferencePath);
electron.ipcMain.on("fray:choose-open-project-path", messages.onChooseOpenProjectPath);
electron.ipcMain.on("fray:reveal-path", (event, target) => {
  if (!window || event.sender !== window.webContents) {
    log_functions.electronError("Rejected reveal request from an unknown renderer.");
    return;
  }
  if (typeof target !== "string" || !path__namespace.isAbsolute(target) || !node_fs.existsSync(target)) {
    log_functions.electronError("Rejected reveal request: expected an existing absolute path.");
    return;
  }
  electron.shell.showItemInFolder(target);
});
const maxEntryMenuText = 1e6;
electron.ipcMain.on("fray:entry-menu", (event, text) => {
  if (!window || event.sender !== window.webContents) {
    log_functions.electronError("Rejected entry menu request from an unknown renderer.");
    return;
  }
  if (typeof text !== "string" || text.length > maxEntryMenuText) {
    log_functions.electronError("Rejected entry menu request: expected text of a sane length.");
    return;
  }
  electron.Menu.buildFromTemplate([
    { label: "Copy", enabled: text.length > 0, click: () => electron.clipboard.writeText(text) },
    { label: "Select All", click: () => window?.webContents.send("fray:console-select-all") }
  ]).popup({ window });
});
electron.ipcMain.on("fray:style-property-menu", (event, id, text, canPaste, editCss, textEditing, canReset, colorMenu) => {
  const owner = window;
  if (!owner || event.sender !== owner.webContents) {
    log_functions.electronError("Rejected property menu request from an unknown renderer.");
    return;
  }
  if (typeof id !== "string" || !id || id.length > 128 || typeof text !== "string" || text.length > maxEntryMenuText || typeof canPaste !== "boolean" || typeof editCss !== "boolean" || typeof textEditing !== "boolean" || typeof canReset !== "boolean" || colorMenu !== void 0 && !validColorFormatMenu(colorMenu)) {
    log_functions.electronError("Rejected property menu request: invalid identity, values, or menu state.");
    return;
  }
  const clipboardItems = textEditing ? [
    { role: "undo" },
    { role: "redo" },
    { type: "separator" },
    { role: "cut" },
    { role: "copy" },
    { role: "paste" },
    { role: "selectAll" }
  ] : [
    { label: "Copy", enabled: text.length > 0, click: () => electron.clipboard.writeText(text) },
    {
      label: "Paste",
      enabled: canPaste,
      click: () => {
        void electron.clipboard.readText().then((value) => {
          if (!owner.isDestroyed()) owner.webContents.send("fray:style-property-menu-action", id, "paste", value);
        }).catch((problem) => log_functions.electronError(`Could not read property clipboard: ${String(problem)}`));
      }
    },
    { label: "Select All", click: () => {
      if (!owner.isDestroyed()) owner.webContents.send("fray:style-property-menu-action", id, "select-all", "");
    } }
  ];
  electron.Menu.buildFromTemplate([
    ...clipboardItems,
    { type: "separator" },
    { label: editCss ? "Edit CSS" : "Use Graphical Control", click: () => {
      if (!owner.isDestroyed()) owner.webContents.send("fray:style-property-menu-action", id, "toggle-css", "");
    } },
    { label: "Reset", enabled: canReset, click: () => {
      if (!owner.isDestroyed()) owner.webContents.send("fray:style-property-menu-action", id, "reset", "");
    } },
    ...validColorFormatMenu(colorMenu) ? [{ type: "separator" }, colorFormatMenu(owner, colorMenu)] : []
  ]).popup({ window: owner });
});
electron.ipcMain.on("fray:drag-drop-list-menu", (event, id, canDelete, canCreateItem, canCreateSlot, insertKind) => {
  const owner = window;
  if (!owner || event.sender !== owner.webContents || typeof id !== "string" || !id || id.length > 256 || typeof canDelete !== "boolean" || typeof canCreateItem !== "boolean" || typeof canCreateSlot !== "boolean" || insertKind !== null && insertKind !== "item" && insertKind !== "layer") {
    log_functions.electronError("Rejected invalid drag-and-drop list menu request.");
    return;
  }
  const send2 = (action) => {
    if (!owner.isDestroyed()) owner.webContents.send("fray:drag-drop-list-menu-action", id, action);
  };
  electron.Menu.buildFromTemplate([
    ...insertKind ? [
      { label: `Add ${insertKind} above`, click: () => send2("insert-before") },
      { label: `Add ${insertKind} below`, click: () => send2("insert-after") },
      { type: "separator" }
    ] : [],
    { label: "Add item", enabled: canCreateItem, click: () => send2("create-item") },
    { label: "Insert slot", enabled: canCreateSlot, click: () => send2("create-slot") },
    { type: "separator" },
    { label: "Select All", click: () => send2("select-all") },
    { label: "Delete", enabled: canDelete, click: () => send2("delete") }
  ]).popup({ window: owner });
});
function validColorFormatMenu(value) {
  return !!value && typeof value === "object" && "id" in value && typeof value.id === "string" && value.id.length > 0 && value.id.length <= 128 && "format" in value && (value.format === "rgb" || value.format === "hsl");
}
function colorFormatMenu(owner, request) {
  return { label: "Color format", submenu: ["rgb", "hsl"].map((format) => ({
    label: format.toUpperCase(),
    type: "radio",
    checked: format === request.format,
    click: () => {
      if (!owner.isDestroyed()) owner.webContents.send("fray:color-field-format", request.id, format);
    }
  })) };
}
electron.ipcMain.on("fray:color-field-format-menu", (event, id, format) => {
  const owner = window;
  const request = { id, format };
  if (!owner || event.sender !== owner.webContents || !validColorFormatMenu(request)) {
    log_functions.electronError("Rejected invalid color format menu request.");
    return;
  }
  electron.Menu.buildFromTemplate([colorFormatMenu(owner, request)]).popup({ window: owner });
});
const panelCount = 5;
electron.ipcMain.on("fray:panel-menu", (event, report) => {
  if (!window || event.sender !== window.webContents) {
    log_functions.electronError("Rejected panel menu state from an unknown renderer.");
    return;
  }
  if (!report || typeof report.enabled !== "boolean" || typeof report.styleEditorVisible !== "boolean" || !Array.isArray(report.visible) || !report.visible.every((n) => Number.isInteger(n) && n >= 1 && n <= panelCount)) {
    log_functions.electronError("Rejected invalid panel menu state.");
    return;
  }
  const menu = electron.Menu.getApplicationMenu();
  const projectPreferences = menu?.getMenuItemById("project-preferences");
  if (projectPreferences) projectPreferences.enabled = report.enabled;
  const styleEditor = menu?.getMenuItemById("style-editor");
  if (styleEditor) styleEditor.checked = report.styleEditorVisible;
  for (let n = 1; n <= panelCount; n++) {
    const item = menu?.getMenuItemById(`panel-${n}`);
    if (!item) continue;
    item.enabled = report.enabled || n === 1;
    item.checked = item.enabled && report.visible.includes(n);
  }
});
electron.ipcMain.on("fray:renderer-state", (event, report) => {
  const isLoading = !!loadingWindow && event.sender === loadingWindow.webContents;
  if (!isLoading && (!window || event.sender !== window.webContents)) {
    log_functions.electronError("Rejected state from an unknown renderer.");
    return;
  }
  if (!report || !["starting", "ready", "stopping", "stopped", "failed"].includes(report.state) || !Array.isArray(report.threads) || !report.threads.every((name) => typeof name === "string")) {
    log_functions.electronError("Rejected invalid renderer thread state.");
    return;
  }
  if (isLoading) {
    loadingState = report.state;
    loadingThreads = report.threads;
    if (loadingState === "failed" && !loadingShutdownTimer && !shuttingDown) {
      log_functions.electronError("Loading Renderer messaging failed.");
      reportLoadingFailure("Loading window messaging failed.");
      finishLoadingShutdown();
      return;
    }
    if (loadingState !== "ready") ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.LOADING_WINDOW_ID);
    if (loadingState === "stopped" && loadingThreads.length) {
      log_functions.electronError("Loading renderer reported stopped with threads still running: %s.", loadingThreads.join(", "));
      loadingState = "failed";
    }
    if (loadingShutdownTimer) requestLoadingShutdown();
    return;
  }
  rendererState = report.state;
  if (rendererState === "ready" && window && !window.isDestroyed())
    for (const size of latestWindowSizes.values()) window.webContents.send("fray:window-size", size);
  if (rendererState === "failed") reportStartupFailure("Application Renderer messaging failed.");
  if (rendererState !== "ready") ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.MAIN_WINDOW_ID);
  rendererThreads = report.threads;
  if (rendererState === "stopped") {
    if (rendererThreads.length) {
      log_functions.electronError("Renderer reported stopped with threads still running: %s.", rendererThreads.join(", "));
      rendererState = "failed";
    } else {
      finishRendererShutdown();
    }
  }
  if (rendererState === "failed" && (shuttingDown || mainCloseRequested) && rendererThreads.length === 0) {
    log_functions.electronError("Renderer threads stopped after a failure; shutdown was not clean.");
    finishRendererShutdown();
  }
  if (shuttingDown || mainCloseRequested) requestRendererShutdown();
});
function createLoadingWindow() {
  loadingState = "starting";
  loadingThreads = [];
  loadingShutdownRequested = false;
  loadingShutdownFinished = false;
  loadingShutdownTimer = void 0;
  ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.LOADING_WINDOW_ID);
  const win = new electron.BrowserWindow({
    width: windowSettings.loading.width ?? window_settings.defaultWindowSizes.loading.width,
    height: windowSettings.loading.height ?? window_settings.defaultWindowSizes.loading.height,
    frame: false,
    closable: false,
    show: false,
    ...window_settings$1.windowCreationOptions(windowSettings.loading, process.platform),
    icon: applicationIcon.isEmpty() ? void 0 : applicationIcon,
    webPreferences: {
      preload: path__namespace.join(__dirname, "preload.js"),
      additionalArguments: [
        `--fray-window-id=${window_ids.LOADING_WINDOW_ID}`,
        ...window_settings$1.supportsWindowMaterial(process.platform, node_os.release()) ? ["--fray-window-material"] : []
      ],
      backgroundThrottling: false
    }
  });
  try {
    window_settings$1.applyNativeWindowSettings(win, windowSettings.loading, process.platform, node_os.release());
  } catch (error) {
    win.destroy();
    throw error;
  }
  loadingWindow = win;
  win.on("resize", () => observeWindowSize(win, "loading"));
  observeWindowSize(win, "loading");
  win.webContents.on("render-process-gone", (_event, details) => {
    if (loadingWindow !== win) return;
    log_functions.electronError("Loading renderer process exited (%s).", details.reason);
    reportLoadingFailure(`Loading window process exited (${details.reason}).`);
    loadingState = "gone";
    finishLoadingShutdown();
  });
  win.loadURL("http://localhost:5173/loading.html").catch((error) => {
    if (loadingWindow !== win) return;
    log_functions.electronError("Loading window failed to load: %s", error.message);
    reportLoadingFailure(`Loading window failed to load: ${error.message}`);
    loadingState = "gone";
    finishLoadingShutdown();
  });
}
function createMainWindow() {
  rendererState = "starting";
  rendererThreads = [];
  rendererShutdownRequested = false;
  rendererShutdownFinished = false;
  mainCloseRequested = false;
  mainShowRequested = false;
  mainShown = false;
  mainDisplayReady = false;
  ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.MAIN_WINDOW_ID);
  const win = new electron.BrowserWindow({
    width: windowSettings.main.width ?? window_settings.defaultWindowSizes.main.width,
    height: windowSettings.main.height ?? window_settings.defaultWindowSizes.main.height,
    frame: false,
    ...window_settings$1.windowCreationOptions(windowSettings.main, process.platform),
    show: false,
    icon: applicationIcon.isEmpty() ? void 0 : applicationIcon,
    webPreferences: {
      preload: path__namespace.join(__dirname, "preload.js"),
      additionalArguments: [
        `--fray-window-id=${window_ids.MAIN_WINDOW_ID}`,
        ...window_settings$1.supportsWindowMaterial(process.platform, node_os.release()) ? ["--fray-window-material"] : []
      ],
      backgroundThrottling: false
    }
  });
  try {
    window_settings$1.applyNativeWindowSettings(win, windowSettings.main, process.platform, node_os.release());
  } catch (error) {
    win.destroy();
    throw error;
  }
  if (process.platform === "darwin") {
    win.setWindowButtonVisibility(true);
  }
  window = win;
  win.on("resize", () => observeWindowSize(win, "main"));
  observeWindowSize(win, "main");
  win.once("ready-to-show", () => {
    if (window !== win || shuttingDown || rendererState === "failed" || rendererState === "gone") return;
    mainDisplayReady = true;
    send(frames.build({
      destination: ProcessKind.PROCESS_KIND_ENGINE,
      operation: message.Command.COMMAND_MAIN_FRAME_READY,
      flags: SILENT_FLAGS
    }));
    showMainWindowIfReady();
  });
  win.webContents.on("console-message", (event) => {
    if (/^\[RND\] \[(\w+)\] /.test(event.message)) return;
    if (event.level === "error") log_functions.electronError("Renderer: %s", event.message);
    else if (event.level === "warning") log_functions.electronWarn("Renderer: %s", event.message);
  });
  win.on("close", (event) => {
    if (!shutdownComplete) {
      event.preventDefault();
      electron.app.quit();
    }
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    if (window !== win) return;
    messages.cancelPrompts("Renderer process exited.");
    log_functions.electronError("Renderer process exited (%s); its threads could not report a clean shutdown.", details.reason);
    reportStartupFailure(`Application Renderer exited (${details.reason}).`);
    rendererState = "gone";
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.MAIN_WINDOW_ID);
    finishRendererShutdown();
  });
  win.webContents.on("did-start-navigation", (_event, _url, isSameDocument, isMainFrame) => {
    if (window !== win) return;
    if (!isMainFrame || isSameDocument) return;
    messages.cancelPrompts("Renderer navigated.");
    if (rendererState !== "starting" && rendererState !== "stopped" && rendererState !== "gone")
      log_functions.electronWarn("Renderer navigated without a coordinated worker shutdown.");
    rendererState = "starting";
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, window_ids.MAIN_WINDOW_ID);
    rendererThreads = [];
    rendererShutdownRequested = false;
    rendererShutdownFinished = false;
  });
  win.on("closed", () => {
    if (window !== win) return;
    if (rendererState !== "stopped" && rendererState !== "gone") {
      log_functions.electronError("Renderer window was destroyed before its threads reported a clean shutdown.");
      rendererState = "gone";
      finishRendererShutdown();
    }
  });
  win.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (window !== win) return;
    if (!isMainFrame) return;
    log_functions.electronError("Renderer failed to load (%d): %s.", code, description);
    reportStartupFailure(`Application window failed to load (${code}): ${description}`);
    mainDisplayReady = true;
    showMainWindowIfReady();
    if (rendererState === "starting" && rendererThreads.length === 0) {
      rendererState = "gone";
      finishRendererShutdown();
    }
  });
  win.loadURL("http://localhost:5173");
}
function beginShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  closeLoadingWindow();
  messages.cancelPrompts();
  if (!window || window.isDestroyed() || rendererState === "stopped" || rendererState === "gone")
    finishRendererShutdown();
  if (rendererState === "failed" && rendererThreads.length === 0) {
    log_functions.electronError("Renderer threads stopped after a failure; shutdown was not clean.");
    finishRendererShutdown();
  }
  if (!rendererShutdownFinished && !rendererShutdownTimer) {
    rendererShutdownTimer = setTimeout(() => {
      log_functions.electronError("Renderer did not shut down within 1000ms; forcing the window closed.");
      rendererState = "gone";
      if (window && !window.isDestroyed()) window.destroy();
      finishRendererShutdown();
    }, 1e3);
  }
  requestRendererShutdown();
  Promise.resolve().then(() => {
    if (!ipc) return;
    return ipc.close();
  }).catch((err) => {
    log_functions.electronError("Failed to stop IPC threads: %s", err.message);
  }).finally(() => {
    ipcShutdownFinished = true;
    finishShutdown();
  });
}
electron.app.on("before-quit", (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  if (shuttingDown) return;
  if (!ipc) {
    log_functions.electronError("Cannot request shutdown: Engine IPC is unavailable.");
    return;
  }
  if (!ipc.connected)
    log_functions.electronWarn("Engine is disconnected; the shutdown command will be queued locally.");
  log_functions.electronInfo("Requesting Engine shutdown.");
  send(frames.build({ operation: message.Command.COMMAND_QUIT, destination: ProcessKind.PROCESS_KIND_ENGINE }));
});
const sendHistoryStep = (direction) => {
  if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
    log_functions.electronWarn(`Cannot ${direction}: renderer is not ready.`);
    return;
  }
  window.webContents.send("fray:history-step", direction);
};
electron.app.whenReady().then(() => {
  if (process.platform === "darwin") {
    if (!electron.app.dock) log_functions.electronError("Cannot set the Fray Dock icon: Dock is unavailable.");
    else if (!applicationIcon.isEmpty()) electron.app.dock.setIcon(applicationIcon);
  }
  const menu = [
    {
      label: "File",
      submenu: [
        /** Forward the New Project menu action when Renderer is ready. */
        { label: "New Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot create project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:new-project");
        } },
        /** Forward the Open Project menu action when Renderer is ready. */
        { label: "Open Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot open project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:open-project");
        } },
        /** Open the built-in application preferences panel. */
        { label: "Application Preferences", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot open application preferences: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:application-preferences");
        } },
        /** Open preferences for the renderer's active project. */
        { id: "project-preferences", label: "Project Preferences", enabled: false, click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot open project preferences: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:project-preferences");
        } },
        /** Forward a non-packaging project close request when Renderer is ready. */
        { label: "Close Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot close project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:close-project", false);
        } },
        /** Forward a packaging project close request when Renderer is ready. */
        { label: "Package Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot package project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:close-project", true);
        } }
      ]
    },
    {
      label: "Edit",
      submenu: [
        // Custom items rather than roles so the renderer decides between text editing and project history.
        /** Send undo through the renderer's project-history path rather than Electron's text role. */
        { label: "Undo", accelerator: "CmdOrCtrl+Z", click: () => sendHistoryStep("undo") },
        /** Send redo through the renderer's project-history path rather than Electron's text role. */
        { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", click: () => sendHistoryStep("redo") },
        { type: "separator" },
        // Roles give focused text fields the platform's clipboard and select-all shortcuts.
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "Panel",
      /** Build menu items for the Console and numbered panels.
       * @param _ Unused array slot; only the panel index determines each item.
       * @param index Zero-based panel index; the first item opens the Console.
       */
      submenu: [...Array.from({ length: panelCount }, (_, index) => ({
        id: `panel-${index + 1}`,
        label: index === 0 ? "Console" : `Panel ${index + 1}`,
        type: "checkbox",
        enabled: false,
        checked: false,
        /** Forward this panel's one-based number to Renderer when it is ready. */
        click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot toggle panel: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:toggle-panel", index + 1);
        }
      })), {
        id: "style-editor",
        label: "Style Editor",
        type: "checkbox",
        checked: false,
        /** Opens the built-in application Style Editor. */
        click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_functions.electronWarn("Cannot open Style Editor: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:style-editor");
        }
      }]
    }
  ];
  if (process.platform === "darwin") {
    menu.unshift({ label: electron.app.name, submenu: [{ role: "quit" }] });
  }
  electron.Menu.setApplicationMenu(electron.Menu.buildFromTemplate(menu));
  connectToEngine();
});
electron.app.on("window-all-closed", () => {
  log_functions.electronInfo("All windows are closed.");
});
exports.requestPrompt = requestPrompt;
exports.takePromptResult = takePromptResult;
//# sourceMappingURL=main.js.map
