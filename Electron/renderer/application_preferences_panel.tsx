/**
 * Renders application preference controls and requests native path selection.
 * @module
 */
import React, { useEffect, useState } from 'react';
import { NativeCheckbox as Checkbox } from './native_checkbox';
import { NativeButton as Button } from './native_button';
import { NativeLink } from './native_link';
import { applicationPreferencesHub, type ApplicationPreferenceChange, type ApplicationPreferences } from './application_preferences_hub';
import { useNotifications } from './notifications';

/** Renders Engine-owned application settings and native path pickers. @returns The preferences controls. */
export default function ApplicationPreferencesPanel(): React.JSX.Element {
  const [preferences, setPreferences] = useState<ApplicationPreferences | null>(applicationPreferencesHub.current());
  const notify = useNotifications();

  /** Submits an operation without waiting for the Engine. @param change Preference operation. @returns Whether it was submitted locally. */
  function change(change: ApplicationPreferenceChange): boolean {
    try {
      applicationPreferencesHub.change(change);
      return true;
    } catch (error) {
      notify({ type: 'error', title: 'Application preferences', description: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  useEffect(() => applicationPreferencesHub.subscribe(setPreferences), []);
  useEffect(() => window.frayBridge?.onApplicationPreferencePath((kind, result) => {
    if (result.error) {
      notify({ type: 'error', title: 'Application preferences', description: result.error });
      return;
    }
    if (result.selection)
      change(kind === 'folder' ? { defaultSaveLocation: result.selection } : { databasePath: result.selection });
  }), [notify]);

  if (!preferences) return <div className="preferences-panel">Loading application preferences...</div>;
  return (
    <div className="preferences-panel">
      <section>
        <h3>Default project folder</h3>
        <p><NativeLink className="preferences-path" as="button"
          onClick={() => window.frayBridge?.chooseApplicationPreferencePath('folder')}>
          {preferences.defaultSaveLocation || 'System default'}
        </NativeLink></p>
      </section>
      <section>
        <label>
          <Checkbox checked={preferences.packageOnClose} onChange={(event) => {
            const packageOnClose = event.target.checked;
            if (change({ packageOnClose })) setPreferences({ ...preferences, packageOnClose });
          }} />
          Package new projects on close by default
        </label>
      </section>
      <section>
        <label>
          <Checkbox checked={preferences.reopenProjectsOnLaunch} onChange={(event) => {
            const reopenProjectsOnLaunch = event.target.checked;
            if (change({ reopenProjectsOnLaunch })) setPreferences({ ...preferences, reopenProjectsOnLaunch });
          }} />
          Reopen projects on launch
        </label>
      </section>
      <section>
        <h3>Application preferences database</h3>
        <p><NativeLink className="preferences-path" as="button"
          onClick={() => window.frayBridge?.chooseApplicationPreferencePath('database')}>
          {preferences.databasePath}
        </NativeLink></p>
      </section>
      <Button variant="fray-button-small" onClick={() => change({ reset: true })}>Reset to defaults</Button>
    </div>
  );
}
