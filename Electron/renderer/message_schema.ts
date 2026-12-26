/**
 * Exposes renderer protocol message and enum bindings from the generated protobuf schema.
 * @module
 */
import { fray } from 'virtual:fray-schema';

/** Generated protobuf binding for Header: Wire header schema used to validate and encode message metadata. */
export const Header = fray.Header;
/** Generated protobuf binding for HealthReport: Router-worker health counters and readiness-queue report. */
export const HealthReport = fray.HealthReport;
/** Generated protobuf binding for the Engine's loading-window build information. */
export const BuildInfo = fray.BuildInfo;
/** Generated protobuf binding for the Engine's startup progress snapshot. */
export const StartupProgress = fray.StartupProgress;
/** Generated protobuf bindings for Engine-owned application preferences. */
export const ApplicationPreferences = fray.ApplicationPreferences;
/** Generated protobuf binding for a single application preference change. */
export const ApplicationPreferenceChange = fray.ApplicationPreferenceChange;
/** Generated protobuf binding for projectless workspace synchronization. */
export const ApplicationWorkspace = fray.ApplicationWorkspace;
export const StyleWorkbench = fray.StyleWorkbench;
/** Generated protobuf binding for the Engine-owned native component variant registry. */
export const ComponentVariants = fray.ComponentVariants;
/** Generated protobuf binding for native window settings. */
export const WindowSettings = fray.WindowSettings;
/** Generated protobuf binding for the installed font families the Engine reports. */
export const SystemFonts = fray.SystemFonts;
/** Generated protobuf bindings for project preference operations and snapshots. */
export const ProjectPreferencesRequest = fray.ProjectPreferencesRequest;
export const ProjectPreferenceChange = fray.ProjectPreferenceChange;
export const ProjectPreferences = fray.ProjectPreferences;
/** Generated protobuf binding for PromptRequest: Prompt request payload displayed by a renderer. */
export const PromptRequest = fray.PromptRequest;
/** Generated protobuf binding for PromptResponse: Prompt selection, dismissal, or error response payload. */
export const PromptResponse = fray.PromptResponse;
/** Generated protobuf binding for ProjectCreateRequest: Project create/open request sent to the Engine. */
export const ProjectCreateRequest = fray.ProjectCreateRequest;
/** Generated protobuf binding for ProjectCreateResult: Engine result for a project create/open request. */
export const ProjectCreateResult = fray.ProjectCreateResult;
/** Generated protobuf binding for ProjectCloseRequest: Project close or package request sent to the Engine. */
export const ProjectCloseRequest = fray.ProjectCloseRequest;
/** Generated protobuf binding for ProjectCloseResult: Engine result for a project close/package request. */
export const ProjectCloseResult = fray.ProjectCloseResult;
/** Generated protobuf binding for the Engine's complete pending-close snapshot. */
export const ProjectClosingStatuses = fray.ProjectClosingStatuses;
/** Generated protobuf binding for LayoutChanged: Serialized workspace snapshot and revision sent for Engine persistence. */
export const LayoutChanged = fray.LayoutChanged;
/** Generated protobuf binding for ActiveProjectChanged: Engine announcement of the currently active project and saved layout. */
export const ActiveProjectChanged = fray.ActiveProjectChanged;
/** Generated protobuf binding for ProjectRenamed: Engine announcement of a stable project id with its new path. */
export const ProjectRenamed = fray.ProjectRenamed;
/** Generated protobuf binding for HistoryStep: Undo/redo request evaluated by the Engine. */
export const HistoryStep = fray.HistoryStep;
/** Generated protobuf binding for HistoryRestored: Engine response carrying restored history metadata and payload. */
export const HistoryRestored = fray.HistoryRestored;
/** Generated protobuf binding for HistoryRequested: Engine request for renderer-held history revisions. */
export const HistoryRequested = fray.HistoryRequested;
/** Generated protobuf binding for HistoryDirection: Protocol enum distinguishing undo from redo. */
export const HistoryDirection = fray.HistoryDirection;
/** Generated protobuf binding for ProjectCreateChoice: Protocol enum selecting a project create/open source operation. */
export const ProjectCreateChoice = fray.ProjectCreateChoice;
/** Generated protobuf binding for ProjectCreateStatus: Protocol enum describing create/open success, conflict, or failure. */
export const ProjectCreateStatus = fray.ProjectCreateStatus;
/** Generated protobuf binding for ConsoleEntryKind: whether an entry is a command or a notification. */
export const ConsoleEntryKind = fray.ConsoleEntryKind;

/** Generated protobuf binding for NotificationSeverity: info, success, warning or error. */
export const NotificationSeverity = fray.NotificationSeverity;

/** Generated protobuf binding for Notification: the payload that tells the Engine about a notification. */
export const Notification = fray.Notification;

/** Generated protobuf binding for ConsoleEntry: Engine-owned Console list entry, such as a command and its lifecycle status. */
export const ConsoleEntry = fray.ConsoleEntry;
/** Generated protobuf binding for ConsoleCommandStatus: Whether a command's receipt has been observed. */
export const ConsoleCommandStatus = fray.ConsoleCommandStatus;
/** Generated protobuf binding for Receipt: Confirmation sent to the Engine that a stamped message arrived. */
export const Receipt = fray.Receipt;
/** Generated protobuf binding for LogEntryKind: what a log row records (line, command or receipt). */
export const LogEntryKind = fray.LogEntryKind;

/** Generated protobuf binding for LogEntry: Engine-stamped log entry transported to renderer consumers. */
export const LogEntry = fray.LogEntry;
/** Generated protobuf binding for LogPageRequest: Request for an older page of persisted Engine log entries. */
export const LogPageRequest = fray.LogPageRequest;
/** Generated protobuf binding for LogPage: Persisted log page response and exhaustion indicator. */
export const LogPage = fray.LogPage;
/** Generated protobuf binding for LogSourceIdentity: Owner identity for application, project, or plug-in logs. */
export const LogSourceIdentity = fray.LogSourceIdentity;
/** Generated protobuf binding for LogSourceResolved: Mapping from a temporary source to its stable identity. */
export const LogSourceResolved = fray.LogSourceResolved;
/** Generated protobuf binding for source kinds used in log entries. */
export const LogSourceType = fray.LogSourceType;
/** Generated protobuf binding for ProcessKind: Protocol enum identifying an application process type. */
export const ProcessKind = fray.ProcessKind;
/** Generated protobuf binding for PayloadType: Protocol enum identifying the encoded message payload format. */
export const PayloadType = fray.PayloadType;
/** Generated protobuf binding for MessageType: Protocol enum identifying the protobuf schema carried by a frame. */
export const MessageType = fray.MessageType;
/** Generated protobuf binding for Command: Protocol enum identifying a routed operation. */
export const Command = fray.Command;
/** Category discriminator for command and protocol-message identifiers. */
export const MessageCategory = fray.MessageCategory;
/** Protocol notification identifiers, including readiness. */
export const MessageNotice = fray.MessageNotice;
