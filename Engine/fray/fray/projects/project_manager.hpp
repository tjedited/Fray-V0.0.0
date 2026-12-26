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

#include "../../utilities/file_manager.hpp"
#include "../../utilities/file_watcher.hpp"
#include "../../storage/history_manager.hpp"
#include "../../storage/state_manager.hpp"
#include "../../threads/thread.hpp"

namespace fray
{
    namespace message
    {
        struct InData;
    }
} // namespace fray

namespace fray::projects
{
    inline constexpr const F_char* layoutDomain = "layout:default";
    inline constexpr F_size maxLayoutBytes = 1024 * 1024;

    struct ProjectMessageResult;

    struct DatabaseChoice
    {
        F_bool createNew = false;
        std::string name;

        static DatabaseChoice use(
            const std::string& candidate)
        {
            return {false, candidate};
        }
        static DatabaseChoice create()
        {
            return {true, ""};
        }
    };

    class ProjectManager
    {
        friend class ProjectRegistry;

        public:
        struct CloseStatus
        {
            F_bool closing;
            std::optional<F_err> result;
        };

        struct RenameStatus
        {
            F_bool renaming;
            std::optional<F_err> result;
        };

        static F_bool validProjectName(
            const std::string& name)
        {
            return files::FileManager::safeRelative(name) && name.find('/') == std::string::npos &&
                   name != "." && name != ".." &&
                   !(name.size() >= 4 && name.compare(name.size() - 4, 4, ".fry") == 0);
        }

        private:
        mutable std::recursive_mutex _mutex;
        files::FileManager _files;
        std::unordered_map<std::string, std::unique_ptr<state::StateManager>> _states;
        std::string _applicationId;
        std::string _projectId;
        inline static std::atomic<F_ulonglong> _nextOpeningId{1};
        const F_ulonglong _openingId = _nextOpeningId++;
        std::atomic<F_bool> _open{false};
        std::atomic<F_bool> _opening{false};
        std::atomic<F_bool> _closePending{false};
        F_bool _closing = false;
        F_bool _packageOnClose = false;
        std::optional<F_bool> _newProjectPackageDefault;
        F_bool _archiveComplete = false;
        F_bool _pendingDatabase = false;
        std::vector<std::string> _candidates;

        watch::FileWatcher _watcher;
        watch::FileId _databaseId;
        watch::FileWatcher::Subscription _subscription = 0;
        std::shared_ptr<threads::TaskQueue> _queue;
        mutable std::mutex _threadMutex;
        std::vector<threads::Id> _registered;
        threads::Id _watcherThread = 0;
        std::function<F_void(const std::filesystem::path&)> _onRenamed;
        std::function<F_void()> _onClosing;
        std::function<F_bool()> _prepareLogClose;
        struct RenameRequest
        {
            std::string name;
            std::filesystem::path workspace;
            F_bool renameFolder;
            std::string databaseStem;
        };
        std::function<F_bool(RenameRequest)> _renameDispatcher;
        mutable std::mutex _renameStatusMutex;
        std::optional<RenameStatus> _renameStatus;
        std::atomic<F_bool> _renamePending{false};
        std::vector<watch::Change> _renameChanges;
        mutable std::mutex _closeDispatchMutex;
        std::function<F_err(F_bool)> _closeDispatcher;
        std::optional<CloseStatus> _closeStatus;
        std::shared_ptr<threads::TaskQueue> _standaloneCloseQueue;
        std::thread _standaloneCloseThread;

        static F_bool looksLikeFrayDatabase(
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
            const F_bool valid =
                sqlite3_prepare_v2(db,
                                   "SELECT key, type, value FROM fray_state_46726179 LIMIT 0",
                                   -1,
                                   &statement,
                                   nullptr) == SQLITE_OK;
            sqlite3_finalize(statement);
            sqlite3_close(db);
            return valid;
        }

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

        std::string locateDatabase(
            const std::filesystem::path& folder) const
        {
            watch::FileId id;
            const std::string current = _files.projectName();
            if (watch::fileId(folder / (current + ".sqlite"), id) &&
                (!_databaseId.valid() || id == _databaseId))
                return current;
            for (const auto& stem : databaseFiles(folder))
                if (watch::fileId(folder / (stem + ".sqlite"), id) && id == _databaseId)
                    return stem;
            return "";
        }

        F_err prepareDatabase()
        {
            const auto folder = _files.workingDirectory();
            const std::string name = _files.projectName();
            F_bool exists = false;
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
                               files::FileManager::renameFolderDatabase(
                                   folder, likely.front(), name)
                           ? errors::NONE
                           : errors::FAILED_OPEN_PROJECT;
            _candidates = std::move(likely);
            _pendingDatabase = true;
            return errors::DATABASE_CONFLICT;
        }

        F_void abandon(
            F_bool removeExtracted)
        {
            if (removeExtracted && _files._extracted)
                WRN(_files.removeWorkingDirectory(), errors::PROJECT_REMOVE_WORKING_FAILED);
            if (!_files.rollbackConflict())
                logs::engineError("%s",
                                  errors::description(errors::PROJECT_RESTORE_CONFLICT_FAILED));
            WRN(_files.close(), errors::PROJECT_RELEASE_FAILED);
            _applicationId.clear();
            _candidates.clear();
            _pendingDatabase = false;
            _opening = false;
        }

        template <typename T>
        static F_err setDefault(
            state::StateManager& state, const std::string& key, const T& value)
        {
            F_bool exists = false;
            ERR(state.contains(key, exists));
            if (exists)
                return errors::NONE;
            ERR(state.set(key, value));
            return errors::NONE;
        }

        static std::string newProjectId()
        {
            std::random_device device;
            std::ostringstream out;
            out << std::hex << std::setfill('0');
            for (F_long part = 0; part < 4; ++part)
                out << std::setw(8) << device();
            return out.str();
        }

        F_err reassignProjectId(
            const std::string& id)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (!_open || _states.find("Fray") == _states.end())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_ID_STATE_UNAVAILABLE));
                return errors::FAILED_SAVE_STATE;
            }
            ERR(_states.at("Fray")->set("project.info.id", id));
            _projectId = id;
            return errors::NONE;
        }

        F_err applyDefaults(
            state::StateManager& state)
        {
            const auto apply = [&](const std::string& key, const auto& value) -> F_err
            {
                ERR(setDefault(state, key, value));
                return errors::NONE;
            };

            /* Application Info */
            ERR(apply("application.info.name", _applicationId));
            ERR(apply("application.info.engineVersion.major", 0));
            ERR(apply("application.info.engineVersion.minor", 0));
            ERR(apply("application.info.engineVersion.bug", 0));
            ERR(apply("application.info.uiVersion.major", 0));
            ERR(apply("application.info.uiVersion.minor", 0));
            ERR(apply("application.info.uiVersion.bug", 0));

            /* Project Info */
            ERR(apply("project.info.projectVersion.major", 0));
            ERR(apply("project.info.projectVersion.minor", 0));
            ERR(apply("project.info.projectVersion.bug", 0));

            /* Project Preferences */
            ERR(apply("project.preferences.packageOnClose",
                      _newProjectPackageDefault.value_or(false)));
            return errors::NONE;
        }

        F_err finishOpen()
        {
            const F_bool snapshot = _files._extracted;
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
                const auto cleanup = [this, &state](F_err)
                {
                    state.reset();
                    abandon(false);
                };
                ERR(result, errors::FAILED_OPEN_PROJECT, cleanup);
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
            watch::fileId(_files.workingDirectory() / (_files.projectName() + ".sqlite"),
                          _databaseId);
            _open = true;
            _opening = false;
            startWatching();
            return errors::NONE;
        }

        F_void startWatching()
        {
            if (!_watcher.watch(_files.workingDirectory()))
            {
                logs::engineError("%s", errors::description(errors::PROJECT_WATCH_FAILED));
                return;
            }
            _subscription = _watcher.subscribe(
                nullptr, [this](const watch::Change& change) { onChange(change); });
            if (!_queue)
                return;
            std::weak_ptr<threads::TaskQueue> queue = _queue;
            _watcher.setNotify(
                [this, queue]
                {
                    if (auto target = queue.lock())
                        target->post([this] { pump(); });
                });
            _watcherThread =
                registerThread("file-watcher",
                               [this, queue](threads::StopToken token)
                               {
                                   _watcher.run(token,
                                                [this, queue]
                                                {
                                                    if (auto target = queue.lock())
                                                        target->post([this] { restoreLock(); });
                                                });
                               });
        }

        F_void stopWatching()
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

        F_err startRename(
            RenameRequest request)
        {
            if (!validProjectName(request.name))
            {
                logs::engineError("%s", errors::description(errors::INVALID_PROJECT_RENAME));
                return errors::FAILED_RENAME_PROJECT;
            }
            if (_renamePending)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_RENAME_PENDING));
                return errors::FAILED_RENAME_PROJECT;
            }
            if (!_renameDispatcher)
            {
                {
                    std::lock_guard<std::mutex> closeLock(_closeDispatchMutex);
                    if (_closeDispatcher)
                    {
                        logs::engineError(
                            "%s", errors::description(errors::PROJECT_RENAME_LOG_NOT_READY));
                        return errors::FAILED_RENAME_PROJECT;
                    }
                }
                const auto recordFailure = [this](F_err result)
                {
                    std::lock_guard<std::mutex> lock(_renameStatusMutex);
                    _renameStatus = RenameStatus{false, result};
                };
                ERR(applyName(request.name,
                              request.workspace,
                              request.renameFolder,
                              request.databaseStem),
                    errors::FAILED_RENAME_PROJECT,
                    recordFailure);
                std::lock_guard<std::mutex> statusLock(_renameStatusMutex);
                _renameStatus = RenameStatus{false, errors::NONE};
                return errors::NONE;
            }
            {
                std::lock_guard<std::mutex> statusLock(_renameStatusMutex);
                _renamePending = true;
                _renameStatus = RenameStatus{true, std::nullopt};
            }
            if (_renameDispatcher(std::move(request)))
                return errors::NONE;
            finishRename(errors::FAILED_RENAME_PROJECT);
            logs::engineError("%s", errors::description(errors::PROJECT_RENAME_LOG_UNAVAILABLE));
            return errors::FAILED_RENAME_PROJECT;
        }

        F_void finishRename(
            F_err result)
        {
            std::lock_guard<std::mutex> lock(_renameStatusMutex);
            _renameStatus = RenameStatus{false, result};
            _renamePending = false;
        }

        F_void replayRenameChanges()
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            auto changes = std::move(_renameChanges);
            _renameChanges.clear();
            for (const auto& change : changes)
                onChange(change);
        }

        RenameRequest refreshRenameRequest(
            RenameRequest request)
        {
            _watcher.poll();
            _watcher.dispatch();
            F_bool followsDatabase = request.renameFolder && !request.databaseStem.empty();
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
                else if (followsDatabase && !change.root &&
                         change.kind == watch::ChangeKind::Renamed && !change.directory &&
                         change.id == _databaseId)
                {
                    request.databaseStem = std::filesystem::path(change.relative).stem().string();
                    request.name = request.databaseStem;
                }
            }
            return request;
        }

        F_void onChange(
            const watch::Change& change)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (!_open || _closing)
                return;
            if (_renamePending)
            {
                if (change.root ||
                    (change.kind == watch::ChangeKind::Renamed && !change.directory &&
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
                    logs::engineError("%s %s",
                                      errors::description(errors::PROJECT_FOLDER_REMOVED),
                                      change.previousPath.string().c_str());
                else if (change.kind == watch::ChangeKind::Renamed &&
                         change.previousPath == _files.workingDirectory() &&
                         change.path.filename().string() != _files.projectName())
                {
                    const std::string name = change.path.filename().string();
                    logs::engineInfo("Project folder was renamed to %s.", name.c_str());
                    WRN(startRename({name, change.path, false, ""}),
                        errors::PROJECT_RENAME_FOLDER_FOLLOW_FAILED);
                }
                return;
            }
            if (change.kind != watch::ChangeKind::Renamed || change.directory ||
                change.id != _databaseId || change.relative.find('/') != std::string::npos ||
                std::filesystem::path(change.relative).extension() != ".sqlite")
                return;
            const std::string stem = std::filesystem::path(change.relative).stem().string();
            watch::FileId current;
            if (stem == _files.projectName() ||
                !watch::fileId(_files.workingDirectory() / change.relative, current) ||
                current != _databaseId)
                return;
            logs::engineInfo("Project database was renamed to %s.sqlite.", stem.c_str());
            WRN(startRename({stem, _files.workingDirectory(), true, stem}),
                errors::PROJECT_RENAME_DATABASE_FOLLOW_FAILED);
        }

        F_err applyName(
            const std::string& newName,
            const std::filesystem::path& workspace,
            F_bool renameFolder,
            std::string databaseStem)
        {
            using Files = files::FileManager;
            const std::string oldName = _files.projectName();
            if (!validProjectName(newName))
            {
                logs::engineError("%s", errors::description(errors::INVALID_PROJECT_RENAME));
                return errors::FAILED_RENAME_PROJECT;
            }
            _files._workspace = workspace;
            const auto parent = workspace.parent_path();
            const auto target = parent / newName;
            F_bool exists = false;
            if (renameFolder && (!Files::pathExists(target, exists) || exists))
            {
                logs::engineError("%s %s",
                                  errors::description(errors::PROJECT_RENAME_TARGET_EXISTS),
                                  target.string().c_str());
                return errors::FAILED_RENAME_PROJECT;
            }
            if (databaseStem.empty())
                databaseStem = locateDatabase(workspace);
            if (databaseStem.empty())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_DATABASE_MISSING));
                return errors::FAILED_RENAME_PROJECT;
            }
            if (databaseStem != newName &&
                (!Files::pathExists(workspace / (newName + ".sqlite"), exists) || exists))
            {
                logs::engineError(
                    "%s %s.sqlite",
                    errors::description(errors::PROJECT_DATABASE_RENAME_TARGET_EXISTS),
                    newName.c_str());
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
                F_bool ok = true;
                for (auto& state : open)
                    if (!state.second->isOpen())
                    {
                        const F_err status =
                            state.second->open(_files, state.first, _applicationId);
                        WRN(status);
                        if (status != errors::NONE)
                            ok = false;
                    }
                return ok;
            };
            // SQLite remembers file names (journal paths), so no connection stays open across a
            // rename.
            for (auto& state : open)
            {
                const F_err closeStatus = state.second->close();
                if (closeStatus != errors::NONE)
                {
                    WRN(closeStatus);
                    reopen();
                    Files::unlockProject(newLock);
                    return errors::FAILED_RENAME_PROJECT;
                }
            }

            const auto oldArchive = _files._archive;
            const auto newArchive = parent / (newName + ".fry");
            auto current = workspace;
            F_bool archiveMoved = false, folderMoved = false, databaseMoved = false;
            F_bool ok = true;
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
                    logs::engineError(
                        "%s", errors::description(errors::PROJECT_DATABASE_ROLLBACK_FAILED));
                if (folderMoved && !Files::renameExclusive(target, workspace))
                    logs::engineError("%s",
                                      errors::description(errors::PROJECT_FOLDER_ROLLBACK_FAILED));
                if (archiveMoved && !Files::renameExclusive(newArchive, oldArchive))
                    logs::engineError("%s",
                                      errors::description(errors::PROJECT_ARCHIVE_ROLLBACK_FAILED));
                if (databaseStem != oldName &&
                    !Files::renameFolderDatabase(workspace, databaseStem, oldName))
                    logs::engineError(
                        "%s", errors::description(errors::PROJECT_DATABASE_ROLLBACK_FAILED));
                Files::unlockProject(newLock);
                reopen();
                return errors::FAILED_RENAME_PROJECT;
            }

            _files.commitRename(newName, current, newLock);
            F_err result = reopen() ? errors::NONE : errors::FAILED_RENAME_PROJECT;
            if (result == errors::NONE)
            {
                result = _states.at("Fray")->set("project.info.name", newName);
                WRN(result);
            }
            watch::fileId(current / (newName + ".sqlite"), _databaseId);
            _watcher.watch(current);
            logs::engineInfo("Project renamed from %s to %s.", oldName.c_str(), newName.c_str());
            if (_onRenamed)
                _onRenamed(current);
            return result;
        }

        public:
        ProjectManager() = default;
        ProjectManager(
            const ProjectManager&) = delete;
        ProjectManager& operator=(
            const ProjectManager&) = delete;

        ~ProjectManager()
        {
            if (_standaloneCloseQueue)
                _standaloneCloseQueue->shutdown();
            if (_standaloneCloseThread.joinable())
                _standaloneCloseThread.join();
            if (_open)
                WRN(closeNow(), errors::SHUTDOWN_PROJECT_CLOSE_FAILED);
            else if (_pendingDatabase)
                WRN(cancelOpen());
        }

        F_err open(
            const std::string& path,
            const std::string& applicationId,
            files::ConflictChoice choice = files::ConflictChoice::Ask,
            std::shared_ptr<threads::TaskQueue> queue = nullptr,
            files::OpenMode mode = files::OpenMode::OpenOrCreate,
            std::optional<F_bool> newProjectPackageDefault = std::nullopt)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (_open || _files.isOpen() || _pendingDatabase)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_MANAGER_OCCUPIED));
                return errors::FAILED_OPEN_PROJECT;
            }
            _opening = true;
            _newProjectPackageDefault.reset();
            _queue = std::move(queue);
            const F_err opened = _files.open(path, choice, mode, true);
            if (opened != errors::NONE)
            {
                const auto resetOpening = [this](F_err) { _opening = false; };
                ERR(opened, errors::FAILED_OPEN_PROJECT, resetOpening);
            }
            _applicationId = applicationId;
            if (mode == files::OpenMode::OpenExisting || mode == files::OpenMode::OpenSelected)
            {
                const auto folder = _files.workingDirectory();
                const auto named = folder / (_files.projectName() + ".sqlite");
                F_bool namedExists = false;
                if (!files::FileManager::pathExists(named, namedExists))
                {
                    abandon(true);
                    return errors::FAILED_OPEN_PROJECT;
                }
                F_bool valid = false;
                if (namedExists)
                {
                    std::error_code error;
                    const auto status = std::filesystem::symlink_status(named, error);
                    valid = !error && std::filesystem::is_regular_file(status) &&
                            looksLikeFrayDatabase(named);
                    if (!valid)
                    {
                        for (const auto& stem : databaseFiles(folder))
                        {
                            if (stem != _files.projectName() &&
                                looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                            {
                                logs::engineError(
                                    "%s",
                                    errors::description(errors::PROJECT_DATABASE_PATH_OCCUPIED));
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
                    logs::engineError("%s", errors::description(errors::PROJECT_DATABASE_INVALID));
                    abandon(true);
                    return errors::INVALID_PROJECT_DATABASE;
                }
            }
            if (mode == files::OpenMode::CreateInFolder ||
                mode == files::OpenMode::CreateInFolderResolve)
            {
                const auto folder = _files.workingDirectory();
                for (const auto& stem : databaseFiles(folder))
                {
                    if (looksLikeFrayDatabase(folder / (stem + ".sqlite")))
                    {
                        logs::engineError(
                            "%s", errors::description(errors::PROJECT_CREATE_DATABASE_FOUND));
                        abandon(false);
                        return errors::PROJECT_FOLDER_EXISTS;
                    }
                }
                const auto database = folder / (_files.projectName() + ".sqlite");
                for (const auto* suffix : {"", "-wal", "-shm", "-journal"})
                {
                    F_bool exists = false;
                    if (!files::FileManager::pathExists(database.string() + suffix, exists))
                    {
                        abandon(false);
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    if (exists)
                    {
                        logs::engineError(
                            "%s", errors::description(errors::PROJECT_CREATE_DATABASE_EXISTS));
                        abandon(false);
                        return errors::PROJECT_DATABASE_OCCUPIED;
                    }
                }
#ifdef _WIN32
                HANDLE created = CreateFileW(database.c_str(),
                                             GENERIC_WRITE,
                                             0,
                                             nullptr,
                                             CREATE_NEW,
                                             FILE_ATTRIBUTE_NORMAL,
                                             nullptr);
                if (created == INVALID_HANDLE_VALUE || !CloseHandle(created))
#else
                const F_long created =
                    ::open(database.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                if (created < 0 || ::close(created) != 0)
#endif
                {
                    logs::engineError(
                        "%s", errors::description(errors::PROJECT_CREATE_DATABASE_FILE_FAILED));
                    abandon(false);
                    return errors::FAILED_OPEN_PROJECT;
                }
            }
            const F_err prepared = mode == files::OpenMode::CreateInFolder ||
                                           mode == files::OpenMode::CreateInFolderResolve
                                       ? errors::NONE
                                       : prepareDatabase();
            if (prepared == errors::DATABASE_CONFLICT)
                return prepared;
            if (prepared != errors::NONE)
            {
                const auto rollback = [this](F_err) { abandon(true); };
                ERR(prepared, errors::FAILED_OPEN_PROJECT, rollback);
            }
            F_bool creating = mode == files::OpenMode::CreateNew ||
                              mode == files::OpenMode::CreateInFolder ||
                              mode == files::OpenMode::CreateInFolderResolve;
            if (mode == files::OpenMode::OpenOrCreate)
            {
                F_bool exists = false;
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
            ERR(finishOpen());
            return errors::NONE;
        }

        std::vector<std::string> databaseCandidates() const
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            return _candidates;
        }

        F_err resolveDatabase(
            const DatabaseChoice& choice)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (!_pendingDatabase)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_NO_DATABASE_CHOICE));
                return errors::FAILED_OPEN_PROJECT;
            }
            if (!choice.createNew)
            {
                if (std::find(_candidates.begin(), _candidates.end(), choice.name) ==
                    _candidates.end())
                {
                    logs::engineError(
                        "%s %s",
                        errors::description(errors::PROJECT_INVALID_DATABASE_CANDIDATE),
                        choice.name.c_str());
                    return errors::FAILED_OPEN_PROJECT;
                }
                if (!_files.snapshotDatabase(choice.name) ||
                    !files::FileManager::renameFolderDatabase(
                        _files.workingDirectory(), choice.name, _files.projectName()))
                    return errors::FAILED_OPEN_PROJECT;
            }
            _pendingDatabase = false;
            _candidates.clear();
            ERR(finishOpen());
            return errors::NONE;
        }

        F_err cancelOpen()
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (!_pendingDatabase)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_NO_DATABASE_CHOICE));
                return errors::FAILED_OPEN_PROJECT;
            }
            abandon(true);
            return errors::NONE;
        }

        F_void beginOpening()
        {
            _opening = true;
        }
        F_bool isOpening() const
        {
            return _opening;
        }

        threads::Id registerThread(
            const std::string& name, std::function<F_void(threads::StopToken)> body)
        {
            std::lock_guard<std::mutex> lock(_threadMutex);
            const auto id = threads::spawn(
                _files.projectName() + ":" + name,
                [project = _projectId, body = std::move(body)](threads::StopToken token)
                {
                    logs::currentLogSource() = {logs::LogSourceKind::project, project};
                    body(std::move(token));
                });
            _registered.push_back(id);
            return id;
        }

        F_void stopThread(
            threads::Id id)
        {
            {
                std::lock_guard<std::mutex> lock(_threadMutex);
                const auto found = std::find(_registered.begin(), _registered.end(), id);
                if (found == _registered.end())
                    return;
                _registered.erase(found);
            }
            threads::requestStop(id);
            threads::join(id);
        }

        F_void requestStopThreads()
        {
            std::lock_guard<std::mutex> lock(_threadMutex);
            for (const auto id : _registered)
                threads::requestStop(id);
        }

        F_bool hasThreads() const
        {
            std::lock_guard<std::mutex> lock(_threadMutex);
            for (const auto id : _registered)
                if (threads::running(id))
                    return true;
            return false;
        }

        F_void setRenameCallback(
            std::function<F_void(const std::filesystem::path&)> callback)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            _onRenamed = std::move(callback);
        }

        F_void setClosingCallback(
            std::function<F_void()> callback)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            _onClosing = std::move(callback);
        }

        F_void setCloseDispatcher(
            std::function<F_err(F_bool)> dispatcher)
        {
            std::lock_guard<std::mutex> lock(_closeDispatchMutex);
            _closeDispatcher = std::move(dispatcher);
        }

        F_void setLogCloseBarrier(
            std::function<F_bool()> callback)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            _prepareLogClose = std::move(callback);
        }

        watch::FileWatcher& watcher()
        {
            return _watcher;
        }

        F_void restoreLock()
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (_open && !_closing)
                _files.restoreLock();
        }

        F_void pump()
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (_open && !_closing)
                _watcher.dispatch();
        }

        F_err refreshFiles()
        {
            _watcher.poll();
            pump();
            return errors::NONE;
        }

        F_err rename(
            const std::string& newName)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            const logs::LogScope tag({logs::LogSourceKind::project, _projectId});
            if (!_open || _closing || _closePending)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_RENAME_CLOSED));
                return errors::FAILED_RENAME_PROJECT;
            }
            if (_renamePending)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_RENAME_PENDING));
                return errors::FAILED_RENAME_PROJECT;
            }
            if (newName == _files.projectName())
            {
                finishRename(errors::NONE);
                return errors::NONE;
            }
            ERR(startRename({newName, _files.workingDirectory(), true, ""}));
            return errors::NONE;
        }

        std::optional<RenameStatus> renameStatus() const
        {
            std::lock_guard<std::mutex> lock(_renameStatusMutex);
            return _renameStatus;
        }

        F_bool isOpen() const
        {
            return _open;
        }
        std::string name() const
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            return _files.projectName();
        }
        std::string id() const
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            return _projectId;
        }

        struct PendingStep
        {
            F_bool redo = false;
            std::string domain;
            F_ulonglong fromRevision = 0;
            F_ulong rendererId = 0;
            std::string undoUid;
        };
        std::optional<PendingStep> pendingStep;

        std::string applicationId() const
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            return _applicationId;
        }
        files::FileManager& fileManager()
        {
            return _files;
        }

        F_err openState(
            const std::string& name)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            if (!_open || _closing)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_OPEN_STATE_CLOSED));
                return errors::FAILED_OPEN_STORE;
            }
            auto found = _states.find(name);
            if (found != _states.end() && found->second->isOpen())
                return errors::NONE;
            auto manager = std::make_unique<state::StateManager>();
            ERR(manager->open(_files, name, _applicationId));
            _states[name] = std::move(manager);
            return errors::NONE;
        }

        state::StateManager& state(
            const std::string& name)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            const auto found = _states.find(name);
            if (!_open || found == _states.end() || !found->second->isOpen())
                throw std::out_of_range("Project state manager is not open: " + name);
            return *found->second;
        }

        history::HistoryManager history()
        {
            return history::HistoryManager(state("Fray"));
        }

        template <typename T>
        F_err set(
            const std::string& key, const T& value)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            const logs::LogScope tag({logs::LogSourceKind::project, _projectId});
            if (key == "project.info.name")
            {
                // Renaming the project renames its folder and database too.
                if constexpr (std::is_convertible_v<const T&, std::string>)
                {
                    ERR(rename(std::string(value)));
                    return errors::NONE;
                }
                logs::engineError("%s", errors::description(errors::PROJECT_NAME_TYPE_INVALID));
                return errors::FAILED_SAVE_STATE;
            }
            if (!_open || !_states.at("Fray")->isOpen())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_SAVE_CLOSED));
                return errors::FAILED_SAVE_STATE;
            }
            ERR(_states.at("Fray")->set(key, value));
            return errors::NONE;
        }

        template <typename T>
        F_err get(
            const std::string& key, T& value)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            const logs::LogScope tag({logs::LogSourceKind::project, _projectId});
            if (!_open || !_states.at("Fray")->isOpen())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_LOAD_CLOSED));
                return errors::FAILED_LOAD_STATE;
            }
            ERR(_states.at("Fray")->get(key, value));
            return errors::NONE;
        }

        ProjectMessageResult handleProjectMessage(
            const message::InData& incoming, const std::string& actionUid = "");

        F_err close(
            F_bool forcePackage = false)
        {
            std::function<F_err(F_bool)> dispatcher;
            {
                std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                dispatcher = _closeDispatcher;
                if (!dispatcher)
                {
                    if (_closeStatus && _closeStatus->closing)
                    {
                        logs::engineError("%s", errors::description(errors::PROJECT_CLOSE_PENDING));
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
                    if (!_standaloneCloseQueue->post(
                            [this, forcePackage]
                            {
                                F_err result = errors::FAILED_CLOSE_PROJECT;
                                try
                                {
                                    result = closeNow(forcePackage);
                                }
                                catch (const std::exception& error)
                                {
                                    logs::engineError(
                                        "%s %s",
                                        errors::description(errors::PROJECT_CLOSE_EXCEPTION),
                                        error.what());
                                }
                                std::lock_guard<std::mutex> lock(_closeDispatchMutex);
                                _closeStatus = CloseStatus{false, result};
                            }))
                    {
                        _closeStatus = CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
                        logs::engineError("%s",
                                          errors::description(errors::PROJECT_CLOSE_QUEUE_STOPPED));
                        return errors::FAILED_CLOSE_PROJECT;
                    }
                    return errors::NONE;
                }
            }
            ERR(dispatcher(forcePackage));
            return errors::NONE;
        }

        std::optional<CloseStatus> closeStatus() const
        {
            std::lock_guard<std::mutex> lock(_closeDispatchMutex);
            return _closeStatus;
        }

        private:
        F_err closeNow(
            F_bool forcePackage = false,
            F_bool* packaged = nullptr,
            F_bool leaveWorkingFolder = false)
        {
            std::lock_guard<std::recursive_mutex> lock(_mutex);
            const logs::LogScope tag({logs::LogSourceKind::project, _projectId});
            if (!_open)
            {
                logs::engineError("%s", errors::description(errors::CLOSE_PROJECT_NOT_OPEN));
                return errors::FAILED_CLOSE_PROJECT;
            }
            stopWatching();
            if (_prepareLogClose && !_prepareLogClose())
                return errors::FAILED_CLOSE_PROJECT;
            if (_onClosing)
                _onClosing();
            if (!_closing)
            {
                ERR(openState("Fray"));
                auto& state = *_states.at("Fray");
                F_bool exists = false;
                ERR(state.contains("project.preferences.packageOnClose", exists));
                _packageOnClose = false;
                if (!forcePackage && !leaveWorkingFolder && exists)
                {
                    ERR(state.get("project.preferences.packageOnClose", _packageOnClose),
                        errors::PROJECT_PACKAGE_DEFAULT_INVALID);
                }
                if (forcePackage)
                    _packageOnClose = true;
                _closing = true;
            }
            else if (forcePackage)
                _packageOnClose = true;
            for (auto& entry : _states)
                if (entry.second->isOpen())
                    ERR(entry.second->close());
            if (_packageOnClose && !_archiveComplete)
            {
                ERR(_files.save());
                _archiveComplete = true;
            }
            if (_packageOnClose)
                ERR(_files.removeWorkingDirectory());
            ERR(_files.close());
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
} // namespace fray::projects

#endif
