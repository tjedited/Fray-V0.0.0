/**
 * Connects notification reporting and Console reveal actions without coupling notification cards to the workspace.
 * @module
 */
/** Connects notification cards to the Engine and the workspace without either importing the other. */

/** What the Engine is told about a notification. */
export interface NotificationReport {
  /** Severity name: info, success, warning or error. */
  type: 'info' | 'success' | 'warning' | 'error';
  /** Notification title. */
  title: string;
  /** Optional detail text. */
  description?: string;
}

/** Sends a notification report to the Engine without waiting. */
type Reporter = (report: NotificationReport) => void;
/** Opens or reveals the Console panel. */
type Revealer = () => void;

let reporter: Reporter | undefined;
let revealer: Revealer | undefined;

/** Sets where notifications are reported. @param next Reporter, or undefined to stop reporting. @sideEffects Replaces module state. */
export function setNotificationReporter(next: Reporter | undefined): void {
  reporter = next;
}

/** Sets how the Console panel is revealed. @param next Revealer, or undefined when no workspace is mounted. @sideEffects Replaces module state. */
export function setConsoleRevealer(next: Revealer | undefined): void {
  revealer = next;
}

/** Reports a notification that was just shown. @param report Content to log and show in the Console. @sideEffects Sends asynchronously through the reporter, if any; a failed send is dropped because the card is already shown and the renderer may be closing. */
export function reportNotification(report: NotificationReport): void {
  try {
    reporter?.(report);
  } catch (error) {
    console.warn(`Could not report notification: ${(error as Error).message}`);
  }
}

/** Opens or reveals the Console panel. @returns Whether a workspace was there to do it. @sideEffects May add the Console panel. */
export function revealConsole(): boolean {
  if (!revealer) return false;
  revealer();
  return true;
}
