/**
 * Starts the application renderer and connects its React providers to messaging and lifecycle services.
 * @module
 */
import React, { useEffect, useMemo, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { buttonVariantHub, windowSettingsHub } from './component_variant_hub';
import type { WindowSizeReport } from '../shared/types';
import type { WindowSizeVersions, WindowVariant } from '../shared/window_settings';
import { IPCManager } from './ipc_manager';
import { layoutHub } from './layout_hub';
import { styleWorkbenchHub } from './style_workbench_hub';
import { initialStyleWorkbenchColumns } from './style_workbench_state';
import { applicationPreferencesHub } from './application_preferences_hub';
import { projectPreferencesHub } from './project_preferences_hub';
import { logHub } from './log_hub';
import * as log from './log_functions';
import { setNotificationReporter } from './notification_bridge';
import { createMessageHandler } from './message_handler';
import { NotificationProvider, useNotifications } from './notifications';
import { PromptProvider, usePrompts } from './prompts';
import { PromptMessagesContext, type PromptMessages } from './prompt_messages';

if (window.platform === 'darwin') document.documentElement.classList.add('fray-native-vibrancy');
if (window.frayBridge) document.documentElement.classList.add('fray-native-window-background');

/**
 * Prevents Escape from creating focus outlines until keyboard navigation resumes.
 * Escape dismisses or deselects rather than navigating, so its focus restoration should stay visually quiet.
 * This keeps the focus markers in reserve like a navigation mode; see {@link RendererMessaging}.
 * @param event Key pressed in the renderer.
 */
function updateEscapeFocus(event: KeyboardEvent): void {
  if (event.key === 'Escape') document.documentElement.classList.add('fray-escape-focus');
  else if (event.key === 'Tab' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End')
    document.documentElement.classList.remove('fray-escape-focus');
}
document.addEventListener('keydown', updateEscapeFocus, true);

/**
 * Connects renderer IPC, prompt requests, layout and log hubs to the bridge; binds project actions and cleans up on unmount.
 * @param children Descendants that can request prompt messages.
 * @returns The prompt messaging provider around its children.
 */
function RendererMessaging({ children }: { children: React.ReactNode }): React.JSX.Element {
  const showPrompt = usePrompts();
  const notify = useNotifications();
  const requester = useRef<PromptMessages | null>(null);
  const promptMessages = useMemo<PromptMessages>(() => ({
    /**
     * Sends a prompt request through the active message handler.
     * @param options Prompt request options.
     * @returns The handler’s request result; throws if messaging is unavailable.
     */
    requestPrompt(options) {
      if (!requester.current) throw new Error('Prompt messaging is unavailable.');
      return requester.current.requestPrompt(options);
    },
    /**
     * Takes a prompt result from the active message handler.
     * @param requestId Identifier of the prompt request.
     * @returns The handler’s result; throws if messaging is unavailable.
     */
    takePromptResult(requestId) {
      if (!requester.current) throw new Error('Prompt messaging is unavailable.');
      return requester.current.takePromptResult(requestId);
    },
  }), []);
  useEffect(() => {
    const bridge = window.frayBridge;
    if (!bridge) {
      console.error('Engine connection is unavailable: renderer bridge is missing.');
      return;
    }
    let ipc: IPCManager;
    const messages = createMessageHandler((frame) => ipc.send(frame), (status) => {
      console.info(status);
      if (status.startsWith('Invalid project creation result:') || status.startsWith('Invalid project close result:'))
        notify({ type: 'error', title: 'Project request failed', description: status });
      if (status.startsWith('Application preferences:'))
        notify({ type: 'error', title: 'Application preferences', description: status.slice('Application preferences: '.length) });
      if (status.startsWith('Component variants:'))
        notify({ type: 'error', title: 'Component variants', description: status.slice('Component variants: '.length) });
      if (status.startsWith('Project preferences:'))
        notify({ type: 'error', title: 'Project preferences', description: status.slice('Project preferences: '.length) });
    }, showPrompt, bridge.windowId);
    ipc = new IPCManager(bridge, messages.onMessage, messages.onReady, messages.onPeerReady);
    requester.current = messages;
    layoutHub.setSender(messages.sendLayout);
    layoutHub.setApplicationSender(messages.sendApplicationWorkspace);
    layoutHub.setApplicationRequester(messages.requestApplicationWorkspace);
    styleWorkbenchHub.initialize(initialStyleWorkbenchColumns);
    styleWorkbenchHub.setSender(messages.sendStyleWorkbench);
    styleWorkbenchHub.setRequester(messages.requestStyleWorkbench);
    applicationPreferencesHub.setSender(messages.sendApplicationPreference);
    buttonVariantHub.setSender(messages.sendComponentVariants);
    let sentWindowSettings = '';
    const sizeVersions: WindowSizeVersions = { main: 0, loading: 0 };
    const pendingSizes = new Map<WindowVariant, WindowSizeReport>();
    let applyingNativeSize = false;
    /**
     * Publishes each native resize without putting it into the style history.
     * Outbound settings are suppressed because Main already applied this size; the saved snapshot is
     * updated like a corrected note. See {@link onWindowSize} for report validation.
     * @param report Latest native window size.
     */
    const applyNativeSize = (report: WindowSizeReport): void => {
      const current = windowSettingsHub.current()[report.variant];
      applyingNativeSize = true;
      try {
        windowSettingsHub.update(report.variant, { ...current, width: report.width, height: report.height });
      } finally {
        applyingNativeSize = false;
      }
      if (sentWindowSettings) {
        const sent: { windows: Record<WindowVariant, { width?: number; height?: number }>; sizeVersions: WindowSizeVersions } =
          JSON.parse(sentWindowSettings);
        sent.windows[report.variant].width = report.width;
        sent.windows[report.variant].height = report.height;
        sent.sizeVersions[report.variant] = report.revision;
        sentWindowSettings = JSON.stringify(sent);
      }
    };
    /**
     * Accepts newer native measurements without letting delayed reports reverse a later size.
     * Before the registry is ready, the latest report stays in a local holding slot for that window.
     * Main independently sends each measurement to Engine for persistence; see {@link applyNativeSize}.
     * @param report Native observation.
     */
    const onWindowSize = (report: WindowSizeReport): void => {
      if (!report || (report.variant !== 'main' && report.variant !== 'loading') ||
          !Number.isInteger(report.width) || report.width < 1 || report.width > 100000 ||
          !Number.isInteger(report.height) || report.height < 1 || report.height > 100000 ||
          !Number.isSafeInteger(report.revision) || report.revision < 1) {
        log.electronError('Invalid native window size report.');
        return;
      }
      if (report.revision <= sizeVersions[report.variant]) return;
      sizeVersions[report.variant] = report.revision;
      if (!buttonVariantHub.current().ready || buttonVariantHub.current().error) {
        pendingSizes.set(report.variant, report);
        return;
      }
      try {
        applyNativeSize(report);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        log.electronError(`Cannot save native window size: ${detail}`);
        notify({ type: 'error', title: 'Window size', description: detail });
      }
    };
    const removeWindowSize = bridge.onWindowSize(onWindowSize);
    const removeWindowSettings = windowSettingsHub.subscribe(() => {
      if (!buttonVariantHub.current().ready || buttonVariantHub.current().error || applyingNativeSize) return;
      for (const [variant, report] of pendingSizes) {
        pendingSizes.delete(variant);
        try {
          applyNativeSize(report);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          log.electronError(`Cannot save native window size: ${detail}`);
          notify({ type: 'error', title: 'Window size', description: detail });
        }
      }
      const settings = windowSettingsHub.current();
      const serialized = JSON.stringify({ windows: settings, sizeVersions });
      if (serialized === sentWindowSettings) return;
      try {
        messages.sendWindowSettings(settings, sizeVersions);
        sentWindowSettings = serialized;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        log.electronError(`Cannot send window settings: ${detail}`);
        notify({ type: 'error', title: 'Window settings', description: detail });
      }
    });
    projectPreferencesHub.setSender(messages.sendProjectPreference);
    const removePreferenceActive = layoutHub.subscribe((active) => projectPreferencesHub.setActive(active?.id ?? null));
    layoutHub.setStepSender(messages.sendHistoryStep);
    logHub.setSender(messages.sendLogPage);
    log.setSink(messages.sendLog);
    setNotificationReporter(messages.sendNotification);
    const removeProjectActions = messages.bindProjectActions(bridge, window.platform, notify);
    const removeShutdown = bridge.onShutdown(() => messages.cancelPending('Application is shutting down.'));
    return () => {
      removeProjectActions();
      removeShutdown();
      requester.current = null;
      layoutHub.setSender(null);
      layoutHub.setApplicationSender(null);
      layoutHub.setApplicationRequester(null);
      styleWorkbenchHub.setSender(null);
      styleWorkbenchHub.setRequester(null);
      applicationPreferencesHub.setSender(null);
      removeWindowSize();
      removeWindowSettings();
      buttonVariantHub.setSender(null);
      removePreferenceActive();
      projectPreferencesHub.setSender(null);
      layoutHub.setStepSender(null);
      logHub.setSender(null);
      log.setSink(undefined);
      setNotificationReporter(undefined);
      messages.cancelPending('Renderer messaging stopped.');
      ipc.close().catch((error) => console.error(`Failed to stop renderer IPC: ${(error as Error).message}`));
    };
  }, [notify, showPrompt]);
  return <PromptMessagesContext.Provider value={promptMessages}>{children}</PromptMessagesContext.Provider>;
}

buttonVariantHub.initialize();
const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
  <NotificationProvider>
    <PromptProvider>
      <RendererMessaging>
        <App />
      </RendererMessaging>
    </PromptProvider>
  </NotificationProvider>,
);
