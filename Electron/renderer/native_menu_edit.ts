/**
 * Groups live menu choices into one save when the menu closes.
 * Controls keep their existing callbacks; persistence owners retain their own guarded commits.
 * This is a temporary edit ticket, not an IPC acknowledgement; see {@link NativeDropdown}.
 * @module
 */
import React from 'react';

let previewToken: symbol | undefined;
const commits = new Map<symbol, Map<object, () => void>>();

/** Reads the current synchronous preview ticket. @returns Ticket, or undefined outside a menu callback. */
export function nativeMenuPreviewToken(): symbol | undefined {
  return previewToken;
}

/**
 * Registers a persistence owner's final save without replacing another owner's work.
 * Repeated previews reuse the ticket like updates to one draft; see {@link useNativeMenuEdit}.
 * @param token Menu edit ticket.
 * @param owner Stable persistence-owner identity.
 * @param commit Guarded save to run on close.
 */
export function registerNativeMenuCommit(token: symbol, owner: object, commit: () => void): void {
  const pending = commits.get(token) ?? new Map<object, () => void>();
  pending.set(owner, commit);
  commits.set(token, pending);
}

/**
 * Gives a menu's existing callbacks a preview scope and commits on close or removal.
 * The scope is synchronous so unrelated actions cannot inherit the ticket.
 * Persistence stays with its owner, like filing a draft on leaving its editor.
 * See {@link registerNativeMenuCommit} for the save boundary.
 * @param visible Whether the menu is interactive.
 * @returns Runner for a live choice or typed edit.
 */
export function useNativeMenuEdit(visible: boolean): (update: () => void) => void {
  const ticket = React.useRef<symbol | undefined>(undefined);
  /** Commits the captured owners once, clearing the ticket before callbacks can unmount the control. */
  const finish = React.useCallback((): void => {
    const token = ticket.current;
    ticket.current = undefined;
    if (!token) return;
    const pending = commits.get(token);
    commits.delete(token);
    for (const commit of pending?.values() ?? []) commit();
  }, []);
  React.useLayoutEffect(() => { if (!visible) finish(); }, [visible, finish]);
  React.useLayoutEffect(() => finish, [finish]);
  return (update) => {
    const previous = previewToken;
    previewToken = ticket.current ??= Symbol('native-menu-edit');
    try { update(); }
    finally { previewToken = previous; }
  };
}
