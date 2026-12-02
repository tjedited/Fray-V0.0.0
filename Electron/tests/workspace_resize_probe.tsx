import React from 'react';
import { createRoot } from 'react-dom/client';
import Workspace from '../renderer/workspace';
import { NotificationProvider } from '../renderer/notifications';

/** Checks that a redundant viewport observation cannot interrupt the fullscreen transition. */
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
  window.ResizeObserver = ProbeResizeObserver;
  try {
    root.render(<NotificationProvider><Workspace /></NotificationProvider>);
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
  } finally {
    root.unmount();
    host.remove();
    window.ResizeObserver = NativeResizeObserver;
  }
}
