## Process boundaries

Fray separates the native Engine from the interface. The Engine owns application state and persistence; Electron Main manages windows and communication, while the Renderer presents the workspace. This separation lets the interface evolve without owning the underlying work.

## A platform for creative tools

Fray is a platform for creative software, not one fixed application. Tools share a workspace and communication infrastructure so they can work together instead of relying solely on import and export.

Developing a tool should be part of using it. Fray is designed to let creators shape their tools as part of their creative workflow.

## A workspace that feels like one application

Fray provides the panel system, layouts, components, and styling that give tools a shared visual language. Users can arrange their workspace in fixed or canvas mode and make that environment their own. Specialized interfaces can coexist without losing that shared foundation.

## Projects belong to their creators

Projects can be opened as working folders or portable `.fry` archives. Their databases and resources remain accessible to external tools, and Fray watches project files for changes. The aim is to let people choose how they work with their own data rather than locking it inside an opaque application.

## Work without save anxiety

The Engine is the source of truth for application state, with SQLite providing persistent storage. Fray is designed around continuous persistence rather than a divide between saved and unsaved work: closing a panel should not discard its underlying work.

## Reliability without interruption

Fray separates components and tracks their readiness and health so that failures can be detected and handled without bringing the whole workspace to a halt. The Console makes ongoing work visible.

## Local performance and developer freedom

The native Engine provides a foundation for demanding work on the user's own hardware, while the interface stays separate from privileged native operations. Fray supports developer freedom without requiring a cloud service or a particular development environment.

These principles combine ownership, extensibility, performance, reliability, and interoperability. See [Project State](#state) for the current implementation and remaining work.
