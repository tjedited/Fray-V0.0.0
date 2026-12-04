## Starting Fray

The Engine launches the Electron application. While Fray starts, a loading window displays progress through startup milestones. Once the application window is ready, it replaces the loading window. Slow or failed startup is reported rather than silently hidden.

## Application preferences

Open **File > Application Preferences** to change settings that apply to the application, even when no project is open.

- **Default project folder** chooses where new projects are saved by default.
- **Package new projects on close by default** sets the initial packaging preference for new projects.
- **Reopen projects on launch** restores the projects that were open when the application last closed.
- **Application preferences database** selects an existing database for application settings and session information.

**Reset to defaults** resets the preferences without deleting projects or changing the selected database or the saved session.

## Restoring a session

When reopening is enabled, Fray uses the saved application session to reopen projects and restore their active order. Missing or conflicting projects are reported instead of silently creating or choosing a replacement.

## Closing Fray

Closing the application requests an Engine-managed shutdown. Open projects close independently, and the Engine remains available while project workers finish. The Console shows projects that are still closing; a failed close is logged and can be retried by requesting quit again.

## Keeping application settings

The Engine stores application preferences and session information in an SQLite database. A locator next to the Engine records the selected database path. If no locator is present, Fray uses its default application database next to the Engine.
