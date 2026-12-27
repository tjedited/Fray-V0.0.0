/**
 * Installs the context-isolated bridge used by renderer windows to communicate with Main.
 * Renderer code needs a narrow IPC boundary without direct access to Electron or Node internals.
 * The preload validates its window ID and publishes frame transport, lifecycle reporting, and native
 * UI actions through context isolation, like a controlled service window between two rooms.
 * See {@link frayBridge} for the exposed operations.
 * @module
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { DragDropListMenuAction, FrayBridge, RendererState } from '../shared/types';

/** Window identity supplied through BrowserWindow's additionalArguments. */
const windowArgument = process.argv.find((argument) => argument.startsWith('--fray-window-id='));
if (!windowArgument || !/^--fray-window-id=(0|[1-9]\d*)$/.test(windowArgument))
  throw new Error('Renderer window ID is missing or invalid.');
/** Numeric window identity validated before the bridge is exposed. */
const windowId = Number(windowArgument.slice('--fray-window-id='.length));
if (!Number.isSafeInteger(windowId) || windowId > 0xffffffff)
  throw new Error('Renderer window ID is out of range.');

/** Expose the host-operating-system platform string to the renderer. */
contextBridge.exposeInMainWorld('platform', process.platform);
/** Expose native appearance capabilities without exposing operating-system APIs. */
contextBridge.exposeInMainWorld('windowCapabilities', {
  backgroundMaterial: process.argv.includes('--fray-window-material'),
});

/** Expose runtime version accessors without exposing Node.js APIs to the renderer. */
contextBridge.exposeInMainWorld('versions', {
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

/**
 * Provides the narrow IPC facade exposed to the renderer through context isolation.
 * Each method sends a named request or installs a listener without exposing Electron events directly.
 * It acts like a service window with a fixed set of forms and unsubscribe handles.
 * See {@link FrayBridge} for the shared contract.
 */
const frayBridge: FrayBridge = {
  windowId,
  /** Send a frame from Renderer to Main without waiting for routing.
   * @param frame Complete frame bytes to transfer over IPC.
   * @returns Nothing; IPC delivery is asynchronous.
   */
  sendFrame: (frame) => ipcRenderer.send('fray:frame', frame),
  /** Report renderer lifecycle state and active worker names to Main.
   * @param state Current renderer state.
   * @param threads Names of renderer workers currently owned by this process.
   * @returns Nothing; Main processes the state report asynchronously.
   */
  reportState: (state: RendererState, threads) => ipcRenderer.send('fray:renderer-state', { state, threads }),
  /** Subscribe to routed protocol frames and return an unsubscribe function.
   * @param handler Receives frame bytes delivered from Main.
   * @returns A function that removes this IPC listener.
   */
  onFrame: (handler) => {
    /** Strip Electron's event argument and pass the frame to the registered callback. */
    const listener = (_event: unknown, frame: Uint8Array) => handler(frame);
    ipcRenderer.on('fray:frame', listener);
    return () => ipcRenderer.removeListener('fray:frame', listener);
  },
  /** Routes native window size observations without exposing Electron events. @param handler Size listener. @returns Unsubscribe function. */
  onWindowSize: (handler) => {
    const listener = (_event: unknown, report: Parameters<typeof handler>[0]) => handler(report);
    ipcRenderer.on('fray:window-size', listener);
    return () => ipcRenderer.removeListener('fray:window-size', listener);
  },
  /** Subscribe to the coordinated shutdown request from Main.
   * @param handler Work to invoke when shutdown is requested.
   * @returns A function that removes this IPC listener.
   */
  onShutdown: (handler) => {
    /** Invoke the registered no-argument callback when this IPC event arrives. */
    const listener = () => handler();
    ipcRenderer.on('fray:shutdown', listener);
    return () => ipcRenderer.removeListener('fray:shutdown', listener);
  },
  /** Subscribe to Main's request to start creating a project.
   * @param handler Work to invoke when the menu action arrives.
   * @returns A function that removes this IPC listener.
   */
  onNewProject: (handler) => {
    /** Invoke the registered callback when Main requests project creation. */
    const listener = () => handler();
    ipcRenderer.on('fray:new-project', listener);
    return () => ipcRenderer.removeListener('fray:new-project', listener);
  },
  /** Ask Main to open the save dialog, optionally rooted at the previous project path.
   * @param previousPath Current path used to choose a default directory, when available.
   * @param defaultFolder Configured project folder used when there is no previous path.
   * @returns Nothing; Main opens the dialog asynchronously and later emits its result.
   */
  chooseNewProjectPath: (previousPath, defaultFolder) => ipcRenderer.send('fray:choose-new-project-path', previousPath, defaultFolder),
  /** Subscribe to the result of a new-project path selection.
   * @param handler Receives the selection result or error returned by Main.
   * @returns A function that removes this IPC listener.
   */
  onNewProjectPath: (handler) => {
    /** Forward Main's path-selection result without exposing the Electron event. */
    const listener = (_event: unknown, result: Parameters<typeof handler>[0]) => handler(result);
    ipcRenderer.on('fray:new-project-path', listener);
    return () => ipcRenderer.removeListener('fray:new-project-path', listener);
  },
  /** Subscribe to Main's request to start opening a project.
   * @param handler Work to invoke when the menu action arrives.
   * @returns A function that removes this IPC listener.
   */
  onOpenProject: (handler) => {
    /** Invoke the registered callback when Main requests project opening. */
    const listener = () => handler();
    ipcRenderer.on('fray:open-project', listener);
    return () => ipcRenderer.removeListener('fray:open-project', listener);
  },
  /** Ask Main to open a project picker for the requested entry kind.
   * @param kind Requested archive, folder, or platform-supported combined picker.
   * @returns Nothing; Main opens the picker asynchronously and later emits its result.
   */
  chooseOpenProjectPath: (kind) => ipcRenderer.send('fray:choose-open-project-path', kind),
  /** Subscribe to the result of an open-project path selection.
   * @param handler Receives the selected project descriptor or error from Main.
   * @returns A function that removes this IPC listener.
   */
  onOpenProjectPath: (handler) => {
    /** Forward Main's selected project descriptor or error without exposing the Electron event. */
    const listener = (_event: unknown, result: Parameters<typeof handler>[0]) => handler(result);
    ipcRenderer.on('fray:open-project-path', listener);
    return () => ipcRenderer.removeListener('fray:open-project-path', listener);
  },
  /** Report panel-menu availability and checked panel numbers to Main.
   * @param enabled Whether panel menu items may be selected.
   * @param visible One-based panel numbers currently visible in the renderer.
   * @param styleEditorVisible Whether the Style Editor is currently visible.
   * @returns Nothing; Main synchronizes its menu state asynchronously.
   */
  reportPanelMenu: (enabled, visible, styleEditorVisible) => ipcRenderer.send('fray:panel-menu', { enabled, visible, styleEditorVisible }),
  /** Subscribe to a request to toggle a one-based panel number.
   * @param handler Receives the selected panel number.
   * @returns A function that removes this IPC listener.
   */
  onTogglePanel: (handler) => {
    /** Pass the panel number to the registered callback. */
    const listener = (_event: unknown, panel: number) => handler(panel);
    ipcRenderer.on('fray:toggle-panel', listener);
    return () => ipcRenderer.removeListener('fray:toggle-panel', listener);
  },
  /** Subscribes to the native application preferences menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onApplicationPreferences: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('fray:application-preferences', listener);
    return () => ipcRenderer.removeListener('fray:application-preferences', listener);
  },
  /** Subscribes to the native Style Editor menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onStyleEditor: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('fray:style-editor', listener);
    return () => ipcRenderer.removeListener('fray:style-editor', listener);
  },
  /** Subscribes to the native project preferences menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onProjectPreferences: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('fray:project-preferences', listener);
    return () => ipcRenderer.removeListener('fray:project-preferences', listener);
  },
  /** Requests a native preferences picker. @param kind Folder or existing application database. */
  chooseApplicationPreferencePath: (kind) => ipcRenderer.send('fray:choose-application-preference-path', kind),
  /** Subscribes to preference picker results. @param handler Result listener. @returns Unsubscribe function. */
  onApplicationPreferencePath: (handler) => {
    const listener = (_event: unknown, kind: 'folder' | 'database', result: Parameters<typeof handler>[1]) => handler(kind, result);
    ipcRenderer.on('fray:application-preference-path', listener);
    return () => ipcRenderer.removeListener('fray:application-preference-path', listener);
  },
  /** Subscribe to an undo or redo request from Main's Edit menu.
   * @param handler Receives the requested history direction.
   * @returns A function that removes this IPC listener.
   */
  onHistoryStep: (handler) => {
    /** Pass the history direction to the registered callback. */
    const listener = (_event: unknown, direction: 'undo' | 'redo') => handler(direction);
    ipcRenderer.on('fray:history-step', listener);
    return () => ipcRenderer.removeListener('fray:history-step', listener);
  },
  /** Ask Main to reveal an existing absolute path in the file manager.
   * @param path Absolute path to reveal; Main validates it before use.
   * @returns Nothing; Main asks the operating system to reveal the path asynchronously.
   */
  revealPath: (path) => ipcRenderer.send('fray:reveal-path', path),
  /** Ask Main to pop up the native Console entry menu.
   * @param text Text that the menu's Copy item places on the clipboard; empty disables Copy.
   * @returns Nothing; Main shows the menu and copies on its own.
   */
  showEntryMenu: (text) => ipcRenderer.send('fray:entry-menu', text),
  /** Opens the native property selection menu. @param id Menu identity. @param text Values to copy. @param canPaste Whether values can be pasted. @param editCss Whether the mode action switches to CSS. @param textEditing Whether to show text-editing actions. @param canReset Whether selected values can be reset. */
  showStylePropertyMenu: (id, text, canPaste, editCss, textEditing, canReset, colorMenu) =>
    ipcRenderer.send('fray:style-property-menu', id, text, canPaste, editCss, textEditing, canReset, colorMenu),
  /** Receives independent property menu actions. @param handler Action listener. @returns Listener cleanup. */
  onStylePropertyMenuAction: (handler) => {
    /** Routes a menu action to its originating property grid. @param event IPC event. @param id Menu identity. @param action Chosen action. @param text Clipboard values for paste. */
    const listener = (_event: unknown, id: string, action: 'paste' | 'select-all' | 'toggle-css' | 'reset', text: string) => handler(id, action, text);
    ipcRenderer.on('fray:style-property-menu-action', listener);
    return () => ipcRenderer.removeListener('fray:style-property-menu-action', listener);
  },
  /** Opens a reusable list's native menu. @param id Menu identity. @param canDelete Whether selected slots can be deleted. @param canCreateItem Whether an empty slot can be filled. @param canCreateSlot Whether slots can be inserted. @param insertKind Item kind for insertion actions, or null. */
  showDragDropListMenu: (id, canDelete, canCreateItem, canCreateSlot, insertKind) =>
    ipcRenderer.send('fray:drag-drop-list-menu', id, canDelete, canCreateItem, canCreateSlot, insertKind),
  /** Receives independently addressed list actions. @param handler Action listener. @returns Listener cleanup. */
  onDragDropListMenuAction: (handler) => {
    /** Routes a menu action to its originating list. @param event IPC event. @param id Menu identity. @param action Chosen action. */
    const listener = (_event: unknown, id: string, action: DragDropListMenuAction) => handler(id, action);
    ipcRenderer.on('fray:drag-drop-list-menu-action', listener);
    return () => ipcRenderer.removeListener('fray:drag-drop-list-menu-action', listener);
  },
  /** Opens the independent native format menu. @param id Color field identity. @param format Current format. */
  showColorFieldFormatMenu: (id, format) => ipcRenderer.send('fray:color-field-format-menu', id, format),
  /** Receives color format choices. @param handler Selection listener. @returns Listener cleanup. */
  onColorFieldFormat: (handler) => {
    /** Routes a format choice to its color field. @param event IPC event. @param id Field identity. @param format Chosen format. */
    const listener = (_event: unknown, id: string, format: 'rgb' | 'hsl') => handler(id, format);
    ipcRenderer.on('fray:color-field-format', listener);
    return () => ipcRenderer.removeListener('fray:color-field-format', listener);
  },
  /** Subscribe to the Console menu's Select All request.
   * @param handler Called when the user chooses Select All.
   * @returns A function that removes this IPC listener.
   */
  onConsoleSelectAll: (handler) => {
    /** Notify the registered callback. */
    const listener = () => handler();
    ipcRenderer.on('fray:console-select-all', listener);
    return () => ipcRenderer.removeListener('fray:console-select-all', listener);
  },
  /** Subscribe to a request to close the current project, optionally packaging it.
   * @param handler Receives whether packaging was requested.
   * @returns A function that removes this IPC listener.
   */
  onCloseProject: (handler) => {
    /** Pass the packaging choice to the registered callback. */
    const listener = (_event: unknown, packageProject: boolean) => handler(packageProject);
    ipcRenderer.on('fray:close-project', listener);
    return () => ipcRenderer.removeListener('fray:close-project', listener);
  },
};

/** Publish the validated Fray IPC facade into the renderer's main world. */
contextBridge.exposeInMainWorld('frayBridge', frayBridge);
