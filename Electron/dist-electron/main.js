"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const electron = require("electron");
const node_fs = require("node:fs");
const path = require("node:path");
const log_manager = require("./log_manager.js");
const ipc_manager = require("./ipc_manager.js");
const thread_manager = require("./thread_manager.js");
const message = require("./message.js");
const message_handler = require("./message_handler.js");
const frame_builder = require("./shared/frame_builder.js");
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
log_manager.electronInfo("Starting Electron.");
const enginePort = Number(process.env.FRAY_ENGINE_PORT);
const threads = new thread_manager.ThreadManager();
let ipc = null;
let shuttingDown = false;
let shutdownComplete = false;
const frames = frame_builder.createFrameBuilder(SELF, 1, message.buildFrame, message.processName);
let window = null;
let rendererState = "starting";
let rendererThreads = [];
let rendererShutdownRequested = false;
let rendererShutdownFinished = false;
let ipcShutdownFinished = false;
let rendererShutdownTimer;
function finishShutdown() {
  if (!shuttingDown || !rendererShutdownFinished || !ipcShutdownFinished || shutdownComplete) return;
  shutdownComplete = true;
  electron.app.quit();
}
function finishRendererShutdown() {
  rendererShutdownFinished = true;
  clearTimeout(rendererShutdownTimer);
  finishShutdown();
}
function send(frame) {
  if (!ipc || shuttingDown) {
    log_manager.electronWarn("Cannot send: IPC is not available.");
    return;
  }
  try {
    ipc.send(frame);
  } catch (error) {
    log_manager.electronWarn("Cannot send: %s", error.message);
  }
}
const messages = message_handler.createMessageHandler(frames, send, (frame) => {
  if (!ipc || shuttingDown) throw new Error("Cannot send prompt: IPC is not available.");
  ipc.send(frame);
}, () => window, () => shuttingDown, beginShutdown);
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
log_manager.setSink((level, text) => {
  const frame = frames.build({
    destination: ProcessKind.PROCESS_KIND_ENGINE,
    operation: message.Command.COMMAND_LOG_ENTRY,
    payload: message.LogEntry.encode(message.LogEntry.fromObject({ level, text })).finish(),
    payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
    messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY,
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
    log_manager.electronError("FRAY_ENGINE_PORT is not set; start Electron through the engine.");
    return;
  }
  log_manager.electronInfo("Starting IPC threads.");
  ipc = new ipc_manager.IPCManager("127.0.0.1", enginePort, threads);
  sendHeldLogFrames();
  ipc.on("connected", () => {
    if (shuttingDown) return;
    messages.announceReady();
  });
  ipc.on("peer-ready", messages.onPeerReady);
  ipc.on("peer-unavailable", (kind) => {
    if (kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER)
      messages.cancelPrompts("Renderer is unavailable.");
  });
  ipc.on("message", messages.onMessage);
  ipc.on("renderer-frame", (frame, broadcast) => sendToRenderer(frame, broadcast));
}
function sendToRenderer(frame, broadcast = false) {
  if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
    if (!broadcast) log_manager.electronWarn("Cannot forward frame: renderer is not ready.");
    return;
  }
  window.webContents.send("fray:frame", new Uint8Array(frame));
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
  if (!window || event.sender !== window.webContents) {
    log_manager.electronError("Rejected frame from an unknown renderer.");
    return;
  }
  if (!(frame instanceof Uint8Array)) {
    log_manager.electronError("Rejected renderer frame: expected bytes.");
    return;
  }
  if (!ipc || shuttingDown) {
    log_manager.electronError("Cannot route renderer frame: IPC is not available.");
    return;
  }
  try {
    ipc.routeRendererFrame(frame);
  } catch (error) {
    log_manager.electronError("Cannot route renderer frame: %s", error.message);
  }
});
electron.ipcMain.on("fray:choose-new-project-path", messages.onChooseNewProjectPath);
electron.ipcMain.on("fray:choose-open-project-path", messages.onChooseOpenProjectPath);
electron.ipcMain.on("fray:reveal-path", (event, target) => {
  if (!window || event.sender !== window.webContents) {
    log_manager.electronError("Rejected reveal request from an unknown renderer.");
    return;
  }
  if (typeof target !== "string" || !path__namespace.isAbsolute(target) || !node_fs.existsSync(target)) {
    log_manager.electronError("Rejected reveal request: expected an existing absolute path.");
    return;
  }
  electron.shell.showItemInFolder(target);
});
const maxEntryMenuText = 1e6;
electron.ipcMain.on("fray:entry-menu", (event, text) => {
  if (!window || event.sender !== window.webContents) {
    log_manager.electronError("Rejected entry menu request from an unknown renderer.");
    return;
  }
  if (typeof text !== "string" || text.length > maxEntryMenuText) {
    log_manager.electronError("Rejected entry menu request: expected text of a sane length.");
    return;
  }
  electron.Menu.buildFromTemplate([
    { label: "Copy", enabled: text.length > 0, click: () => electron.clipboard.writeText(text) },
    { label: "Select All", click: () => window?.webContents.send("fray:console-select-all") }
  ]).popup({ window });
});
const panelCount = 5;
electron.ipcMain.on("fray:panel-menu", (event, report) => {
  if (!window || event.sender !== window.webContents) {
    log_manager.electronError("Rejected panel menu state from an unknown renderer.");
    return;
  }
  if (!report || typeof report.enabled !== "boolean" || !Array.isArray(report.visible) || !report.visible.every((n) => Number.isInteger(n) && n >= 1 && n <= panelCount)) {
    log_manager.electronError("Rejected invalid panel menu state.");
    return;
  }
  const menu = electron.Menu.getApplicationMenu();
  for (let n = 1; n <= panelCount; n++) {
    const item = menu?.getMenuItemById(`panel-${n}`);
    if (!item) continue;
    item.enabled = report.enabled || n === 1;
    item.checked = item.enabled && report.visible.includes(n);
  }
});
electron.ipcMain.on("fray:renderer-state", (event, report) => {
  if (!window || event.sender !== window.webContents) {
    log_manager.electronError("Rejected state from an unknown renderer.");
    return;
  }
  if (!report || !["starting", "ready", "stopping", "stopped", "failed"].includes(report.state) || !Array.isArray(report.threads) || !report.threads.every((name) => typeof name === "string")) {
    log_manager.electronError("Rejected invalid renderer thread state.");
    return;
  }
  rendererState = report.state;
  if (rendererState !== "ready") ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
  rendererThreads = report.threads;
  if (rendererState === "stopped") {
    if (rendererThreads.length) {
      log_manager.electronError("Renderer reported stopped with threads still running: %s.", rendererThreads.join(", "));
      rendererState = "failed";
    } else {
      finishRendererShutdown();
    }
  }
  if (rendererState === "failed" && shuttingDown && rendererThreads.length === 0) {
    log_manager.electronError("Renderer threads stopped after a failure; shutdown was not clean.");
    finishRendererShutdown();
  }
  if (shuttingDown) requestRendererShutdown();
});
const createWindow = () => {
  const win = new electron.BrowserWindow({
    width: 1280,
    height: 720,
    frame: false,
    backgroundColor: "#000000",
    show: false,
    webPreferences: {
      preload: path__namespace.join(__dirname, "preload.js"),
      backgroundThrottling: false
    }
  });
  if (process.platform === "darwin") win.setWindowButtonVisibility(true);
  window = win;
  let shown = false;
  const showWindow = () => {
    if (shown || shuttingDown) return;
    shown = true;
    win.show();
  };
  win.once("ready-to-show", showWindow);
  win.webContents.on("console-message", (event) => {
    if (/^\[RND\] \[(\w+)\] /.test(event.message)) return;
    if (event.level === "error") log_manager.electronError("Renderer: %s", event.message);
    else if (event.level === "warning") log_manager.electronWarn("Renderer: %s", event.message);
  });
  win.on("close", (event) => {
    if (!shutdownComplete) {
      event.preventDefault();
      electron.app.quit();
    }
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    messages.cancelPrompts("Renderer process exited.");
    log_manager.electronError("Renderer process exited (%s); its threads could not report a clean shutdown.", details.reason);
    rendererState = "gone";
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
    finishRendererShutdown();
  });
  win.webContents.on("did-start-navigation", (_event, _url, isSameDocument, isMainFrame) => {
    if (!isMainFrame || isSameDocument) return;
    messages.cancelPrompts("Renderer navigated.");
    if (rendererState !== "starting" && rendererState !== "stopped" && rendererState !== "gone")
      log_manager.electronWarn("Renderer navigated without a coordinated worker shutdown.");
    rendererState = "starting";
    ipc?.markNotReady(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
    rendererThreads = [];
    rendererShutdownRequested = false;
    rendererShutdownFinished = false;
  });
  win.on("closed", () => {
    if (rendererState !== "stopped" && rendererState !== "gone") {
      log_manager.electronError("Renderer window was destroyed before its threads reported a clean shutdown.");
      rendererState = "gone";
      finishRendererShutdown();
    }
  });
  win.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame) return;
    log_manager.electronError("Renderer failed to load (%d): %s.", code, description);
    showWindow();
    if (rendererState === "starting" && rendererThreads.length === 0) {
      rendererState = "gone";
      finishRendererShutdown();
    }
  });
  win.loadURL("http://localhost:5173");
  connectToEngine();
};
function beginShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  messages.cancelPrompts();
  if (!window || window.isDestroyed() || rendererState === "stopped" || rendererState === "gone")
    finishRendererShutdown();
  if (rendererState === "failed" && rendererThreads.length === 0) {
    log_manager.electronError("Renderer threads stopped after a failure; shutdown was not clean.");
    finishRendererShutdown();
  }
  if (!rendererShutdownFinished) {
    rendererShutdownTimer = setTimeout(() => {
      log_manager.electronError("Renderer did not shut down within 1000ms; forcing the window closed.");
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
    log_manager.electronError("Failed to stop IPC threads: %s", err.message);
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
    log_manager.electronError("Cannot request shutdown: Engine IPC is unavailable.");
    return;
  }
  if (!ipc.connected)
    log_manager.electronWarn("Engine is disconnected; the shutdown command will be queued locally.");
  log_manager.electronInfo("Requesting Engine shutdown.");
  send(frames.build({ operation: message.Command.COMMAND_QUIT, destination: ProcessKind.PROCESS_KIND_ENGINE }));
});
const sendHistoryStep = (direction) => {
  if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
    log_manager.electronWarn(`Cannot ${direction}: renderer is not ready.`);
    return;
  }
  window.webContents.send("fray:history-step", direction);
};
electron.app.whenReady().then(() => {
  const menu = [
    {
      label: "File",
      submenu: [
        /** Forward the New Project menu action when Renderer is ready. */
        { label: "New Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_manager.electronWarn("Cannot create project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:new-project");
        } },
        /** Forward the Open Project menu action when Renderer is ready. */
        { label: "Open Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_manager.electronWarn("Cannot open project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:open-project");
        } },
        { label: "Project Preferences", enabled: false },
        /** Forward a non-packaging project close request when Renderer is ready. */
        { label: "Close Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_manager.electronWarn("Cannot close project: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:close-project", false);
        } },
        /** Forward a packaging project close request when Renderer is ready. */
        { label: "Package Project", click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_manager.electronWarn("Cannot package project: renderer is not ready.");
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
        { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", click: () => sendHistoryStep("redo") }
      ]
    },
    {
      label: "Panel",
      /** Build one checkbox menu item per numbered panel.
       * @param _ Unused array slot; only the panel index determines each item.
       * @param index Zero-based array index used to derive the visible one-based panel number.
       */
      submenu: Array.from({ length: panelCount }, (_, index) => ({
        id: `panel-${index + 1}`,
        label: `Panel ${index + 1}`,
        type: "checkbox",
        enabled: false,
        checked: false,
        /** Forward this panel's one-based number to Renderer when it is ready. */
        click: () => {
          if (!window || window.isDestroyed() || rendererState !== "ready" || shuttingDown) {
            log_manager.electronWarn("Cannot toggle panel: renderer is not ready.");
            return;
          }
          window.webContents.send("fray:toggle-panel", index + 1);
        }
      }))
    }
  ];
  if (process.platform === "darwin") {
    menu.unshift({ label: electron.app.name, submenu: [{ role: "quit" }] });
  }
  electron.Menu.setApplicationMenu(electron.Menu.buildFromTemplate(menu));
  log_manager.electronInfo("Showing the window.");
  createWindow();
});
electron.app.on("window-all-closed", () => {
  log_manager.electronInfo("Exiting Electron.");
  electron.app.quit();
});
exports.requestPrompt = requestPrompt;
exports.takePromptResult = takePromptResult;
//# sourceMappingURL=main.js.map
