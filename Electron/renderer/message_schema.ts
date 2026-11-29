/* message_schema.ts */
import { fray } from 'virtual:fray-schema';

export const Header = fray.Header;
export const HealthReport = fray.HealthReport;
export const PromptRequest = fray.PromptRequest;
export const PromptResponse = fray.PromptResponse;
export const ProjectCreateRequest = fray.ProjectCreateRequest;
export const ProjectCreateResult = fray.ProjectCreateResult;
export const ProjectCloseRequest = fray.ProjectCloseRequest;
export const ProjectCloseResult = fray.ProjectCloseResult;
export const LayoutChanged = fray.LayoutChanged;
export const ActiveProjectChanged = fray.ActiveProjectChanged;
export const ProjectRenamed = fray.ProjectRenamed;
export const HistoryStep = fray.HistoryStep;
export const HistoryRestored = fray.HistoryRestored;
export const HistoryRequested = fray.HistoryRequested;
export const HistoryDirection = fray.HistoryDirection;
export const ProjectCreateChoice = fray.ProjectCreateChoice;
export const ProjectCreateStatus = fray.ProjectCreateStatus;
export const LogEntry = fray.LogEntry;
export const LogPageRequest = fray.LogPageRequest;
export const LogPage = fray.LogPage;
export const ProcessKind = fray.ProcessKind;
export const PayloadType = fray.PayloadType;
export const MessageType = fray.MessageType;
export const Command = fray.Command;
