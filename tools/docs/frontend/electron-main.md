## Starting Main

Electron Main is the native shell between the Engine and the Renderer. It owns Electron's windows, menus and native dialogs, while the Engine remains authoritative for application and project state. Main sends requests and reacts to later messages rather than assuming another process has executed them.

The entry point is [main/main](ref:main/main). It sets the application identity, creates a local [ThreadManager](ref:main/thread_manager / ThreadManager), installs message and logging handlers, builds the native menus and connects to the Engine using the supplied port. [main/thread_manager](ref:main/thread_manager) tracks Main's named local workers and their completion.

[main/log_functions](ref:main/log_functions) formats Main's diagnostics and forwards eligible entries through an installed sink. Main keeps a bounded buffer of startup log frames until its IPC manager is available, then submits them to the Engine. Local printing and forwarding are separate from knowing whether the Engine has handled an entry.

## Connecting to the Engine

[main/ipc_manager](ref:main/ipc_manager) provides [IPCManager](ref:main/ipc_manager / IPCManager), which starts and connects the local message and network workers through a message channel. It exposes connection, routing and readiness events to Main. Submitting a frame does not wait for delivery or execution.

The worker in [main/network_worker](ref:main/network_worker) uses [TCPClient](ref:main/ipc_manager / TCPClient) to connect to the Engine. TCP is a byte stream, so the client reconstructs complete frames, checks their prefixes and retries refused initial connections within a deadline. The worker passes completed frames and connection events to the router rather than handling application requests itself.

## Routing messages

[main/message](ref:main/message) loads the shared protobuf schema and provides frame encoding and decoding. [main/message_worker](ref:main/message_worker) runs Main's router independently of the application event loop: it validates frames, tracks neighbor readiness and health, and queues outgoing work. [main/message_router](ref:main/message_router) classifies destinations for Main, Renderer and Engine while avoiding an echo to the sender.

The router forwards unstamped tracked messages to the Engine for identification and logging, even when they originated in Main. Locally observed readiness controls queues, but it is not proof that another process received or executed a command. Main receives its own addressed messages through the IPC manager's event interface.

## Windows and the Renderer boundary

The Engine sends window commands; Main creates the loading and application windows hidden and responds to show or close commands. Main tracks renderer readiness and the application window's first frame separately, so a show command and rendering can arrive in either order. Startup failures and renderer process loss are reported rather than treated as readiness.

[main/window_settings](ref:main/window_settings) translates validated window settings into native creation options and live changes. Main reports normal window dimensions to the Engine for persistence independently of style history.

[main/preload](ref:main/preload) installs the context-isolated bridge in each window. It validates the window ID and exposes specific operations for frame transport, lifecycle reports, menus and native UI actions. The Renderer uses that bridge instead of receiving direct access to Electron or Node APIs.

Reusable drag-and-drop lists request native Add item, Insert slot, Select All, and Delete menus through this bridge. Main validates the sender, menu identity, and availability flags, then independently returns the chosen action to that list. The Renderer revalidates the captured selection and owns the resulting operation; Main does not interpret slot data or wait for persistence.

## Requests and responses

[main/message_handler](ref:main/message_handler) handles messages addressed to Main and connects Renderer requests to native project and application path pickers. It validates incoming data, tracks prompts locally, and handles responses when they arrive. A prompt request returns an identifier; its eventual response is recorded independently. Menu actions similarly send work to the Renderer when it is ready rather than performing project operations in Main.

## Closing Main

A native quit request is forwarded to the Engine. Once the Engine commands Main to shut down, Main requests Renderer teardown, cancels pending prompts and closes its IPC workers. The application window has a bounded graceful-shutdown interval; a renderer that does not stop in time is force-closed. Main calls `app.quit()` after its local renderer and IPC shutdown paths have completed. This coordination concerns Main's own resources and does not establish that another process executed a message.
