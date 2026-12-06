/**
 * Starts the application renderer and connects its React providers to messaging and lifecycle services.
 * @module
 */
import React, { useEffect, useMemo, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeProvider } from '@mui/material/styles';
import App from './App';
import { frayTheme } from './fray_theme';
import { styleHub } from './style_hub';
import { buttonVariantHub } from './button_variant_hub';
import { IPCManager } from './ipc_manager';
import { layoutHub } from './layout_hub';
import { applicationPreferencesHub } from './application_preferences_hub';
import { projectPreferencesHub } from './project_preferences_hub';
import { logHub } from './log_hub';
import * as log from './log_manager';
import { setNotificationReporter } from './notification_bridge';
import { createMessageHandler } from './message_handler';
import { NotificationProvider, useNotifications } from './notifications';
import { PromptProvider, usePrompts } from './prompts';
import { PromptMessagesContext, type PromptMessages } from './prompt_messages';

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
      if (status.startsWith('Application stylesheet:'))
        notify({ type: 'error', title: 'Application stylesheet', description: status.slice('Application stylesheet: '.length) });
      if (status.startsWith('Button variants:'))
        notify({ type: 'error', title: 'Button variants', description: status.slice('Button variants: '.length) });
      if (status.startsWith('Project preferences:'))
        notify({ type: 'error', title: 'Project preferences', description: status.slice('Project preferences: '.length) });
    }, showPrompt, bridge.windowId);
    ipc = new IPCManager(bridge, messages.onMessage, messages.onReady, messages.onPeerReady);
    requester.current = messages;
    layoutHub.setSender(messages.sendLayout);
    applicationPreferencesHub.setSender(messages.sendApplicationPreference);
    styleHub.setSender(messages.sendApplicationStyle);
    buttonVariantHub.setSender(messages.sendButtonVariants);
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
      applicationPreferencesHub.setSender(null);
      styleHub.setSender(null);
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

styleHub.initialize();
buttonVariantHub.initialize();
const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
  <ThemeProvider theme={frayTheme}>
    <NotificationProvider>
      <PromptProvider>
        <RendererMessaging>
          <App />
        </RendererMessaging>
      </PromptProvider>
    </NotificationProvider>
  </ThemeProvider>,
);
