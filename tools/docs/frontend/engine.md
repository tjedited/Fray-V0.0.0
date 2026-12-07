## Opening the workshop

Think of the Engine as the workshop that keeps Fray's work and records. Electron is the front desk: it presents the workspace and sends requests, while the Engine owns application and project state. The workshop has its own workers, workbenches, filing cabinets and mailroom. They coordinate locally, but do not assume that another process received or acted on a message.

The doors open in [main.cpp](ref:main.cpp), at [main](ref:main). Its companion [main.hpp](ref:main.hpp) supplies the application build name and version and includes [fray.hpp](ref:fray.hpp). That umbrella header gathers commonly used Engine facilities and defines the Engine's own name and version: it is the index to the workshop's toolkit, not a manager that runs work.

Two small headers provide a common vocabulary throughout the workshop. [types.hpp](ref:types.hpp) defines primitive aliases and platform checks; [errors.hpp](ref:errors.hpp) gives operations shared error codes and descriptions. Callers can pass a failure back without each part inventing its own meaning for it.

## Getting ready for work

Before the managers are ready, [log_manager.hpp](ref:log_manager.hpp) formats diagnostics and [engine_log_sink.hpp](ref:engine_log_sink.hpp) captures them. The [EngineLogSink](ref:fray::log::EngineLogSink) buffers early messages; once the managers exist, its [Attachment](ref:fray::log::EngineLogSink::Attachment) connects the sink to them and replays those messages.

[thread_manager.hpp](ref:thread_manager.hpp) supplies the [ThreadManager](ref:fray::threads::ThreadManager), which is created before the managers and destroyed after them. It owns the worker roster. A [TaskQueue](ref:fray::threads::TaskQueue) hands jobs to a designated local worker in order, and a [StopToken](ref:fray::threads::StopToken) lets workers share a cooperative stop request. Posting a job does not wait for it to finish.

[fray_manager.hpp](ref:fray_manager.hpp) defines [FrayManager](ref:fray::FrayManager), the Engine's coordinator for application state, projects, prompts and logs. It assigns work to local queues and tracks progress rather than blocking other processes. The coordinator and the IPC manager are created with access to the thread manager, and the log attachment connects them to the early log buffer.

## Opening the filing cabinets

Fray needs to find its application database before it can restore preferences and projects. [application_state_location.hpp](ref:application_state_location.hpp) reads the saved database location and provides the atomic application-file writer. [file_manager.hpp](ref:file_manager.hpp) supplies [FileManager](ref:fray::files::FileManager), which manages a working location and its lock; [state_manager.hpp](ref:state_manager.hpp) supplies [StateManager](ref:fray::state::StateManager), which uses that file manager to open typed SQLite state. FrayManager brings these together for application state; projects use their own instances for project state.

If application state cannot be opened, startup stops. Otherwise the Engine starts its transport and requests restoration of the previous projects when that preference is enabled. Project work proceeds independently, and individual restoration failures are reported rather than preventing the rest from opening.

## Connecting the front desk

[ipc_manager.hpp](ref:ipc_manager.hpp) defines [IPCManager](ref:fray::ipc::IPCManager), which coordinates the Engine's message and network workers. Its [TCPServer](ref:fray::ipc::TCPServer) listens on a locally selected port and handles connections and socket queues. Network callbacks hand incoming frames to the message worker rather than doing application work themselves.

During startup, [system_fonts.hpp](ref:system_fonts.hpp) provides the installed font-family reader to IPC; the scan runs separately and its result is sent to the Renderer. Unless the Engine was started with `--no-ui`, [process_manager.hpp](ref:process_manager.hpp) launches Electron with the selected port in its environment. Starting that process does not confirm it connected. IPC then coordinates the loading sequence through messages and locally observed milestones.

## Sorting and sending messages

The mailroom needs a shared way to address a parcel. [message.hpp](ref:message.hpp) defines the frame's routing prefix and helpers for parsing and building its protobuf header and payload. The [FrameBuilder](ref:fray::message::FrameBuilder) prepares outgoing Engine frames; [uid.hpp](ref:uid.hpp) supplies the identities used to track messages and stored entries.

[message_router.hpp](ref:message_router.hpp) inspects the address in a frame's prefix and classifies it for local handling, relay or rejection. The IPC message worker validates and identifies incoming frames, records eligible activity, and dispatches Engine commands or relays messages addressed to Electron. Payload-specific work happens after routing, not in the socket callback.

For outgoing work, [outgoing_router.hpp](ref:outgoing_router.hpp) provides an [OutgoingRouter](ref:fray::routing::OutgoingRouter): separate trays hold frames for neighbors that are not locally marked ready. [neighbor_monitor.hpp](ref:neighbor_monitor.hpp) provides [NeighborMonitor](ref:fray::routing::NeighborMonitor), which uses readiness messages, probes and health reports to update those local observations. A ready tray can be dispatched without blocking the router, but dispatch is not confirmation of execution.

## Handling application requests

When a command is addressed to the Engine, IPC hands it to FrayManager. The application-level handlers in [fray_message_handler.hpp](ref:fray_message_handler.hpp) validate requests, arrange local work and send independent updates or results. They handle application preferences, project lifecycle requests and other application commands; project-scoped requests are passed on to the project handlers.

One application service is the Style Editor's button stylesheet. [application_style.hpp](ref:application_style.hpp) loads or saves the editable application copy, using the application-file writer rather than modifying packaged defaults. The application handler connects Renderer requests to FrayManager's style operations and sends the resulting stylesheet or error back.

## Working on a project

[project_message_handler.hpp](ref:project_message_handler.hpp) handles project-scoped requests and builds project and history responses. FrayManager directs the work to the appropriate project queue; the handler can produce a response later, without holding the sender open for the operation.

[project_manager.hpp](ref:project_manager.hpp) defines [ProjectManager](ref:fray::ProjectManager), the coordinator for one project's workbench. Its FileManager selects and locks the working folder, manages database paths and handles `.fry` archives. Its StateManager instances keep typed project values in SQLite. The project manager coordinates opening, changes and closing around those resources.

[file_watcher.hpp](ref:file_watcher.hpp) supplies [FileWatcher](ref:fray::watch::FileWatcher). It compares filesystem snapshots and queues changes; the project arranges for those changes to be dispatched on its own work queue. [history_manager.hpp](ref:history_manager.hpp) supplies [HistoryManager](ref:fray::history::HistoryManager), which can record and navigate undo/redo branches in either an application or project state database. Each action has a stable UID that survives snapshots; journals missing their identity or ordering tables are rejected rather than migrated. Undo records a durable ticket so redo follows the most recent eligible undo rather than action creation order; recording a new action clears tickets only for that domain. Its [peek](ref:fray::history::HistoryManager::peek) operation selects an action without moving a head; [apply](ref:fray::history::HistoryManager::apply) rejects a selection whose source head or action identity has changed. Project message handlers use its shared step logic for project history. Application preference, projectless workspace and component style changes are recorded and restored in their selected database. The Edit menu compares application and active-project candidates using the application database's order ledger; unlinked project actions are treated as older. Database generations and connection change counters reject stale selections, and a missing or mismatched displayed project revision fails rather than reconstructing an uncertain cross-database order. The renderer reconciles projectless workspace edits with Engine snapshots, including when switching databases while a project is active.

The component registry remains a shared file next to the Engine, independent of the selected database. [application_style_history.hpp](ref:application_style_history.hpp) stores a pending file replacement with its history transaction so an interrupted operation can resume without blindly replacing an externally changed file. Switching databases retains the shared file and resets the selected database's style head and redo tickets; a durable switch marker completes that reset if startup follows an interrupted switch. Older nodes remain in the database, and a normal restart retains the current style history.

The comparison workbench is under construction. Column changes have a separate application history domain, while unfinished drafts are saved in a private scratchpad without making every keystroke an undo action. The column update and scratchpad update commit together, and undo leaves newer drafts intact. Renderer history requests carry the displayed columns and database generation so the Engine can reject stale restores. On a synchronization failure, the Style Editor offers an explicit retry: it requests a fresh snapshot and uses a guarded update to save retained local documents. The fullscreen workbench is not connected yet.

## Keeping the journals

[log_store.hpp](ref:log_store.hpp) supplies [LogStore](ref:fray::logs::LogStore), owned by FrayManager. It writes application and project entries into their respective session databases and can merge older entries into pages for the Console. Sessions missing the current visibility column are retained but cannot be read; the Engine reports the schema error instead of migrating them. [console_list.hpp](ref:console_list.hpp) supplies [EntryList](ref:fray::console::EntryList), the bounded, revisioned board of recent entries and observed receipts sent to the Renderer.

The logging tools also carry context through local work. [ProjectScope](ref:fray::log::ProjectScope) temporarily tags a thread's project activity; [ConsoleSuppression](ref:fray::log::ConsoleSuppression) keeps selected entries out of the Console; and [SinkSuppression](ref:fray::log::SinkSuppression) keeps selected printed lines out of the sink. Each scope restores the previous thread-local setting when it ends.

## Closing the workshop

A quit request starts coordinated shutdown rather than immediately destroying the Engine. FrayManager tracks project closures while workers finish their local work. IPC continues to advance shutdown and gives the terminal command a bounded opportunity to leave its socket queues; that is not an acknowledgement from the other process.

The main thread waits for local IPC shutdown. It then stops forwarding through the log sink, records the Engine exit and finishes IPC and application cleanup. The attachment detaches while its managers are still alive, and the ThreadManager is destroyed after the managers that use it.
