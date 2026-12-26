#ifndef FRAY_PROJECT_REGISTRY_HPP
#define FRAY_PROJECT_REGISTRY_HPP

#include "project_manager.hpp"
#include "../application/application_state_manager.hpp"

#include <algorithm>
#include <functional>
#include <optional>
#include <unordered_set>
#include <utility>

namespace fray::projects
{
    class ProjectRegistry
    {
        public:
            enum class OpeningDecision
            {
                resolve,
                cancel
            };

            struct OpeningDecisionStatus
            {
                OpeningDecision action;
                std::optional<F_err> result;
            };

            struct OpeningOrigin
            {
                ProcessKind sender;
                F_ulong senderId;
                F_ulonglong requestId;
                F_bool creating;
            };

            struct OpeningStatus
            {
                std::string path;
                std::optional<F_err> result;
                std::optional<OpeningOrigin> origin;
                F_bool restoring = false;
                F_bool remainsOpen = false;
            };

            using RenameNotifier = std::function<
                F_void(const std::string& id, const std::string& path, const std::string& name)>;

        private:
            struct Entry
            {
                std::shared_ptr<projects::ProjectManager> project;
                std::shared_ptr<threads::TaskQueue> queue;
                threads::Id thread = 0;
                std::optional<logs::LogSource> logSource;
                std::string path;
                std::string id;
                std::optional<F_size> restoreOrder;
            };

            struct ShutdownEntry
            {
                Entry entry;
                F_bool closeAttempted = false;
                F_bool cancelAttempted = false;
                F_bool threadsStopRequested = false;
                F_bool logStopping = false;
            };

            std::mutex& _mutex;
            ApplicationStateManager& _state;
            const std::string& _applicationId;
            logs::LogFunctions* const& _logFunctions;
            const F_bool& _initialized;
            const F_bool& _shutdown;
            ShutdownPhase& _shutdownPhase;
            inline static thread_local ProjectRegistry* _acceptedApplicationTask = nullptr;
            std::unordered_map<projects::ProjectManager*, ShutdownEntry> _shutdownEntries;
            ProjectSession _shutdownSession;
            F_bool _shutdownSessionCaptured = false;
            std::function<F_void(const std::string& id, const std::string& path, const std::string& name)>
                _renameNotifier;
            std::function<F_void(const std::string& id)> _renameFailureNotifier;
            std::function<F_void(const std::string& openingTag, const std::string& id)>
                _logResolvedNotifier;
            std::function<F_void(const std::string& name,
                               const std::string& id,
                               F_err result,
                               F_bool packaged,
                               const std::string& path)>
                _shutdownCloseNotifier;
            using Projects = std::unordered_map<std::string, Entry>;
            Projects _projects;
            std::unordered_map<projects::ProjectManager*, logs::LogSource> _projectLogSources;
            std::unordered_map<std::string, logs::LogSource> _projectLogIdentities;
            std::unordered_map<std::string, logs::LogSource> _projectLogPaths;
            std::unordered_map<std::string, OpeningDecisionStatus> _openingDecisions;
            std::unordered_map<std::string, OpeningStatus> _openingStatuses;
            std::function<F_void(const OpeningStatus&)> _openingNotifier;
            std::vector<Entry> _retiredProjects;
            std::vector<projects::ProjectManager*> _openOrder;
            std::unordered_set<projects::ProjectManager*> _closingProjects;
            std::unordered_map<std::string, projects::ProjectManager::CloseStatus> _closeStatuses;
            std::unordered_map<projects::ProjectManager*, std::string> _closeStatusKeys;
            std::optional<projects::ProjectManager::CloseStatus> _closeAllStatus;
            std::unordered_set<projects::ProjectManager*> _closeAllProjects;
            F_bool _closeAllFailed = false;
            F_ulonglong _closingRevision = 0;
            std::function<F_void(const ProjectClosingStatuses&)> _closingNotifier;

            struct CloseTaskGuard
            {

                ProjectRegistry& manager;
                projects::ProjectManager& project;
                const std::shared_ptr<threads::TaskQueue>& queue;
                F_bool active;
                F_bool removeOnSuccess = false;

                ~CloseTaskGuard()
                {
                    if (active)
                        manager.finishProjectClose(project,
                                                   queue,
                                                   project.isOpen() ? errors::FAILED_CLOSE_PROJECT
                                                                    : errors::NONE,
                                                   removeOnSuccess);
                }

                F_void finish(
                    F_err result)
                {
                    if (active)
                    {
                        manager.finishProjectClose(project, queue, result, removeOnSuccess);
                        active = false;
                    }
                }
            };

        public:
            ProjectRegistry(
                std::mutex& mutex,
                ApplicationStateManager& state,
                const std::string& applicationId,
                logs::LogFunctions* const& logFunctions,
                const F_bool& initialized,
                const F_bool& shutdown,
                ShutdownPhase& phase)
                : _mutex(mutex), _state(state), _applicationId(applicationId),
                  _logFunctions(logFunctions), _initialized(initialized), _shutdown(shutdown),
                  _shutdownPhase(phase)
            {
            }

            F_void runAccepted(
                const std::function<F_void()>& task)
            {
                struct Restore
                {
                    ProjectRegistry* previous;

                    ~Restore()
                    {
                        _acceptedApplicationTask = previous;
                    }
                } restore{_acceptedApplicationTask};
                _acceptedApplicationTask = this;
                task();
            }

            std::shared_ptr<ProjectManager> activeLocked(
                const std::string& id) const
            {
                for (const auto& item : _projects)
                    if (item.second.id == id && isActiveProjectLocked(item.second.project.get()))
                        return item.second.project;
                return {};
            }

            F_void activeSnapshotLocked(
                std::shared_ptr<ProjectManager>& project,
                std::shared_ptr<threads::TaskQueue>& queue,
                std::string& key) const
            {
                for (auto active = _openOrder.rbegin(); active != _openOrder.rend() && !project; ++active)
                {
                    if (!(*active)->isOpen() || _closingProjects.count(*active))
                        continue;
                    for (auto& entry : _projects)
                        if (entry.second.project.get() == *active)
                        {
                            project = entry.second.project;
                            queue = entry.second.queue;
                            key = entry.first;
                            break;
                        }
                }
            }

            F_void retryShutdownLocked()
            {
                for (auto& item : _shutdownEntries)
                    if (!_closingProjects.count(item.first))
                    {
                        item.second.closeAttempted = false;
                        item.second.cancelAttempted = false;
                    }
            }

            F_void clearNotifiers()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                _renameNotifier = nullptr;
                _renameFailureNotifier = nullptr;
                _logResolvedNotifier = nullptr;
                _shutdownCloseNotifier = nullptr;
                _closingNotifier = nullptr;
                _openingNotifier = nullptr;
            }

            CloseTaskGuard guardClose(
                ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue,
                F_bool closing)
            {
                return {*this, project, queue, closing};
            }

            F_err openProject(
                const std::string& path,
                files::ConflictChoice choice = files::ConflictChoice::Ask,
                F_bool cancelOnDatabaseConflict = false,
                files::OpenMode mode = files::OpenMode::OpenOrCreate,
                std::optional<OpeningOrigin> origin = std::nullopt,
                std::optional<F_size> restoreOrder = std::nullopt,
                const std::string& expectedId = "");

            std::optional<OpeningStatus> openingStatus(
                const std::string& path);

            F_void setOpeningNotifier(
                std::function<F_void(const OpeningStatus&)> notifier);

            std::vector<std::string> databaseCandidates(
                const std::string& name);

            F_err resolveDatabase(
                const std::string& name,
                const projects::DatabaseChoice& choice);

            F_err cancelProject(
                const std::string& name);

            std::optional<OpeningDecisionStatus> openingDecisionStatus(
                const std::string& path);

            projects::ProjectManager& project(
                const std::string& name);

            F_void setClosingNotifier(
                std::function<F_void(const ProjectClosingStatuses&)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                {
                    _closingNotifier = std::move(notifier);
                    if (_closingNotifier)
                        _closingNotifier(closingStatusesLocked());
                }
            }

            F_void setRenameNotifier(
                RenameNotifier notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _renameNotifier = std::move(notifier);
            }

            F_void setRenameFailureNotifier(
                std::function<F_void(const std::string&)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _renameFailureNotifier = std::move(notifier);
            }

            F_void setShutdownCloseNotifier(
                std::function<F_void(const std::string& name,
                                   const std::string& id,
                                   F_err result,
                                   F_bool packaged,
                                   const std::string& path)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _shutdownCloseNotifier = std::move(notifier);
            }

            F_void setLogResolvedNotifier(
                std::function<F_void(const std::string& openingTag, const std::string& id)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _logResolvedNotifier = std::move(notifier);
            }

            F_void requestCloseProject(
                const std::string& target,
                F_bool package,
                std::function<F_void(const std::string&, F_err, F_bool)> completion);

            F_err closeProject(
                const std::string& name);

            std::optional<projects::ProjectManager::CloseStatus> closeStatus(
                const std::string& name);

            F_err close();

            std::optional<projects::ProjectManager::CloseStatus> closeAllStatus();

            F_bool isActiveProjectLocked(
                const projects::ProjectManager* project) const
            {
                for (auto active = _openOrder.rbegin(); active != _openOrder.rend(); ++active)
                    if ((*active)->isOpen() && !_closingProjects.count(*active))
                        return *active == project;
                return false;
            }

            F_bool matchesActiveProjectLocked(
                const std::string& id) const
            {
                const auto active =
                    std::find_if(_projects.begin(),
                                 _projects.end(),
                                 [this](const auto& entry)
                                 { return isActiveProjectLocked(entry.second.project.get()); });
                return active == _projects.end() ? id.empty() : active->second.id == id;
            }

            static logs::LogSource projectLogSource(
                const std::string& id)
            {
                return {logs::LogSourceKind::project, id};
            }

            std::string logProjectIdentity(
                const std::string& target);

            F_err enqueueProjectTask(
                const std::string& target,
                F_bool allowLatest,
                F_bool closing,
                std::function<F_void(projects::ProjectManager&,
                                   const std::shared_ptr<threads::TaskQueue>&)> task,
                projects::ProjectManager* exact = nullptr);

            F_err enqueueProjectTaskLocked(
                const std::string& target,
                F_bool allowLatest,
                F_bool closing,
                std::function<F_void(projects::ProjectManager&,
                                   const std::shared_ptr<threads::TaskQueue>&)> task,
                projects::ProjectManager* exact);

            ShutdownPhase advanceShutdown(
                threads::Id applicationThread);

            ShutdownPhase shutdownPhase();

            F_void shutdown();

        private:
            ProjectClosingStatuses closingStatusesLocked();

            F_void publishClosingLocked();

            static std::string projectKey(
                const std::string& path,
                std::error_code& error)
            {
                if (path.empty() || path.find('\0') != std::string::npos)
                {
                    error = std::make_error_code(std::errc::invalid_argument);
                    return {};
                }
                auto resolved = std::filesystem::weakly_canonical(path, error);
                if (error)
                    return {};
                if (resolved.filename().empty() && resolved != resolved.root_path())
                    resolved = resolved.parent_path();
                if (resolved.extension() == ".fry")
                    resolved.replace_extension();
                return resolved.string();
            }

            Projects::iterator lookup(
                const std::string& target,
                F_err& error,
                F_bool includeClosed = false)
            {
                error = errors::PROJECT_NOT_FOUND;
                const std::filesystem::path input(target);
                if (input.is_absolute() || input.has_parent_path())
                {
                    std::error_code pathError;
                    const std::string key = projectKey(target, pathError);
                    if (pathError)
                    {
                        logs::engineError("%s %s",
                            errors::description(errors::FAILED_RESOLVE_PROJECT_PATH),
                            pathError.message().c_str());
                        return _projects.end();
                    }
                    auto found = _projects.find(key);
                    if (found != _projects.end() && (includeClosed || found->second.project->isOpen() ||
                                                     found->second.project->isOpening()))
                    {
                        error = errors::NONE;
                        return found;
                    }
                    return _projects.end();
                }
                auto match = _projects.end();
                for (auto it = _projects.begin(); it != _projects.end(); ++it)
                {
                    if (std::filesystem::path(it->first).filename() != input ||
                        (!includeClosed && !it->second.project->isOpen() &&
                         !it->second.project->isOpening()))
                        continue;
                    if (match != _projects.end())
                    {
                        error = errors::PROJECT_AMBIGUOUS;
                        logs::engineError("%s %s", errors::description(errors::PROJECT_AMBIGUOUS),
                                          target.c_str());
                        return _projects.end();
                    }
                    match = it;
                }
                if (match != _projects.end())
                    error = errors::NONE;
                return match;
            }

            std::optional<Entry> find(
                const std::string& name,
                F_err& error,
                F_bool includeClosed = false)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = lookup(name, error, includeClosed);
                return found == _projects.end() ? std::nullopt : std::optional<Entry>(found->second);
            }

            F_err queueOpeningDecision(
                const std::string& name,
                OpeningDecision action,
                const projects::DatabaseChoice& choice,
                F_bool shutdownAction = false);

            F_void retire(
                Entry& entry)
            {
                entry.queue->shutdown();
                threads::join(entry.thread);
                if (entry.logSource)
                    _logFunctions->retireSource(*entry.logSource);
            }

            F_void retainRetiredLocked(
                Entry entry)
            {
                entry.queue->shutdown();
                if (entry.logSource)
                    _logFunctions->requestSourceStop(*entry.logSource);
                _retiredProjects.push_back(std::move(entry));
            }

            F_void reapRetired()
            {
                std::vector<Entry> readyEntries;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto it = _retiredProjects.begin(); it != _retiredProjects.end();)
                    {
                        if (threads::running(it->thread) ||
                            (it->logSource && _logFunctions->sourceRunning(*it->logSource)))
                        {
                            ++it;
                            continue;
                        }
                        readyEntries.push_back(std::move(*it));
                        it = _retiredProjects.erase(it);
                    }
                }
                for (auto& entry : readyEntries)
                    retire(entry);
            }

            F_void forgetProject(
                projects::ProjectManager* project)
            {
                _openOrder.erase(std::remove(_openOrder.begin(), _openOrder.end(), project),
                                 _openOrder.end());
                const auto logged = _projectLogSources.find(project);
                if (logged != _projectLogSources.end())
                {
                    const auto source = logged->second;
                    const F_err result = _logFunctions->closeSource(source);
                    if (result != errors::NONE)
                        logs::engineError("%s", errors::description(result));
                    _projectLogSources.erase(logged);
                    for (auto it = _projectLogIdentities.begin(); it != _projectLogIdentities.end();)
                        if (it->second == source)
                            it = _projectLogIdentities.erase(it);
                        else
                            ++it;
                    for (auto it = _projectLogPaths.begin(); it != _projectLogPaths.end();)
                        if (it->second == source)
                            it = _projectLogPaths.erase(it);
                        else
                            ++it;
                }
            }

            F_err saveShutdownSessionLocked();

            F_void captureShutdownSessionLocked();

            F_void updateShutdownSessionPath(
                const std::string& id,
                const std::string& path);

            static std::string openingTag(
                const projects::ProjectManager* project)
            {
                return "opening:" + std::to_string(project->_openingId);
            }

            F_void notifyRenameFailure(
                const std::string& id);

            F_void finishLogRename(
                const std::string& id,
                const logs::LogSource& source,
                const std::shared_ptr<threads::TaskQueue>& queue,
                const std::shared_ptr<projects::ProjectManager>& project,
                const std::filesystem::path& folder,
                F_err result);

            F_void attachLog(
                projects::ProjectManager* project);

            F_err reserveProjectIdentity(
                projects::ProjectManager* project);

            F_err registerOpenedProject(
                projects::ProjectManager* project);

            F_void recordOpen(
                projects::ProjectManager* project);

            F_void rekey(
                projects::ProjectManager* project,
                const std::filesystem::path& path);

            F_void queueLogClose(
                const std::shared_ptr<projects::ProjectManager>& project,
                const std::shared_ptr<threads::TaskQueue>& queue,
                const logs::LogSource& source,
                std::function<F_void(projects::ProjectManager&,
                                   const std::shared_ptr<threads::TaskQueue>&)> task);

            F_void finishCloseAllMemberLocked(
                projects::ProjectManager* project,
                F_err result);

            F_void finishProjectClose(
                projects::ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue,
                F_err result,
                F_bool removeOnSuccess = false);

            F_err queueProjectClose(
                const std::string& target,
                std::function<F_err(projects::ProjectManager&, F_bool&)> operation,
                std::function<F_void(const std::string&, F_err, F_bool)> completion,
                projects::ProjectManager* exact = nullptr,
                F_bool removeOnSuccess = false);

    };
}

#include "project_registry_opening.hpp"
#include "project_registry_closing.hpp"
#include "project_registry_logging.hpp"
#include "project_registry_shutdown.hpp"

#endif
