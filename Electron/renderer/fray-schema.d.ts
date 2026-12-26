// The module is generated from Schemas/fray.proto by the fraySchema Vite plugin (see vite.schema.ts).
declare module 'virtual:fray-schema' {
  type EnumValues = Readonly<Record<string, number>>;

  interface HeaderMessage {
    readonly __header: unique symbol;
  }

  interface HeaderStatic {
    fromObject(object: object): HeaderMessage;
    verify(message: object): string | null;
    encode(message: HeaderMessage): { finish(): Uint8Array };
    decode(bytes: Uint8Array): HeaderMessage;
    toObject(message: HeaderMessage, options?: { defaults?: boolean; longs?: StringConstructor }): object;
  }

  interface HealthMessage {
    readonly __health: unique symbol;
  }
  interface HealthStatic {
    fromObject(object: object): HealthMessage;
    encode(message: HealthMessage): { finish(): Uint8Array };
    decode(bytes: Uint8Array): HealthMessage;
    toObject(message: HealthMessage, options?: { defaults?: boolean; longs?: StringConstructor }): object;
  }

  interface BuildInfoMessage {
    name: string;
    version: string;
  }
  interface BuildInfoStatic {
    decode(bytes: Uint8Array): BuildInfoMessage;
  }

  interface StartupProgressMessage {
    percent: number;
    status: string;
  }
  interface StartupProgressStatic {
    decode(bytes: Uint8Array): StartupProgressMessage;
  }

  interface ApplicationPreferencesMessage {
    defaultSaveLocation: string;
    reopenProjectsOnLaunch: boolean;
    packageOnClose: boolean;
    databasePath: string;
    error: string;
  }
  interface ApplicationPreferencesStatic {
    decode(bytes: Uint8Array): ApplicationPreferencesMessage;
  }
  interface ApplicationPreferenceChangeStatic {
    fromObject(object: object): object;
    encode(message: object): { finish(): Uint8Array };
  }

  interface ApplicationWorkspaceMessage {
    save: boolean;
    before: string;
    layout: string;
    epoch: number | { toString(): string };
    edit: number | { toString(): string };
    error: string;
  }
  interface ApplicationWorkspaceStatic {
    fromObject(object: { save?: boolean; before?: string; layout?: string; epoch?: number; edit?: number }): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): ApplicationWorkspaceMessage;
  }

  interface StyleWorkbenchMessage {
    stylesBefore: string;
    styles: string;
    styleEdit: number | { toString(): string };
    save: boolean;
    before: string;
    columns: string;
    draftsBefore: string;
    drafts: string;
    epoch: number | { toString(): string };
    edit: number | { toString(): string };
    error: string;
    snapshotId: number | { toString(): string };
  }
  interface StyleWorkbenchStatic {
    fromObject(object: { save?: boolean; before?: string; columns?: string; draftsBefore?: string;
      drafts?: string; epoch?: number; edit?: number; snapshotId?: number;
      stylesBefore?: string; styles?: string; styleEdit?: number }): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): StyleWorkbenchMessage;
  }

  interface ComponentVariantsMessage {
    contents: string;
    save: boolean;
    error: string;
    edit: number | { toString(): string };
    before: string;
    epoch: number | { toString(): string };
  }
  interface ComponentVariantsStatic {
    fromObject(object: { contents: string; save: boolean; edit: number; before: string; epoch: number }): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): ComponentVariantsMessage;
  }
  interface WindowSettingsStatic {
    fromObject(object: { settings: string }): object;
    encode(message: object): { finish(): Uint8Array };
  }

  interface SystemFontsMessage {
    families: string[];
  }
  interface SystemFontsStatic {
    decode(bytes: Uint8Array): SystemFontsMessage;
  }

  interface ProjectPreferencesMessage {
    id: string;
    name: string;
    packageOnClose: boolean;
    error: string;
  }
  interface ProjectPreferencesStatic {
    decode(bytes: Uint8Array): ProjectPreferencesMessage;
  }
  interface ProjectPreferencesRequestStatic {
    fromObject(object: { id: string }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface ProjectPreferenceChangeStatic {
    fromObject(object: object): object;
    encode(message: object): { finish(): Uint8Array };
  }

  interface PromptRequestMessage {
    title: string;
    description: string;
    buttons: { label: string; value: string }[];
    dismissible?: boolean;
  }
  interface PromptRequestStatic {
    fromObject(object: PromptRequestMessage): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): PromptRequestMessage;
  }
  interface PromptResponseMessage {
    requestId: number | { toString(): string };
    dismissed: boolean;
    value: string;
    error: string;
  }
  interface PromptResponseStatic {
    fromObject(object: { requestId: string; dismissed: boolean; value: string; error: string }): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): PromptResponseMessage;
  }
  interface ProjectCreateRequestStatic {
    fromObject(object: { path: string; choice: number }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface ProjectCreateResultMessage {
    requestId: number | { toString(): string };
    path: string;
    status: number;
    error: string;
    workingPath: string;
  }
  interface ProjectCreateResultStatic {
    decode(bytes: Uint8Array): ProjectCreateResultMessage;
  }
  interface ProjectCloseRequestStatic {
    fromObject(object: { package: boolean }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface ProjectCloseResultMessage {
    requestId: number | { toString(): string };
    name: string;
    success: boolean;
    packaged: boolean;
    error: string;
    path: string;
    id: string;
  }
  interface ProjectCloseResultStatic {
    decode(bytes: Uint8Array): ProjectCloseResultMessage;
  }
  interface ProjectClosingStatusesMessage {
    revision: number | { toString(): string };
    projects: { id: string; name: string; path: string }[];
  }
  interface ProjectClosingStatusesStatic {
    decode(bytes: Uint8Array): ProjectClosingStatusesMessage;
  }

  interface LayoutChangedStatic {
    fromObject(object: { revision: number; layout: string }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface ActiveProjectChangedMessage {
    path: string;
    name: string;
    hasLayout: boolean;
    layout: string;
    layoutRevision: number | { toString(): string };
    latestLayoutRevision: number | { toString(): string };
    id: string;
    activeRevision: number | { toString(): string };
  }
  interface ActiveProjectChangedStatic {
    decode(bytes: Uint8Array): ActiveProjectChangedMessage;
  }

  interface ProjectRenamedMessage {
    id: string;
    path: string;
    name: string;
  }
  interface ProjectRenamedStatic {
    decode(bytes: Uint8Array): ProjectRenamedMessage;
  }

  interface HistoryStepStatic {
    fromObject(object: { direction: number; domain?: string; fromRevision: number; combined?: boolean;
      projectId?: string; requestId?: number; styleEpoch?: number; styleBefore?: string;
      workbenchEpoch?: number; workbenchBefore?: string }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface HistoryRestoredMessage {
    styleRegistry: string;
    workbenchColumns: string;
    id: string;
    domain: string;
    fromRevision: number | { toString(): string };
    changed: boolean;
    revision: number | { toString(): string };
    payload: string;
    error: string;
    requestId: number | { toString(): string };
    applicationEpoch: number | { toString(): string };
  }
  interface HistoryRestoredStatic {
    decode(bytes: Uint8Array): HistoryRestoredMessage;
  }
  interface HistoryRequestedMessage {
    id: string;
    domain: string;
    afterRevision: number | { toString(): string };
    throughRevision: number | { toString(): string };
  }
  interface HistoryRequestedStatic {
    decode(bytes: Uint8Array): HistoryRequestedMessage;
  }

  interface LogSourceIdentityMessage {
    type: number;
    id: string;
  }
  interface LogSourceIdentityStatic {
    fromObject(object: { type?: number; id?: string }): object;
  }
  interface LogEntryMessage {
    uid: string;
    arrivedUs: number | { toString(): string };
    process: number;
    level: string;
    thread: number;
    source?: LogSourceIdentityMessage;
    text: string;
    kind: number;
    destination: number;
    operation: number | { toString(): string };
    refUid: string;
  }
  interface LogEntryStatic {
    fromObject(object: { level: string; text: string; thread?: number; source?: LogSourceIdentityMessage }): object;
    encode(message: object): { finish(): Uint8Array };
    decode(bytes: Uint8Array): LogEntryMessage;
  }
  interface LogPageRequestStatic {
    fromObject(object: {
      beforeUs?: number | string; limit?: number; processes?: number[]; levels?: string[];
      source?: LogSourceIdentityMessage; contains?: string; requestId: number | string;
    }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface LogPageMessage {
    requestId: number | { toString(): string };
    entries: LogEntryMessage[];
    exhausted: boolean;
  }
  interface LogPageStatic {
    decode(bytes: Uint8Array): LogPageMessage;
  }

  interface LogSourceResolvedMessage {
    openingSource?: LogSourceIdentityMessage;
    source?: LogSourceIdentityMessage;
  }
  interface LogSourceResolvedStatic {
    decode(bytes: Uint8Array): LogSourceResolvedMessage;
  }

  interface ConsoleEntryMessage {
    uid: string;
    timestampUs: number | { toString(): string };
    kind: number;
    sender: number;
    destination: number;
    source?: LogSourceIdentityMessage;
    title: string;
    detail: string;
    status: number;
    revision: number | { toString(): string };
    severity: number;
    recipients: { kind: number; id: number }[];
    receivedCount: number;
  }
  interface NotificationStatic {
    fromObject(object: { severity: number; title: string; description?: string }): object;
    encode(message: object): { finish(): Uint8Array };
  }
  interface ConsoleEntryStatic {
    decode(bytes: Uint8Array): ConsoleEntryMessage;
  }

  interface ReceiptStatic {
    encode(message: { uid: string; flags: number; sender: number; destination: number; operation: number }): { finish(): Uint8Array };
  }

  export namespace fray {
    const Receipt: ReceiptStatic;
    const ConsoleEntry: ConsoleEntryStatic;
    const ConsoleEntryKind: EnumValues;
    const NotificationSeverity: EnumValues;
    const Notification: NotificationStatic;
    const ConsoleCommandStatus: EnumValues;
    const LogEntry: LogEntryStatic;
    const LogEntryKind: EnumValues;
    const LogSourceIdentity: LogSourceIdentityStatic;
    const LogSourceType: EnumValues;
    const LogSourceResolved: LogSourceResolvedStatic;
    const MessageCategory: EnumValues;
    const MessageNotice: EnumValues;
    const LogPageRequest: LogPageRequestStatic;
    const LogPage: LogPageStatic;
    const Header: HeaderStatic;
    const HealthReport: HealthStatic;
    const BuildInfo: BuildInfoStatic;
    const StartupProgress: StartupProgressStatic;
    const ApplicationPreferences: ApplicationPreferencesStatic;
    const ApplicationPreferenceChange: ApplicationPreferenceChangeStatic;
    const ApplicationWorkspace: ApplicationWorkspaceStatic;
    const StyleWorkbench: StyleWorkbenchStatic;
    const ComponentVariants: ComponentVariantsStatic;
    const WindowSettings: WindowSettingsStatic;
    const SystemFonts: SystemFontsStatic;
    const ProjectPreferencesRequest: ProjectPreferencesRequestStatic;
    const ProjectPreferenceChange: ProjectPreferenceChangeStatic;
    const ProjectPreferences: ProjectPreferencesStatic;
    const PromptRequest: PromptRequestStatic;
    const PromptResponse: PromptResponseStatic;
    const ProjectCreateRequest: ProjectCreateRequestStatic;
    const ProjectCreateResult: ProjectCreateResultStatic;
    const ProjectCloseRequest: ProjectCloseRequestStatic;
    const ProjectCloseResult: ProjectCloseResultStatic;
    const ProjectClosingStatuses: ProjectClosingStatusesStatic;
    const LayoutChanged: LayoutChangedStatic;
    const ActiveProjectChanged: ActiveProjectChangedStatic;
    const ProjectRenamed: ProjectRenamedStatic;
    const HistoryStep: HistoryStepStatic;
    const HistoryRestored: HistoryRestoredStatic;
    const HistoryRequested: HistoryRequestedStatic;
    const HistoryDirection: EnumValues;
    const ProjectCreateChoice: EnumValues;
    const ProjectCreateStatus: EnumValues;
    const ProcessKind: EnumValues;
    const PayloadType: EnumValues;
    const MessageType: EnumValues;
    const Command: EnumValues;
  }
}
