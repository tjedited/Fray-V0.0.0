/**
 * Exposes prompt request and result operations through React context.
 * @module
 */
import { createContext, useContext } from 'react';
import type { PromptOptions } from './prompts';
import type { PromptResult } from '../shared/types';

/** Prompt request/result functions exposed to React components through context. */
export interface PromptMessages {
  /** Requests a prompt through the renderer messaging layer. @param options Prompt title, description, buttons, and dismissal policy. @returns Request id used to retrieve the eventual result. */
  requestPrompt: (options: Omit<PromptOptions, 'onResponse'>) => string;
  /** Consumes a completed prompt result, if one has arrived. @param requestId Prompt request id. @returns Result once available, otherwise undefined; retrieval is non-blocking. */
  takePromptResult: (requestId: string) => PromptResult | undefined;
}

/** React context providing prompt messaging to the active renderer subtree. */
export const PromptMessagesContext = createContext<PromptMessages | null>(null);

/** Reads prompt messaging from React context. @returns Current prompt API. @throws If rendered outside its provider. */
export function usePromptMessages(): PromptMessages {
  const messages = useContext(PromptMessagesContext);
  if (!messages) throw new Error('Prompt messaging is unavailable.');
  return messages;
}
