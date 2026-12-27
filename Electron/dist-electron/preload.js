"use strict";
const electron = require("electron");
const windowArgument = process.argv.find((argument) => argument.startsWith("--fray-window-id="));
if (!windowArgument || !/^--fray-window-id=(0|[1-9]\d*)$/.test(windowArgument))
  throw new Error("Renderer window ID is missing or invalid.");
const windowId = Number(windowArgument.slice("--fray-window-id=".length));
if (!Number.isSafeInteger(windowId) || windowId > 4294967295)
  throw new Error("Renderer window ID is out of range.");
electron.contextBridge.exposeInMainWorld("platform", process.platform);
electron.contextBridge.exposeInMainWorld("windowCapabilities", {
  backgroundMaterial: process.argv.includes("--fray-window-material")
});
electron.contextBridge.exposeInMainWorld("versions", {
  /** Return the Node.js version embedded in Electron.
   * @returns Runtime version string.
   */
  node: () => process.versions.node,
  /** Return the Chromium version embedded in Electron.
   * @returns Runtime version string.
   */
  chrome: () => process.versions.chrome,
  /** Return the Electron runtime version.
   * @returns Runtime version string.
   */
  electron: () => process.versions.electron
});
const frayBridge = {
  windowId,
  /** Send a frame from Renderer to Main without waiting for routing.
   * @param frame Complete frame bytes to transfer over IPC.
   * @returns Nothing; IPC delivery is asynchronous.
   */
  sendFrame: (frame) => electron.ipcRenderer.send("fray:frame", frame),
  /** Report renderer lifecycle state and active worker names to Main.
   * @param state Current renderer state.
   * @param threads Names of renderer workers currently owned by this process.
   * @returns Nothing; Main processes the state report asynchronously.
   */
  reportState: (state, threads) => electron.ipcRenderer.send("fray:renderer-state", { state, threads }),
  /** Subscribe to routed protocol frames and return an unsubscribe function.
   * @param handler Receives frame bytes delivered from Main.
   * @returns A function that removes this IPC listener.
   */
  onFrame: (handler) => {
    const listener = (_event, frame) => handler(frame);
    electron.ipcRenderer.on("fray:frame", listener);
    return () => electron.ipcRenderer.removeListener("fray:frame", listener);
  },
  /** Routes native window size observations without exposing Electron events. @param handler Size listener. @returns Unsubscribe function. */
  onWindowSize: (handler) => {
    const listener = (_event, report) => handler(report);
    electron.ipcRenderer.on("fray:window-size", listener);
    return () => electron.ipcRenderer.removeListener("fray:window-size", listener);
  },
  /** Subscribe to the coordinated shutdown request from Main.
   * @param handler Work to invoke when shutdown is requested.
   * @returns A function that removes this IPC listener.
   */
  onShutdown: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:shutdown", listener);
    return () => electron.ipcRenderer.removeListener("fray:shutdown", listener);
  },
  /** Subscribe to Main's request to start creating a project.
   * @param handler Work to invoke when the menu action arrives.
   * @returns A function that removes this IPC listener.
   */
  onNewProject: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:new-project", listener);
    return () => electron.ipcRenderer.removeListener("fray:new-project", listener);
  },
  /** Ask Main to open the save dialog, optionally rooted at the previous project path.
   * @param previousPath Current path used to choose a default directory, when available.
   * @param defaultFolder Configured project folder used when there is no previous path.
   * @returns Nothing; Main opens the dialog asynchronously and later emits its result.
   */
  chooseNewProjectPath: (previousPath, defaultFolder) => electron.ipcRenderer.send("fray:choose-new-project-path", previousPath, defaultFolder),
  /** Subscribe to the result of a new-project path selection.
   * @param handler Receives the selection result or error returned by Main.
   * @returns A function that removes this IPC listener.
   */
  onNewProjectPath: (handler) => {
    const listener = (_event, result) => handler(result);
    electron.ipcRenderer.on("fray:new-project-path", listener);
    return () => electron.ipcRenderer.removeListener("fray:new-project-path", listener);
  },
  /** Subscribe to Main's request to start opening a project.
   * @param handler Work to invoke when the menu action arrives.
   * @returns A function that removes this IPC listener.
   */
  onOpenProject: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:open-project", listener);
    return () => electron.ipcRenderer.removeListener("fray:open-project", listener);
  },
  /** Ask Main to open a project picker for the requested entry kind.
   * @param kind Requested archive, folder, or platform-supported combined picker.
   * @returns Nothing; Main opens the picker asynchronously and later emits its result.
   */
  chooseOpenProjectPath: (kind) => electron.ipcRenderer.send("fray:choose-open-project-path", kind),
  /** Subscribe to the result of an open-project path selection.
   * @param handler Receives the selected project descriptor or error from Main.
   * @returns A function that removes this IPC listener.
   */
  onOpenProjectPath: (handler) => {
    const listener = (_event, result) => handler(result);
    electron.ipcRenderer.on("fray:open-project-path", listener);
    return () => electron.ipcRenderer.removeListener("fray:open-project-path", listener);
  },
  /** Report panel-menu availability and checked panel numbers to Main.
   * @param enabled Whether panel menu items may be selected.
   * @param visible One-based panel numbers currently visible in the renderer.
   * @param styleEditorVisible Whether the Style Editor is currently visible.
   * @returns Nothing; Main synchronizes its menu state asynchronously.
   */
  reportPanelMenu: (enabled, visible, styleEditorVisible) => electron.ipcRenderer.send("fray:panel-menu", { enabled, visible, styleEditorVisible }),
  /** Subscribe to a request to toggle a one-based panel number.
   * @param handler Receives the selected panel number.
   * @returns A function that removes this IPC listener.
   */
  onTogglePanel: (handler) => {
    const listener = (_event, panel) => handler(panel);
    electron.ipcRenderer.on("fray:toggle-panel", listener);
    return () => electron.ipcRenderer.removeListener("fray:toggle-panel", listener);
  },
  /** Subscribes to the native application preferences menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onApplicationPreferences: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:application-preferences", listener);
    return () => electron.ipcRenderer.removeListener("fray:application-preferences", listener);
  },
  /** Subscribes to the native Style Editor menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onStyleEditor: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:style-editor", listener);
    return () => electron.ipcRenderer.removeListener("fray:style-editor", listener);
  },
  /** Subscribes to the native project preferences menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onProjectPreferences: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:project-preferences", listener);
    return () => electron.ipcRenderer.removeListener("fray:project-preferences", listener);
  },
  /** Requests a native preferences picker. @param kind Folder or existing application database. */
  chooseApplicationPreferencePath: (kind) => electron.ipcRenderer.send("fray:choose-application-preference-path", kind),
  /** Subscribes to preference picker results. @param handler Result listener. @returns Unsubscribe function. */
  onApplicationPreferencePath: (handler) => {
    const listener = (_event, kind, result) => handler(kind, result);
    electron.ipcRenderer.on("fray:application-preference-path", listener);
    return () => electron.ipcRenderer.removeListener("fray:application-preference-path", listener);
  },
  /** Subscribe to an undo or redo request from Main's Edit menu.
   * @param handler Receives the requested history direction.
   * @returns A function that removes this IPC listener.
   */
  onHistoryStep: (handler) => {
    const listener = (_event, direction) => handler(direction);
    electron.ipcRenderer.on("fray:history-step", listener);
    return () => electron.ipcRenderer.removeListener("fray:history-step", listener);
  },
  /** Ask Main to reveal an existing absolute path in the file manager.
   * @param path Absolute path to reveal; Main validates it before use.
   * @returns Nothing; Main asks the operating system to reveal the path asynchronously.
   */
  revealPath: (path) => electron.ipcRenderer.send("fray:reveal-path", path),
  /** Ask Main to pop up the native Console entry menu.
   * @param text Text that the menu's Copy item places on the clipboard; empty disables Copy.
   * @returns Nothing; Main shows the menu and copies on its own.
   */
  showEntryMenu: (text) => electron.ipcRenderer.send("fray:entry-menu", text),
  /** Opens the native property selection menu. @param id Menu identity. @param text Values to copy. @param canPaste Whether values can be pasted. @param editCss Whether the mode action switches to CSS. @param textEditing Whether to show text-editing actions. @param canReset Whether selected values can be reset. */
  showStylePropertyMenu: (id, text, canPaste, editCss, textEditing, canReset, colorMenu) => electron.ipcRenderer.send("fray:style-property-menu", id, text, canPaste, editCss, textEditing, canReset, colorMenu),
  /** Receives independent property menu actions. @param handler Action listener. @returns Listener cleanup. */
  onStylePropertyMenuAction: (handler) => {
    const listener = (_event, id, action, text) => handler(id, action, text);
    electron.ipcRenderer.on("fray:style-property-menu-action", listener);
    return () => electron.ipcRenderer.removeListener("fray:style-property-menu-action", listener);
  },
  /** Opens a reusable list's native menu. @param id Menu identity. @param canDelete Whether selected slots can be deleted. @param canCreateItem Whether an empty slot can be filled. @param canCreateSlot Whether slots can be inserted. @param insertKind Item kind for insertion actions, or null. */
  showDragDropListMenu: (id, canDelete, canCreateItem, canCreateSlot, insertKind) => electron.ipcRenderer.send("fray:drag-drop-list-menu", id, canDelete, canCreateItem, canCreateSlot, insertKind),
  /** Receives independently addressed list actions. @param handler Action listener. @returns Listener cleanup. */
  onDragDropListMenuAction: (handler) => {
    const listener = (_event, id, action) => handler(id, action);
    electron.ipcRenderer.on("fray:drag-drop-list-menu-action", listener);
    return () => electron.ipcRenderer.removeListener("fray:drag-drop-list-menu-action", listener);
  },
  /** Opens the independent native format menu. @param id Color field identity. @param format Current format. */
  showColorFieldFormatMenu: (id, format) => electron.ipcRenderer.send("fray:color-field-format-menu", id, format),
  /** Receives color format choices. @param handler Selection listener. @returns Listener cleanup. */
  onColorFieldFormat: (handler) => {
    const listener = (_event, id, format) => handler(id, format);
    electron.ipcRenderer.on("fray:color-field-format", listener);
    return () => electron.ipcRenderer.removeListener("fray:color-field-format", listener);
  },
  /** Subscribe to the Console menu's Select All request.
   * @param handler Called when the user chooses Select All.
   * @returns A function that removes this IPC listener.
   */
  onConsoleSelectAll: (handler) => {
    const listener = () => handler();
    electron.ipcRenderer.on("fray:console-select-all", listener);
    return () => electron.ipcRenderer.removeListener("fray:console-select-all", listener);
  },
  /** Subscribe to a request to close the current project, optionally packaging it.
   * @param handler Receives whether packaging was requested.
   * @returns A function that removes this IPC listener.
   */
  onCloseProject: (handler) => {
    const listener = (_event, packageProject) => handler(packageProject);
    electron.ipcRenderer.on("fray:close-project", listener);
    return () => electron.ipcRenderer.removeListener("fray:close-project", listener);
  }
};
electron.contextBridge.exposeInMainWorld("frayBridge", frayBridge);
//# sourceMappingURL=preload.js.map
