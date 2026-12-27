/**
 * Defines protocol, project-picker, and preload bridge types shared by Electron processes.
 * These declarations have no runtime implementation.
 * @module
 */

/** The fixed binary routing prefix that sits in front of every frame. */
export interface Prefix {
  /** Binary prefix format version. */
  version: number;
  /** Process kind addressed by the frame. */
  destinationKind: number;
  /** Destination instance ID; zero is a valid instance. */
  destinationId: number;
  /** Process kind that sent the frame. */
  senderKind: number;
  /** Sending process instance ID. */
  senderId: number;
  /** Identifier in the namespace selected by category. */
  operationId: number;
  /** Bytes after the prefix (header + payload). */
  length: number;
  /** Bytes of the protobuf header. */
  headerLength: number;
  /** 128-bit Engine-assigned UID as 32 hexadecimal characters; all zero means unassigned. */
  uid: string;
  /** Protocol category: command (0) or message (1). */
  category: number;
}

/** The routing fields a sender chooses; the lengths are filled in when the frame is built. */
export interface PrefixFields {
  /** Process kind addressed by the frame. */
  destinationKind: number;
  /** Destination instance ID; zero is a valid instance. */
  destinationId?: number;
  /** Process kind sending the frame. */
  senderKind: number;
  /** Sending instance ID; defaults to zero. */
  senderId?: number;
  /** Identifier within the category; 0 = none. */
  operationId?: number;
  /** Existing routing UID, encoded as 32 hexadecimal characters. */
  uid?: string;
  /** Protocol category; defaults to command (0). */
  category?: number;
}

/** A process instance addressed by a multicast message. */
export interface Recipient {
  /** Process kind of the recipient. */
  kind: number;
  /** Instance ID within that kind. */
  id: number;
}

/** Fields of fray.Header as the application sets them. */
export interface HeaderFields {
  /** Protocol header version. */
  protocolVersion?: number;
  /** Message identifier unique to the sender. */
  messageId?: number | string;
  /** Sender clock in milliseconds since the Unix epoch. */
  timestamp?: number | string;
  /** MessageFlag bits controlling Engine logging and Console visibility. */
  flags?: number;
  /** Human-readable sending process name. */
  senderName?: string;
  /** Human-readable destination process name. */
  destinationName?: string;
  /** Target project identifier, when the operation is project-scoped. */
  targetProject?: string;
  /** Payload encoding identifier. */
  payloadType?: number;
  /** Payload schema identifier. */
  messageType?: number;
  /** How long a router may hold the message while its destination is not ready, in milliseconds. 0 = forever. */
  ttlMs?: number;
  /** Explicit recipients for a multicast destination. */
  recipients?: Recipient[];
}

/** A decoded fray.Header (defaults filled in, 64-bit integers as strings). */
export interface DecodedHeader {
  /** Protocol header version. */
  protocolVersion: number;
  /** Sender's message identifier, represented as a decimal string. */
  messageId: string;
  /** Sender clock in milliseconds since the Unix epoch, represented as a decimal string. */
  timestamp: string;
  /** MessageFlag bits controlling Engine logging and Console visibility. */
  flags: number;
  /** Human-readable sending process name. */
  senderName: string;
  /** Human-readable destination process name. */
  destinationName: string;
  /** Target project identifier, if present. */
  targetProject?: string;
  /** Payload encoding identifier. */
  payloadType: number;
  /** Payload schema identifier. */
  messageType: number;
  /** Queue lifetime in milliseconds; zero means no expiration. */
  ttlMs: number;
  /** Explicit recipients for a multicast destination; empty otherwise. */
  recipients: Recipient[];
}

/** What a handler receives for every frame addressed to this process. */
export interface IncomingMessage<TPayload> {
  /** Decoded routing fields. */
  prefix: Prefix;
  /** Decoded protobuf header. */
  header: DecodedHeader;
  /** Payload as represented by the receiving transport. */
  payload: TPayload;
}

/** The lifecycle states the renderer reports to Electron Main. */
export type RendererState = 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';

/** A native window's latest normal outer size. */
export interface WindowSizeReport {
  variant: 'main' | 'loading';
  width: number;
  height: number;
  revision: number;
}

/** Project path and whether the selected item is an archive or a working folder. */
export type ProjectSelection = {
  /** Selected project path. */
  path: string;
  /** Whether the selected item is an archive or a working folder. */
  kind: 'archive' | 'folder';
};
/** Native picker result; cancellation has no selection and an error may also be reported. */
export type ProjectPathResult<T> = {
  /** Selected value, or null when no selection was made. */
  selection: T | null;
  /** Error text when the picker failed. */
  error?: string;
};

/**
 * API exposed by preload as `window.frayBridge`.
 * Requests are sent to Main asynchronously; event subscriptions return a function that removes the listener.
 */
export interface FrayBridge {
  /** Instance ID assigned to this renderer window by Electron Main. */
  readonly windowId: number;
  /** Sends a complete frame to Main without waiting for routing. @param frame Encoded frame bytes. */
  sendFrame(frame: Uint8Array): void;
  /** Reports the renderer lifecycle and worker names. @param state Current lifecycle state. @param threads Active worker names. */
  reportState(state: RendererState, threads: string[]): void;
  /** Subscribes to routed frames. @param handler Receives frame bytes. @returns Unsubscribe function. */
  onFrame(handler: (frame: Uint8Array) => void): () => void;
  /** Subscribes to native window size observations. @param handler Receives a window size. @returns Unsubscribe function. */
  onWindowSize(handler: (report: WindowSizeReport) => void): () => void;
  /** Subscribes to shutdown requests. @param handler Shutdown listener. @returns Unsubscribe function. */
  onShutdown(handler: () => void): () => void;
  /** Subscribes to the new-project menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onNewProject(handler: () => void): () => void;
  /** Opens a new-project path picker; its result arrives separately. @param previousPath Previous path, if any. @param defaultFolder Configured default folder, if any. */
  chooseNewProjectPath(previousPath?: string, defaultFolder?: string): void;
  /** Subscribes to new-project picker results. @param handler Result listener. @returns Unsubscribe function. */
  onNewProjectPath(handler: (result: ProjectPathResult<string>) => void): () => void;
  /** Subscribes to the open-project menu action. @param handler Menu listener. @returns Unsubscribe function. */
  onOpenProject(handler: () => void): () => void;
  /** Opens a project picker; its result arrives separately. @param kind Requested archive, folder, or combined selection. */
  chooseOpenProjectPath(kind: 'archive' | 'folder' | 'both'): void;
  /** Subscribes to open-project picker results. @param handler Result listener. @returns Unsubscribe function. */
  onOpenProjectPath(handler: (result: ProjectPathResult<ProjectSelection>) => void): () => void;
  /** Subscribes to close-project requests. @param handler Receives whether packaging was requested. @returns Unsubscribe function. */
  onCloseProject(handler: (packageProject: boolean) => void): () => void;
  /** Updates the native Panel menu. @param enabled Whether panel actions are enabled. @param visible Visible one-based panel numbers. @param styleEditorVisible Whether the Style Editor is shown. */
  reportPanelMenu(enabled: boolean, visible: number[], styleEditorVisible: boolean): void;
  /** Subscribes to panel toggle requests. @param handler Receives the one-based panel number. @returns Unsubscribe function. */
  onTogglePanel(handler: (panel: number) => void): () => void;
  /** Subscribes to the application preferences action. @param handler Menu listener. @returns Unsubscribe function. */
  onApplicationPreferences(handler: () => void): () => void;
  /** Subscribes to the Style Editor action. @param handler Menu listener. @returns Unsubscribe function. */
  onStyleEditor(handler: () => void): () => void;
  /** Subscribes to the project preferences action. @param handler Menu listener. @returns Unsubscribe function. */
  onProjectPreferences(handler: () => void): () => void;
  /** Opens a native preferences picker; its result arrives separately. @param kind Folder or existing application database. */
  chooseApplicationPreferencePath(kind: 'folder' | 'database'): void;
  /** Subscribes to preferences picker results. @param handler Receives the picker kind and result. @returns Unsubscribe function. */
  onApplicationPreferencePath(handler: (kind: 'folder' | 'database', result: ProjectPathResult<string>) => void): () => void;
  /** Subscribes to undo and redo requests. @param handler Receives the requested direction. @returns Unsubscribe function. */
  onHistoryStep(handler: (direction: 'undo' | 'redo') => void): () => void;
  /** Asks Main to show a file or folder in the file manager. @param path Absolute path to reveal. */
  revealPath(path: string): void;
  /** Opens the native Console entry menu. @param text Text copied by its Copy action; empty disables Copy. */
  showEntryMenu(text: string): void;
  /** Subscribes to the Console menu's Select All action. @param handler Menu listener. @returns Unsubscribe function. */
  onConsoleSelectAll(handler: () => void): () => void;
  /** Opens the native property menu. @param id Menu identity. @param text Selected values to copy. @param canPaste Whether a selection can receive values. @param editCss Whether the mode action switches to CSS. @param textEditing Whether to show text-editing actions instead of property clipboard actions. @param canReset Whether selected values can be reset. */
  showStylePropertyMenu(id: string, text: string, canPaste: boolean, editCss: boolean, textEditing: boolean, canReset: boolean,
    colorMenu?: { id: string; format: 'rgb' | 'hsl' }): void;
  /** Subscribes to independent property menu actions. @param handler Menu action listener. @returns Unsubscribe function. */
  onStylePropertyMenuAction(handler: (id: string, action: 'paste' | 'select-all' | 'toggle-css' | 'reset', text: string) => void): () => void;
  /** Opens a native list menu. @param id Menu identity. @param canDelete Whether selected slots can be deleted. @param canCreateItem Whether the target is empty. @param canCreateSlot Whether slots can be inserted. @param insertKind Item kind for insertion actions, or null when unavailable. */
  showDragDropListMenu(id: string, canDelete: boolean, canCreateItem: boolean, canCreateSlot: boolean,
    insertKind: 'item' | 'layer' | null): void;
  /** Receives independently addressed list actions. @param handler Action listener. @returns Listener cleanup. */
  onDragDropListMenuAction(handler: (id: string, action: DragDropListMenuAction) => void): () => void;
  /** Opens a native color format menu. @param id Color field identity. @param format Current format. */
  showColorFieldFormatMenu(id: string, format: 'rgb' | 'hsl'): void;
  /** Receives independent color format selections. @param handler Selection listener. @returns Listener cleanup. */
  onColorFieldFormat(handler: (id: string, format: 'rgb' | 'hsl') => void): () => void;
}
/** Native list actions routed independently to the requesting renderer. */
export type DragDropListMenuAction =
  'delete' | 'select-all' | 'create-item' | 'create-slot' | 'insert-before' | 'insert-after';
/** Prompt input value, dismissal, or error reported by the renderer. */
export type PromptResult = {
  /** Selected value, or null on dismissal or error. */
  value: string | null;
  /** Error text when the prompt failed. */
  error?: string;
};
