import React from 'react';
import { createRoot } from 'react-dom/client';
import Workspace from '../renderer/workspace';
import { NotificationProvider, useNotifications, type NotificationOptions } from '../renderer/notifications';
import { consoleHub } from '../renderer/console_hub';
import { LOG_SOURCE_TYPE_PROJECT } from '../renderer/log_hub';
import { consoleScroll } from '../renderer/console_scroll';
import { workspaceHub } from '../renderer/workspace_hub';

/** Checks fullscreen resize behavior and notification-driven Console reveals in both workspace modes. */
export async function testWorkspaceResize(): Promise<void> {
  const NativeResizeObserver = window.ResizeObserver;
  let trigger: (() => void) | undefined;
  class ProbeResizeObserver extends NativeResizeObserver {
    /** Captures the callback while preserving native observation. @param callback Resize notification callback. */
    constructor(private readonly callback: ResizeObserverCallback) {
      super(callback);
    }

    /** Records the workspace callback and observes normally. @param target Observed element. @param options Observer options. */
    observe(target: Element, options?: ResizeObserverOptions): void {
      if (target.classList.contains('workspace-viewport')) trigger = () => this.callback([], this);
      super.observe(target, options);
    }
  }
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none' });
  document.body.appendChild(host);
  const root = createRoot(host);
  const project = 'workspace-reveal-probe';
  let notify: ((options: NotificationOptions) => void) | undefined;
  /** Captures the notification API for exercising the real notification action. @returns No visual content. */
  function Capture(): null {
    notify = useNotifications();
    return null;
  }
  /** Waits for an observable fixture condition. @param condition Condition to check. @param message Failure message. */
  const waitFor = async (condition: () => boolean, message: string): Promise<void> => {
    for (let attempt = 0; attempt < 200 && !condition(); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    if (!condition()) throw new Error(message);
  };
  /** Shows a notification and activates its Console link. @param title Notification and Console entry title. */
  const showInConsole = async (title: string): Promise<void> => {
    consoleHub.seed({ uid: `workspace-reveal-${title}`, timestampUs: Date.now() * 1000, sender: 1, destination: 1,
      project, title, detail: '', status: 'received', revision: 0n, notification: 'info' });
    if (!notify) throw new Error('Notification API did not initialize.');
    notify({ type: 'info', title, timeoutMs: null });
    await waitFor(() => [...host.querySelectorAll<HTMLElement>('[data-notification-id]')]
      .some((card) => card.querySelector('.notification-title')?.textContent === title), 'Notification did not appear.');
    const card = [...host.querySelectorAll<HTMLElement>('[data-notification-id]')]
      .find((element) => element.querySelector('.notification-title')?.textContent === title);
    const link = card?.querySelector<HTMLButtonElement>('.notification-show-console');
    if (!link) throw new Error('Notification Console link was not found.');
    link.click();
    await waitFor(() => !!host.querySelector(`[data-entry-uid="workspace-reveal-${title}"]`),
      'Notification entry did not appear in the Console.');
    await waitFor(() => !consoleScroll.snapshot(), 'Console did not handle the notification scroll request.');
  };
  window.ResizeObserver = ProbeResizeObserver;
  try {
    root.render(<NotificationProvider><Capture /><Workspace /></NotificationProvider>);
    for (let attempt = 0; attempt < 100 && (!trigger || !host.querySelector('[aria-label="Enter fullscreen"]')); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    const button = host.querySelector<HTMLButtonElement>('[data-panel-id="Panel 1"] [aria-label="Enter fullscreen"]');
    if (!trigger || !button) throw new Error('Workspace resize fixture did not initialize.');
    button.click();
    trigger();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    for (const id of ['Panel 2', 'Panel 3']) {
      const panel = host.querySelector<HTMLElement>(`[data-panel-id="${id}"]`);
      if (!panel || getComputedStyle(panel).visibility !== 'hidden')
        throw new Error('Repeated viewport observation interrupted fullscreen.');
    }
    await showInConsole('Fullscreen Console');
    if (!host.querySelector('[data-panel-id="Panel 1"] [aria-label="Exit fullscreen"]'))
      throw new Error('Showing a notification exited fullscreen Console.');
    host.querySelector<HTMLButtonElement>('[data-panel-id="Panel 1"] [aria-label="Exit fullscreen"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    host.querySelector<HTMLButtonElement>('[data-panel-id="Panel 2"] [aria-label="Enter fullscreen"]')?.click();
    await waitFor(() => !!host.querySelector('[data-panel-id="Panel 2"] [aria-label="Exit fullscreen"]'),
      'Fixed panel did not enter fullscreen.');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await showInConsole('Fixed fullscreen panel');
    const consolePanel = host.querySelector<HTMLElement>('[data-panel-id="Panel 1"]');
    if (!consolePanel || getComputedStyle(consolePanel).visibility !== 'visible' ||
        host.querySelector('[aria-label="Exit fullscreen"]'))
      throw new Error('Showing a notification did not reveal the Console from fixed fullscreen.');

    workspaceHub.requestMode('canvas');
    await waitFor(() => !!host.querySelector('.workspace-viewport-canvas'), 'Canvas mode did not open.');
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const world = host.querySelector<HTMLElement>('.workspace-canvas');
    if (!world) throw new Error('Canvas world was not found.');
    const cameraBefore = getComputedStyle(world).transform;
    host.querySelector<HTMLButtonElement>('[data-panel-id="Panel 2"] [aria-label="Enter fullscreen"]')?.click();
    await waitFor(() => !!host.querySelector('[data-panel-id="Panel 2"] [aria-label="Exit fullscreen"]'),
      'Canvas panel did not enter fullscreen.');
    await showInConsole('Canvas fullscreen panel');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (getComputedStyle(consolePanel).visibility !== 'visible' || host.querySelector('[aria-label="Exit fullscreen"]'))
      throw new Error('Showing a notification did not reveal the Console from canvas fullscreen.');
    if (getComputedStyle(world).transform !== cameraBefore)
      throw new Error('Canvas camera did not stay restored after interrupting fullscreen.');
  } finally {
    root.unmount();
    host.remove();
    const source = { type: LOG_SOURCE_TYPE_PROJECT, id: project };
    consoleHub.removeSource(source);
    consoleHub.resolveSource(source, source);
    window.ResizeObserver = NativeResizeObserver;
  }
}
