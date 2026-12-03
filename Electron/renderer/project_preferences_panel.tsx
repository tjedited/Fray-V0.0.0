/**
 * Renders preference controls for the active project.
 * @module
 */
import React, { useEffect, useRef, useState } from 'react';
import { FrayCheckbox as Checkbox, FrayTextField as TextField } from './basic_components';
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
        <TextField label="Project name" value={name} size="small" fullWidth
          onChange={(event) => { editing.current = true; setName(event.target.value); }}
          onBlur={() => {
            if (editing.current) setName(preferences.name);
            editing.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              editing.current = false;
              if (!change({ name })) setName(preferences.name);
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
