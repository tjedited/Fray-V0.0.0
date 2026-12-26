/**
 * Renders the Console divider identifying a log session and its start time.
 * @module
 */
import React from 'react';
import { NativeText } from './native_text';
import { LOG_SOURCE_TYPE_APPLICATION } from './log_hub';

/** What a session divider names and when the session began. */
export interface ConsoleSessionDividerProps {
  /** Entry uid, exposed so the Console can animate this divider. */
  uid: string;
  /** "Fray" for the application session, or the project's name. */
  name: string;
  /** Source type that owns the session. */
  sourceType: number;
  /** Session start in milliseconds since the epoch. */
  startedMs: number;
}

/**
 * Formats a time as YYYY.MM.DD HH:MM:SS in local time.
 * @param ms Milliseconds since the epoch.
 * @returns The formatted time.
 */
function sessionTime(ms: number): string {
  const date = new Date(ms);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}.${two(date.getMonth() + 1)}.${two(date.getDate())} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/**
 * Renders a thin line with the start of a log session in its center.
 * @param props Session name, source type, and start time.
 * @returns A divider that separates one session's entries from the previous session's.
 */
export function ConsoleSessionDivider({ uid, name, sourceType, startedMs }: ConsoleSessionDividerProps): React.JSX.Element {
  return (
    <div className="console-session-divider" role="separator" data-entry-uid={uid}>
      <NativeText>{sourceType === LOG_SOURCE_TYPE_APPLICATION ? name : `"${name}"`} Session {sessionTime(startedMs)}</NativeText>
    </div>
  );
}
