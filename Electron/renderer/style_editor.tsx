/**
 * Renders the Style Editor's native component variant workbenches.
 * @module
 */
import React, { useState, useSyncExternalStore } from 'react';
import { ComponentDraftContext, nativeComponentCatalog, type Draft } from './native_component_editor';
import { StyleComparisonWorkbench, parseComparisonDrafts, serializeComparisonDrafts } from './style_comparison_workbench';
import { NativeButton } from './native_button';
import { usePrompts } from './prompts';
import { styleWorkbenchHub } from './style_workbench_hub';
import { buttonVariantHub, type ComponentKind } from './component_variant_hub';
import type { ButtonVariantState } from './component_variants';

/**
 * Keeps one comparison workbench mounted as the panel changes size.
 * Shared drafts remain attached to their columns rather than being replaced on resize,
 * like keeping the same notebooks on a smaller desk. See {@link StyleComparisonWorkbench}.
 * @returns The Style Editor.
 */
export function StyleEditorFront(): React.JSX.Element {
  const [rawDrafts, setRawDrafts] = useState<Partial<Record<ComponentKind, ReadonlyMap<string, Draft>>>>({});
  const [resetSignals, setResetSignals] = useState<Partial<Record<ComponentKind, { id: string; state?: ButtonVariantState; revision: number }>>>({});
  const workbench = useSyncExternalStore(styleWorkbenchHub.subscribeState, styleWorkbenchHub.currentIfInitialized);
  const showPrompt = usePrompts();
  const [recoveryError, setRecoveryError] = useState('');
  /**
   * Resets a built-in variant or state and discards only its matching unfinished notes.
   * All columns must agree about reset scope so a hidden draft cannot restore old edits.
   * This clears the shared card and its notes; see {@link StyleComparisonWorkbench}.
   * @param kind Component catalog containing the variant.
   * @param id Built-in variant identifier.
   * @param state Optional interaction state to reset without disturbing other states.
   */
  function resetVariant(kind: ComponentKind, id: string, state?: ButtonVariantState): void {
    const workbench = styleWorkbenchHub.currentIfInitialized();
    const drafts = workbench ? parseComparisonDrafts(workbench.drafts) : new Map<string, string>();
    const retained = new Map([...drafts].filter(([key]) => {
      const parts: unknown = JSON.parse(key);
      return !Array.isArray(parts) || parts[1] !== kind || parts[2] !== id || (state !== undefined && parts[3] !== state);
    }));
    if (retained.size !== drafts.size && (!workbench?.epoch || workbench.error || workbench.recovery))
      throw new Error('Synchronize the comparison workbench before resetting its unfinished drafts.');
    nativeComponentCatalog[kind].hub.resetBuiltIn(id, state);
    if (workbench && retained.size !== drafts.size)
      styleWorkbenchHub.update(workbench.columns, serializeComparisonDrafts(retained, workbench.drafts));
    setRawDrafts((previous) => {
      const next = new Map(previous[kind] ?? []);
      for (const key of next.keys()) if (state === undefined ? key.startsWith(`${id}:`) : key === `${id}:${state}`) next.delete(key);
      return { ...previous, [kind]: next };
    });
    setResetSignals((previous) => ({ ...previous, [kind]: { id, state, revision: (previous[kind]?.revision ?? 0) + 1 } }));
  }

  /**
   * Confirms retrying local workbench documents against the selected database.
   * The saved columns and scratchpad may differ, so replacing them must be explicit.
   * This checks before filing retained notes over the saved copy; see {@link styleWorkbenchHub.retry}.
   */
  function retryWorkbench(): void {
    showPrompt({
      title: 'Retry saving the style workbench?',
      description: 'This will replace the selected application database’s saved comparison columns and drafts with the retained local workbench.' +
        (styleWorkbenchHub.current().styles ? ' It will also replace the shared component styles with the retained local registry.' : ''),
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Retry', value: 'retry' }],
      onResponse: (response) => {
        if (response !== 'retry') return;
        try {
          const styles = buttonVariantHub.historyState();
          styleWorkbenchHub.retry({ contents: styles.contents, edit: styles.edit });
          setRecoveryError('');
        } catch (problem) {
          setRecoveryError(problem instanceof Error ? problem.message : String(problem));
        }
      },
    });
  }
  return (
    <div className="style-editor-host">
      {workbench?.error && <div className="style-editor-workbench-error">
        <p className="style-editor-error" role="alert">{workbench.error}</p>
        {recoveryError && <p className="style-editor-error" role="alert">{recoveryError}</p>}
        <NativeButton type="button" variant="fray-button-small" disabled={!!workbench.recovery}
          onClick={retryWorkbench}>{workbench.recovery ? 'Requesting saved workbench…' : 'Retry saving workbench'}</NativeButton>
      </div>}
      <ComponentDraftContext.Provider value={{ drafts: rawDrafts, setDrafts: setRawDrafts, resets: resetSignals, resetVariant }}>
      <div className="style-editor-page">
        <StyleComparisonWorkbench />
      </div>
      </ComponentDraftContext.Provider>
    </div>
  );
}
