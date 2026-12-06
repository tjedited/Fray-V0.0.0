/**
 * Renders preference controls for the active project.
 * @module
 */
import React, { useEffect, useRef, useState } from 'react';
import { NativeCheckbox as Checkbox } from './native_checkbox';
import { NativeLabeledTextField as TextField } from './native_text_field';
import { projectPreferencesHub, type ProjectPreferenceChange, type ProjectPreferences } from './project_preferences_hub';
import { useNotifications } from './notifications';

/** Renders preferences for the active project. @returns Project settings controls. */
export default function ProjectPreferencesPanel(): React.JSX.Element {
  const [preferences, setPreferences] = useState<ProjectPreferences | null>(projectPreferencesHub.current());
  const [name, setName] = useState(preferences?.name ?? '');
  const editing = useRef(false);
  const notify = useNotifications();

  /** Sends a change for the project represented by this render. @param change Requested operation. @returns Whether it was submitted locally. */
  function change(change: ProjectPreferenceChange): boolean {
    if (!preferences) return false;
    try {
      projectPreferencesHub.change(preferences.id, change);
      return true;
    } catch (error) {
      notify({ type: 'error', title: 'Project preferences', description: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** Submits the edited project name once when editing ends. */
  function finishName(): void {
    if (!editing.current || !preferences) return;
    editing.current = false;
    if (name !== preferences.name && !change({ name })) setName(preferences.name);
  }

  useEffect(() => projectPreferencesHub.subscribe((next) => {
    setPreferences(next);
    if (!next) {
      editing.current = false;
      setName('');
    } else if (!editing.current) setName(next.name);
  }), []);

  if (!preferences) return <div className="preferences-panel">No active project preferences available.</div>;
  return (
    <div className="preferences-panel">
      <section>
        <TextField label="Project name" value={name}
          onChange={(event) => { editing.current = true; setName(event.target.value); }}
          onBlur={finishName}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.stopPropagation();
              finishName();
            }
          }} />
      </section>
      <section>
        <label>
          <Checkbox checked={preferences.packageOnClose} onChange={(event) => {
            const packageOnClose = event.target.checked;
            if (change({ packageOnClose })) setPreferences({ ...preferences, packageOnClose });
          }} />
          Package this project on close
        </label>
      </section>
    </div>
  );
}
