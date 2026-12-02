/* Types shared by Electron Main, the preload script and the renderer. Nothing here exists at runtime. */

/** The fixed binary routing prefix that sits in front of every frame. */
export interface Prefix {
  version: number;
  destinationKind: number;
  destinationId: number;
  senderKind: number;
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
  destinationKind: number;
  /** Destination instance ID; zero is a valid instance. */
  destinationId?: number;
  senderKind: number;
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
  protocolVersion?: number;
  messageId?: number | string;
  timestamp?: number | string;
  flags?: number;
  senderName?: string;
  destinationName?: string;
  targetProject?: string;
  payloadType?: number;
  messageType?: number;
  /** How long a router may hold the message while its destination is not ready, in milliseconds. 0 = forever. */
  ttlMs?: number;
  /** Explicit recipients for a multicast destination. */
  recipients?: Recipient[];
}

/** A decoded fray.Header (defaults filled in, 64-bit integers as strings). */
export interface DecodedHeader {
  protocolVersion: number;
  messageId: string;
  timestamp: string;
  flags: number;
  senderName: string;
  destinationName: string;
  targetProject?: string;
  payloadType: number;
  messageType: number;
  ttlMs: number;
  recipients: Recipient[];
}

/** What a handler receives for every frame addressed to this process. */
export interface IncomingMessage<TPayload> {
  prefix: Prefix;
  header: DecodedHeader;
  payload: TPayload;
}

/** The lifecycle states the renderer reports to Electron Main. */
export type RendererState = 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';

export type ProjectSelection = { path: string; kind: 'archive' | 'folder' };
export type ProjectPathResult<T> = { selection: T | null; error?: string };

/** The API the preload script exposes to the renderer as `window.frayBridge`. */
export interface FrayBridge {
  /** Instance ID assigned to this renderer window by Electron Main. */
  readonly windowId: number;
  sendFrame(frame: Uint8Array): void;
  reportState(state: RendererState, threads: string[]): void;
  /** Returns a function that removes the handler. */
  onFrame(handler: (frame: Uint8Array) => void): () => void;
  /** Returns a function that removes the handler. */
  onShutdown(handler: () => void): () => void;
  onNewProject(handler: () => void): () => void;
  chooseNewProjectPath(previousPath?: string, defaultFolder?: string): void;
  onNewProjectPath(handler: (result: ProjectPathResult<string>) => void): () => void;
  onOpenProject(handler: () => void): () => void;
  chooseOpenProjectPath(kind: 'archive' | 'folder' | 'both'): void;
  onOpenProjectPath(handler: (result: ProjectPathResult<ProjectSelection>) => void): () => void;
  onCloseProject(handler: (packageProject: boolean) => void): () => void;
  /** Tells the native Panel menu whether a project is open and which panels are shown. */
  reportPanelMenu(enabled: boolean, visible: number[], styleEditorVisible: boolean): void;
  onTogglePanel(handler: (panel: number) => void): () => void;
  /** Opens the built-in application preferences panel. */
  onApplicationPreferences(handler: () => void): () => void;
  /** Opens the built-in Style Editor panel. */
  onStyleEditor(handler: () => void): () => void;
  /** Opens the built-in preferences panel for the active project. */
  onProjectPreferences(handler: () => void): () => void;
  /** Opens a native picker; its result arrives separately. */
  chooseApplicationPreferencePath(kind: 'folder' | 'database'): void;
  /** Subscribes to a native preference picker result. */
  onApplicationPreferencePath(handler: (kind: 'folder' | 'database', result: ProjectPathResult<string>) => void): () => void;
  onHistoryStep(handler: (direction: 'undo' | 'redo') => void): () => void;
  /** Shows the file or folder in Finder or Explorer. */
  revealPath(path: string): void;
  /** Pops up the native context menu for selected Console entries; choosing Copy puts the text on the clipboard. */
  showEntryMenu(text: string): void;
  /** Called when the user chooses Select All in the Console entry menu. */
  onConsoleSelectAll(handler: () => void): () => void;
}
export type PromptResult = { value: string | null; error?: string };
