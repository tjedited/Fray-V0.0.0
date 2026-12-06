/**
 * Manages application-wide native button variants in the Style Editor.
 * @module
 */
import React, { useState, useSyncExternalStore } from 'react';
import { FrayButton } from './basic_components';
import { NativeButtonProperties } from './native_button_properties';
import { buttonVariantHub } from './button_variant_hub';
import { buttonVariantPreviewCss, buttonVariantStates, type ButtonVariant, type ButtonVariantState } from './button_variants';
import { usePrompts } from './prompts';

const stateLabels: Record<ButtonVariantState, string> = {
  default: 'Default', hover: 'Hover', pressed: 'Pressed', focused: 'Focused',
  keyboardFocus: 'Keyboard focus', disabled: 'Disabled', enabled: 'Enabled',
};
const editorStates: readonly ButtonVariantState[] = [
  'default', 'hover', 'pressed', 'focused', 'keyboardFocus', 'disabled', 'enabled',
];

/** Unfinished state CSS and its validation error, retained while another state is selected. */
interface Draft {
  /** Unapplied declaration text. */
  value: string;
  /** Why the draft cannot be applied. */
  error: string;
}

/**
 * Renders variant selection, previews, management and state declaration editing.
 * Users need a way to make independent variants without changing the existing MUI button editor.
 * This view edits the Engine-backed registry like a set of named style cards.
 * See {@link buttonVariantHub} for validation and independent persistence.
 * @returns Native button variant editor.
 */
export function NativeButtonEditor(): React.JSX.Element {
  const snapshot = useSyncExternalStore(buttonVariantHub.subscribe, buttonVariantHub.current);
  const showPrompt = usePrompts();
  const [visible, setVisible] = useState<ReadonlySet<string>>(
    () => new Set(['fray-button-small', 'fray-button-medium', 'fray-button-large']));
  const [sourceId, setSourceId] = useState('fray-button-medium');
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState('');
  const [state, setState] = useState<ButtonVariantState>('default');
  const [previewId, setPreviewId] = useState('fray-button-medium');
  const [showPreview, setShowPreview] = useState(true);
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const source = snapshot.variants.find((variant) => variant.id === sourceId);
  const selected = snapshot.variants.filter((variant) => visible.has(variant.id));
  const previewVariant = selected.find((variant) => variant.id === previewId) ?? selected[0];

  /**
   * Creates and selects an independent copy of the chosen variant.
   * The original remains unchanged and validation failures stay visible beside the form.
   * A copy is a new style card; see {@link buttonVariantHub.copy}.
   * @param event Copy form submission.
   */
  function createVariant(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      const id = buttonVariantHub.copy(sourceId, newName);
      setVisible((previous) => new Set([...previous, id]));
      setSourceId(id);
      setNewName('');
      setRename('');
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Renames the selected custom variant without replacing its current styles.
   * Reading the latest registry prevents a stale form from overwriting newer style edits.
   * The stable ID stays the same, like changing a card's label.
   * See {@link buttonVariantHub.update} for validation and persistence.
   * @param event Rename form submission.
   */
  function renameVariant(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      const current = buttonVariantHub.current().variants.find((variant) => variant.id === sourceId);
      if (!current) throw new Error('The selected variant is no longer available.');
      buttonVariantHub.update(current.id, rename, current.styles);
      setRename('');
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  /**
   * Requests confirmation before removing a custom variant and retaining its existing references.
   * Buttons that still reference it use the registered fallback and report the missing variant.
   * The prompt is a final check before retiring a card; see {@link buttonVariantHub.remove}.
   * @param variant Variant to remove.
   */
  function confirmDelete(variant: ButtonVariant): void {
    showPrompt({
      title: 'Delete button variant?',
      description: `Delete "${variant.name}"? Buttons using it will fall back to Fray Button Medium and report the missing variant.`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'delete' }],
      onResponse: (response) => {
        if (response !== 'delete') return;
        try {
          buttonVariantHub.remove(variant.id);
          setVisible((previous) => {
            const next = new Set(previous);
            next.delete(variant.id);
            return next;
          });
          setDrafts((previous) => {
            const next = new Map(previous);
            for (const key of next.keys()) if (key.startsWith(`${variant.id}:`)) next.delete(key);
            return next;
          });
          setSourceId((previous) => previous === variant.id ? 'fray-button-medium' : previous);
          setRename('');
          setError('');
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : String(problem));
        }
      },
    });
  }

  /**
   * Applies valid CSS declarations and keeps invalid or incomplete text as a local draft.
   * The registry remains on its last valid version while a user edits a state.
   * Each variant-state pair gets its own scratch card; see {@link buttonVariantHub.update}.
   * @param variantId Edited variant identifier.
   * @param selectedState Edited interaction state.
   * @param value Draft CSS declarations.
   */
  function editState(variantId: string, selectedState: ButtonVariantState, value: string): void {
    const key = `${variantId}:${selectedState}`;
    try {
      const current = buttonVariantHub.current().variants.find((variant) => variant.id === variantId);
      if (!current) throw new Error('The selected variant is no longer available.');
      buttonVariantHub.update(variantId, current.name, { ...current.styles, [selectedState]: value });
      setDrafts((previous) => {
        const next = new Map(previous);
        next.delete(key);
        return next;
      });
    } catch (problem) {
      setDrafts((previous) => new Map(previous).set(key, {
        value, error: problem instanceof Error ? problem.message : String(problem),
      }));
    }
  }

  return (
    <div className="style-editor style-editor-native">
      <div className="style-editor-native-content">
      <div className="style-editor-native-toolbar">
      <details className="style-editor-native-management">
        <summary>Manage variants</summary>
        <fieldset className="style-editor-variant-picker">
        <legend>Visible variants</legend>
        {snapshot.variants.map((variant) => (
          <label key={variant.id}>
            <input type="checkbox" checked={visible.has(variant.id)} onChange={(event) => {
              const checked = event.target.checked;
              setVisible((previous) => {
                const next = new Set(previous);
                if (checked) next.add(variant.id); else next.delete(variant.id);
                return next;
              });
            }} />
            {variant.name}
          </label>
        ))}
        </fieldset>
        <div className="style-editor-variant-management">
        <label>Variant
          <select aria-label="Variant to manage" value={source ? sourceId : ''} disabled={!snapshot.ready}
            onChange={(event) => { setSourceId(event.target.value); setRename(''); setError(''); }}>
            {!source && <option value="">Select a variant</option>}
            {snapshot.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
          </select>
        </label>
        <form onSubmit={createVariant}>
          <label>New variant name
            <input aria-label="New variant name" value={newName} disabled={!snapshot.ready || !source}
              onChange={(event) => setNewName(event.target.value)} />
          </label>
          <FrayButton type="submit" variant="outlined" size="small" disabled={!snapshot.ready || !source || !newName.trim()}>
            Create copy
          </FrayButton>
        </form>
        {source?.id.startsWith('custom-') && (
          <form onSubmit={renameVariant}>
            <label>Rename variant
              <input aria-label="Rename variant" value={rename} placeholder={source.name} disabled={!snapshot.ready}
                onChange={(event) => setRename(event.target.value)} />
            </label>
            <FrayButton type="submit" variant="outlined" size="small" disabled={!snapshot.ready || !rename.trim()}>Rename</FrayButton>
            <FrayButton type="button" variant="outlined" size="small" disabled={!snapshot.ready}
              onClick={() => confirmDelete(source)}>Delete</FrayButton>
          </form>
        )}
        {error && <p className="style-editor-error" role="alert">{error}</p>}
        </div>
      </details>
      <label className="style-editor-native-state">State
        <select aria-label="Button variant state" value={state}
          onChange={(event) => {
            const next = buttonVariantStates.find((value) => value === event.target.value);
            if (!next) throw new Error('Unknown button variant state.');
            setState(next);
          }}>
          {editorStates.map((value) => <option key={value} value={value}>{stateLabels[value]}</option>)}
        </select>
      </label>
      </div>
      {!snapshot.ready && <p role="status">Loading button variants...</p>}
      {snapshot.error && <p className="style-editor-error" role="alert">{snapshot.error}</p>}
      {drafts.size > 0 && <p className="style-editor-error" role="alert">An invalid state CSS draft needs attention. Open State CSS to edit it.</p>}
      {!selected.length && <p role="status">Choose variants in Manage variants to preview and edit.</p>}
      <div className="style-editor-native-preview" aria-label="Variant previews" data-preview-shown={showPreview}>
        <style>{buttonVariantPreviewCss(selected)}</style>
        <button type="button" className="style-editor-native-preview-toggle"
          aria-expanded={showPreview} onClick={() => setShowPreview((previous) => !previous)}>
          {showPreview ? 'Hide preview' : 'Show preview'}
        </button>
        <div className="style-editor-native-preview-items">
          {selected.map((variant) => (
            <div className="style-editor-native-preview-item" key={variant.id}
              data-active={variant.id === previewVariant?.id} role="img"
              aria-label={`${variant.name}, ${stateLabels[state]} preview`}>
              <span>{variant.name}</span>
              <button type="button" className="fray-native-button-preview" data-fray-variant={variant.id}
                data-preview-hover={state === 'hover' ? '' : undefined}
                data-preview-pressed={state === 'pressed' ? '' : undefined}
                data-preview-focused={state === 'focused' || state === 'keyboardFocus' ? '' : undefined}
                data-preview-keyboard-focus={state === 'keyboardFocus' ? '' : undefined}
                disabled={state === 'disabled'} aria-hidden="true" tabIndex={-1}>Button</button>
            </div>
          ))}
        </div>
      </div>
      <NativeButtonProperties variants={selected} state={state} ready={snapshot.ready}
        hasDraft={(variantId, selectedState) => drafts.has(`${variantId}:${selectedState}`)}
        previewId={previewVariant?.id ?? ''} onPreviewVariant={setPreviewId} />
      <details className="style-editor-native-css">
      <summary>State CSS</summary>
      <p className="style-editor-native-hint">
        Previews show the selected state. The panel&apos;s CSS side edits existing MUI styles.
      </p>
      <div className="style-editor-native-variants">
        {selected.map((variant) => {
          const draft = drafts.get(`${variant.id}:${state}`);
          const builtin = !variant.id.startsWith('custom-');
          return (
            <section key={variant.id} className="style-editor-native-variant" aria-label={variant.name}
              onMouseEnter={() => setPreviewId(variant.id)} onFocusCapture={() => setPreviewId(variant.id)}>
              <h4>{variant.name}</h4>
              <details>
                <summary>{stateLabels[state]} CSS {builtin && '(built-in, read-only)'}</summary>
                <label>{stateLabels[state]} declarations
                  <textarea aria-label={`${variant.name} ${stateLabels[state]} CSS`}
                    value={draft?.value ?? variant.styles[state]} readOnly={builtin} disabled={!snapshot.ready}
                    aria-invalid={!!draft} onChange={(event) => editState(variant.id, state, event.target.value)} />
                </label>
              </details>
              {draft && <p className="style-editor-error" role="alert">{draft.error}</p>}
            </section>
          );
        })}
      </div>
      </details>
      </div>
    </div>
  );
}
