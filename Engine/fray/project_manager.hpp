/**
 * @file
 * @brief Manages a project's files, state stores, watcher, and worker lifecycle.
 */
#ifndef FRAY_PROJECT_MANAGER_HPP
#define FRAY_PROJECT_MANAGER_HPP

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <functional>
#include <iomanip>
#include <memory>
#include <mutex>
#include <optional>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <type_traits>
#include <unordered_map>
#include <vector>

#include "file_manager.hpp"
#include "file_watcher.hpp"
#include "history_manager.hpp"
#include "state_manager.hpp"
#include "thread_manager.hpp"

namespace fray
{
    /**
     * @brief Result and optional response of handling a project message; defined by the project message handler.
     */
    struct ProjectMessageResult;
    namespace message { struct InData; }

    /**
     * @brief Chooses an existing candidate database or a new database when opening is ambiguous.
     */
    struct DatabaseChoice
    {
        /**
         * @brief True to create a new database instead of adopting a candidate.
         */
        bool createNew = false;
        /**
         * @brief Candidate database file stem without the .sqlite extension.
         */
        std::string name;

        /**
         * @brief Selects an existing database candidate.
         * @param candidate Candidate file stem without .sqlite.
         * @return Choice to adopt the candidate.
         */
        static DatabaseChoice use(
            const std::string& candidate) { return {false, candidate}; }
        /**
         * @brief Returns a choice to create a new database.
         */
        static DatabaseChoice create() { return {true, ""}; }
    };

    /**
     * @brief Owns a project’s files, state stores, watcher and registered threads.
     * Public operations synchronize their own mutable state unless they return a reference or expose queue-owned pendingStep. Opening, closing and file-change handling are intended for the project’s own thread; callers must keep borrowed references valid and coordinate their use.
     */
    class ProjectManager
    {
        friend class FrayManager;

        public:
            /** @brief The latest queued close and its result, once finished. */
            struct CloseStatus
            {
                bool closing;
                std::optional<F_err> result;
            };

            /** @brief The latest queued rename and its result, once finished. */
            struct RenameStatus
            {
                bool renaming;
                std::optional<F_err> result;
            };

            /**
             * @brief Checks whether a project name is a safe single relative component without a .fry suffix.
             * @param name Proposed project name.
             * @return True if valid; false otherwise.
             */
            static bool validProjectName(
                const std::string& name)
            {
                return files::FileManager::safeRelative(name) && name.find('/') == std::string::npos &&
                       name != "." && name != ".." &&
                       !(name.size() >= 4 && name.compare(name.size() - 4, 4, ".fry") == 0);
            }

        private:
            /**
             * @brief Protects project lifecycle, state map, file operations and callbacks; recursive for nested operations.
             */
            mutable std::recursive_mutex _mutex;
            /**
             * @brief Owns project paths, lock and archive operations, normally guarded by _mutex.
             */
            files::FileManager _files;
            /**
             * @brief Owns named state stores; map and lifetimes are guarded by _mutex.
             */
            std::unordered_map<std::string, std::unique_ptr<state::StateManager>> _states;
            /**
             * @brief Application identifier used when opening state stores, guarded by _mutex.
             */
            std::string _applicationId;
            /**
             * @brief Persistent project identifier used for logging and identity, guarded by _mutex.
             */
            std::string _projectId;
            /**
             * @brief Whether a project is open, readable without _mutex.
             */
            std::atomic<bool> _open{false};
            /**
             * @brief Whether an opening attempt is in progress, readable without _mutex.
             */
            std::atomic<bool> _opening{false};
            /** @brief Whether a managed close has been queued, readable without _mutex. */
            std::atomic<bool> _closePending{false};
            /**
             * @brief Whether close has begun and can be retried, guarded by _mutex.
             */
            bool _closing = false;
            /**
             * @brief Whether the current close attempt packages the project, guarded by _mutex.
             */
            bool _packageOnClose = false;
            /** @brief Packaging default captured for a newly created project. */
            std::optional<bool> _newProjectPackageDefault;
            /**
             * @brief Whether packaging already succeeded during a retriable close, guarded by _mutex.
             */
            bool _archiveComplete = false;
            /**
             * @brief Whether opening awaits a database choice, guarded by _mutex.
             */
            bool _pendingDatabase = false;
            /**
             * @brief Candidate database stems for a pending choice, guarded by _mutex.
             */
            std::vector<std::string> _candidates;

            /**
             * @brief Owns project folder watching and dispatch.
             */
            watch::FileWatcher _watcher;
            /**
             * @brief File identity used to recognize the project database across renames, guarded by _mutex.
             */
            watch::FileId _databaseId;
            /**
             * @brief Watcher subscription for project changes, or zero when absent.
             */
            watch::FileWatcher::Subscription _subscription = 0;
            /**
             * @brief Non-owning thread manager supplied at open; it must outlive registered threads.
             */
            threads::ThreadManager* _threads = nullptr;
            /**
             * @brief Shared project queue used to post watcher work.
             */
            std::shared_ptr<threads::TaskQueue> _queue;
            /**
             * @brief Protects registered-thread bookkeeping and thread-manager access in thread methods.
             */
            mutable std::mutex _threadMutex;
            /**
             * @brief IDs registered for this project, guarded by _threadMutex.
             */
            std::vector<threads::ThreadManager::Id> _registered;
            /**
             * @brief Registered watcher thread ID, or zero when none exists.
             */
            threads::ThreadManager::Id _watcherThread = 0;
            /**
             * @brief Owned callback invoked with the new working path while _mutex is held.
             */
            std::function<void(const std::filesystem::path&)> _onRenamed;
            /**
             * @brief Owned callback invoked when close starts while _mutex is held.
             */
            std::function<void()> _onClosing;
            /** @brief Coordinates the owned log session before project files are closed or packaged. */
            std::function<bool()> _prepareLogClose;
            /** @brief Rename arguments captured before the log worker suspends its session. */
            struct RenameRequest
            {
                std::string name;
                std::filesystem::path workspace;
                bool renameFolder;
                std::string databaseStem;
            };
            /** @brief Dispatches a managed rename to its log and project queues. */
            std::function<bool(RenameRequest)> _renameDispatcher;
            /** @brief Protects the observable rename status. */
            mutable std::mutex _renameStatusMutex;
            /** @brief Latest managed or standalone rename state, guarded by _renameStatusMutex. */
            std::optional<RenameStatus> _renameStatus;
            /** @brief True while a managed rename is in progress. */
            std::atomic<bool> _renamePending{false};
            /** @brief Watcher changes received while a rename is pending, guarded by _mutex. */
            std::vector<watch::Change> _renameChanges;
            /** @brief Protects the close dispatcher and the standalone close worker. */
            mutable std::mutex _closeDispatchMutex;
            /** @brief Manager-provided dispatcher for closing an owned project. */
            std::function<F_err(bool)> _closeDispatcher;
            /** @brief Latest close state, guarded by _closeDispatchMutex. */
            std::optional<CloseStatus> _closeStatus;
            /** @brief Queue used for asynchronous closes of standalone projects. */
            std::shared_ptr<threads::TaskQueue> _standaloneCloseQueue;
            /** @brief Worker draining the standalone close queue. */
            std::thread _standaloneCloseThread;

            /**
             * @brief Checks read-only for the current Fray state table and its key, type and value columns.
             * @param path Database file to inspect.
             * @return True if the query prepares successfully; false if opening or validation fails.
             */
            static bool looksLikeFrayDatabase(
                const std::filesystem::path& path)
            {
                sqlite3* db = nullptr;
                const std::string file = path.string();
                if (sqlite3_open_v2(file.c_str(), &db, SQLITE_OPEN_READONLY, nullptr) != SQLITE_OK)
                {
                    if (db != nullptr)
                        sqlite3_close(db);
                    return false;
                }
                sqlite3_stmt* statement = nullptr;
                const bool valid = sqlite3_prepare_v2(db, "SELECT key, type, value FROM fray_state_46726179 LIMIT 0",
                                                      -1, &statement, nullptr) == SQLITE_OK;
                sqlite3_finalize(statement);
                sqlite3_close(db);
                return valid;
            }

            /**
             * @brief Lists sorted stems of nonsymlink regular .sqlite files in a folder.
             * @param folder Directory to inspect.
             * @return Sorted stems collected before any directory iteration error.
             */
            static std::vector<std::string> databaseFiles(
                const std::filesystem::path& folder)
            {
                std::vector<std::string> stems;
                std::error_code error;
                std::filesystem::directory_iterator it(folder, error), end;
                for (; !error && it != end; it.increment(error))
                {
                    std::error_code entryError;
                    if (it->is_symlink(entryError) || !it->is_regular_file(entryError))
                        continue;
                    const auto& path = it->path();
                    if (path.extension() == ".sqlite" && !path.stem().empty())
                        stems.push_back(path.stem().string());
                }
                std::sort(stems.begin(), stems.end());
                return stems;
            }

            /**
             * @brief Finds the database by its recorded file identity, including after a rename.
             * Caller must hold _mutex.
             * @param folder Current project working folder.
             * @return Database file stem, or an empty string if no match exists.
             */
            std::string locateDatabase(
                const std::filesystem::path& folder) const
            {
                watch::FileId id;
                const std::string current = _files.projectName();
                if (watch::fileId(folder / (current + ".sqlite"), id) && (!_databaseId.valid() || id == _databaseId))
                    return current;
                for (const auto& stem : databaseFiles(folder))
                    if (watch::fileId(folder / (stem + ".sqlite"), id) && id == _databaseId)
                        return stem;
                return "";
            }

            /**
             * @brief Selects, snapshots or adopts a project database before opening state.
             * Caller must hold _mutex; multiple valid candidates leave a choice pending.
             * @return errors::NONE if ready; errors::DATABASE_CONFLICT for multiple candidates; errors::FAILED_OPEN_PROJECT on file failure.
             */
            F_err prepareDatabase()
            {
                const auto folder = _files.workingDirectory();
                const std::string name = _files.projectName();
                bool exists = false;
                if (!files::FileManager::pathExists(folder / (name + ".sqlite"), exists))
                    return errors::FAILED_OPEN_PROJECT;
                if (exists)
                    return _files.snapshotDatabase(name) ? errors::NONE : errors::FAILED_OPEN_PROJECT;
                std::vector<std::string> likely;
                for (const auto& stem : databaseFiles(folder))
                    if (looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                        likely.push_back(stem);
                if (likely.empty())
                    return errors::NONE;
                if (likely.size() == 1)
                    return _files.snapshotDatabase(likely.front()) &&
                           files::FileManager::renameFolderDatabase(folder, likely.front(), name)
                        ? errors::NONE : errors::FAILED_OPEN_PROJECT;
                _candidates = std::move(likely);
                _pendingDatabase = true;
                return errors::DATABASE_CONFLICT;
            }

            /**
             * @brief Rolls back an unsuccessful open, releases files and clears pending state.
             * Caller must hold _mutex; cleanup failures are logged.
             * @param removeExtracted Whether to remove an extracted working folder.
             */
            void abandon(
                bool removeExtracted)
            {
                if (removeExtracted && _files._extracted && _files.removeWorkingDirectory() != errors::NONE)
                    log::engineError("Could not remove the extracted working folder.");
                if (!_files.rollbackConflict())
                    log::engineError("Could not restore the unselected project after opening failed.");
                if (_files.close() != errors::NONE)
                    log::engineError("Could not release project after opening failed.");
                _applicationId.clear();
                _candidates.clear();
                _pendingDatabase = false;
                _opening = false;
            }

            /**
             * @brief Writes a default only if the state key is absent.
             * Runs on the opening thread through the state manager.
             * @tparam T Type of the default value.
             * @param state Open state store.
             * @param key Setting to check.
             * @param value Default to write if absent.
             * @return errors::NONE on success or an existing key; otherwise the state lookup or write error.
             */
            template<typename T>
            static F_err setDefault(
                state::StateManager& state,
                const std::string& key,
                const T& value)
            {
                F_bool exists = false;
                const F_err result = state.contains(key, exists);
                if (result != errors::NONE || exists)
                    return result;
                return state.set(key, value);
            }

            /**
             * @brief Generates a hexadecimal project identifier from random-device values.
             * @return Generated identifier string.
             */
            static std::string newProjectId()
            {
                std::random_device device;
                std::ostringstream out;
                out << std::hex << std::setfill('0');
                for (int part = 0; part < 4; ++part)
                    out << std::setw(8) << device();
                return out.str();
            }

            /**
             * @brief Persists a replacement identity for an open copied project.
             * @param id New reserved project identity.
             * @return NONE on success, otherwise a state error.
             */
            F_err reassignProjectId(
                const std::string& id)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (!_open || _states.find("Fray") == _states.end())
                {
                    log::engineError("Cannot reassign project identity: project state is unavailable.");
                    return errors::FAILED_SAVE_STATE;
                }
                const F_err result = _states.at("Fray")->set("project.info.id", id);
                if (result == errors::NONE)
                    _projectId = id;
                return result;
            }

            /**
             * @brief Adds missing application and project defaults without replacing existing settings.
             * Caller must hold _mutex.
             * @param state Open Fray state store.
             * @return errors::NONE on success, otherwise the first state error.
             */
            F_err applyDefaults(
                state::StateManager& state)
            {
                F_err result = errors::NONE;
                const auto apply = [&](const std::string& key, const auto& value)
                {
                    if (result == errors::NONE)
                        result = setDefault(state, key, value);
                };

                /* Application Info */
                apply("application.info.name", _applicationId);
                apply("application.info.engineVersion.major", 0);
                apply("application.info.engineVersion.minor", 0);
                apply("application.info.engineVersion.bug", 0);
                apply("application.info.uiVersion.major", 0);
                apply("application.info.uiVersion.minor", 0);
                apply("application.info.uiVersion.bug", 0);

                /* Project Info */
                apply("project.info.projectVersion.major", 0);
                apply("project.info.projectVersion.minor", 0);
                apply("project.info.projectVersion.bug", 0);

                /* Project Preferences */
                apply("project.preferences.packageOnClose", _newProjectPackageDefault.value_or(false));
                return result;
            }

            /**
             * @brief Opens Fray state, applies defaults, commits conflict resolution and starts watching.
             * Caller must hold _mutex; failure abandons the open attempt.
             * @return errors::NONE on success, errors::FAILED_OPEN_PROJECT on conflict commit failure, or a state error.
             */
            F_err finishOpen()
            {
                const bool snapshot = _files._extracted;
                auto state = std::make_unique<state::StateManager>();
                F_err result = state->open(_files, "Fray", _applicationId);
                if (result == errors::NONE)
                {
                    // The file name is the source of truth for the project name.
                    F_bool exists = false;
                    std::string stored;
                    result = state->contains("project.info.name", exists);
                    if (result == errors::NONE && exists)
                        result = state->get("project.info.name", stored);
                    if (result == errors::NONE && (!exists || stored != _files.projectName()))
                        result = state->set("project.info.name", _files.projectName());
                    if (result == errors::NONE)
                        result = applyDefaults(*state);
                    // Identifies the project across renames; generated once and stored with it.
                    if (result == errors::NONE)
                        result = setDefault(*state, "project.info.id", newProjectId());
                    if (result == errors::NONE)
                        result = state->get("project.info.id", _projectId);
                }
                if (result != errors::NONE)
                {
                    state.reset();
                    abandon(false);
                    return result;
                }
                if (!_files.commitConflict())
                {
                    state.reset();
                    abandon(false);
                    return errors::FAILED_OPEN_PROJECT;
                }
                _states.emplace("Fray", std::move(state));
                if (snapshot)
                    _files.removeArchive();
                watch::fileId(_files.workingDirectory() / (_files.projectName() + ".sqlite"), _databaseId);
                _open = true;
                _opening = false;
                startWatching();
                return errors::NONE;
            }

            /**
             * @brief Watches the project folder and, when configured, starts a watcher thread that posts to the project queue.
             * Caller must hold _mutex; watch failures are logged.
             */
            void startWatching()
            {
                if (!_watcher.watch(_files.workingDirectory()))
                {
                    log::engineError("Cannot watch the project folder.");
                    return;
                }
                _subscription = _watcher.subscribe(nullptr, [this](const watch::Change& change) { onChange(change); });
                if (_threads == nullptr)
                    return;
                std::weak_ptr<threads::TaskQueue> queue = _queue;
                _watcher.setNotify([this, queue]
                {
                    if (auto target = queue.lock())
                        target->post([this] { pump(); });
                });
                _watcherThread = registerThread("file-watcher", [this, queue](threads::StopToken token)
                {
                    _watcher.run(token, [this, queue]
                    {
                        if (auto target = queue.lock())
                            target->post([this] { restoreLock(); });
                    });
                });
            }

            /**
             * @brief Stops and joins the watcher thread, removes its subscription and unwatches the folder.
             * Called during close under _mutex; joining waits for the watcher thread to exit.
             */
            void stopWatching()
            {
                if (_watcherThread != 0)
                {
                    stopThread(_watcherThread);
                    _watcherThread = 0;
                }
                _watcher.setNotify(nullptr);
                if (_subscription != 0)
                {
                    _watcher.unsubscribe(_subscription);
                    _subscription = 0;
                }
                _watcher.unwatch();
            }

            /**
             * @brief Starts a rename while holding _mutex, or applies it directly for a standalone project.
             * @param request Captured project and filesystem rename details.
             * @return Dispatch result for managed projects, or the standalone rename result.
             */
            F_err startRename(
                RenameRequest request)
            {
                if (!validProjectName(request.name))
                {
                    log::engineError("Cannot rename project: invalid name.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (_renamePending)
                {
                    log::engineError("Cannot rename project: a rename is already in progress.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (!_renameDispatcher)
                {
                    {
                        std::lock_guard<std::mutex> closeLock(_closeDispatchMutex);
                        if (_closeDispatcher)
                        {
                            log::engineError("Cannot rename project: its log worker is not ready.");
                            return errors::FAILED_RENAME_PROJECT;
                        }
                    }
                    const F_err result = applyName(request.name, request.workspace,
                                                   request.renameFolder, request.databaseStem);
                    std::lock_guard<std::mutex> statusLock(_renameStatusMutex);
                    _renameStatus = RenameStatus{false, result};
                    return result;
                }
                {
                    std::lock_guard<std::mutex> statusLock(_renameStatusMutex);
                    _renamePending = true;
                    _renameStatus = RenameStatus{true, std::nullopt};
                }
                if (_renameDispatcher(std::move(request)))
                    return errors::NONE;
                finishRename(errors::FAILED_RENAME_PROJECT);
                log::engineError("Cannot rename project: its log worker is unavailable.");
                return errors::FAILED_RENAME_PROJECT;
            }

            /**
             * @brief Records the result of a queued rename.
             * @param result Rename or dispatch result.
             */
            void finishRename(
                F_err result)
            {
                std::lock_guard<std::mutex> lock(_renameStatusMutex);
                _renameStatus = RenameStatus{false, result};
                _renamePending = false;
            }

            /** @brief Replays watcher changes received while a rename was in progress. */
            void replayRenameChanges()
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                auto changes = std::move(_renameChanges);
                _renameChanges.clear();
                for (const auto& change : changes)
                    onChange(change);
            }

            /**
             * @brief Updates a queued rename for folder moves observed while its log was suspended.
             * Caller holds _mutex.
             * @param request Original rename request.
             * @return Request targeting the latest observed location.
             */
            RenameRequest refreshRenameRequest(
                RenameRequest request)
            {
                _watcher.poll();
                _watcher.dispatch();
                bool followsDatabase = request.renameFolder && !request.databaseStem.empty();
                for (const auto& change : _renameChanges)
                {
                    if (change.root && change.kind == watch::ChangeKind::Renamed &&
                        change.previousPath == request.workspace)
                    {
                        request.workspace = change.path;
                        request.databaseStem.clear();
                        if (followsDatabase)
                        {
                            request.renameFolder = false;
                            followsDatabase = false;
                        }
                        if (!request.renameFolder)
                            request.name = change.path.filename().string();
                    }
                    else if (followsDatabase && !change.root && change.kind == watch::ChangeKind::Renamed &&
                             !change.directory && change.id == _databaseId)
                    {
                        request.databaseStem = std::filesystem::path(change.relative).stem().string();
                        request.name = request.databaseStem;
                    }
                }
                return request;
            }

            /**
             * @brief Handles project folder and database rename events on the dispatching thread.
             * Takes _mutex and may rename project resources.
             * @param change Watcher event to inspect.
             */
            void onChange(
                const watch::Change& change)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (!_open || _closing)
                    return;
                if (_renamePending)
                {
                    if (change.root || (change.kind == watch::ChangeKind::Renamed && !change.directory &&
                                        change.id == _databaseId && change.relative.find('/') == std::string::npos &&
                                        std::filesystem::path(change.relative).extension() == ".sqlite"))
                        _renameChanges.push_back(change);
                    return;
                }
                if (_closePending)
                    return;
                if (change.root)
                {
                    if (change.kind == watch::ChangeKind::Removed)
                        log::engineError("The project folder was removed or moved: %s", change.previousPath.string().c_str());
                    else if (change.kind == watch::ChangeKind::Renamed &&
                             change.previousPath == _files.workingDirectory() &&
                             change.path.filename().string() != _files.projectName())
                    {
                        const std::string name = change.path.filename().string();
                        log::engineInfo("Project folder was renamed to %s.", name.c_str());
                        if (startRename({name, change.path, false, ""}) != errors::NONE)
                            log::engineError("Could not rename the project to match its folder.");
                    }
                    return;
                }
                if (change.kind != watch::ChangeKind::Renamed || change.directory || change.id != _databaseId ||
                    change.relative.find('/') != std::string::npos ||
                    std::filesystem::path(change.relative).extension() != ".sqlite")
                    return;
                const std::string stem = std::filesystem::path(change.relative).stem().string();
                watch::FileId current;
                if (stem == _files.projectName() ||
                    !watch::fileId(_files.workingDirectory() / change.relative, current) || current != _databaseId)
                    return;
                log::engineInfo("Project database was renamed to %s.sqlite.", stem.c_str());
                if (startRename({stem, _files.workingDirectory(), true, stem}) != errors::NONE)
                    log::engineError("Could not rename the project to match its database.");
            }

            /**
             * @brief Coordinates project folder, database, lock, archive and stored-name changes.
             * Caller must hold _mutex; locks each state store, closes and reopens connections, holds the watcher, and invokes the rename callback under _mutex. File failures trigger rollback attempts.
             * @param newName Desired project name.
             * @param workspace Current folder path, including an externally renamed folder.
             * @param renameFolder True to rename the folder; false if it was already renamed externally.
             * @param databaseStem Current database stem, or empty to locate it by identity.
             * @return errors::NONE on success; errors::FAILED_RENAME_PROJECT on validation, file or reopen failure, or a state write error.
             */
            F_err applyName(
                const std::string& newName,
                const std::filesystem::path& workspace,
                bool renameFolder,
                std::string databaseStem)
            {
                using Files = files::FileManager;
                const std::string oldName = _files.projectName();
                if (!validProjectName(newName))
                {
                    log::engineError("Cannot rename project: invalid name.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                _files._workspace = workspace;
                const auto parent = workspace.parent_path();
                const auto target = parent / newName;
                bool exists = false;
                if (renameFolder && (!Files::pathExists(target, exists) || exists))
                {
                    log::engineError("Cannot rename project: %s already exists.", target.string().c_str());
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (databaseStem.empty())
                    databaseStem = locateDatabase(workspace);
                if (databaseStem.empty())
                {
                    log::engineError("Cannot rename project: its database file could not be found.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (databaseStem != newName &&
                    (!Files::pathExists(workspace / (newName + ".sqlite"), exists) || exists))
                {
                    log::engineError("Cannot rename project: %s.sqlite already exists.", newName.c_str());
                    return errors::FAILED_RENAME_PROJECT;
                }
                Files::ProjectLock newLock;
                if (!_files.acquireRename(newName, newLock))
                    return errors::FAILED_RENAME_PROJECT;

                std::vector<std::unique_lock<std::recursive_mutex>> locks;
                std::vector<std::pair<std::string, state::StateManager*>> open;
                for (auto& entry : _states)
                {
                    locks.emplace_back(entry.second->mutex());
                    if (entry.second->isOpen())
                        open.emplace_back(entry.first, entry.second.get());
                }
                auto hold = _watcher.hold();
                const auto reopen = [&]
                {
                    bool ok = true;
                    for (auto& state : open)
                        if (!state.second->isOpen() && state.second->open(_files, state.first, _applicationId) != errors::NONE)
                            ok = false;
                    return ok;
                };
                // SQLite remembers file names (journal paths), so no connection stays open across a rename.
                for (auto& state : open)
                    if (state.second->close() != errors::NONE)
                    {
                        reopen();
                        Files::unlockProject(newLock);
                        return errors::FAILED_RENAME_PROJECT;
                    }

                const auto oldArchive = _files._archive;
                const auto newArchive = parent / (newName + ".fry");
                auto current = workspace;
                bool archiveMoved = false, folderMoved = false, databaseMoved = false;
                bool ok = true;
                if (_files._archiveExists)
                    archiveMoved = ok = Files::renameExclusive(oldArchive, newArchive);
                if (ok && renameFolder)
                {
                    folderMoved = ok = Files::renameExclusive(workspace, target);
                    if (ok)
                        current = target;
                }
                if (ok && databaseStem != newName)
                    databaseMoved = ok = Files::renameFolderDatabase(current, databaseStem, newName);
                if (!ok)
                {
                    if (databaseMoved && !Files::renameFolderDatabase(current, newName, databaseStem))
                        log::engineError("Could not restore the project database name.");
                    if (folderMoved && !Files::renameExclusive(target, workspace))
                        log::engineError("Could not restore the project folder name.");
                    if (archiveMoved && !Files::renameExclusive(newArchive, oldArchive))
                        log::engineError("Could not restore the project archive name.");
                    if (databaseStem != oldName && !Files::renameFolderDatabase(workspace, databaseStem, oldName))
                        log::engineError("Could not restore the project database name.");
                    Files::unlockProject(newLock);
                    reopen();
                    return errors::FAILED_RENAME_PROJECT;
                }

                _files.commitRename(newName, current, newLock);
                F_err result = reopen() ? errors::NONE : errors::FAILED_RENAME_PROJECT;
                if (result == errors::NONE)
                    result = _states.at("Fray")->set("project.info.name", newName);
                watch::fileId(current / (newName + ".sqlite"), _databaseId);
                _watcher.watch(current);
                log::engineInfo("Project renamed from %s to %s.", oldName.c_str(), newName.c_str());
                if (_onRenamed)
                    _onRenamed(current);
                return result;
            }

        public:
            /**
             * @brief Constructs an initially closed project manager.
             */
            ProjectManager() = default;
            /**
             * @brief Project managers cannot be copied.
             */
            ProjectManager(
                const ProjectManager&) = delete;
            /**
             * @brief Project managers cannot be copy-assigned.
             */
            ProjectManager& operator=(
                const ProjectManager&) = delete;

            /**
             * @brief Closes an open project or cancels a pending database choice, logging close failures.
             */
            ~ProjectManager()
            {
                if (_standaloneCloseQueue)
                    _standaloneCloseQueue->shutdown();
                if (_standaloneCloseThread.joinable())
                    _standaloneCloseThread.join();
                if (_open && closeNow() != errors::NONE)
                    log::engineError("Project could not be closed; check its archive and working folder.");
                else if (_pendingDatabase)
                    cancelOpen();
            }

            /**
             * @brief Opens or creates a project and its Fray state on the calling thread.
             * Intended for the project thread; takes _mutex, acquires project files and may start watching. A database conflict leaves an open attempt pending for resolveDatabase or cancelOpen.
             * @param path Project path to open or create.
             * @param applicationId Application identifier stored with state.
             * @param choice How to resolve a folder/archive conflict.
             * @param threads Optional borrowed thread manager, which must outlive its registered threads.
             * @param queue Optional shared project queue for watcher notifications.
             * @param mode Whether and how to open or create the project.
             * @param newProjectPackageDefault Optional application default used only for a newly created project.
             * @return errors::NONE on success; errors::DATABASE_CONFLICT if a database choice is needed; otherwise a file, validation or state error, including INVALID_PROJECT_DATABASE, PROJECT_DATABASE_OCCUPIED and PROJECT_FOLDER_EXISTS.
             */
            F_err open(
                const std::string& path,
                const std::string& applicationId,
                files::ConflictChoice choice = files::ConflictChoice::Ask,
                threads::ThreadManager* threads = nullptr,
                std::shared_ptr<threads::TaskQueue> queue = nullptr,
                files::OpenMode mode = files::OpenMode::OpenOrCreate,
                std::optional<bool> newProjectPackageDefault = std::nullopt)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (_open || _files.isOpen() || _pendingDatabase)
                {
                    log::engineError("Cannot open project: manager already has a project.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                _opening = true;
                _newProjectPackageDefault.reset();
                _threads = threads;
                _queue = std::move(queue);
                const F_err opened = _files.open(path, choice, mode, true);
                if (opened != errors::NONE)
                {
                    _opening = false;
                    return opened;
                }
                _applicationId = applicationId;
                if (mode == files::OpenMode::OpenExisting || mode == files::OpenMode::OpenSelected)
                {
                    const auto folder = _files.workingDirectory();
                    const auto named = folder / (_files.projectName() + ".sqlite");
                    bool namedExists = false;
                    if (!files::FileManager::pathExists(named, namedExists))
                    {
                        abandon(true);
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    bool valid = false;
                    if (namedExists)
                    {
                        std::error_code error;
                        const auto status = std::filesystem::symlink_status(named, error);
                        valid = !error && std::filesystem::is_regular_file(status) && looksLikeFrayDatabase(named);
                        if (!valid)
                        {
                            for (const auto& stem : databaseFiles(folder))
                            {
                                if (stem != _files.projectName() && looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                                {
                                    log::engineError("Cannot open project: its database path is occupied.");
                                    abandon(true);
                                    return errors::PROJECT_DATABASE_OCCUPIED;
                                }
                            }
                        }
                    }
                    else
                    {
                        for (const auto& stem : databaseFiles(folder))
                            if (looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                            {
                                valid = true;
                                break;
                            }
                    }
                    if (!valid)
                    {
                        log::engineError("Cannot open project: no valid Fray database.");
                        abandon(true);
                        return errors::INVALID_PROJECT_DATABASE;
                    }
                }
                if (mode == files::OpenMode::CreateInFolder || mode == files::OpenMode::CreateInFolderResolve)
                {
                    const auto folder = _files.workingDirectory();
                    for (const auto& stem : databaseFiles(folder))
                    {
                        if (looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                        {
                            log::engineError("Cannot create project: the folder now contains a valid Fray database.");
                            abandon(false);
                            return errors::PROJECT_FOLDER_EXISTS;
                        }
                    }
                    const auto database = folder / (_files.projectName() + ".sqlite");
                    for (const auto* suffix : {"", "-wal", "-shm", "-journal"})
                    {
                        bool exists = false;
                        if (!files::FileManager::pathExists(database.string() + suffix, exists))
                        {
                            abandon(false);
                            return errors::FAILED_OPEN_PROJECT;
                        }
                        if (exists)
                        {
                            log::engineError("Cannot create project: a database file already exists.");
                            abandon(false);
                            return errors::PROJECT_DATABASE_OCCUPIED;
                        }
                    }
#ifdef _WIN32
                    HANDLE created = CreateFileW(database.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                                 FILE_ATTRIBUTE_NORMAL, nullptr);
                    if (created == INVALID_HANDLE_VALUE || !CloseHandle(created))
#else
                    const int created = ::open(database.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                    if (created < 0 || ::close(created) != 0)
#endif
                    {
                        log::engineError("Cannot create project database without overwriting an existing file.");
                        abandon(false);
                        return errors::FAILED_OPEN_PROJECT;
                    }
                }
                const F_err prepared = mode == files::OpenMode::CreateInFolder ||
                                       mode == files::OpenMode::CreateInFolderResolve
                    ? errors::NONE : prepareDatabase();
                if (prepared == errors::DATABASE_CONFLICT)
                    return prepared;
                if (prepared != errors::NONE)
                {
                    abandon(true);
                    return prepared;
                }
                bool creating = mode == files::OpenMode::CreateNew || mode == files::OpenMode::CreateInFolder ||
                                mode == files::OpenMode::CreateInFolderResolve;
                if (mode == files::OpenMode::OpenOrCreate)
                {
                    bool exists = false;
                    if (!files::FileManager::pathExists(
                            _files.workingDirectory() / (_files.projectName() + ".sqlite"), exists))
                    {
                        abandon(true);
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    creating = !exists;
                }
                if (creating)
                    _newProjectPackageDefault = newProjectPackageDefault;
                return finishOpen();
            }

            /**
             * @brief Returns a locked copy of database stems offered after DATABASE_CONFLICT.
             */
            std::vector<std::string> databaseCandidates() const
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                return _candidates;
            }

            /**
             * @brief Resolves a pending database conflict and finishes opening under _mutex.
             * @param choice Candidate to adopt or instruction to create a new database.
             * @return errors::NONE on success; errors::FAILED_OPEN_PROJECT for no pending choice, invalid candidate or file failure; otherwise a finish-open state error.
             */
            F_err resolveDatabase(
                const DatabaseChoice& choice)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (!_pendingDatabase)
                {
                    log::engineError("No database choice is pending.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                if (!choice.createNew)
                {
                    if (std::find(_candidates.begin(), _candidates.end(), choice.name) == _candidates.end())
                    {
                        log::engineError("Not a database candidate: %s", choice.name.c_str());
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    if (!_files.snapshotDatabase(choice.name) ||
                        !files::FileManager::renameFolderDatabase(_files.workingDirectory(), choice.name,
                                                                  _files.projectName()))
                        return errors::FAILED_OPEN_PROJECT;
                }
                _pendingDatabase = false;
                _candidates.clear();
                return finishOpen();
            }

            /**
             * @brief Abandons a pending database choice under _mutex, removing an extracted folder but leaving the archive untouched.
             * @return errors::NONE if cancelled; errors::FAILED_OPEN_PROJECT if no choice is pending.
             */
            F_err cancelOpen()
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (!_pendingDatabase)
                {
                    log::engineError("No database choice is pending.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                abandon(true);
                return errors::NONE;
            }

            /**
             * @brief Marks the project as opening using an atomic flag.
             */
            void beginOpening() { _opening = true; }
            /**
             * @brief Returns whether the atomic opening flag is set.
             */
            bool isOpening() const { return _opening; }

            /**
             * @brief Registers and starts a project-owned thread under _threadMutex.
             * The thread is tagged with the project ID for logging; the project thread remains alive while registered threads run.
             * @param name Thread name suffix, prefixed with the project name.
             * @param body Owned thread function receiving its stop token.
             * @return Registered thread ID, or 0 if no thread manager was supplied.
             */
            threads::ThreadManager::Id registerThread(
                const std::string& name,
                std::function<void(threads::StopToken)> body)
            {
                std::lock_guard<std::mutex> lock(_threadMutex);
                if (_threads == nullptr)
                    return 0;
                const auto id = _threads->spawn(_files.projectName() + ":" + name,
                    [project = _projectId, body = std::move(body)](threads::StopToken token)
                    {
                        log::threadProject() = project;
                        body(std::move(token));
                    });
                _registered.push_back(id);
                return id;
            }

            /**
             * @brief Removes a thread from registration, requests its stop and joins it.
             * Releases _threadMutex before joining; do not call from the thread being joined or while holding a lock that thread needs to exit.
             * @param id Registered thread ID to stop and join.
             */
            void stopThread(
                threads::ThreadManager::Id id)
            {
                threads::ThreadManager* threads;
                {
                    std::lock_guard<std::mutex> lock(_threadMutex);
                    threads = _threads;
                    _registered.erase(std::remove(_registered.begin(), _registered.end(), id), _registered.end());
                }
                if (threads == nullptr)
                    return;
                threads->requestStop(id);
                threads->join(id);
            }

            /** @brief Requests cooperative termination of registered project threads without joining them. */
            void requestStopThreads()
            {
                std::lock_guard<std::mutex> lock(_threadMutex);
                if (_threads)
                    for (const auto id : _registered)
                        _threads->requestStop(id);
            }

            /**
             * @brief Returns whether any registered project thread is running, under _threadMutex.
             */
            bool hasThreads() const
            {
                std::lock_guard<std::mutex> lock(_threadMutex);
                if (_threads == nullptr)
                    return false;
                for (const auto id : _registered)
                    if (_threads->running(id))
                        return true;
                return false;
            }

            /**
             * @brief Replaces the callback invoked with the new working path after a rename.
             * Takes _mutex; the callback runs synchronously under _mutex and must not wait for work requiring it.
             * @param callback Owned callback, or empty to disable notification.
             */
            void setRenameCallback(
                std::function<void(const std::filesystem::path&)> callback)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                _onRenamed = std::move(callback);
            }

            /**
             * @brief Replaces the callback invoked at close start before packaging or deletion.
             * Takes _mutex; the callback runs synchronously under _mutex and must not wait for work requiring it.
             * @param callback Owned callback, or empty to disable notification.
             */
            void setClosingCallback(
                std::function<void()> callback)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                _onClosing = std::move(callback);
            }

            /**
             * @brief Installs the owner-provided asynchronous close dispatcher.
             * @param dispatcher Function accepting the forced-package flag and returning the dispatch result.
             */
            void setCloseDispatcher(
                std::function<F_err(bool)> dispatcher)
            {
                std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                _closeDispatcher = std::move(dispatcher);
            }

            /**
             * @brief Installs the owner-provided project-log close barrier.
             * @param callback Function returning true only when the log session is safely closed.
             */
            void setLogCloseBarrier(
                std::function<bool()> callback)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                _prepareLogClose = std::move(callback);
            }

            /**
             * @brief Returns a borrowed watcher reference; its lifetime is bounded by this manager.
             */
            watch::FileWatcher& watcher() { return _watcher; }

            /**
             * @brief Recreates a renamed or deleted project lock while open, under _mutex.
             */
            void restoreLock()
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (_open && !_closing)
                    _files.restoreLock();
            }

            /**
             * @brief Dispatches queued watcher events on the calling thread while open, under _mutex.
             */
            void pump()
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (_open && !_closing)
                    _watcher.dispatch();
            }

            /**
             * @brief Polls the watcher and dispatches changes on the calling thread.
             * @return errors::NONE; watcher handling logs errors independently.
             */
            F_err refreshFiles()
            {
                _watcher.poll();
                pump();
                return errors::NONE;
            }

            /**
             * @brief Requests a project rename; managed projects complete it on their queues.
             * @param newName Desired project name.
             * @return NONE when queued or unchanged; otherwise a validation, dispatch, or standalone rename error.
             */
            F_err rename(
                const std::string& newName)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                const log::ProjectScope tag(_projectId);
                if (!_open || _closing || _closePending)
                {
                    log::engineError("Cannot rename project: project is closed or closing.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (_renamePending)
                {
                    log::engineError("Cannot rename project: a rename is already in progress.");
                    return errors::FAILED_RENAME_PROJECT;
                }
                if (newName == _files.projectName())
                {
                    finishRename(errors::NONE);
                    return errors::NONE;
                }
                return startRename({newName, _files.workingDirectory(), true, ""});
            }

            /**
             * @brief Reads the most recent rename state without waiting for its work.
             * @return Rename state, or nullopt if no rename has been started.
             */
            std::optional<RenameStatus> renameStatus() const
            {
                std::lock_guard<std::mutex> lock(_renameStatusMutex);
                return _renameStatus;
            }

            /**
             * @brief Returns whether the atomic open flag is set.
             */
            bool isOpen() const { return _open; }
            /**
             * @brief Returns a copy of the current project name under _mutex.
             */
            std::string name() const
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                return _files.projectName();
            }
            /**
             * @brief Returns a copy of the persistent project ID under _mutex.
             */
            std::string id() const
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                return _projectId;
            }

            /**
             * @brief Undo/redo request waiting asynchronously for renderer-supplied revisions; used only on the project queue.
             */
            struct PendingStep
            {
                /**
                 * @brief True for redo; false for undo.
                 */
                bool redo = false;
                /**
                 * @brief Requested history domain, or empty to consider all domains.
                 */
                std::string domain;
                /**
                 * @brief Renderer layout revision from which to step.
                 */
                std::uint64_t fromRevision = 0;
                /** @brief Renderer instance that requested the step. */
                std::uint32_t rendererId = 0;
            };
            /**
             * @brief Pending asynchronous history step, accessed only on the project queue.
             */
            std::optional<PendingStep> pendingStep;

            /**
             * @brief Returns a copy of the application identifier under _mutex.
             */
            std::string applicationId() const
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                return _applicationId;
            }
            /**
             * @brief Returns a borrowed file manager reference; callers must coordinate access and lifetime.
             */
            files::FileManager& fileManager() { return _files; }

            /**
             * @brief Opens a named state store if not already open, under _mutex.
             * @param name State namespace to open.
             * @return errors::NONE on success or if already open; errors::FAILED_OPEN_STORE if closed or closing, otherwise the state open error.
             */
            F_err openState(
                const std::string& name)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                if (!_open || _closing)
                {
                    log::engineError("Cannot open state: project is closed or closing.");
                    return errors::FAILED_OPEN_STORE;
                }
                auto found = _states.find(name);
                if (found != _states.end() && found->second->isOpen())
                    return errors::NONE;
                auto manager = std::make_unique<state::StateManager>();
                const F_err result = manager->open(_files, name, _applicationId);
                if (result != errors::NONE)
                    return result;
                _states[name] = std::move(manager);
                return errors::NONE;
            }

            /**
             * @brief Returns a borrowed reference to an open named state store under _mutex.
             * The reference is invalidated when its store is replaced or the project closes; coordinate its lifetime with project operations.
             * @param name State namespace to look up.
             * @return Open state manager reference.
             * @throws std::out_of_range If the project or named store is not open.
             */
            state::StateManager& state(
                const std::string& name)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                const auto found = _states.find(name);
                if (!_open || found == _states.end() || !found->second->isOpen())
                    throw std::out_of_range("Project state manager is not open: " + name);
                return *found->second;
            }

            /**
             * @brief Returns a history manager borrowing the open Fray state store.
             * @throws std::out_of_range If Fray state is not open; the returned manager must not outlive that store.
             */
            history::HistoryManager history()
            {
                return history::HistoryManager(state("Fray"));
            }

            /**
             * @brief Writes Fray state under _mutex; project.info.name instead requests a project rename.
             * @tparam T Value type supported by the state store.
             * @param key State key to write.
             * @param value Value to persist; project.info.name requires a string-convertible value.
             * @return errors::NONE on success or rename dispatch; errors::FAILED_SAVE_STATE if closed or the name is not string-convertible; otherwise a rename or state write error such as errors::INVALID_STATE_KEY or errors::STATE_VALUE_OUT_OF_RANGE.
             */
            template<typename T>
            F_err set(
                const std::string& key,
                const T& value)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                const log::ProjectScope tag(_projectId);
                if (key == "project.info.name")
                {
                    // Renaming the project renames its folder and database too.
                    if constexpr (std::is_convertible_v<const T&, std::string>)
                        return rename(std::string(value));
                    log::engineError("project.info.name must be a string.");
                    return errors::FAILED_SAVE_STATE;
                }
                if (!_open || !_states.at("Fray")->isOpen())
                {
                    log::engineError("Cannot save state: project is closed.");
                    return errors::FAILED_SAVE_STATE;
                }
                return _states.at("Fray")->set(key, value);
            }

            /**
             * @brief Reads Fray state under _mutex.
             * @tparam T Expected value type.
             * @param key State key to read.
             * @param value Output receiving the decoded value.
             * @return errors::NONE on success; errors::FAILED_LOAD_STATE if closed or on other read failures; errors::INVALID_STATE_KEY, errors::STATE_NOT_FOUND, errors::STATE_TYPE_MISMATCH or errors::STATE_VALUE_OUT_OF_RANGE for invalid keys, absent data, type mismatches or out-of-range values.
             */
            template<typename T>
            F_err get(
                const std::string& key,
                T& value)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                const log::ProjectScope tag(_projectId);
                if (!_open || !_states.at("Fray")->isOpen())
                {
                    log::engineError("Cannot load state: project is closed.");
                    return errors::FAILED_LOAD_STATE;
                }
                return _states.at("Fray")->get(key, value);
            }

            /**
             * @brief Handles a close, layout-change or history-step message on the selected project queue.
             * Project operations must be serialized without waiting for the renderer to respond.
             * It validates and handles the command, returning a status and optional reply like a completed work order.
             * See fray::stepHistory for history navigation.
             * @param incoming Incoming framed request and payload.
             * @return Status and optional response frame; invalid or unsupported requests report errors::INVALID_MESSAGE, and history failures report errors::FAILED_HISTORY.
             */
            ProjectMessageResult handleProjectMessage(
                const message::InData& incoming);

            /**
             * @brief Requests a project close without waiting for it to finish.
             * Keep a standalone project alive until closeStatus() reports completion.
             * @param forcePackage Force packaging regardless of the stored preference.
             * @return NONE when queued, or FAILED_CLOSE_PROJECT if dispatch is rejected.
             */
            F_err close(
                bool forcePackage = false)
            {
                std::function<F_err(bool)> dispatcher;
                {
                    std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                    dispatcher = _closeDispatcher;
                    if (!dispatcher)
                    {
                        if (_closeStatus && _closeStatus->closing)
                        {
                            log::engineError("Cannot close project: a close is already queued.");
                            return errors::FAILED_CLOSE_PROJECT;
                        }
                        if (!_standaloneCloseQueue)
                        {
                            auto worker = std::make_shared<threads::TaskQueue>();
                            std::thread thread([worker] { worker->run(); });
                            _standaloneCloseQueue = std::move(worker);
                            _standaloneCloseThread = std::move(thread);
                        }
                        _closeStatus = CloseStatus{true, std::nullopt};
                        if (!_standaloneCloseQueue->post([this, forcePackage]
                        {
                            F_err result = errors::FAILED_CLOSE_PROJECT;
                            try
                            {
                                result = closeNow(forcePackage);
                            }
                            catch (const std::exception& error)
                            {
                                log::engineError("Cannot close project: %s", error.what());
                            }
                            std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                            _closeStatus = CloseStatus{false, result};
                        }))
                        {
                            _closeStatus = CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
                            log::engineError("Cannot close project: the close queue is stopped.");
                            return errors::FAILED_CLOSE_PROJECT;
                        }
                        return errors::NONE;
                    }
                }
                return dispatcher(forcePackage);
            }

            /**
             * @brief Reads the most recent direct or managed close state.
             * @return The close state, or nullopt if no close has been queued.
             */
            std::optional<CloseStatus> closeStatus() const
            {
                std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                return _closeStatus;
            }

        private:
            /**
             * @brief Stops watching, closes stores and releases or packages the project under _mutex.
             * Intended for the project thread; invokes the closing callback before packaging or deletion. Failed closes can be retried.
             * @param forcePackage Force packaging regardless of the stored preference.
             * @param packaged Optional output set on success to whether packaging occurred.
             * @param leaveWorkingFolder Ignore the stored packaging preference when rejecting a restored identity.
             * @return errors::NONE on success; errors::FAILED_SAVE_PROJECT on archive failure; errors::FAILED_CLOSE_PROJECT for other close failures or a closed project.
             */
            F_err closeNow(
                bool forcePackage = false,
                bool* packaged = nullptr,
                bool leaveWorkingFolder = false)
            {
                std::lock_guard<std::recursive_mutex> lock(_mutex);
                const log::ProjectScope tag(_projectId);
                if (!_open)
                {
                    log::engineError("Cannot close project: project is not open.");
                    return errors::FAILED_CLOSE_PROJECT;
                }
                stopWatching();
                if (_prepareLogClose && !_prepareLogClose())
                    return errors::FAILED_CLOSE_PROJECT;
                if (_onClosing)
                    _onClosing();
                if (!_closing)
                {
                    if (openState("Fray") != errors::NONE)
                        return errors::FAILED_CLOSE_PROJECT;
                    auto& state = *_states.at("Fray");
                    F_bool exists = false;
                    if (state.contains("project.preferences.packageOnClose", exists) != errors::NONE)
                        return errors::FAILED_CLOSE_PROJECT;
                    _packageOnClose = false;
                    if (!forcePackage && !leaveWorkingFolder && exists &&
                        state.get("project.preferences.packageOnClose", _packageOnClose) != errors::NONE)
                    {
                        log::engineError("Cannot close project: packageOnClose must be a boolean.");
                        return errors::FAILED_CLOSE_PROJECT;
                    }
                    if (forcePackage)
                        _packageOnClose = true;
                    _closing = true;
                }
                else if (forcePackage)
                    _packageOnClose = true;
                for (auto& entry : _states)
                    if (entry.second->isOpen() && entry.second->close() != errors::NONE)
                        return errors::FAILED_CLOSE_PROJECT;
                if (_packageOnClose && !_archiveComplete)
                {
                    if (_files.save() != errors::NONE)
                        return errors::FAILED_SAVE_PROJECT;
                    _archiveComplete = true;
                }
                if (_packageOnClose && _files.removeWorkingDirectory() != errors::NONE)
                    return errors::FAILED_CLOSE_PROJECT;
                if (_files.close() != errors::NONE)
                    return errors::FAILED_CLOSE_PROJECT;
                if (packaged)
                    *packaged = _packageOnClose;
                _states.clear();
                _applicationId.clear();
                _open = false;
                _closing = false;
                _packageOnClose = false;
                _archiveComplete = false;
                return errors::NONE;
            }
    };
}

#endif
