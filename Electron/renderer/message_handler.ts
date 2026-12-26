/**
 * Handles renderer protocol messages and coordinates project, prompt, history, and preference workflows.
 * Responses arrive independently through messaging.
 * @module
 */
import { buildFrame, Command, MessageType, parseFrame, PayloadType, processName, processInstanceName, ProcessKind } from './message';
import { ActiveProjectChanged, ProjectRenamed, HistoryStep, HistoryRestored, HistoryRequested, HistoryDirection, LayoutChanged, ProjectCreateRequest, ProjectCreateResult,
  ProjectCloseRequest, ProjectCloseResult, ProjectClosingStatuses, PromptRequest, PromptResponse, ProjectCreateChoice,
  ProjectCreateStatus, ConsoleEntry, ConsoleCommandStatus, LogEntry, LogPage, LogPageRequest, LogSourceResolved, MessageCategory, MessageNotice, LogEntryKind, ConsoleEntryKind, NotificationSeverity, Notification,
  ApplicationPreferences, ApplicationPreferenceChange, ApplicationWorkspace, StyleWorkbench, ComponentVariants, WindowSettings as WindowSettingsMessage, SystemFonts, ProjectPreferencesRequest, ProjectPreferenceChange, ProjectPreferences } from './message_schema';
import { layoutHub } from './layout_hub';
import { styleWorkbenchHub, type StyleWorkbenchEdit } from './style_workbench_hub';
import { systemFontsHub } from './system_fonts_hub';
import { buttonVariantHub, type ComponentVariantOperation } from './component_variant_hub';
import type { WindowSettingsSet, WindowSizeVersions } from '../shared/window_settings';
import { applicationPreferencesHub, type ApplicationPreferenceChange as PreferenceChange } from './application_preferences_hub';
import { projectPreferencesHub, type ProjectPreferenceChange as ProjectChange } from './project_preferences_hub';
import {
  logHub, LOG_SOURCE_TYPE_PROJECT, type LogPageRequest as PageRequest, type LogSourceIdentity,
} from './log_hub';
import { projectClosingHub } from './project_closing_hub';
import { consoleHub } from './console_hub';
import * as log from './log_functions';
import { createFrameBuilder } from '../shared/frame_builder';
import { MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_LOG } from '../shared/receipt';
import type { FrayBridge, IncomingMessage, ProjectPathResult, ProjectSelection, PromptResult } from '../shared/types';
import type { PromptOptions } from './prompts';
import type { NotificationOptions } from './notifications';
import type { NotificationReport } from './notification_bridge';

/** Renderer process identity used by all frames built in this module. */
const SELF = ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
/** Flags for messages that stay inside this process and are neither logged nor shown in the Console. */
const SILENT_FLAGS = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;
/**
 * Names a NotificationSeverity value for the Console.
 * @param severity NotificationSeverity enum value.
 * @returns info, success, warning or error; info for anything unknown.
 */
function severityName(severity: number | undefined): 'info' | 'success' | 'warning' | 'error' {
  return severity === NotificationSeverity.NOTIFICATION_SEVERITY_ERROR ? 'error'
    : severity === NotificationSeverity.NOTIFICATION_SEVERITY_WARNING ? 'warning'
      : severity === NotificationSeverity.NOTIFICATION_SEVERITY_SUCCESS ? 'success' : 'info';
}
/** Prompt fields sent over IPC, excluding the renderer-local response callback. */
type ProjectPrompt = Omit<PromptOptions, 'onResponse'>;

/** Renderer-normalized result of an Engine project create/open request. */
export interface ProjectCreateReply {
  /** Requested source path or resulting project path. */
  path: string;
  /** Working-directory path when the Engine resolved or created one. */
  workingPath?: string;
  /** ProjectCreateStatus enum value from the Engine protocol. */
  status: number;
  /** Empty when the request succeeded; otherwise the Engine's explanation. */
  error: string;
}

/** Renderer-normalized result of an Engine project close/package request. */
export interface ProjectCloseReply {
  /** Project name reported by the Engine. */
  name: string;
  /** Whether the close operation completed successfully. */
  success: boolean;
  /** Whether the Engine produced a package. */
  packaged: boolean;
  /** Empty on success; otherwise the Engine's failure explanation. */
  error: string;
  /** Optional path supplied by the Engine and used as a reveal target on success. */
  path?: string;
  /** Whether the renderer originally requested packaging. */
  packageRequested?: boolean;
  /** True when the Engine closed the project on exit and already recorded the notification. */
  engineReported?: boolean;
}

/** Coordinates the new-project chooser, conflict prompts, and Engine requests without blocking the renderer. @param choosePath Opens the native destination chooser, optionally seeded with a prior path. @param send Sends a project request and returns its request id. @param requestPrompt Opens a renderer prompt and returns its id. @param notify Displays workflow success or error notifications. @param reveal Optional callback to reveal a created working directory. @returns Event handlers and start action for the workflow. All Engine and prompt responses arrive asynchronously. */
export function createProjectWorkflow(
  choosePath: (previousPath?: string) => void,
  send: (path: string, choice: number) => string,
  requestPrompt: (options: ProjectPrompt) => string,
  notify: (options: NotificationOptions) => void,
  reveal?: (path: string) => void,
): { start: () => void; onResult: (id: string, result: ProjectCreateReply) => boolean;
     onPath: (result: ProjectPathResult<string>) => void;
     onPromptResult: (id: string, value: string | null, error?: string) => boolean } {
  const requests = new Set<string>();
  const prompts = new Map<string, { path: string; both: boolean; stage: 'conflict' | 'source' }>();

  /** Displays a project-creation error notification. @param error Error text to show. */
  function reportError(error: string): void {
    notify({ type: 'error', title: 'Could not create or open project', description: error });
  }

  /** Opens a prompt and associates its returned id with the continuation state. @param options Prompt displayed to the user. @param state Workflow stage resumed when the user responds. @sideEffects Stores a pending prompt id; catches and reports UI request errors. */
  function prompt(options: ProjectPrompt, state: { path: string; both: boolean; stage: 'conflict' | 'source' }): void {
    try {
      prompts.set(requestPrompt(options), state);
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Sends a create/open choice to the Engine and tracks the request id. @param path Selected project path. @param choice Protocol choice enum. @sideEffects Sends asynchronously and reports synchronous transport errors. */
  function sendRequest(path: string, choice: number): void {
    try {
      requests.add(send(path, choice));
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Consumes a matching Engine result and advances the project-creation workflow. @param id Request id returned by the Engine. @param result Normalized Engine result. @returns True if this workflow owned the request; false for an unknown id. @sideEffects May open a prompt or display a notification; does not wait for user input. */
  function handleResult(id: string, result: ProjectCreateReply): boolean {
    if (!requests.delete(id)) return false;
    const { path, status, error } = result;
    if (status === ProjectCreateStatus.PROJECT_CREATE_SUCCEEDED || status === ProjectCreateStatus.PROJECT_OPEN_SUCCEEDED) {
      notify({
        type: 'success',
        title: status === ProjectCreateStatus.PROJECT_CREATE_SUCCEEDED ? 'Project created' : 'Project opened',
        description: path,
        onDescriptionClick: result.workingPath && reveal ? () => reveal(result.workingPath!) : undefined,
      });
      return true;
    }
    if (status === ProjectCreateStatus.PROJECT_FOLDER_CONFLICT ||
        status === ProjectCreateStatus.PROJECT_ARCHIVE_CONFLICT ||
        status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT) {
      const exists = status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT ? 'a working folder and archive' :
        status === ProjectCreateStatus.PROJECT_FOLDER_CONFLICT ? 'a working folder' : 'an archive';
      prompt({
        title: 'Project already exists',
        description: `There is already ${exists} at ${path}.`,
        buttons: [
          { label: 'Open Existing', value: 'open' },
          { label: 'Choose Another Name', value: 'rename' },
        ],
      }, { path, both: status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT, stage: 'conflict' });
      return true;
    }
    reportError(error || 'The Engine returned an unknown project result.');
    return true;
  }

  /** Opens the new-project path chooser. @param previousPath Optional path suggested after resolving a name conflict. @sideEffects Calls the bridge callback without waiting for selection. */
  function choose(previousPath?: string): void {
    try {
      choosePath(previousPath);
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Handles the new-project chooser result and submits a create request when a path was selected. @param result Native chooser result. @sideEffects Sends the Engine request asynchronously or reports chooser errors. */
  function onPath(result: ProjectPathResult<string>): void {
    if (result.error) reportError(result.error);
    else if (result.selection !== null) sendRequest(result.selection, ProjectCreateChoice.PROJECT_CREATE_NEW);
  }

  /** Resumes the creation workflow after its conflict/source prompt responds. @param id Prompt request id. @param value Chosen button value, or null on dismissal. @param error Prompt failure, if any. @returns True if the prompt belonged to this workflow. @sideEffects May open another prompt, choose a replacement path, or send an Engine request; none are awaited. */
  function onPromptResult(id: string, value: string | null, error?: string): boolean {
    const pending = prompts.get(id);
    if (!pending) return false;
    prompts.delete(id);
    if (error) {
      reportError(error);
      return true;
    }
    const { path, both, stage } = pending;
    if (stage === 'source') {
      if (value === 'archive') sendRequest(path, ProjectCreateChoice.PROJECT_OPEN_ARCHIVE);
      else if (value === 'folder') sendRequest(path, ProjectCreateChoice.PROJECT_OPEN_FOLDER);
    } else if (value === 'rename') choose(path);
    else if (value === 'open' && both) {
      prompt({
        title: 'Choose a project to open',
        description: 'Opening one will rename the other so both are preserved.',
        buttons: [
          { label: 'Open Archive', value: 'archive' },
          { label: 'Open Working Folder', value: 'folder' },
        ],
      }, { path, both, stage: 'source' });
    } else if (value === 'open') sendRequest(path, ProjectCreateChoice.PROJECT_OPEN_EXISTING);
    return true;
  }

  return { start: () => choose(), onResult: handleResult, onPath, onPromptResult };
}

/** Coordinates archive/folder selection, conflict resolution, and Engine open requests. @param choosePath Opens the native chooser for requested source kinds. @param send Sends a project request and returns its request id. @param requestPrompt Opens a prompt and returns its id. @param notify Displays workflow results. @param platform Host platform, used to select the platform-appropriate picker. @param reveal Optional callback to reveal the opened working directory. @returns Start and response handlers; file selection and Engine results are asynchronous. */
export function createOpenProjectWorkflow(
  choosePath: (kind: 'archive' | 'folder' | 'both') => void,
  send: (path: string, choice: number) => string,
  requestPrompt: (options: ProjectPrompt) => string,
  notify: (options: NotificationOptions) => void,
  platform: string,
  reveal?: (path: string) => void,
): { start: () => void; onResult: (id: string, result: ProjectCreateReply) => boolean;
     onPath: (result: ProjectPathResult<ProjectSelection>) => void;
     onPromptResult: (id: string, value: string | null, error?: string) => boolean } {
  /** Engine request ids mapped to the source selection and conflict-retry context. */
  const requests = new Map<string, { path: string; choice: number; kind: 'archive' | 'folder'; resolveConflict: boolean }>();
  /** Continuation state for picker, conflict, and invalid-folder prompts. */
  type PromptState = { stage: 'picker' } | { stage: 'conflict'; path: string } |
    { stage: 'invalid'; path: string; resolveConflict: boolean };
  /** Pending prompt request ids and their continuations. */
  const prompts = new Map<string, PromptState>();

  /** Displays a project-open error notification. @param error Error text to show. */
  function reportError(error: string): void {
    notify({ type: 'error', title: 'Could not open project', description: error });
  }

  /** Opens a prompt and records its continuation by returned id. @param options Prompt content. @param state Continuation to resume after response. @sideEffects Stores prompt state and reports synchronous prompt errors. */
  function prompt(options: ProjectPrompt, state: PromptState): void {
    try {
      prompts.set(requestPrompt(options), state);
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Sends an archive/folder request and remembers its result context. @param path Selected path. @param choice Protocol choice enum. @param kind Source kind for interpreting the result. @param resolveConflict Whether this request is resolving a source conflict. @sideEffects Sends asynchronously and stores the request id. */
  function request(path: string, choice: number, kind: 'archive' | 'folder', resolveConflict = false): void {
    try {
      requests.set(send(path, choice), { path, choice, kind, resolveConflict });
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Consumes a matching Engine response and prompts or notifies as needed. @param id Engine request id. @param result Normalized Engine result. @returns True when this workflow owned the request. @sideEffects May open a prompt or show a notification; does not wait for either. */
  function onResult(id: string, result: ProjectCreateReply): boolean {
    const pending = requests.get(id);
    if (!pending) return false;
    requests.delete(id);
    const { path, choice, kind, resolveConflict } = pending;
    if (result.status === ProjectCreateStatus.PROJECT_OPEN_SUCCEEDED ||
        result.status === ProjectCreateStatus.PROJECT_CREATE_SUCCEEDED) {
      notify({
        type: 'success',
        title: result.status === ProjectCreateStatus.PROJECT_OPEN_SUCCEEDED ? 'Project opened' : 'Project created',
        description: path,
        onDescriptionClick: result.workingPath && reveal ? () => reveal(result.workingPath!) : undefined,
      });
    } else if (result.status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT &&
               choice !== ProjectCreateChoice.PROJECT_CREATE_IN_FOLDER &&
               choice !== ProjectCreateChoice.PROJECT_CREATE_IN_FOLDER_RESOLVE) {
      prompt({
        title: 'Choose a project to open',
        description: 'Both a working folder and archive exist. Opening one will rename the other so both are preserved.',
        buttons: [
          { label: 'Open Archive', value: 'archive' },
          { label: 'Open Working Folder', value: 'folder' },
        ],
      }, { stage: 'conflict', path });
    } else if (result.status === ProjectCreateStatus.PROJECT_INVALID_DATABASE && kind === 'folder') {
      prompt({
        title: 'No valid project database',
        description: 'This folder does not contain a valid Fray database. Create a new project here?',
        buttons: [
          { label: 'Cancel', value: 'cancel' },
          { label: 'Create Project', value: 'create' },
        ],
      }, { stage: 'invalid', path, resolveConflict });
    } else if (result.status === ProjectCreateStatus.PROJECT_FOLDER_CONFLICT ||
               result.status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT) {
      reportError('The selected folder changed. Please open it again.');
    } else {
      reportError(result.error || 'The Engine returned an unknown project result.');
    }
    return true;
  }

  /** Opens the native project chooser for one or more source types. @param kind Source kinds the user may select. @sideEffects Starts native selection and returns immediately. */
  function choose(kind: 'archive' | 'folder' | 'both'): void {
    try {
      choosePath(kind);
    } catch (error) {
      reportError((error as Error).message);
    }
  }

  /** Submits the selected archive or folder to the Engine. @param result Native chooser response. @sideEffects Sends an asynchronous open request, or reports an error. */
  function onPath(result: ProjectPathResult<ProjectSelection>): void {
    if (result.error) reportError(result.error);
    else if (result.selection) {
      const selected = result.selection;
      request(selected.path, selected.kind === 'archive'
        ? ProjectCreateChoice.PROJECT_SELECT_ARCHIVE : ProjectCreateChoice.PROJECT_SELECT_FOLDER, selected.kind);
    }
  }

  /** Starts platform-specific project selection, using a prompt on non-macOS platforms. @sideEffects Opens a chooser or prompt without waiting for a selection. */
  function start(): void {
    if (platform === 'darwin') choose('both');
    else {
      prompt({
        title: 'Open Project',
        description: 'Choose a project archive or working folder.',
        buttons: [
          { label: 'Choose Archive', value: 'archive' },
          { label: 'Choose Working Folder', value: 'folder' },
        ],
      }, { stage: 'picker' });
    }
  }

  /** Resumes the open workflow after its picker, conflict, or invalid-folder prompt responds. @param id Prompt request id. @param value Chosen button value, or null on dismissal. @param error Prompt failure, if any. @returns True if the prompt belonged to this workflow. @sideEffects May open the native chooser or send an Engine request asynchronously. */
  function onPromptResult(id: string, value: string | null, error?: string): boolean {
    const pending = prompts.get(id);
    if (!pending) return false;
    prompts.delete(id);
    if (error) {
      reportError(error);
      return true;
    }
    if (pending.stage === 'picker') {
      if (value === 'archive' || value === 'folder') choose(value);
    } else if (pending.stage === 'conflict') {
      if (value === 'archive') request(pending.path, ProjectCreateChoice.PROJECT_OPEN_ARCHIVE, 'archive', true);
      else if (value === 'folder') request(pending.path, ProjectCreateChoice.PROJECT_OPEN_FOLDER, 'folder', true);
    } else if (value === 'create') {
      request(pending.path, pending.resolveConflict
        ? ProjectCreateChoice.PROJECT_CREATE_IN_FOLDER_RESOLVE
        : ProjectCreateChoice.PROJECT_CREATE_IN_FOLDER, 'folder', pending.resolveConflict);
    }
    return true;
  }
  return { start, onResult, onPath, onPromptResult };
}

/** Builds renderer-side protocol actions and dispatches incoming Engine/main messages. @param send Transfers encoded frames to the IPC router. @param setStatus Reports user-visible protocol/transport errors. @param showPrompt Optional UI callback for incoming prompt requests. @param windowId Renderer instance ID. @param syncProjectState Whether this window requests project state. @returns Message actions and event handlers used by renderer components. */
export function createMessageHandler(
  send: (frame: Uint8Array) => void,
  setStatus: (status: string) => void,
  showPrompt?: (options: PromptOptions) => void,
  windowId = 0,
  syncProjectState = true,
): {
  createProject: (path: string, choice: number) => string;
  closeProject: (packageProject: boolean, targetProject?: string) => void;
  requestPrompt: (options: Omit<PromptOptions, 'onResponse'>) => string;
  takePromptResult: (requestId: string) => PromptResult | undefined;
  sendLayout: (project: string, revision: number, layout: string) => void;
  sendApplicationWorkspace: (before: string, layout: string, epoch: number, edit: number) => void;
  requestApplicationWorkspace: () => void;
  sendStyleWorkbench: (edit: StyleWorkbenchEdit) => void;
  requestStyleWorkbench: (snapshotId?: number) => void;
  sendHistoryStep: (projectId: string, direction: 'undo' | 'redo', fromRevision: number, requestId: number,
    styleEpoch: number, styleBefore: string, workbenchEpoch: number, workbenchBefore: string) => void;
  sendLog: (level: string, text: string) => void;
  sendLogPage: (request: PageRequest) => void;
  sendNotification: (report: NotificationReport) => void;
  sendApplicationPreference: (change: PreferenceChange) => void;
  sendComponentVariants: (operation: ComponentVariantOperation) => void;
  sendWindowSettings: (settings: Readonly<WindowSettingsSet>, versions: Readonly<WindowSizeVersions>) => void;
  sendProjectPreference: (id: string, change?: ProjectChange) => void;
  onMessage: (incoming: IncomingMessage<Uint8Array>) => void;
  onReady: () => void;
  onPeerReady: (kind: number, id: number) => void;
  cancelPending: (reason: string) => void;
  bindProjectActions: (bridge: FrayBridge, platform: string, notify: (options: NotificationOptions) => void) => () => void;
} {
  /** Creates sequenced frames for renderer-originated messages. */
  const frames = createFrameBuilder(SELF, 1, buildFrame, processName, windowId);
  /** Highest Engine active-project announcement observed by this renderer. */
  let activeRevision = -1n;
  /** Request id to path mappings used to validate Engine project results. */
  const projectRequests = new Map<string, string>();
  /** Request id to requested package mode, retained until close response arrives. */
  const projectCloseModes = new Map<string, boolean>();
  /** Prompt requests and their asynchronously arriving results. */
  const promptRequests = new Map<string, {
    options: Omit<PromptOptions, 'onResponse'>;
    result?: PromptResult;
  }>();
  /** Workflow callback installed while native project actions are bound. */
  let onProjectCreateResult: ((id: string, result: ProjectCreateReply) => void) | undefined;
  /** Close-result notification callback installed by bindProjectActions. */
  let onProjectCloseResult: ((result: ProjectCloseReply) => void) | undefined;
  /** Reports a failed Engine-owned startup restoration. */
  let onProjectRestoreResult: ((result: ProjectCreateReply) => void) | undefined;
  /** Prompt continuation dispatcher installed by bindProjectActions. */
  let onProjectPromptResult: ((id: string, value: string | null, error?: string) => boolean) | undefined;

  /** Announces this renderer ready and requests readiness announcements from peers. @sideEffects Sends two broadcast frames asynchronously. */
  function announceReady(): void {
    send(frames.build({ operation: MessageNotice.MSG_READY, category: MessageCategory.MESSAGE_CATEGORY_MESSAGE,
      destination: ProcessKind.PROCESS_KIND_BROADCAST }));
    send(frames.build({ operation: Command.COMMAND_REQUEST_READY, destination: ProcessKind.PROCESS_KIND_BROADCAST }));
  }

  /** Sends a native component registry operation without waiting. @param operation Requested load or save. */
  function sendComponentVariants(operation: ComponentVariantOperation): void {
    const payload = ComponentVariants.encode(ComponentVariants.fromObject(operation)).finish();
    send(frames.build({
      destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_COMPONENT_VARIANTS_REQUEST,
      payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_COMPONENT_VARIANTS,
      flags: MESSAGE_FLAG_NO_CONSOLE,
    }));
  }

  /** Requests the selected database's projectless workspace without waiting. */
  function requestApplicationWorkspace(): void {
    const payload = ApplicationWorkspace.encode(ApplicationWorkspace.fromObject({})).finish();
    send(frames.build({ operation: Command.COMMAND_APPLICATION_WORKSPACE_REQUEST, destination: ProcessKind.PROCESS_KIND_ENGINE,
      payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
      messageType: MessageType.MESSAGE_TYPE_APPLICATION_WORKSPACE, flags: MESSAGE_FLAG_NO_CONSOLE }));
  }

  /** Requests the selected database's comparison workbench without waiting. @param snapshotId Recovery request identity, or zero for a regular snapshot. */
  function requestStyleWorkbench(snapshotId = 0): void {
    const payload = StyleWorkbench.encode(StyleWorkbench.fromObject({ snapshotId })).finish();
    send(frames.build({ operation: Command.COMMAND_STYLE_WORKBENCH_REQUEST, destination: ProcessKind.PROCESS_KIND_ENGINE,
      payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
      messageType: MessageType.MESSAGE_TYPE_STYLE_WORKBENCH, flags: SILENT_FLAGS }));
  }

  /** Sends an Engine close/package request and tracks its packaging mode by message id. @param packageProject Whether to package before closing. @param targetProject Optional target project identity. @sideEffects Encodes and sends a frame; rolls back tracking if synchronous send fails, but does not await Engine completion. */
  function closeProject(packageProject: boolean, targetProject?: string): void {
    const payload = ProjectCloseRequest.encode(ProjectCloseRequest.fromObject({ package: packageProject })).finish();
    const frame = frames.build({
      destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_CLOSE_PROJECT,
      targetProject, payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
      messageType: MessageType.MESSAGE_TYPE_PROJECT_CLOSE_REQUEST,
    });
    const id = parseFrame(frame).header.messageId;
    projectCloseModes.set(id, packageProject);
    try {
      send(frame);
    } catch (error) {
      projectCloseModes.delete(id);
      throw error;
    }
  }

  /** Sends a project create/open choice and returns its protocol request id. @param path Filesystem path selected by the user. @param choice Project create/open protocol choice. @returns Message id correlated with the eventual Engine result. @sideEffects Sends an asynchronous Engine request and removes tracking if send throws. */
  function createProject(path: string, choice: number): string {
    const payload = ProjectCreateRequest.encode(ProjectCreateRequest.fromObject({ path, choice })).finish();
    const frame = frames.build({
      destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_CREATE_PROJECT,
      payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
      messageType: MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST,
    });
    const id = parseFrame(frame).header.messageId;
    projectRequests.set(id, path);
    try {
      send(frame);
    } catch (error) {
      projectRequests.delete(id);
      throw error;
    }
    return id;
  }

  /** Sends a validated renderer-local prompt request and returns its id. @param options Prompt text, buttons, and dismissal policy. @returns Id for retrieving the eventual response. @throws If prompt fields are invalid or transport send fails. @sideEffects Sends asynchronously; it never waits for the response. */
  function requestPrompt(options: ProjectPrompt): string {
    if (!options.title.trim() || !options.buttons.length || options.buttons.some((button) => !button.label.trim()))
      throw new Error('Prompt requires a title and labeled buttons.');
    const request = { ...options, description: options.description ?? '' };
    const payload = PromptRequest.encode(PromptRequest.fromObject(request)).finish();
    const frame = frames.build({
      destination: SELF, destinationId: windowId, operation: Command.COMMAND_PROMPT_REQUEST,
      payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_PROMPT_REQUEST,
      flags: SILENT_FLAGS, // a renderer-local prompt stays in this process; it opts out of the Engine's log and Console
    });
    const id = parseFrame(frame).header.messageId;
    promptRequests.set(id, { options });
    try {
      send(frame);
    } catch (error) {
      promptRequests.delete(id);
      throw error;
    }
    return id;
  }

  return {
    /** Cancels tracked requests and records an error result for unresolved prompts. @param reason Cancellation reason shown to prompt consumers. @sideEffects Clears request tracking; prompt retrieval remains non-blocking. */
    cancelPending(reason) {
      projectRequests.clear();
      projectCloseModes.clear();
      for (const prompt of promptRequests.values())
        if (!prompt.result) prompt.result = { value: null, error: reason };
    },
    /** Sends a close/package request through the Engine. @param packageProject Whether packaging is requested. @param targetProject Optional project identity. */
    closeProject,
    /** Sends a prompt request and returns its correlation id. @param options Prompt options without a local callback. @returns Prompt request id. */
    requestPrompt,
    /** Consumes a prompt result if it has arrived. @param requestId Prompt request id. @returns Result once complete, otherwise undefined; does not wait. */
    takePromptResult(requestId) {
      const request = promptRequests.get(requestId);
      if (!request?.result) return undefined;
      promptRequests.delete(requestId);
      return request.result;
    },
    /** Sends a project create/open request. @param path Selected filesystem path. @param choice Project operation enum. @returns Correlation id for the Engine result. */
    createProject,
    /** Sends one preference change; the Engine later publishes its authoritative snapshot. @param change Requested preference operation. */
    sendApplicationPreference(change) {
      const payload = ApplicationPreferenceChange.encode(ApplicationPreferenceChange.fromObject(change)).finish();
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_APPLICATION_PREFERENCE_CHANGE,
        payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: MessageType.MESSAGE_TYPE_APPLICATION_PREFERENCE_CHANGE,
        flags: MESSAGE_FLAG_NO_CONSOLE,
      }));
    },
    sendComponentVariants,
    /** Sends independent window settings to Main. @param settings Validated settings. @param versions Last observed native size counters. */
    sendWindowSettings(settings, versions) {
      const payload = WindowSettingsMessage.encode(WindowSettingsMessage.fromObject({
        settings: JSON.stringify({ windows: settings, sizeVersions: versions }),
      })).finish();
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ELECTRON_MAIN, operation: Command.COMMAND_WINDOW_SETTINGS,
        payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_WINDOW_SETTINGS,
        flags: MESSAGE_FLAG_NO_CONSOLE,
      }));
    },
    /** Requests or changes the settings for one stable project. @param id Stable project identity. @param change Optional change; absent requests a snapshot. */
    sendProjectPreference(id, change) {
      const payload = change
        ? ProjectPreferenceChange.encode(ProjectPreferenceChange.fromObject({ id, ...change })).finish()
        : ProjectPreferencesRequest.encode(ProjectPreferencesRequest.fromObject({ id })).finish();
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE,
        operation: change ? Command.COMMAND_PROJECT_PREFERENCE_CHANGE : Command.COMMAND_PROJECT_PREFERENCES_REQUEST,
        payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: change ? MessageType.MESSAGE_TYPE_PROJECT_PREFERENCE_CHANGE : MessageType.MESSAGE_TYPE_PROJECT_PREFERENCES_REQUEST,
        flags: MESSAGE_FLAG_NO_CONSOLE,
      }));
    },
    /** Connects native project actions to workflows and returns their unsubscriber. @param bridge Electron bridge for chooser, reveal, and event subscriptions. @param platform Host platform name. @param notify Notification callback. @returns Cleanup function that unregisters actions and clears workflow callbacks. @sideEffects Installs bridge listeners; requests/responses remain asynchronous. */
    bindProjectActions(bridge, platform, notify) {
      if (!showPrompt) throw new Error('Prompt UI is unavailable.');
      const creation = createProjectWorkflow((path) => {
        const preferences = applicationPreferencesHub.current();
        if (!path && !preferences) {
          notify({ type: 'error', title: 'Could not create project', description: 'Application preferences are not available yet.' });
          return;
        }
        bridge.chooseNewProjectPath(path, preferences?.defaultSaveLocation);
      }, createProject, requestPrompt, notify,
        (path) => bridge.revealPath(path));
      const opening = createOpenProjectWorkflow((kind) => bridge.chooseOpenProjectPath(kind),
        createProject, requestPrompt, notify, platform,
        (path) => bridge.revealPath(path));
      /** Routes a prompt response to whichever project workflow owns it. */
      onProjectPromptResult = (id, value, error) =>
        creation.onPromptResult(id, value, error) || opening.onPromptResult(id, value, error);
      /** Routes an Engine project result to its owning workflow and logs unclaimed ids. */
      onProjectCreateResult = (id, result) => {
        if (!creation.onResult(id, result) && !opening.onResult(id, result))
          log.electronError(`Unknown project workflow request: ${id}`);
      };
      /** Shows a success or error notification for an Engine close/package response. @param result Normalized close result. */
      onProjectCloseResult = (result) => {
        if (!result.success) notify({
          type: 'error', title: result.packageRequested ? 'Could not package project' : 'Could not close project',
          description: result.error || 'The Engine could not close the project.', engineReported: result.engineReported,
        });
        else notify({
          type: 'success', title: result.packaged ? 'Project packaged' : 'Project closed', description: result.name,
          onDescriptionClick: result.path ? () => bridge.revealPath(result.path!) : undefined,
          engineReported: result.engineReported,
        });
      };
      onProjectRestoreResult = (result) => {
        const conflict = result.status === ProjectCreateStatus.PROJECT_BOTH_CONFLICT;
        notify({
          type: 'error', title: 'Could not restore project',
          description: conflict ? `${result.path}: both a working folder and archive exist. Open the project manually to resolve the conflict.`
            : `${result.path ? `${result.path}: ` : ''}${result.error || 'See the Engine log for details.'}`,
        });
      };
      /** Unsubscribe callbacks retained so bind cleanup removes every native action listener. */
      const removeNewProject = bridge.onNewProject(creation.start);
      const removeNewProjectPath = bridge.onNewProjectPath(creation.onPath);
      const removeOpenProject = bridge.onOpenProject(opening.start);
      const removeOpenProjectPath = bridge.onOpenProjectPath(opening.onPath);
      const removeCloseProject = bridge.onCloseProject((packageProject) => {
        try {
          closeProject(packageProject);
        } catch (error) {
          notify({
            type: 'error', title: packageProject ? 'Could not package project' : 'Could not close project',
            description: (error as Error).message,
          });
        }
      });
      /** Unsubscribes every bridge action listener and clears response dispatchers. @returns Cleanup callback executed by the caller. */
      return () => {
        removeNewProject();
        removeNewProjectPath();
        removeOpenProject();
        removeOpenProjectPath();
        removeCloseProject();
        onProjectCreateResult = undefined;
        onProjectCloseResult = undefined;
        onProjectRestoreResult = undefined;
        onProjectPromptResult = undefined;
      };
    },
    /** Sends a serialized runtime layout to the Engine for persistence/history without a Console entry. @param project Project path. @param revision Layout revision. @param layout Serialized workspace document. @sideEffects Sends asynchronously; logs and surfaces synchronous encoding/transport errors. */
    sendLayout(project, revision, layout) {
      try {
        const payload = LayoutChanged.encode(LayoutChanged.fromObject({ revision, layout })).finish();
        send(frames.build({
          destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LAYOUT_CHANGED,
          targetProject: project, payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
          messageType: MessageType.MESSAGE_TYPE_LAYOUT_CHANGED, flags: MESSAGE_FLAG_NO_CONSOLE,
        }));
      } catch (error) {
        const status = `Could not send layout: ${(error as Error).message}`;
        log.electronError(status);
        setStatus(status);
      }
    },
    /** Sends one projectless workspace edit without waiting. @param before Previous document. @param layout Edited document. @param epoch Database generation. @param edit Renderer edit identity. */
    sendApplicationWorkspace(before, layout, epoch, edit) {
      const payload = ApplicationWorkspace.encode(ApplicationWorkspace.fromObject({
        save: true, before, layout, epoch, edit,
      })).finish();
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_APPLICATION_WORKSPACE_REQUEST,
        payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: MessageType.MESSAGE_TYPE_APPLICATION_WORKSPACE, flags: MESSAGE_FLAG_NO_CONSOLE,
      }));
    },
    requestApplicationWorkspace,
    /** Sends one guarded comparison workbench update without waiting. @param edit Previous and updated documents. */
    sendStyleWorkbench(edit) {
      const payload = StyleWorkbench.encode(StyleWorkbench.fromObject({ ...edit, save: true })).finish();
      send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_STYLE_WORKBENCH_REQUEST,
        payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: MessageType.MESSAGE_TYPE_STYLE_WORKBENCH, flags: SILENT_FLAGS }));
    },
    requestStyleWorkbench,
    /** Requests an Engine-authoritative combined undo or redo operation. @param projectId Active project id, or empty without a project. @param direction Undo or redo. @param fromRevision Current UI revision used to reject stale restores. @param requestId Renderer-local request identity. @param styleEpoch Saved style generation, or zero when unsynchronized. @param styleBefore Displayed registry, or empty when unsynchronized. @param workbenchEpoch Saved workbench generation, or zero when unsynchronized. @param workbenchBefore Displayed columns, or empty when unsynchronized. @sideEffects Sends asynchronously; does not wait for restoration. */
    sendHistoryStep(projectId, direction, fromRevision, requestId, styleEpoch, styleBefore, workbenchEpoch, workbenchBefore) {
      try {
        const payload = HistoryStep.encode(HistoryStep.fromObject({
          direction: direction === 'undo' ? HistoryDirection.HISTORY_DIRECTION_UNDO : HistoryDirection.HISTORY_DIRECTION_REDO,
          fromRevision, combined: true, projectId, requestId, styleEpoch, styleBefore, workbenchEpoch, workbenchBefore,
        })).finish();
        send(frames.build({
          destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_HISTORY_STEP,
          payload, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
          messageType: MessageType.MESSAGE_TYPE_HISTORY_STEP,
        }));
      } catch (error) {
        const status = `Could not send ${direction}: ${(error as Error).message}`;
        log.electronError(status);
        setStatus(status);
      }
    },
    /** Sends a renderer log entry to the Engine for persistence and distribution. @param level Severity label. @param text Log message. @sideEffects Sends an expiring asynchronous log frame. */
    sendLog(level, text) {
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LOG_ENTRY,
        payload: LogEntry.encode(LogEntry.fromObject({ level, text })).finish(),
        payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_LOG_ENTRY, ttlMs: 5000,
      }));
    },
    /** Tells the Engine about a notification so it is logged and shown in the Console. @param report Severity, title and optional description. @sideEffects Sends an asynchronous frame; the card is already on screen and nothing waits. */
    sendNotification({ type, title, description }) {
      const severity = type === 'error' ? NotificationSeverity.NOTIFICATION_SEVERITY_ERROR
        : type === 'warning' ? NotificationSeverity.NOTIFICATION_SEVERITY_WARNING
          : type === 'success' ? NotificationSeverity.NOTIFICATION_SEVERITY_SUCCESS : NotificationSeverity.NOTIFICATION_SEVERITY_INFO;
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_NOTIFY,
        payload: Notification.encode(Notification.fromObject({ severity, title, description })).finish(),
        payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_NOTIFICATION,
      }));
    },
    /** Requests an older page of Engine-persisted log entries. @param requestId Correlation id. @param beforeUs Exclusive arrival-time cursor in microseconds. @param limit Maximum entries requested. @param source Optional source filter. @sideEffects Sends asynchronously; page response arrives through onMessage. */
    sendLogPage({ requestId, beforeUs, limit, source }) {
      send(frames.build({
        destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LOG_PAGE_REQUEST,
        payload: LogPageRequest.encode(LogPageRequest.fromObject({ requestId, beforeUs: beforeUs.toString(), limit, source })).finish(),
        payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_LOG_PAGE_REQUEST,
      }));
    },
    /** Validates and dispatches one decoded incoming renderer message. @param prefix Routing metadata. @param header Decoded protocol header. @param payload Message body bytes. @sideEffects Updates hubs/workflows, may show UI, and sends replies; processing is synchronous on the renderer thread but never waits for other processes or user input. */
    onMessage({ prefix, header, payload }) {
      if (prefix.category === MessageCategory.MESSAGE_CATEGORY_MESSAGE) {
        if (prefix.operationId !== MessageNotice.MSG_READY)
          log.electronWarn(`Cannot handle protocol message: unknown id=${prefix.operationId}.`);
        return;
      }
      if (prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE &&
          prefix.operationId === Command.COMMAND_PROJECT_CLOSING_STATUSES) {
        try {
          if (prefix.destinationKind !== SELF || prefix.senderId !== 0 ||
              header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROJECT_CLOSING_STATUSES)
            throw new Error('Unexpected project closing status format.');
          const statuses = ProjectClosingStatuses.decode(payload);
          if (statuses.projects.some((project) => !project.id || !project.name || !project.path))
            throw new Error('Missing closing project identity.');
          projectClosingHub.update(BigInt(statuses.revision.toString()), statuses.projects);
        } catch (error) {
          log.electronError(`Invalid project closing status: ${(error as Error).message}`);
        }
        return;
      }
      if (prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE &&
          (prefix.operationId === Command.COMMAND_CONSOLE_ADD || prefix.operationId === Command.COMMAND_CONSOLE_UPDATE)) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_CONSOLE_ENTRY)
            throw new Error('Unexpected Console entry format.');
          const entry = ConsoleEntry.decode(payload);
          if (!/^[0-9a-f]{32}$/.test(entry.uid) || /^0{32}$/.test(entry.uid))
            throw new Error('Invalid Console entry UID.');
          if (entry.receivedCount > entry.recipients.length)
            throw new Error('Invalid multicast receipt count.');
          consoleHub.apply({
            uid: entry.uid, timestampUs: Number(entry.timestampUs.toString()), sender: entry.sender,
            destination: entry.destination, source: entry.source ?? { type: 0, id: '' }, title: entry.title, detail: entry.detail,
            status: entry.status === ConsoleCommandStatus.CONSOLE_COMMAND_STATUS_RECEIVED ? 'received' : 'pending',
            revision: BigInt(entry.revision.toString()),
            ...(entry.destination === ProcessKind.PROCESS_KIND_MULTICAST && entry.recipients.length
              ? { receiptProgress: { received: entry.receivedCount, total: entry.recipients.length } } : {}),
            ...(entry.kind === ConsoleEntryKind.CONSOLE_ENTRY_KIND_NOTIFICATION ? { notification: severityName(entry.severity) } : {}),
          });
        } catch (error) {
          log.electronError(`Invalid Console entry: ${(error as Error).message}`);
        }
        return;
      }
      if (prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE && prefix.operationId === Command.COMMAND_LOG_SOURCE_RESOLVED) {
        try {
          const found = LogSourceResolved.decode(payload);
          if (!found.openingSource || !found.source)
            throw new Error('Log source resolution is incomplete.');
          const openingSource: LogSourceIdentity = { type: found.openingSource.type, id: found.openingSource.id };
          const source: LogSourceIdentity = { type: found.source.type, id: found.source.id };
          logHub.resolveSource(openingSource, source);
          consoleHub.resolveSource(openingSource, source);
        } catch (error) {
          log.electronError(`Invalid log message: ${(error as Error).message}`);
        }
        return;
      }
      if (prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE &&
          (prefix.operationId === Command.COMMAND_LOG_ENTRY || prefix.operationId === Command.COMMAND_LOG_PAGE)) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF)
            throw new Error('Unexpected log message format.');
          /** Converts a protobuf log entry into the renderer cache representation. @param entry Decoded log entry. @returns Log line with arrival time represented as bigint. */
          const toLine = (entry: ReturnType<typeof LogEntry.decode>) => {
            if (!/^[0-9a-f]{32}$/.test(entry.uid) || /^0{32}$/.test(entry.uid))
              throw new Error('Invalid log entry UID.');
            return {
              uid: entry.uid, arrivedUs: BigInt(entry.arrivedUs.toString()), process: entry.process, level: entry.level,
              thread: entry.thread,
              source: entry.source ? { type: entry.source.type, id: entry.source.id } : { type: 0, id: '' },
              text: entry.text,
              kind: entry.kind === LogEntryKind.LOG_ENTRY_KIND_COMMAND ? 'command' as const
                : entry.kind === LogEntryKind.LOG_ENTRY_KIND_RECEIPT ? 'receipt' as const
                  : entry.kind === LogEntryKind.LOG_ENTRY_KIND_NOTIFICATION ? 'notification' as const
                    : entry.kind === LogEntryKind.LOG_ENTRY_KIND_SESSION ? 'session' as const : 'line' as const,
              destination: entry.destination, operation: Number(entry.operation.toString()), refUid: entry.refUid,
            };
          };
          /** Shows persisted commands and receipts as Console entries, the way they looked when they were live. @param lines Lines just received. @sideEffects Seeds the Console entry store. */
          const seedConsole = (lines: ReturnType<typeof toLine>[]) => {
            for (const line of lines) {
              if (line.kind === 'receipt' && line.destination !== ProcessKind.PROCESS_KIND_MULTICAST)
                consoleHub.seedReceipt(line.refUid);
              else if (line.kind === 'notification') {
                const [title, ...rest] = line.text.split('\n');
                consoleHub.seed({
                  uid: line.uid, timestampUs: Number(line.arrivedUs), sender: line.process,
                  destination: line.destination, source: line.source, title, detail: rest.join('\n'),
                  status: 'received', revision: 0n, notification: severityName(line.operation),
                });
              } else if (line.kind === 'command') {
                if (line.operation === Command.COMMAND_LAYOUT_CHANGED) continue;
                const name = Object.keys(Command).find((key) => Command[key] === line.operation && Number.isNaN(Number(key)));
                consoleHub.seed({
                  uid: line.uid, timestampUs: Number(line.arrivedUs), sender: line.process,
                  destination: line.destination, source: line.source, title: name ?? `COMMAND_${line.operation}`,
                  detail: `From ${processName(line.process)} to ${processName(line.destination)}.`,
                  // The Engine writes no receipt for commands sent to itself; live, they are added as already received.
                  status: line.destination === ProcessKind.PROCESS_KIND_ENGINE ? 'received' : 'pending', revision: 0n,
                });
              }
            }
          };
          if (prefix.operationId === Command.COMMAND_LOG_ENTRY) {
            const line = toLine(LogEntry.decode(payload));
            logHub.add(line);
            seedConsole([line]);
          } else {
            const page = LogPage.decode(payload);
            const lines = page.entries.map(toLine);
            logHub.addPage(Number(page.requestId.toString()), lines, page.exhausted);
            seedConsole(lines);
          }
        } catch (error) {
          log.electronError(`Invalid log message: ${(error as Error).message}`);
        }
        return;
      }
      if (prefix.operationId === Command.COMMAND_PROMPT_REQUEST) {
        /** Replies to the prompt sender with a selected value, dismissal, or error. @param value Selected value, or null for dismissal. @param error Optional failure text. @sideEffects Sends an asynchronous prompt-response frame. */
        const reply = (value: string | null, error = '') => {
          const response = PromptResponse.encode(PromptResponse.fromObject({
            requestId: header.messageId, dismissed: value === null, value: value ?? '', error,
          })).finish();
          send(frames.build({
            destination: prefix.senderKind, destinationId: prefix.senderId, operation: Command.COMMAND_PROMPT_RESPONSE,
            payload: response, payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: MessageType.MESSAGE_TYPE_PROMPT_RESPONSE,
            flags: prefix.senderKind === SELF ? SILENT_FLAGS : 0,
          }));
        };
        try {
          if (prefix.destinationKind !== SELF ||
              (prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE &&
               prefix.senderKind !== ProcessKind.PROCESS_KIND_ELECTRON_MAIN && prefix.senderKind !== SELF) ||
              header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROMPT_REQUEST)
            throw new Error('Invalid prompt request format or sender.');
          if (!showPrompt) throw new Error('Prompt UI is unavailable.');
          const request = PromptRequest.decode(payload);
          if (!request.title.trim() || !request.buttons.length ||
              request.buttons.some((button) => !button.label.trim()))
            throw new Error('Prompt requires a title and labeled buttons.');
          showPrompt({
            title: request.title,
            description: request.description || undefined,
            buttons: request.buttons,
            dismissible: Object.hasOwn(request, 'dismissible') ? request.dismissible : true,
            onResponse: (value) => reply(value),
          });
        } catch (error) {
          const message = `Cannot show prompt: ${(error as Error).message}`;
          log.electronError(message);
          if (prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE ||
              prefix.senderKind === ProcessKind.PROCESS_KIND_ELECTRON_MAIN || prefix.senderKind === SELF) reply(null, message);
        }
      }
      if (prefix.operationId === Command.COMMAND_PROMPT_RESPONSE && prefix.senderKind === SELF) {
        try {
          if (prefix.destinationKind !== SELF || prefix.senderId !== windowId ||
              header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROMPT_RESPONSE)
            throw new Error('Invalid prompt response format or sender.');
          const response = PromptResponse.decode(payload);
          const id = String(response.requestId);
          const request = promptRequests.get(id);
          if (!request || request.result) throw new Error('Unknown prompt response.');
          if (!response.error && (response.dismissed
            ? request.options.dismissible === false
            : !request.options.buttons.some((button) => button.value === response.value)))
            throw new Error('Prompt response is not an allowed choice.');
          request.result = response.error ? { value: null, error: response.error } :
            { value: response.dismissed ? null : response.value };
          if (onProjectPromptResult?.(id, request.result.value, request.result.error)) {
            promptRequests.delete(id);
          }
        } catch (error) {
          log.electronError(`Cannot handle prompt response: ${(error as Error).message}`);
        }
      }
      if (prefix.operationId === Command.COMMAND_PROJECT_CREATE_RESULT && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROJECT_CREATE_RESULT)
            throw new Error('Unexpected project creation result format.');
          const result = ProjectCreateResult.decode(payload);
          const id = String(result.requestId);
          if (id === '0') {
            if (!onProjectRestoreResult) throw new Error('Project restoration result handler is unavailable.');
            onProjectRestoreResult({ path: result.path, status: result.status, error: result.error });
            return;
          }
          const pending = projectRequests.get(id);
          if (pending === undefined) throw new Error('Unknown project creation request.');
          projectRequests.delete(id);
          if (!onProjectCreateResult) throw new Error('Project creation result handler is unavailable.');
          if (result.path !== pending) {
            onProjectCreateResult(id, { path: pending, status: 0, error: 'Project result path does not match the request.' });
          } else {
            onProjectCreateResult(id, { path: result.path, workingPath: result.workingPath, status: result.status,
              error: result.error });
          }
        } catch (error) {
          const status = `Invalid project creation result: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_PROJECT_CLOSE_RESULT && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROJECT_CLOSE_RESULT)
            throw new Error('Unexpected project close result format.');
          const result = ProjectCloseResult.decode(payload);
          const id = String(result.requestId);
          const packageRequested = projectCloseModes.get(id);
          projectCloseModes.delete(id);
          if (!onProjectCloseResult) throw new Error('Project close result handler is unavailable.');
          if (result.success && result.id) {
            const source = { type: LOG_SOURCE_TYPE_PROJECT, id: result.id };
            logHub.removeSource(source);
            consoleHub.removeSource(source);
          }
          onProjectCloseResult({ name: result.name, success: result.success, packaged: result.packaged,
            error: result.error, path: result.path, packageRequested,
            engineReported: String(result.requestId) === '0' });
        } catch (error) {
          const status = `Invalid project close result: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_APPLICATION_PREFERENCES && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_APPLICATION_PREFERENCES)
            throw new Error('Unexpected application preferences format.');
          const preferences = ApplicationPreferences.decode(payload);
          if (preferences.databasePath) applicationPreferencesHub.announce({
            defaultSaveLocation: preferences.defaultSaveLocation,
            reopenProjectsOnLaunch: preferences.reopenProjectsOnLaunch,
            packageOnClose: preferences.packageOnClose,
            databasePath: preferences.databasePath,
          });
          else if (!preferences.error) throw new Error('Application database path is missing.');
          if (preferences.error) setStatus(`Application preferences: ${preferences.error}`);
        } catch (error) {
          const status = `Application preferences: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_COMPONENT_VARIANTS && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_COMPONENT_VARIANTS)
            throw new Error('Unexpected component variant registry format.');
          const result = ComponentVariants.decode(payload);
          const edit = Number(result.edit.toString());
          const epoch = Number(result.epoch.toString());
          if (!Number.isSafeInteger(edit) || edit < 0 || !Number.isSafeInteger(epoch) || epoch < 0 ||
              (!epoch && !result.error)) throw new Error('Invalid component variant generation or edit number.');
          buttonVariantHub.receive({ contents: result.contents, save: result.save, error: result.error, edit,
            before: result.before, epoch });
          const error = buttonVariantHub.current().error;
          if (error) setStatus(`Component variants: ${error}`);
        } catch (error) {
          const status = `Component variants: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_SYSTEM_FONTS && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_SYSTEM_FONTS)
            throw new Error('Unexpected system fonts format.');
          systemFontsHub.receive(SystemFonts.decode(payload).families);
        } catch (error) {
          const status = `System fonts: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_PROJECT_PREFERENCES && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROJECT_PREFERENCES)
            throw new Error('Unexpected project preferences format.');
          const preferences = ProjectPreferences.decode(payload);
          if (!preferences.id || (!preferences.name && !preferences.error))
            throw new Error('Project preferences identity or name is missing.');
          if (preferences.name) projectPreferencesHub.announce({
            id: preferences.id, name: preferences.name, packageOnClose: preferences.packageOnClose,
          });
          if (preferences.error) {
            projectPreferencesHub.revert(preferences.id);
            setStatus(`Project preferences: ${preferences.error}`);
          }
        } catch (error) {
          const status = `Project preferences: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_STYLE_WORKBENCH && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_STYLE_WORKBENCH)
            throw new Error('Unexpected style workbench format.');
          const workbench = StyleWorkbench.decode(payload);
          const epoch = Number(workbench.epoch.toString());
          const edit = Number(workbench.edit.toString());
          const snapshotId = Number(workbench.snapshotId.toString());
          const styleEdit = Number(workbench.styleEdit.toString());
          if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(edit) || !Number.isSafeInteger(snapshotId) ||
              !Number.isSafeInteger(styleEdit) || styleEdit < 0 || (styleEdit && (!edit || (!workbench.styles && !workbench.error))) ||
              (!epoch && !workbench.error) || workbench.save !== (edit !== 0) || (edit && snapshotId))
            throw new Error('Invalid style workbench generation or edit identity.');
          const pending = styleWorkbenchHub.currentIfInitialized()?.pending.find((operation) => operation.edit === edit && operation.epoch === epoch);
          if (pending && (pending.styleEdit ?? 0) !== styleEdit) throw new Error('Mismatched coordinated registry edit identity.');
          styleWorkbenchHub.announce({ columns: workbench.columns, drafts: workbench.drafts, epoch, edit, snapshotId,
            ...(workbench.styles ? { styles: workbench.styles } : {}), ...(styleEdit ? { styleEdit } : {}),
            error: workbench.error });
          if (pending?.styleEdit) buttonVariantHub.receive({ contents: workbench.styles, save: true, edit: styleEdit,
            before: '', epoch, error: workbench.error });
        } catch (error) {
          const status = `Invalid style workbench: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_APPLICATION_WORKSPACE && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (prefix.senderId !== 0 || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_APPLICATION_WORKSPACE)
            throw new Error('Unexpected application workspace format.');
          const workspace = ApplicationWorkspace.decode(payload);
          const epoch = Number(workspace.epoch.toString());
          const edit = Number(workspace.edit.toString());
          if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(edit) || (!epoch && !workspace.error) ||
              workspace.save !== (edit !== 0))
            throw new Error('Invalid application workspace generation or edit identity.');
          if (epoch) buttonVariantHub.selectDatabase(epoch);
          layoutHub.announceApplication({ layout: workspace.layout, epoch, edit, error: workspace.error });
        } catch (error) {
          const status = `Invalid application workspace: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_ACTIVE_PROJECT_CHANGED && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_ACTIVE_PROJECT_CHANGED)
            throw new Error('Unexpected active project format.');
          const changed = ActiveProjectChanged.decode(payload);
          const revision = BigInt(changed.activeRevision.toString());
          if (revision <= activeRevision) return;
          activeRevision = revision;
          layoutHub.announceActive(changed.path ? {
            id: changed.id, path: changed.path, name: changed.name,
            layout: changed.hasLayout ? changed.layout : null,
            headRevision: Number(changed.layoutRevision.toString()),
            latestRevision: Number(changed.latestLayoutRevision.toString()),
          } : null);
        } catch (error) {
          const status = `Invalid active project: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if ((prefix.operationId === Command.COMMAND_HISTORY_RESTORED || prefix.operationId === Command.COMMAND_HISTORY_REQUESTED) &&
          prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          const restoring = prefix.operationId === Command.COMMAND_HISTORY_RESTORED;
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF || header.messageType !== (restoring
            ? MessageType.MESSAGE_TYPE_HISTORY_RESTORED : MessageType.MESSAGE_TYPE_HISTORY_REQUESTED))
            throw new Error('Unexpected history message format.');
          if (restoring) {
            const restored = HistoryRestored.decode(payload);
            layoutHub.announceRestored({
              id: restored.id, domain: restored.domain, changed: restored.changed, payload: restored.payload,
              fromRevision: Number(restored.fromRevision.toString()), revision: Number(restored.revision.toString()),
              error: restored.error, requestId: Number(restored.requestId.toString()),
              applicationEpoch: Number(restored.applicationEpoch.toString()),
              ...(restored.styleRegistry || restored.workbenchColumns
                ? { styleRegistry: restored.styleRegistry, workbenchColumns: restored.workbenchColumns } : {}),
            });
          } else {
            const requested = HistoryRequested.decode(payload);
            layoutHub.announceRequested({
              id: requested.id, domain: requested.domain,
              afterRevision: Number(requested.afterRevision.toString()),
              throughRevision: Number(requested.throughRevision.toString()),
            });
          }
        } catch (error) {
          const status = `Invalid history message: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      if (prefix.operationId === Command.COMMAND_PROJECT_RENAMED && prefix.senderKind === ProcessKind.PROCESS_KIND_ENGINE) {
        try {
          if (header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
              header.messageType !== MessageType.MESSAGE_TYPE_PROJECT_RENAMED)
            throw new Error('Unexpected project rename format.');
          const renamed = ProjectRenamed.decode(payload);
          if (!renamed.id || !renamed.path) throw new Error('Missing project identity.');
          layoutHub.announceRenamed(renamed.id, renamed.path);
          projectPreferencesHub.refresh(renamed.id);
        } catch (error) {
          const status = `Invalid project rename: ${(error as Error).message}`;
          log.electronError(status);
          setStatus(status);
        }
      }
      const sender = prefix.senderKind;
      if (prefix.operationId === Command.COMMAND_REQUEST_READY && (sender !== SELF || prefix.senderId !== windowId) &&
          sender !== ProcessKind.PROCESS_KIND_BROADCAST)
        send(frames.build({ operation: MessageNotice.MSG_READY, category: MessageCategory.MESSAGE_CATEGORY_MESSAGE,
          destination: sender === ProcessKind.PROCESS_KIND_ELECTRON_MAIN ? ProcessKind.PROCESS_KIND_BROADCAST : sender,
          destinationId: sender === ProcessKind.PROCESS_KIND_ELECTRON_MAIN ? 0 : prefix.senderId }));
    },
    /** Announces renderer readiness after the IPC router worker starts. @sideEffects Sends broadcast readiness/control frames without waiting for peers. */
    onReady() {
      announceReady();
    },
    /** Acknowledges readiness of a peer reported by the router worker. @param kind Ready process kind. @param id Ready instance ID. @sideEffects Sends a readiness frame to that peer. */
    onPeerReady(kind, id) {
      log.electronInfo(`${processInstanceName(kind, id)} is connected to ${processInstanceName(SELF, windowId)}.`);
      send(frames.build({ operation: MessageNotice.MSG_READY, category: MessageCategory.MESSAGE_CATEGORY_MESSAGE, destination: kind, destinationId: id }));
      if (kind === ProcessKind.PROCESS_KIND_ENGINE && syncProjectState) {
        buttonVariantHub.selectDatabase(0);
        layoutHub.resetApplication();
        styleWorkbenchHub.reset();
        requestApplicationWorkspace();
        requestStyleWorkbench();
        sendComponentVariants(buttonVariantHub.loadOperation());
        send(frames.build({ operation: Command.COMMAND_APPLICATION_PREFERENCES_REQUEST, destination: kind,
          flags: MESSAGE_FLAG_NO_CONSOLE }));
        projectClosingHub.reset();
        send(frames.build({ operation: Command.COMMAND_PROJECT_CLOSING_REQUEST, destination: kind, ttlMs: 5000,
          flags: SILENT_FLAGS })); // state sync, not something the user asked for
      }
    },
  };
}
