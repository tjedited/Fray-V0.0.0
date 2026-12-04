## Process boundaries

Fray separates the native Engine from the interface. The Engine owns application state and persistence; Electron Main manages windows and communication, while the Renderer presents the workspace. This separation lets the interface evolve without owning the underlying work.

## A platform for creative tools

Fray is intended to be a platform for creative software, not one fixed application. Plug-ins will share a workspace and communication infrastructure so tools can work together instead of relying solely on import and export.

Developing a tool should be part of using it. Planned hot-loading and reversible panels would let creators change plug-ins while working, using either Fray's future built-in IDE or an external editor.

## A workspace that feels like one application

Fray provides the panel system, layouts, components, and styling that give tools a shared visual language. Users can arrange their workspace in fixed or canvas mode; the Style Editor is intended to make that environment their own. Plug-ins will be able to provide specialized interfaces without losing that shared foundation.

## Projects belong to their creators

Projects can be opened as working folders or portable `.fry` archives. Their databases and resources remain accessible to external tools, and Fray watches project files for changes. The aim is to let people choose how they work with their own data rather than locking it inside an opaque application.

## Work without save anxiety

The Engine is the source of truth for application state, with SQLite providing persistent storage. The long-term goal is continuous persistence rather than a divide between saved and unsaved work: closing a panel should not discard its underlying work. Persistent undo and redo across all kinds of project changes remain planned; layout history already has undo and redo.

## Reliability without interruption

Fray separates components and tracks their readiness and health so that failures can be detected and handled rather than assumed away. Project-closing status is visible in the Console. Independent plug-in processes, broader recovery, and force-closing stuck projects are planned, not guarantees of the current implementation.

## Local performance and developer freedom

The native Engine provides a foundation for demanding work on the user's own hardware, while the interface stays separate from privileged native operations. Local AI infrastructure and shared model access are longer-term goals. Fray aims to support substantial extensions without making a cloud service or a particular development environment a prerequisite.

These principles combine ownership, extensibility, performance, reliability, and interoperability. See [Project State](#state) for the current implementation and remaining work.
