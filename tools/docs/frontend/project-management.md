## Creating and opening projects

Use **File > New Project** to choose a name and location for a new project, or **File > Open Project** to open an existing working folder or `.fry` archive. The default project folder can be set in Application Preferences.

Fray can keep multiple projects open. Each project has its own saved state and workspace layout; the active project's layout is shown in the workspace.

## Project preferences

With a project open, use **File > Project Preferences** to manage the active project.

- **Project name** renames the project when you press Enter. Fray updates its working folder and database names as part of the rename.
- **Package this project on close** controls whether its working folder is packaged when the project closes. New projects start with the application-wide default, and each project keeps its own preference.

## Closing and packaging

**File > Close Project** closes the active project using its packaging preference. **File > Package Project** requests a packaged close regardless of that preference.

A packaged project is a `.fry` archive containing the working folder. After a successful packaged close, the working folder is removed; without packaging, it remains on disk. If packaging fails, Fray keeps the working data and allows the close to be retried.

## Protecting project data

When opening an existing project database, Fray first saves a snapshot in the project's `snapshots` folder. If an archive and its working folder both exist, Fray asks which to open and sets the other copy aside rather than overwriting it. It also reports conflicts when it cannot identify the right project database.

Project state is stored in the working folder's SQLite database. Fray monitors project files for additions, removals, renames and modifications.
