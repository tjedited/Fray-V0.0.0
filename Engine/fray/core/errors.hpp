#ifndef _FRAY_ERRORS_HPP_
#define _FRAY_ERRORS_HPP_

#include <cstdio>

#include "types.hpp"

typedef F_long F_err;

namespace fray
{
    namespace errors
    {
        inline constexpr F_char applicationShuttingDown[] = "Application is shutting down.";
        inline constexpr F_char electronMainUnavailable[] = "Electron Main is unavailable.";

#define FRAY_ERROR_LIST                                                                            \
    X(NONE, "No error.")                                                                           \
    X(FLAG_1, "Flag 1 error.")                                                                     \
    X(FLAG_2, "Flag 2 error.")                                                                     \
    X(FLAG_3, "Flag 3 error.")                                                                     \
    X(FLAG_4, "Flag 4 error.")                                                                     \
    X(FLAG_5, "Flag 5 error.")                                                                     \
    X(FLAG_6, "Flag 6 error.")                                                                     \
    X(FLAG_7, "Flag 7 error.")                                                                     \
    X(FLAG_8, "Flag 8 error.")                                                                     \
    X(FLAG_9, "Flag 9 error.")                                                                     \
    X(GENERAL, "General error.")                                                                   \
    X(FAILED_SET_STATE, "Failed to update the state.")                                             \
    X(INVALID_APPLICATION_ID, "Could not set the state application ID.")                           \
    X(NO_MESSAGE_ROUTER, "The TCP server's message router has not been set.")                      \
    X(FAILED_START, "Failed to start the engine process.")                                         \
    X(FAILED_OPEN_STORE, "Failed to open the store.")                                              \
    X(FAILED_SAVE_STATE, "Failed to save the state.")                                              \
    X(FAILED_LOAD_STATE, "Failed to load the state.")                                              \
    X(STATE_NOT_FOUND, "State key does not exist.")                                                \
    X(INVALID_STATE_KEY, "The state key is invalid.")                                              \
    X(STATE_TYPE_MISMATCH, "The state value has a different type.")                                \
    X(STATE_VALUE_OUT_OF_RANGE, "The state value is outside the supported range.")                 \
    X(FAILED_REMOVE_STATE, "Failed to remove state.")                                              \
    X(FAILED_CLOSE_STORE, "Failed to close the store.")                                            \
    X(FAILED_HISTORY, "Failed to read or write the project history.")                              \
    X(FAILED_RENAME_STATE_TABLE, "Failed to rename the state table.")                              \
    X(FAILED_OPEN_PROJECT, "Failed to open the project.")                                          \
    X(FAILED_SAVE_PROJECT, "Failed to save the project.")                                          \
    X(FAILED_CLOSE_PROJECT, "Failed to close the project.")                                        \
    X(PROJECT_CONFLICT, "Both the project archive and working folder exist.")                      \
    X(PROJECT_ALREADY_OPEN, "This project is already open.")                                       \
    X(DATABASE_CONFLICT, "Multiple database files could be the project database.")                 \
    X(FAILED_RENAME_PROJECT, "Failed to rename the project.")                                      \
    X(FAILED_SPAWN_PROCESS, "Failed to spawn the process.")                                        \
    X(INVALID_MESSAGE, "The message is malformed.")                                                \
    X(MESSAGE_TOO_LARGE, "The message exceeds the maximum frame size.")                            \
    X(UNSUPPORTED_MESSAGE_VERSION, "The message prefix version is not supported.")                 \
    X(PROJECT_FOLDER_EXISTS, "A project folder already exists.")                                   \
    X(PROJECT_ARCHIVE_EXISTS, "A project archive already exists.")                                 \
    X(PROJECT_BOTH_EXIST, "A project folder and archive already exist.")                           \
    X(PROJECT_NOT_FOUND, "The selected project does not exist.")                                   \
    X(INVALID_PROJECT_DATABASE, "The selected project has no valid Fray database.")                \
    X(PROJECT_DATABASE_OCCUPIED, "A project database path is already occupied.")                   \
    X(PROJECT_AMBIGUOUS, "Multiple open projects have this name; use the full path.")              \
    X(FAILED_OPEN_APPLICATION_STATE,                                                               \
      "Cannot open the application database; Engine startup stopped.")                             \
    X(FAILED_RESTORE_PROJECT_SESSION, "Could not restore the previous project session.")           \
    X(FAILED_CREATE_TCP_SERVER, "Could not create the Engine TCP server.")                         \
    X(FAILED_STORE_STARTUP_LOGS,                                                                   \
      "Could not store startup log entries because the log sink was never attached.")              \
    X(APPLICATION_SHUTTING_DOWN, applicationShuttingDown)                                          \
    X(ELECTRON_MAIN_UNAVAILABLE, electronMainUnavailable)                                          \
    X(NO_PROMPT_SENDER, "No prompt sender is configured.")                                         \
    X(INVALID_PROMPT_REQUEST, "A prompt requires a title and labeled buttons.")                    \
    X(FAILED_SERIALIZE_PROMPT, "Could not serialize the prompt request.")                          \
    X(FAILED_SEND_PROMPT, "Could not queue the prompt request.")                                   \
    X(DUPLICATE_PROMPT_ID, "The prompt request ID is already in use.")                             \
    X(INVALID_PROMPT_RESPONSE, "The prompt response sender or payload is invalid.")                \
    X(UNKNOWN_PROMPT_REQUEST, "The prompt request is unknown or already completed.")               \
    X(INVALID_PROMPT_CHOICE, "The prompt choice or dismissal is not allowed.")                     \
    X(WORKSPACE_STORE_CLOSED, "Cannot read application workspace: store is not open.")             \
    X(INVALID_WORKSPACE_SIZE, "Cannot record application workspace: invalid document size.")       \
    X(WORKSPACE_DATABASE_CHANGED, "Cannot record application workspace: database changed.")        \
    X(STALE_WORKSPACE_HISTORY,                                                                     \
      "Cannot record application workspace: history is stale or invalid.")                         \
    X(STALE_WORKSPACE_SELECTION,                                                                   \
      "Cannot restore application workspace: selection is stale or invalid.")                      \
    X(DEFAULT_LOCATION_UNAVAILABLE, "Cannot set default project location: folder is unavailable.") \
    X(INVALID_PREFERENCE_RESET, "Cannot reset application preferences: invalid request.")          \
    X(INVALID_PREFERENCE_CHANGE, "Cannot update application preferences: invalid change.")         \
    X(PREFERENCE_HISTORY_MISMATCH,                                                                 \
      "Cannot update application preferences: history does not match stored values.")              \
    X(INVALID_PREFERENCE_REVISION,                                                                 \
      "Cannot update application preferences: invalid history head or revision.")                  \
    X(PREFERENCE_PROJECT_CHANGED,                                                                  \
      "Cannot restore application preferences: active project changed.")                           \
    X(STALE_PREFERENCE_SELECTION,                                                                  \
      "Cannot restore application preferences: history selection is stale or invalid.")            \
    X(PREFERENCE_RESTORE_MISMATCH,                                                                 \
      "Cannot restore application preferences: history does not match stored values.")             \
    X(MISSING_PREFERENCE_TARGET,                                                                   \
      "Cannot restore application preferences: selected history target is missing.")               \
    X(INVALID_PREFERENCE_SNAPSHOT,                                                                 \
      "Cannot restore application preferences: invalid history snapshot.")                         \
    X(HISTORY_STORE_CLOSED, "Cannot update application history: store is not open.")               \
    X(FAILED_BEGIN_HISTORY, "Cannot start application history transaction.")                       \
    X(FAILED_COMMIT_HISTORY, "Cannot commit application history transaction.")                     \
    X(FAILED_ROLLBACK_HISTORY, "Cannot roll back application history transaction.")                \
    X(APPLICATION_STATE_NOT_READY,                                                                 \
      "Cannot open application state: not initialized, already open, or shutting down.")           \
    X(ENGINE_FOLDER_MISSING, "Cannot open application state: Engine directory is not configured.") \
    X(ENGINE_FOLDER_INVALID, "Cannot open application state: invalid Engine directory.")           \
    X(FAILED_INSPECT_DATABASE, "Cannot inspect application database.")                             \
    X(FAILED_CLOSE_INSPECTED_FILES, "Cannot close application files after inspection failed.")     \
    X(FAILED_CLOSE_INITIAL_STATE, "Cannot close application state after initialization failed.")   \
    X(FAILED_CLOSE_INITIAL_FILES,                                                                  \
      "Cannot close application files after state initialization failed.")                         \
    X(INVALID_APPLICATION_DATABASE_PATH,                                                           \
      "Cannot switch application state: database path must be absolute.")                          \
    X(PREFERENCE_STORE_CLOSED, "Cannot read application preferences: store is not open.")          \
    X(APPLICATION_FILES_UNAVAILABLE,                                                               \
      "Cannot open application state: files are closed or shutting down.")                         \
    X(APPLICATION_STORE_CLOSED, "Application state manager is not open.")                          \
    X(APPLICATION_SAVE_UNAVAILABLE, "Cannot save application state: store is not open.")           \
    X(APPLICATION_LOAD_UNAVAILABLE, "Cannot load application state: store is not open.")           \
    X(FAILED_CLOSE_APPLICATION_STATE, "Cannot close application state.")                           \
    X(FAILED_CLOSE_APPLICATION_FILES, "Cannot close application files.")                           \
    X(INCOMPLETE_STYLE_SWITCH,                                                                     \
      "Cannot recover application styles: database switch is incomplete.")                         \
    X(EXTERNAL_STYLE_CHANGE,                                                                       \
      "Cannot recover application styles: the shared file changed externally.")                    \
    X(WRONG_DATABASE_KIND,                                                                         \
      "Cannot open application state: database is not an application database.")                   \
    X(INVALID_STORED_PREFERENCE,                                                                   \
      "Cannot open application state: a preference has an invalid value.")                         \
    X(FAILED_BEGIN_STYLE_RESET, "Cannot begin style baseline reset.")                              \
    X(FAILED_STYLE_RESET, "Cannot reset style baseline.")                                          \
    X(FAILED_ROLLBACK_STYLE_RESET, "Cannot roll back style baseline reset.")                       \
    X(SWITCH_UNAVAILABLE,                                                                          \
      "Cannot switch application state: Engine directory is unavailable or shutting down.")        \
    X(INVALID_SWITCH_FILE,                                                                         \
      "Cannot switch application state: file is not an existing regular file.")                    \
    X(FAILED_COMPARE_DATABASES, "Cannot compare application database paths.")                      \
    X(CURRENT_DATABASE_UNAVAILABLE,                                                                \
      "Cannot switch application state: current database is unavailable.")                         \
    X(FAILED_BEGIN_SWITCH, "Cannot begin application switch.")                                     \
    X(FAILED_COMMIT_SWITCH, "Cannot commit application switch.")                                   \
    X(FAILED_ROLLBACK_SWITCH, "Cannot roll back application switch.")                              \
    X(FAILED_RESTORE_DATABASE_LOCATION,                                                            \
      "Cannot restore application database location after failed switch.")                         \
    X(FAILED_CLOSE_PREVIOUS_STATE, "Cannot close previous application state.")                     \
    X(FAILED_CLOSE_PREVIOUS_FILES, "Cannot close previous application files after switching.")     \
    X(STYLE_LOAD_UNAVAILABLE, "Cannot load application styles: state is not open.")                \
    X(INVALID_WINDOW_DIMENSIONS, "Cannot save window sizes: invalid dimensions.")                  \
    X(INVALID_STYLE_CONTENTS, "Cannot save application styles: invalid contents.")                 \
    X(STYLE_SAVE_UNAVAILABLE, "Cannot save application styles: state is not open.")                \
    X(STYLE_DATABASE_CHANGED, "Cannot save application styles: database changed.")                 \
    X(STYLE_FILE_CHANGED, "Cannot save application styles: shared file changed.")                  \
    X(WORKBENCH_LOAD_UNAVAILABLE, "Cannot read style workbench: store is not open.")               \
    X(INVALID_WORKBENCH_SIZE, "Cannot record style workbench: invalid document size.")             \
    X(WORKBENCH_SAVE_UNAVAILABLE, "Cannot record style workbench: store is not open.")             \
    X(WORKBENCH_STYLE_CHANGED, "Cannot record style workbench: shared styles changed.")            \
    X(WORKBENCH_DATABASE_CHANGED, "Cannot record style workbench: database changed.")              \
    X(STALE_WORKBENCH_HISTORY, "Cannot record style workbench: history or drafts are stale.")      \
    X(STALE_LINKED_SELECTION, "Cannot restore linked styles: selection or database changed.")      \
    X(LINKED_REGISTRY_CHANGED, "Cannot restore linked styles: displayed registry changed.")        \
    X(LINKED_COLUMNS_CHANGED,                                                                      \
      "Cannot restore linked styles: displayed columns or history changed.")                       \
    X(INVALID_LINKED_DOMAINS, "Cannot restore linked styles: invalid linked domains.")             \
    X(STALE_WORKBENCH_SELECTION, "Cannot restore style workbench: selection is stale or invalid.") \
    X(WORKBENCH_COLUMNS_CHANGED, "Cannot restore style workbench: displayed columns changed.")     \
    X(STALE_STYLE_SELECTION, "Cannot restore application styles: selection is stale or invalid.")  \
    X(DISPLAYED_REGISTRY_CHANGED,                                                                  \
      "Cannot restore application styles: displayed registry changed.")                            \
    X(STALE_STYLE_FILE, "Cannot restore application styles: shared file or history changed.")      \
    X(FAILED_INITIALIZE_DRAFTS, "Cannot initialize style workbench drafts.")                       \
    X(FAILED_READ_DRAFTS, "Cannot read style workbench drafts.")                                   \
    X(INVALID_DRAFT_DATA, "Cannot read style workbench drafts: invalid data or database error.")   \
    X(INVALID_DRAFT_TEXT, "Cannot read style workbench drafts: invalid text.")                     \
    X(FAILED_PREPARE_DRAFTS, "Cannot prepare style workbench drafts.")                             \
    X(FAILED_SAVE_DRAFTS, "Cannot save style workbench drafts.")                                   \
    X(CONSOLE_IPC_MISSING, "Cannot queue Console entry: IPC manager is missing.")                  \
    X(CONSOLE_QUEUE_STOPPING, "Cannot queue Console entry: Console worker is shutting down.")      \
    X(CONSOLE_NOT_STARTED, "Cannot stop Console delivery before FrayManager initialization.")      \
    X(LOG_BEFORE_START, "Cannot record a log entry before FrayManager initialization.")            \
    X(INVALID_NOTIFICATION, "Invalid notification sender or payload.")                             \
    X(INVALID_RECEIPT, "Invalid receipt sender or payload.")                                       \
    X(CONSOLE_UPDATE_REJECTED, "Cannot queue Console update: Console worker is shutting down.")    \
    X(IPC_CONFIGURATION_UNAVAILABLE,                                                               \
      "FrayManager IPC manager is already configured or unavailable.")                             \
    X(LOG_CONFIGURATION_UNAVAILABLE, "Log manager is already configured or unavailable.")          \
    X(STATE_FOLDER_CONFIGURATION_UNAVAILABLE,                                                      \
      "Cannot configure the application state folder after initialization or shutdown.")           \
    X(FONT_CONFIGURATION_UNAVAILABLE, "Cannot configure the font reader after shutdown.")          \
    X(INVALID_MANAGER_INITIALIZATION,                                                              \
      "FrayManager cannot initialize with missing dependencies or after initialization.")          \
    X(MANAGER_ALREADY_ACTIVE, "Only one FrayManager may exist in an engine process.")              \
    X(FAILED_INITIALIZE_MANAGER, "Cannot initialize FrayManager.")                                 \
    X(MANAGER_NOT_INITIALIZED, "FrayManager has not been initialized.")                            \
    X(APPLICATION_QUEUE_UNAVAILABLE,                                                               \
      "Cannot queue application work: not initialized or shutdown is in progress.")                \
    X(MANAGER_IPC_UNAVAILABLE, "FrayManager is not initialized with an IPC manager.")              \
    X(FAILED_RESOLVE_PROJECT_PATH, "Cannot resolve project path.")                                 \
    X(CLOSE_PROJECT_NOT_OPEN, "Cannot close project: project is not open.")                        \
    X(PROJECT_TRANSITION_PENDING, "Cannot close project: project is already closing or opening.")  \
    X(INVALID_CLOSE_STATUS_NAME, "Cannot read project close status: invalid project name.")        \
    X(AMBIGUOUS_CLOSE_STATUS, "Multiple close statuses match; use the full path.")                 \
    X(PROJECT_DISPATCH_STOPPING, "Cannot dispatch project work: shutdown is in progress.")         \
    X(PROJECT_CLOSING, "Cannot dispatch project task: project is already closing.")                \
    X(PROJECT_LOG_MISSING, "Cannot close project: project log is not registered.")                 \
    X(CLOSE_PROJECT_UNREGISTERED, "Cannot close project: it is no longer registered.")             \
    X(PROJECT_QUEUE_STOPPED, "Cannot dispatch project task: its queue is stopped.")                \
    X(CLOSE_IDENTITY_UNAVAILABLE,                                                                  \
      "Cannot report closing project: project identity is unavailable.")                           \
    X(CLOSE_TARGET_REMOVED, "Cannot retire closed project: it is no longer registered.")           \
    X(INVALID_LOG_TARGET, "Cannot resolve project log target.")                                    \
    X(UNRESOLVED_LOG_TARGET, "Cannot resolve project log target; using the application log.")      \
    X(RENAME_REPLAY_REJECTED, "Cannot replay rename changes: project queue is stopped.")           \
    X(PROJECT_LOG_ATTACH_UNAVAILABLE, "Cannot attach project log: project worker is unavailable.") \
    X(FAILED_PROJECT_RENAME, "Cannot rename project.")                                             \
    X(FAILED_RESUME_PROJECT_LOG, "Cannot resume project log: log worker is stopped.")              \
    X(RENAME_COMPLETION_REJECTED, "Cannot finish project rename: project queue is stopped.")       \
    X(FAILED_UPDATE_RENAMED_PATH, "Cannot update renamed project path.")                           \
    X(RENAMED_PATH_OCCUPIED, "Cannot register renamed project: path is already open.")             \
    X(LOG_CLOSE_COMPLETION_REJECTED, "Cannot finish project close: project queue is stopped.")     \
    X(LOG_CLOSE_REJECTED, "Cannot close project log: project log worker is stopped.")              \
    X(OPEN_BEFORE_START, "Cannot open project: FrayManager is not initialized.")                   \
    X(OPEN_AFTER_SHUTDOWN, "Cannot open project: FrayManager is shut down.")                       \
    X(EMPTY_PROJECT_PATH, "Cannot open project: path is empty.")                                   \
    X(PROJECT_DEFAULTS_UNAVAILABLE, "Cannot create project: application state is unavailable.")    \
    X(INVALID_PACKAGE_DEFAULT, "Cannot create project: application packaging default is invalid.") \
    X(RESTORE_ID_MISMATCH, "Saved identity does not match the project.")                           \
    X(FAILED_RELEASE_UNEXPECTED_PROJECT, "Cannot release a project with an unexpected identity.")  \
    X(FAILED_REGISTER_UNRELEASED_PROJECT, "Cannot register the unreleased project.")               \
    X(FAILED_CANCEL_DATABASE_CHOICE, "Could not cancel the pending database choice.")              \
    X(PROJECT_OPEN_EXCEPTION, "Could not open project.")                                           \
    X(OPEN_QUEUE_STOPPED, "Cannot open project: project queue is stopped.")                        \
    X(NO_DATABASE_CHOICE, "No project is waiting for a database choice.")                          \
    X(DATABASE_CHOICE_STOPPING, "Cannot change a database choice: the Engine is shutting down.")   \
    X(DATABASE_CHOICE_PENDING, "A database-choice action is already queued.")                      \
    X(REMOVE_PROJECT_UNREGISTERED, "Cannot remove project: it is no longer registered.")           \
    X(DATABASE_CHOICE_EXCEPTION, "Database-choice action failed.")                                 \
    X(FAILED_DATABASE_CHOICE, "Database-choice action failed.")                                    \
    X(DATABASE_CHOICE_QUEUE_STOPPED,                                                               \
      "Cannot change a database choice: the project queue is stopped.")                            \
    X(EMPTY_PROJECT_ID, "Cannot register a project with an empty identity.")                       \
    X(UNREGISTERED_PROJECT_ID, "Cannot reserve identity for an unregistered project.")             \
    X(FAILED_ASSIGN_PROJECT_ID, "Cannot assign a unique identity to a copied project.")            \
    X(REASSIGNED_PROJECT_ID,                                                                       \
      "A copied project had a duplicate identity; a new identity was assigned.")                   \
    X(FAILED_RELEASE_UNREGISTERED_PROJECT,                                                         \
      "Cannot release a project after its identity could not be registered.")                      \
    X(SHUTDOWN_CLOSE_FAILED, "Shutdown close failed; retry shutdown after resolving it.")          \
    X(SHUTDOWN_CLOSE_REJECTED, "Cannot queue shutdown close.")                                     \
    X(SHUTDOWN_CANCEL_FAILED, "Cannot cancel project opening during shutdown.")                    \
    X(FINAL_CLOSE_REJECTED, "Some project closes could not be queued during final cleanup.")       \
    X(FINAL_CANCEL_FAILED, "Could not cancel project opening during final cleanup.")               \
    X(FINAL_PROJECT_CLOSE_REJECTED, "Could not queue project close during final cleanup.")         \
    X(FINAL_QUEUE_STOPPED, "Project queue was already stopped during final cleanup.")              \
    X(FINAL_CLOSE_FAILED,                                                                          \
      "Some projects could not be closed; check their archives and working folders.")              \
    X(FAILED_SAVE_SESSION, "Cannot save the open-project session.")                                \
    X(FAILED_UPDATE_RENAMED_SESSION, "Cannot update the open-project session after a rename.")     \
    X(LOADING_BEFORE_START, "Cannot start application startup before FrayManager initialization.") \
    X(FAILED_BEGIN_LOADING, "Cannot start application startup.")                                   \
    X(PREFERENCES_READ_FAILED, "Could not read application preferences. See the Engine log.")      \
    X(WORKSPACE_READ_FAILED, "Could not read the application workspace. See the Engine log.")      \
    X(WORKBENCH_READ_FAILED, "Could not read the style workbench. See the Engine log.")            \
    X(RESTORED_PREFERENCES_ENCODING, "Cannot encode restored application preferences.")            \
    X(INVALID_APPLICATION_OPERATION, "Cannot handle application operation: expected a command.")   \
    X(INVALID_QUIT_COMMAND, "Cannot request shutdown: invalid quit command.")                      \
    X(INVALID_LOADING_INTENT, "Cannot show loading window: invalid readiness intent.")             \
    X(INVALID_FRAME_ANNOUNCEMENT, "Cannot record main frame readiness: invalid announcement.")     \
    X(INVALID_STARTUP_FAILURE, "Cannot record startup failure: invalid announcement.")             \
    X(INVALID_WINDOW_SIZES, "Cannot save window sizes: invalid message.")                          \
    X(WINDOW_SIZES_WRITE_FAILED, "Cannot persist window sizes.")                                   \
    X(WINDOW_SIZES_STOPPING, "Cannot save window sizes: application worker is stopping.")          \
    X(INVALID_VARIANT_REQUEST, "Cannot handle component variants: invalid request.")               \
    X(VARIANT_SAVE_FAILED, "Could not save component variants. See the Engine log.")               \
    X(VARIANT_LOAD_FAILED, "Could not load component variants. See the Engine log.")               \
    X(VARIANTS_STOPPING, "Cannot handle component variants: application worker is stopping.")      \
    X(VARIANTS_SHUTDOWN, "Component variants are unavailable during shutdown.")                    \
    X(INVALID_WORKBENCH_REQUEST, "Cannot handle style workbench: invalid request.")                \
    X(WORKBENCH_UPDATE_FAILED, "Cannot update style workbench.")                                   \
    X(WORKBENCH_SAVE_FAILED, "Could not save the style workbench.")                                \
    X(WORKBENCH_STOPPING, "Cannot handle style workbench: application worker is stopping.")        \
    X(WORKBENCH_SHUTDOWN, "Style workbench is unavailable during shutdown.")                       \
    X(INVALID_WORKSPACE_REQUEST, "Cannot handle application workspace: invalid request.")          \
    X(WORKSPACE_UPDATE_FAILED, "Cannot update application workspace.")                             \
    X(WORKSPACE_SAVE_FAILED,                                                                       \
      "Could not save the application workspace. The saved workspace has been reloaded.")          \
    X(WORKSPACE_STOPPING, "Cannot handle application workspace: application worker is stopping.")  \
    X(WORKSPACE_SHUTDOWN, "Application workspace is unavailable during shutdown.")                 \
    X(INVALID_PREFERENCES_REQUEST, "Cannot handle application preferences: invalid request.")      \
    X(PREFERENCES_UPDATE_FAILED, "Cannot update application preferences.")                         \
    X(PREFERENCES_SAVE_FAILED, "Could not update application preferences. See the Engine log.")    \
    X(PREFERENCES_STOPPING,                                                                        \
      "Cannot handle application preferences: application worker is stopping.")                    \
    X(PREFERENCES_SHUTDOWN, "Application preferences are unavailable during shutdown.")            \
    X(INVALID_APPLICATION_STEP, "Cannot step application history: invalid request.")               \
    X(INVALID_COMBINED_STEP, "Cannot step combined history: invalid request.")                     \
    X(HISTORY_READ_CLOSED, "Cannot read application history: store is not open.")                  \
    X(PREFERENCE_STEP_FAILED, "Cannot step application preferences history.")                      \
    X(PREFERENCES_RESTORE_FAILED,                                                                  \
      "Could not restore application preferences. See the Engine log.")                            \
    X(PREFERENCE_RESULT_ENCODING,                                                                  \
      "Preferences were restored, but the history result could not be encoded. See the Engine "    \
      "log.")                                                                                      \
    X(PREFERENCE_STEP_STOPPING,                                                                    \
      "Cannot step application preferences history: application worker is stopping.")              \
    X(INVALID_CLOSING_STATUS_REQUEST, "Cannot request project closing statuses: invalid request.") \
    X(CLOSING_STATUS_STOPPING,                                                                     \
      "Cannot queue project closing statuses: Console worker is shutting down.")                   \
    X(INVALID_PROJECT_PREFERENCES_REQUEST, "Cannot handle project preferences: invalid request.")  \
    X(ACTIVE_PROJECT_CHANGED, "The active project changed.")                                       \
    X(PROJECT_PREFERENCES_UPDATE_FAILED, "Cannot update project preferences.")                     \
    X(PROJECT_PREFERENCES_SAVE_FAILED,                                                             \
      "Could not update project preferences. See the Engine log.")                                 \
    X(PROJECT_PREFERENCES_READ_FAILED, "Could not read project preferences. See the Engine log.")  \
    X(PROJECT_PREFERENCES_UNAVAILABLE,                                                             \
      "Cannot update project preferences: project is not active or unavailable.")                  \
    X(ACTIVE_PROJECT_UNAVAILABLE, "The active project is unavailable.")                            \
    X(INVALID_CREATE_SENDER, "Cannot create project: unsupported sender.")                         \
    X(INVALID_CREATE_REQUEST, "Cannot create project: invalid request.")                           \
    X(INVALID_CREATE_PATH, "Cannot create project: invalid absolute path.")                        \
    X(CREATE_STOPPING, "Cannot create project: application thread is shutting down.")              \
    X(LINKED_HISTORY_READ_FAILED, "Could not read linked style history.")                          \
    X(LINKED_HISTORY_RESTORE_FAILED,                                                               \
      "Could not restore linked styles and slots. See the Engine log.")                            \
    X(UNSYNCED_RENDERER_STYLES,                                                                    \
      "Cannot apply combined style history: renderer styles are unsynchronized.")                  \
    X(STYLE_CHANGES_PENDING, "Component styles have unsaved changes or are still synchronizing.")  \
    X(COMBINED_STYLE_FAILED, "Cannot apply combined application style history.")                   \
    X(STYLE_RESTORE_FAILED, "Could not restore application style history. See the Engine log.")    \
    X(UNSYNCED_RENDERER_WORKBENCH,                                                                 \
      "Cannot apply combined style workbench history: renderer workbench is unsynchronized.")      \
    X(WORKBENCH_CHANGES_PENDING, "Style workbench changes are unsaved or still synchronizing.")    \
    X(COMBINED_WORKBENCH_FAILED, "Cannot apply combined style workbench history.")                 \
    X(WORKBENCH_RESTORE_FAILED, "Could not restore style workbench history. Please try again.")    \
    X(COMBINED_WORKSPACE_FAILED, "Cannot apply combined application workspace history.")           \
    X(WORKSPACE_RESTORE_FAILED,                                                                    \
      "Could not restore application workspace history. Please try again.")                        \
    X(UNSUPPORTED_COMBINED_DOMAIN,                                                                 \
      "Cannot apply combined application history: unsupported domain.")                            \
    X(DOMAIN_RESTORE_FAILED, "The selected application history domain cannot be restored.")        \
    X(STALE_APPLICATION_SELECTION,                                                                 \
      "Cannot apply combined application history: selection is stale or unavailable.")             \
    X(APPLICATION_RESTORE_FAILED, "Could not restore application history. Please try again.")      \
    X(RESTORED_STORE_CLOSED, "Cannot read restored application history: store is not open.")       \
    X(RESTORED_HISTORY_READ_FAILED,                                                                \
      "Preferences were restored, but the history result could not be read.")                      \
    X(COMBINED_STEP_FAILED, "Cannot step combined history.")                                       \
    X(APPLICATION_HISTORY_READ_FAILED, "Could not read application history.")                      \
    X(RETRY_ACTIVE_PROJECT, "The active project changed. Please try again.")                       \
    X(PROJECT_HISTORY_READ_FAILED, "Could not read project history.")                              \
    X(MISSING_LAYOUT_REVISION, "The displayed layout revision is missing from project history.")   \
    X(PROJECT_HISTORY_SELECTION_FAILED, "Could not select project history.")                       \
    X(STALE_LAYOUT_REVISION, "The displayed layout no longer matches project history.")            \
    X(PROJECT_HISTORY_UNAVAILABLE, "Project history is unavailable.")                              \
    X(HISTORY_SELECTION_CHANGED, "History changed while selecting an action. Please try again.")   \
    X(PROJECT_UNDO_ORDER_FAILED, "Could not order the project undo. Please try again.")            \
    X(PROJECT_HISTORY_CHANGED, "Project history changed. Please try again.")                       \
    X(PROJECT_RESULT_READ_FAILED, "Project history changed, but its result could not be read.")    \
    X(HISTORY_SHUTDOWN, "Application history is unavailable during shutdown.")                     \
    X(PROJECT_REMOVE_WORKING_FAILED, "Could not remove the extracted working folder.")             \
    X(PROJECT_RESTORE_CONFLICT_FAILED,                                                             \
      "Could not restore the unselected project after opening failed.")                            \
    X(PROJECT_RELEASE_FAILED, "Could not release project after opening failed.")                   \
    X(PROJECT_WATCH_FAILED, "Cannot watch the project folder.")                                    \
    X(INVALID_PROJECT_RENAME, "Cannot rename project: invalid name.")                              \
    X(PROJECT_RENAME_PENDING, "Cannot rename project: a rename is already in progress.")           \
    X(PROJECT_RENAME_LOG_NOT_READY, "Cannot rename project: its log worker is not ready.")         \
    X(PROJECT_RENAME_LOG_UNAVAILABLE, "Cannot rename project: its log worker is unavailable.")     \
    X(PROJECT_FOLDER_REMOVED, "The project folder was removed or moved")                           \
    X(PROJECT_RENAME_FOLDER_FOLLOW_FAILED, "Could not rename the project to match its folder.")    \
    X(PROJECT_RENAME_DATABASE_FOLLOW_FAILED,                                                       \
      "Could not rename the project to match its database.")                                       \
    X(PROJECT_RENAME_TARGET_EXISTS, "Cannot rename project: destination already exists")           \
    X(PROJECT_DATABASE_MISSING, "Cannot rename project: its database file could not be found.")    \
    X(PROJECT_DATABASE_RENAME_TARGET_EXISTS,                                                       \
      "Cannot rename project: destination database already exists")                                \
    X(PROJECT_DATABASE_ROLLBACK_FAILED, "Could not restore the project database name.")            \
    X(PROJECT_FOLDER_ROLLBACK_FAILED, "Could not restore the project folder name.")                \
    X(PROJECT_ARCHIVE_ROLLBACK_FAILED, "Could not restore the project archive name.")              \
    X(PROJECT_MANAGER_OCCUPIED, "Cannot open project: manager already has a project.")             \
    X(PROJECT_DATABASE_INVALID, "Cannot open project: no valid Fray database.")                    \
    X(PROJECT_CREATE_DATABASE_FOUND,                                                               \
      "Cannot create project: the folder now contains a valid Fray database.")                     \
    X(PROJECT_CREATE_DATABASE_EXISTS, "Cannot create project: a database file already exists.")    \
    X(PROJECT_NO_DATABASE_CHOICE, "No database choice is pending.")                                \
    X(PROJECT_INVALID_DATABASE_CANDIDATE, "Not a database candidate")                              \
    X(PROJECT_RENAME_CLOSED, "Cannot rename project: project is closed or closing.")               \
    X(PROJECT_OPEN_STATE_CLOSED, "Cannot open state: project is closed or closing.")               \
    X(PROJECT_NAME_TYPE_INVALID, "project.info.name must be a string.")                            \
    X(PROJECT_SAVE_CLOSED, "Cannot save state: project is closed.")                                \
    X(PROJECT_LOAD_CLOSED, "Cannot load state: project is closed.")                                \
    X(PROJECT_CLOSE_PENDING, "Cannot close project: a close is already queued.")                   \
    X(PROJECT_CLOSE_QUEUE_STOPPED, "Cannot close project: the close queue is stopped.")            \
    X(PROJECT_PACKAGE_DEFAULT_INVALID, "Cannot close project: packageOnClose must be a boolean.")  \
    X(PROJECT_NOT_FOUND_OPEN, "The selected project no longer exists.")                            \
    X(PROJECT_DATABASE_AMBIGUOUS, "The project has multiple possible databases.")                  \
    X(PROJECT_PATH_INVALID, "The project path or request is invalid.")                             \
    X(PROJECT_OPEN_FAILED_REPLY, "Could not open the project. See the Engine log for details.")    \
    X(PROJECT_RESTORE_SESSION_INVALID, "Cannot restore projects: saved session is invalid.")       \
    X(PROJECT_RESTORE_IDENTITY_INVALID,                                                            \
      "Cannot restore projects: saved project identity or path is invalid.")                       \
    X(PROJECT_RESTORE_ACTIVE_INVALID, "Cannot restore projects: saved active project is invalid.") \
    X(PROJECT_RESTORE_QUEUE_STOPPED,                                                               \
      "Cannot queue project restoration: application worker is stopping.")                         \
    X(PROJECT_LAYOUT_READ_CLOSED, "Cannot read the saved layout: project is not open.")            \
    X(ACTIVE_PROJECT_QUEUE_STOPPED, "Cannot announce active project: project queue is stopped.")   \
    X(PROJECT_CLOSE_NOT_FOUND, "No matching project is open.")                                     \
    X(PROJECT_CLOSE_AMBIGUOUS, "Multiple projects have this name. Use the full path.")             \
    X(PROJECT_CLOSE_FAILED_REPLY, "Could not close the project. See the Engine log for details.")  \
    X(INVALID_PROJECT_COMMAND, "Cannot handle project message: expected a command.")               \
    X(INVALID_PROJECT_CLOSE_REQUEST, "Cannot close project: invalid request.")                     \
    X(INVALID_LAYOUT_REQUEST, "Cannot record layout: invalid request.")                            \
    X(PROJECT_LAYOUT_CLOSED, "Cannot record layout: project is not open.")                         \
    X(INVALID_PROJECT_HISTORY_STEP, "Cannot step history: invalid request.")                       \
    X(PROJECT_HISTORY_CLOSED, "Cannot step history: project is not open.")                         \
    X(UNSUPPORTED_PROJECT_COMMAND, "Cannot handle project message: unsupported command")           \
    X(PROJECT_RENAME_FAILED_REPLY, "Could not rename project. See the Engine log.")                \
    X(PROJECT_DATABASE_OCCUPIED_REPLY,                                                             \
      "A file already occupies the project database path; it was not overwritten.")                \
    X(SHUTDOWN_PROJECT_CLOSE_FAILED,                                                               \
      "Could not close the project. See the Engine log for details.")                              \
    X(PROJECT_ID_STATE_UNAVAILABLE,                                                                \
      "Cannot reassign project identity: project state is unavailable.")                           \
    X(PROJECT_DATABASE_PATH_OCCUPIED, "Cannot open project: its database path is occupied.")       \
    X(PROJECT_CREATE_DATABASE_FILE_FAILED,                                                         \
      "Cannot create project database without overwriting an existing file.")                      \
    X(PROJECT_CLOSE_EXCEPTION, "Cannot close project")                                             \
    X(PROJECT_PACKAGE_NOTIFICATION_FAILED, "Could not package project")                            \
    X(PROJECT_CLOSE_NOTIFICATION_FAILED, "Could not close project")                                \
    X(APPLICATION_LOCATION_FILE_INVALID,                                                           \
      "Cannot read application database location: invalid file.")                                  \
    X(APPLICATION_LOCATION_SIZE_INVALID,                                                           \
      "Cannot read application database location: invalid file size.")                             \
    X(APPLICATION_LOCATION_OPEN_FAILED, "Cannot open application database location.")              \
    X(APPLICATION_LOCATION_PATH_INVALID,                                                           \
      "Cannot read application database location: invalid path.")                                  \
    X(APPLICATION_FILE_INPUT_INVALID, "Cannot save application file: invalid name or contents.")   \
    X(APPLICATION_TEMPORARY_CREATE_FAILED, "Cannot create temporary application file")             \
    X(APPLICATION_TEMPORARY_REMOVE_FAILED, "Cannot remove temporary application file")             \
    X(APPLICATION_FILE_SAVE_FAILED, "Cannot save application file.")                               \
    X(APPLICATION_LOCATION_SAVE_PATH_INVALID,                                                      \
      "Cannot save application database location: invalid path.")                                  \
    X(STYLE_SAVE_INPUT_INVALID,                                                                    \
      "Cannot save application style file: invalid directory, filename, or contents.")             \
    X(APPLICATION_STYLES_DIRECTORY_FAILED, "Cannot create application styles directory")           \
    X(STYLE_SAVE_DESTINATION_INVALID,                                                              \
      "Cannot save application style file: destination is not a regular file.")                    \
    X(STYLE_LOAD_INPUT_INVALID,                                                                    \
      "Cannot load application style file: invalid directory, filename, or defaults.")             \
    X(STYLE_FILE_MISSING, "Cannot load application style file: file is missing.")                  \
    X(STYLE_LOAD_DESTINATION_INVALID,                                                              \
      "Cannot load application style file: destination is not a regular file.")                    \
    X(STYLE_FILE_SIZE_INVALID, "Cannot load application style file: invalid file size.")           \
    X(STYLE_FILE_OPEN_FAILED, "Cannot open application style file.")                               \
    X(STYLE_FILE_READ_FAILED, "Cannot read application style file.")                               \
    X(STYLE_HISTORY_STALE_OR_EXHAUSTED,                                                            \
      "Cannot save application styles: history is stale or exhausted.")                            \
    X(STYLE_RECOVERY_INIT_FAILED, "Cannot initialize style recovery")                              \
    X(STYLE_RECOVERY_READ_FAILED, "Cannot read style recovery")                                    \
    X(STYLE_RECOVERY_METADATA_INVALID, "Cannot read style recovery: invalid stored metadata.")     \
    X(STYLE_RECOVERY_CONTENTS_INVALID, "Cannot read style recovery: invalid contents.")            \
    X(STYLE_RECOVERY_PREPARE_FAILED, "Cannot prepare style recovery")                              \
    X(STYLE_RECOVERY_STAGE_FAILED, "Cannot stage style recovery")                                  \
    X(STYLE_RECOVERY_UPDATE_FAILED, "Cannot update style recovery")                                \
    X(IPC_DESTINATION, "Cannot route message: unsupported destination")                            \
    X(IPC_ACCEPT, "Cannot accept client")                                                          \
    X(IPC_POLL, "Shutdown timer failed")                                                           \
    X(IPC_PREFIX, "Invalid message prefix")                                                        \
    X(IPC_CLOSE_BUILD, "Cannot build Engine close command")                                        \
    X(IPC_CLOSE_PARSE, "Cannot parse Engine close command.")                                       \
    X(IPC_BUILD, "Cannot build message")                                                           \
    X(IPC_ROUTE, "Cannot send message")                                                            \
    X(IPC_PROCESS, "Message processing failed")                                                    \
    X(IPC_RECEIPT, "Cannot build Engine multicast receipt.")                                       \
    X(IPC_MULTICAST, "Cannot route multicast: invalid recipient list or control operation.")       \
    X(IPC_QUEUE_STOPPED, "Cannot send message: message thread is shutting down.")                  \
    X(IPC_EMPTY_FRAME, "Cannot send an empty frame pointer.")                                      \
    X(IPC_NOT_INITIALIZED, "Cannot send a message before IPC initialization.")                     \
    X(IPC_QUEUE_INCOMING, "Cannot queue message: message thread is shutting down.")                \
    X(IPC_CONFIGURED, "IPC application is already configured or unavailable.")                     \
    X(IPC_INIT, "IPC requires an application and can only initialize once before shutdown.")       \
    X(IPC_SERVER_STATE, "Cannot create a server before IPC initialization or after shutdown.")     \
    X(IPC_BIND, "Cannot create TCP server")                                                        \
    X(IPC_ALLOCATE, "Cannot allocate TCP server")                                                  \
    X(IPC_START, "Cannot start IPC before initialization or after shutdown.")                      \
    X(IPC_MONITOR, "Monitor timer failed")                                                         \
    X(IPC_WAIT, "Cannot wait for IPC before its workers have started.")                            \
    X(IPC_IDENTITY, "Cannot assign message UID")                                                   \
    X(IPC_RECIPIENT, "Cannot route multicast: unsupported recipient")                              \
    X(IPC_MULTICAST_ID, "Cannot handle multicast protocol message: unknown id=")                   \
    X(IPC_UNKNOWN_ID, "Cannot handle protocol message: unknown id=")                               \
    X(IPC_HEALTH, "Invalid health report from")                                                    \
    X(IPC_CLOSE_QUEUE, "Cannot queue Engine close command: message thread is stopped.")            \
    X(IPC_SESSION, "Cannot send a message without a session and frame.")                           \
    X(IPC_READ_PREFIX, "Failed to read message prefix")                                            \
    X(IPC_HEADER_SIZE, "Message header exceeds the protobuf size limit.")                          \
    X(IPC_READ_BODY, "Failed to read message body")                                                \
    X(IPC_WRITE, "Failed to write message")                                                        \
    X(IPC_NO_CLIENTS, "No clients are connected to receive the Engine close command on port")      \
    X(IPC_DRAIN, "Cannot monitor socket drain")                                                    \
    X(IPC_DRAIN_TIMEOUT, "Socket writes did not drain before the shutdown deadline.")              \
    X(IPC_NETWORK_JOIN, "Cannot join the IPC network worker.")                                     \
    X(IPC_MESSAGE_JOIN, "Cannot join the IPC message worker.")                                     \
    X(PROCESS_COMMAND_EMPTY, "Cannot spawn a process: empty command.")                             \
    X(PROCESS_ENVIRONMENT, "Cannot configure the child-process environment.")                      \
    X(PROCESS_CREATE_FAILED, "Failed to create the child process.")                                \
    X(FILE_CANNOT_LOCK_PROJECT, "Cannot lock project")                                             \
    X(FILE_CANNOT_REMOVE_PROJECT_LOCK, "Cannot remove project lock")                               \
    X(FILE_CANNOT_RELEASE_PROJECT_LOCK, "Cannot release project lock")                             \
    X(FILE_CANNOT_RESTORE_THE_UNSELECTED_PROJECT_S,                                                \
      "Cannot restore the unselected project's database name")                                     \
    X(FILE_CANNOT_RESTORE_THE_RENAMED_PROJECT_S,                                                   \
      "Cannot restore the renamed project's database name")                                        \
    X(FILE_CANNOT_RESTORE_THE_UNSELECTED_PROJECT_TO, "Cannot restore the unselected project to")   \
    X(FILE_CANNOT_CREATE_SNAPSHOTS_FOLDER, "Cannot create snapshots folder")                       \
    X(FILE_CANNOT_SNAPSHOT_PROJECT_DATABASE, "Cannot snapshot project database")                   \
    X(FILE_CANNOT_REMOVE, "Cannot remove")                                                         \
    X(FILE_CANNOT_RENAME_PROJECT, "Cannot rename project")                                         \
    X(FILE_THE_PREVIOUS_PROJECT_LOCK_COULD_NOT, "The previous project lock could not be removed")  \
    X(FILE_CANNOT_INSPECT_PROJECT_PATH, "Cannot inspect project path")                             \
    X(FILE_CANNOT_FIND_AN_UNUSED_PROJECT_PATH, "Cannot find an unused project path")               \
    X(FILE_CANNOT_RENAME, "Cannot rename")                                                         \
    X(FILE_CANNOT_RENAME_PROJECT_DATABASE_DESTINATION_ALREADY,                                     \
      "Cannot rename project database: destination already exists")                                \
    X(FILE_COULD_NOT_RESTORE_A_RENAMED_PROJECT,                                                    \
      "Could not restore a renamed project database file")                                         \
    X(FILE_CANNOT_OPEN_RENAMED_PROJECT_ARCHIVE_ZIP,                                                \
      "Cannot open renamed project archive (zip error")                                            \
    X(FILE_CANNOT_INSPECT_RENAMED_PROJECT_ARCHIVE, "Cannot inspect renamed project archive")       \
    X(FILE_CANNOT_RENAME_ARCHIVED_PROJECT_DATABASE, "Cannot rename archived project database")     \
    X(FILE_CANNOT_UPDATE_RENAMED_PROJECT_ARCHIVE, "Cannot update renamed project archive")         \
    X(FILE_CANNOT_OPEN_PROJECT_ARCHIVE_ZIP_ERROR, "Cannot open project archive (zip error")        \
    X(FILE_CANNOT_CREATE_PROJECT_FOLDER, "Cannot create project folder")                           \
    X(FILE_INVALID_PROJECT_ARCHIVE_ENTRY, "Invalid project archive entry")                         \
    X(FILE_UNSUPPORTED_PROJECT_ARCHIVE_ENTRY, "Unsupported project archive entry")                 \
    X(FILE_CANNOT_EXTRACT_PROJECT_ENTRY, "Cannot extract project entry")                           \
    X(FILE_CANNOT_READ_PROJECT_ENTRY, "Cannot read project entry")                                 \
    X(FILE_CANNOT_EXTRACT_PROJECT, "Cannot extract project")                                       \
    X(FILE_CANNOT_REMOVE_INCOMPLETE_PROJECT_FOLDER, "Cannot remove incomplete project folder")     \
    X(FILE_FILE_MANAGER_DESTROYED_WHILE_STATE_MANAGERS,                                            \
      "File manager destroyed while state managers are still using it")                            \
    X(FILE_CANNOT_OPEN_STATE_DIRECTORY_INVALID_DIRECTORY,                                          \
      "Cannot open state directory: invalid directory or database name")                           \
    X(FILE_CANNOT_OPEN_STATE_DIRECTORY, "Cannot open state directory")                             \
    X(FILE_CANNOT_OPEN_DATABASE_FILE_INVALID_PATH,                                                 \
      "Cannot open database file: invalid path or files already open")                             \
    X(FILE_CANNOT_OPEN_DATABASE_FILE_NOT_AN,                                                       \
      "Cannot open database file: not an existing regular file")                                   \
    X(FILE_CANNOT_OPEN_DATABASE_FILE_INVALID_PARENT,                                               \
      "Cannot open database file: invalid parent directory")                                       \
    X(FILE_CANNOT_ACCESS_PROJECT_FILE_PROJECT_IS,                                                  \
      "Cannot access project file: project is closed or path is invalid")                          \
    X(FILE_CANNOT_ACCESS_PROJECT_FILE_INVALID_OR,                                                  \
      "Cannot access project file: invalid or symbolic-link path")                                 \
    X(FILE_CANNOT_OPEN_PROJECT_INVALID_PATH_OR,                                                    \
      "Cannot open project: invalid path or project already open")                                 \
    X(FILE_CANNOT_RESOLVE_PROJECT_PATH, "Cannot resolve project path")                             \
    X(FILE_CANNOT_OPEN_PROJECT_INVALID_PROJECT_NAME, "Cannot open project: invalid project name")  \
    X(FILE_CANNOT_INSPECT_PROJECT_ARCHIVE, "Cannot inspect project archive")                       \
    X(FILE_CANNOT_INSPECT_PROJECT_FOLDER, "Cannot inspect project folder")                         \
    X(FILE_CANNOT_OPEN_A_SYMBOLIC_LINK_PROJECT, "Cannot open a symbolic-link project folder")      \
    X(FILE_CANNOT_INSPECT_PROJECT_AFTER_LOCKING, "Cannot inspect project after locking")           \
    X(FILE_CANNOT_RESOLVE_PROJECT_NAMING_CONFLICT, "Cannot resolve project naming conflict")       \
    X(FILE_COULD_NOT_RESTORE_THE_ORIGINAL_PROJECT,                                                 \
      "Could not restore the original project path after rename failed")                           \
    X(FILE_CANNOT_ARCHIVE_PROJECT_PROJECT_IS_CLOSED,                                               \
      "Cannot archive project: project is closed or state is still open")                          \
    X(FILE_CANNOT_CREATE_PROJECT_ARCHIVE_ZIP_ERROR, "Cannot create project archive (zip error")    \
    X(FILE_CANNOT_ARCHIVE_UNSUPPORTED_PROJECT_FILE, "Cannot archive unsupported project file")     \
    X(FILE_CANNOT_ARCHIVE_INVALID_PROJECT_PATH, "Cannot archive invalid project path")             \
    X(FILE_CANNOT_ARCHIVE_PROJECT, "Cannot archive project")                                       \
    X(FILE_CANNOT_SAVE_PROJECT_ARCHIVE, "Cannot save project archive")                             \
    X(FILE_CANNOT_CLOSE_PROJECT_PROJECT_IS_CLOSED,                                                 \
      "Cannot close project: project is closed or state is still open")                            \
    X(FILE_CANNOT_REMOVE_PROJECT_FOLDER_PROJECT_IS,                                                \
      "Cannot remove project folder: project is closed or state is still open")                    \
    X(FILE_CANNOT_CHECK_PROJECT_FOLDER_SAFETY, "Cannot check project folder safety")               \
    X(FILE_CANNOT_CHECK_HOME_DIRECTORY_SAFETY, "Cannot check home directory safety")               \
    X(FILE_PROJECT_WAS_ARCHIVED_BUT_THE_PROTECTED,                                                 \
      "Project was archived, but the protected working")                                           \
    X(FILE_PROJECT_WAS_ARCHIVED_BUT_ITS_WORKING,                                                   \
      "Project was archived, but its working folder could")                                        \
    X(STATE_CANNOT_ACCESS_STATE_ITS_FILE_MANAGER,                                                  \
      "Cannot access state: its file manager has been destroyed")                                  \
    X(STATE_FAILED_TO_CREATE_STATE_TABLE, "Failed to create state table")                          \
    X(STATE_FAILED_TO_CLOSE_STORE, "Failed to close store")                                        \
    X(STATE_FAILED_TO_ROLL_BACK_STORE_TRANSACTION, "Failed to roll back store transaction")        \
    X(STATE_STATE_KEY_MUST_BE_NONEMPTY_AND,                                                        \
      "State key must be nonempty and contain no null characters")                                 \
    X(STATE_FAILED_TO_INSPECT_STATE_TABLES, "Failed to inspect state tables")                      \
    X(STATE_CANNOT_OPEN_STORE, "Cannot open store")                                                \
    X(STATE_FAILED_TO_INSPECT_STATE_SCHEMA, "Failed to inspect state schema")                      \
    X(STATE_INVALID_STATE_TABLE_UNEXPECTED_COLUMN_IN, "Invalid state table: unexpected column in") \
    X(STATE_INVALID_STATE_SCHEMA_FOR, "Invalid state schema for")                                  \
    X(STATE_STATE_TABLE_NOT_FOUND, "State table not found")                                        \
    X(STATE_FAILED_TO, "Failed to")                                                                \
    X(STATE_CANNOT_SAVE_STATE_STORE_IS_NOT, "Cannot save state: store is not open")                \
    X(STATE_CANNOT_SAVE_A_NON_FINITE_FLOATING, "Cannot save a non-finite floating-point value")    \
    X(STATE_FAILED_TO_SAVE_STATE, "Failed to save state")                                          \
    X(STATE_CANNOT_LOAD_STATE_STORE_IS_NOT, "Cannot load state: store is not open")                \
    X(STATE_FAILED_TO_LOAD_STATE, "Failed to load state")                                          \
    X(STATE_STATE_KEY_NOT_FOUND, "State key not found")                                            \
    X(STATE_FAILED_TO_LOAD_STATE_INVALID_VALUE, "Failed to load state: invalid value type")        \
    X(STATE_CANNOT_LOAD_STATE_VALUE_TYPE_DOES, "Cannot load state: value type does not match")     \
    X(STATE_FAILED_TO_LOAD_STATE_INVALID_STORED, "Failed to load state: invalid stored value")     \
    X(STATE_CANNOT_OPEN_STATE_FILE_MANAGER_IS, "Cannot open state: file manager is not open")      \
    X(STATE_CANNOT_OPEN_STORE_INVALID_TABLE_OR,                                                    \
      "Cannot open store: invalid table or a database is already open")                            \
    X(STATE_CANNOT_OPEN_PROJECT_DATABASE_INVALID_FILE,                                             \
      "Cannot open project database: invalid file path")                                           \
    X(STATE_FAILED_TO_OPEN_STORE, "Failed to open store")                                          \
    X(STATE_FAILED_TO_BEGIN_STORE_INITIALIZATION, "Failed to begin store initialization")          \
    X(STATE_CANNOT_OPEN_STORE_REQUIRED_STATE_TABLE,                                                \
      "Cannot open store: required state table does not exist")                                    \
    X(STATE_FAILED_TO_COMMIT_STORE_INITIALIZATION, "Failed to commit store initialization")        \
    X(STATE_CANNOT_USE_THE_DATABASE_STORE_IS, "Cannot use the database: store is not open")        \
    X(STATE_CANNOT_CLOSE_STORE_NO_DATABASE_IS, "Cannot close store: no database is open")          \
    X(STATE_CANNOT_SAVE_STATE_STRING_VALUE_IS, "Cannot save state: string value is null")          \
    X(STATE_CANNOT_SAVE_STATE_INTEGER_IS_OUT, "Cannot save state: integer is out of range")        \
    X(STATE_CANNOT_INSPECT_STATE_STORE_IS_NOT, "Cannot inspect state: store is not open")          \
    X(STATE_FAILED_TO_INSPECT_STATE, "Failed to inspect state")                                    \
    X(STATE_CANNOT_LOAD_STATE_FLOATING_POINT_VALUE,                                                \
      "Cannot load state: floating-point value is out of range")                                   \
    X(STATE_CANNOT_LOAD_STATE_INTEGER_IS_OUT, "Cannot load state: integer is out of range")        \
    X(STATE_CANNOT_REMOVE_STATE_STORE_IS_NOT, "Cannot remove state: store is not open")            \
    X(STATE_FAILED_TO_REMOVE_STATE, "Failed to remove state")                                      \
    X(STATE_CANNOT_REMOVE_STATE_TABLE_STORE_IS, "Cannot remove state table: store is not open")    \
    X(STATE_FAILED_TO_REMOVE_STATE_TABLE, "Failed to remove state table")                          \
    X(STATE_CANNOT_RENAME_STATE_TABLE_STORE_IS,                                                    \
      "Cannot rename state table: store is not open or name is invalid")                           \
    X(STATE_CANNOT_RENAME_STATE_TABLE_DESTINATION_ALREADY,                                         \
      "Cannot rename state table: destination already exists")                                     \
    X(STATE_FAILED_TO_RENAME_STATE_TABLE, "Failed to rename state table")                          \
    X(HISTORY_FAILED_TO_PREPARE_HISTORY_STATEMENT, "Failed to prepare history statement")          \
    X(HISTORY_HISTORY_STATEMENT_FAILED, "History statement failed")                                \
    X(HISTORY_CANNOT_INSPECT_HISTORY_SCHEMA, "Cannot inspect history schema")                      \
    X(HISTORY_CANNOT_OPEN_HISTORY_EXISTING_JOURNAL_LACKS,                                          \
      "Cannot open history: existing journal lacks identities or ordering")                        \
    X(HISTORY_CANNOT_READ_HISTORY_NODE_IDENTITY_IS,                                                \
      "Cannot read history: node identity is missing")                                             \
    X(HISTORY_CANNOT_READ_HISTORY_NODE_IDENTITY_IS_2,                                              \
      "Cannot read history: node identity is invalid")                                             \
    X(HISTORY_CANNOT_RESERVE_HISTORY_ORDER_INVALID_ACTION,                                         \
      "Cannot reserve history order: invalid action identity")                                     \
    X(HISTORY_CANNOT_RESERVE_HISTORY_ORDER, "Cannot reserve history order")                        \
    X(HISTORY_FAILED_TO_READ_HISTORY, "Failed to read history")                                    \
    X(HISTORY_CANNOT_LOOK_UP_HISTORY_ORDER_INVALID,                                                \
      "Cannot look up history order: invalid action identity")                                     \
    X(HISTORY_CANNOT_LOOK_UP_HISTORY_ORDER, "Cannot look up history order")                        \
    X(HISTORY_CANNOT_RECORD_HISTORY_INVALID_DOMAIN_OR,                                             \
      "Cannot record history: invalid domain or revision")                                         \
    X(HISTORY_CANNOT_CLEAR_DOMAIN_REDO, "Cannot clear domain redo")                                \
    X(HISTORY_FAILED_TO_RECORD_HISTORY, "Failed to record history")                                \
    X(HISTORY_FAILED_TO_IDENTIFY_HISTORY_NODE, "Failed to identify history node")                  \
    X(HISTORY_FAILED_TO_MOVE_THE_HISTORY_HEAD, "Failed to move the history head")                  \
    X(HISTORY_CANNOT_SELECT_REDO, "Cannot select redo")                                            \
    X(HISTORY_CANNOT_SELECT_REDO_INVALID_UNDO_TICKET, "Cannot select redo: invalid undo ticket")   \
    X(HISTORY_FAILED_TO_READ_HISTORY_HEADS, "Failed to read history heads")                        \
    X(HISTORY_CANNOT_GROUP_HISTORY_INVALID_ACTIONS, "Cannot group history: invalid actions")       \
    X(HISTORY_CANNOT_GROUP_HISTORY_ACTIONS_CHANGED_OR,                                             \
      "Cannot group history: actions changed or are already grouped")                              \
    X(HISTORY_CANNOT_RESTORE_GROUPED_HISTORY_SELECTION_OR,                                         \
      "Cannot restore grouped history: selection or partner changed")                              \
    X(HISTORY_CANNOT_APPLY_HISTORY_STEP_INVALID_SELECTION,                                         \
      "Cannot apply history step: invalid selection")                                              \
    X(HISTORY_CANNOT_APPLY_HISTORY_STEP_DATABASE_CHANGED,                                          \
      "Cannot apply history step: database changed after selection")                               \
    X(HISTORY_CANNOT_APPLY_REDO_UNDO_TICKET_IS,                                                    \
      "Cannot apply redo: undo ticket is stale or unavailable")                                    \
    X(HISTORY_CANNOT_RECORD_UNDO_TICKET, "Cannot record undo ticket")                              \
    X(HISTORY_CANNOT_APPLY_HISTORY_STEP, "Cannot apply history step")                              \
    X(HISTORY_CANNOT_APPLY_HISTORY_STEP_SELECTION_IS,                                              \
      "Cannot apply history step: selection is stale or invalid")                                  \
    X(HISTORY_CANNOT_RESTORE_ONE_HALF_OF_A, "Cannot restore one half of a linked history action")  \
    X(HISTORY_CANNOT_RESET_HISTORY_INVALID_DOMAIN, "Cannot reset history: invalid domain")         \
    X(HISTORY_CANNOT_RESET_HISTORY_DOMAIN, "Cannot reset history domain")                          \
    X(HISTORY_CANNOT_MOVE_THE_HISTORY_HEAD_NO,                                                     \
      "Cannot move the history head: no such node in the domain")

        enum code : F_err
        {
#define X(name, desc) name,
            FRAY_ERROR_LIST
#undef X
        };

        inline constexpr const F_char* message(
            code err)
        {
            switch (err)
            {
#define X(name, desc)                                                                              \
    case code::name:                                                                               \
        return desc;
                FRAY_ERROR_LIST
#undef X
            default:
                return "Unknown error.";
            }
        }

        inline const F_char* description(
            code err)
        {
            static thread_local F_char buffer[128];
            snprintf(buffer,
                     sizeof(buffer),
                     "Error %lld: %s",
                     static_cast<F_longlong>(err),
                     message(err));
            return buffer;
        }

        inline const F_char* description(
            F_err err)
        {
            return description(static_cast<code>(err));
        }

    } // namespace errors
} // namespace fray

#endif
