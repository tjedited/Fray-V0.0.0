/**
 * Provides and renders queued user prompts and returns their selected or dismissed responses.
 * @module
 */
import React, { createContext, useCallback, useContext, useId, useRef, useState } from 'react';
import { NativeContainer } from './native_container';
import { NativeIconButton as IconButton } from './native_icon_button';
import { NativeButton as Button } from './native_button';
import CloseIcon from '@mui/icons-material/Close';

/** Content, choices and response callback for a prompt. */
export interface PromptOptions {
  /** Nonempty prompt title. */
  title: string;
  /** Optional explanatory text. */
  description?: string;
  /** Labeled choices and their response values; at least one is required. */
  buttons: { label: string; value: string }[];
  /** Whether the close button is available; defaults to true. */
  dismissible?: boolean;
  /** Receives the chosen value, or null when dismissed. */
  onResponse: (value: string | null) => void;
}

/** Queued prompt and its one-shot response state. */
interface PromptRequest {
  /** Provider-assigned prompt identifier. */
  id: number;
  /** Prompt content and response callback. */
  options: PromptOptions;
  /** Guards against delivering a response more than once. */
  responded: boolean;
}

const PromptContext = createContext<((options: PromptOptions) => void) | null>(null);

/**
 * Renders a draggable prompt and its response buttons; owns its screen position.
 * @param prompt Queued prompt to display.
 * @param onResponse Receives the prompt and selected value, or null on dismissal.
 * @returns The prompt dialog.
 */
function PromptCard({ prompt, onResponse }: {
  /** Queued prompt to display. */
  prompt: PromptRequest;
  /** Receives the prompt and selected value, or null on dismissal. */
  onResponse: (prompt: PromptRequest, value: string | null) => void;
}): React.JSX.Element {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startY: number; left: number; top: number } | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  /**
   * Ends the prompt drag for the matching pointer.
   * @param event Pointer-up, cancellation or lost-capture event.
   */
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };

  return (
    <NativeContainer
      className="prompt"
      variant="fray-container-prompt"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={prompt.options.description ? descriptionId : undefined}
      style={position ? { left: position.x, top: position.y, transform: 'none' } : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: bounds.left, top: bounds.top };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        setPosition({
          x: Math.max(0, Math.min(window.innerWidth - bounds.width, active.left + event.clientX - active.startX)),
          y: Math.max(0, Math.min(window.innerHeight - bounds.height, active.top + event.clientY - active.startY)),
        });
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div className="prompt-heading">
        <div className="prompt-title" id={titleId}>{prompt.options.title}</div>
        {prompt.options.dismissible !== false && (
          <IconButton
            variant="fray-icon-button-prompt"
            className="prompt-close"
            aria-label={`Dismiss ${prompt.options.title}`}
            onClick={() => onResponse(prompt, null)}
          >
            <CloseIcon />
          </IconButton>
        )}
      </div>
      {prompt.options.description && (
        <div className="prompt-description" id={descriptionId}>{prompt.options.description}</div>
      )}
      <div className="prompt-buttons">
        {prompt.options.buttons.map((button, index) => (
          <Button key={index} onClick={() => onResponse(prompt, button.value)}>
            {button.label}
          </Button>
        ))}
      </div>
    </NativeContainer>
  );
}

/**
 * Owns the prompt queue and displays one prompt at a time, delivering each response once.
 * @param children Descendants that can request prompts.
 * @returns The provider and current prompt, if any.
 */
export function PromptProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const nextId = useRef(0);
  const [queue, setQueue] = useState<PromptRequest[]>([]);

  /**
   * Validates and appends a prompt to the queue.
   * @param options Prompt content, buttons and response callback.
   */
  const showPrompt = useCallback((options: PromptOptions): void => {
    if (!options.title.trim()) throw new Error('Prompt title must not be empty.');
    if (options.buttons.length === 0 || options.buttons.some((button) => !button.label.trim()))
      throw new Error('A prompt must have at least one labeled button.');
    const prompt = { id: ++nextId.current, options, responded: false };
    setQueue((current) => [...current, prompt]);
  }, []);

  /**
   * Removes a prompt and delivers its response once.
   * @param prompt Prompt being answered.
   * @param value Selected button value, or null on dismissal.
   */
  const onResponse = useCallback((prompt: PromptRequest, value: string | null): void => {
    if (prompt.responded) return;
    prompt.responded = true;
    setQueue((current) => current.filter((entry) => entry.id !== prompt.id));
    prompt.options.onResponse(value);
  }, []);

  return (
    <PromptContext.Provider value={showPrompt}>
      {children}
      {queue[0] && <PromptCard key={queue[0].id} prompt={queue[0]} onResponse={onResponse} />}
    </PromptContext.Provider>
  );
}

/**
 * Gets the prompt request function from the provider.
 * @returns A function that validates and queues prompts; throws outside the provider.
 */
export function usePrompts(): (options: PromptOptions) => void {
  const showPrompt = useContext(PromptContext);
  if (!showPrompt) throw new Error('usePrompts must be used inside PromptProvider.');
  return showPrompt;
}
