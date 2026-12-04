/**
 * @file
 * @brief Coordinates Engine application state, projects, worker queues, prompts, and logs.
 */
#ifndef FRAY_MANAGER_HPP
#define FRAY_MANAGER_HPP

#include <atomic>
#include <algorithm>
#include <cstdio>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <system_error>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "console_list.hpp"
#include "application_state_location.hpp"
#include "application_style.hpp"
#include "log_store.hpp"
#include "project_manager.hpp"
#include "thread_manager.hpp"
#include "fray.pb.h"

namespace fray
{
    namespace ipc { class IPCManager; }
    namespace message { struct InData; }

    /**
     * @brief Owns and coordinates projects, their queues, application work, prompts, and logs.
     * Project work runs on separate project threads; drive manager operations from one controlling thread.
     */
    class FrayManager
    {
        public:
            /** @brief The queued action applied to a project's database choice. */
            enum class OpeningDecision
            {
                resolve,
                cancel
            };

            /** @brief Latest database-choice action and its result, once it finishes. */
            struct OpeningDecisionStatus
            {
                OpeningDecision action;
                std::optional<F_err> result;
            };

            /** @brief Address of the process that requested a project open. */
            struct OpeningOrigin
            {
                ProcessKind sender;
                F_ulong senderId;
                std::uint64_t requestId;
                bool creating;
            };

            /** @brief A queued project open and its result, once finished. */
            struct OpeningStatus
            {
                std::string path;
                std::optional<F_err> result;
                std::optional<OpeningOrigin> origin;
                bool restoring = false;
                bool remainsOpen = false;
            };

            /** @brief Progress of an Engine-owned shutdown request. */
            enum class ShutdownPhase
            {
                running,
                stopping,
                ready
            };

        private:
            /**
             * @brief Dedicated queue and worker for one project's log writes.
             */
            struct ProjectLogWorker
            {
                /** @brief Queue draining this project's log writes. */
                std::shared_ptr<threads::TaskQueue> queue = std::make_shared<threads::TaskQueue>();
                /** @brief Worker identifier in the shared thread manager. */
                threads::ThreadManager::Id thread = 0;
                /** @brief True once the project session is being closed. */
                bool closing = false;
                /** @brief Opening tag or stable ID, guarded by _projectLogsMutex. */
                std::string identity;
                /** @brief Result of the queued log-close operation. */
                std::atomic<bool> closeReady{false};
                /** @brief Holds log entries until the project log session is ready; worker thread only. */
                bool opening = false;
                /** @brief Entries received while the project log session opens; worker thread only. */
                std::vector<logs::Entry> duringOpening;
                /** @brief True while log entries are held during a folder rename; worker thread only. */
                bool renaming = false;
                /** @brief Entries captured while the log connection is suspended; worker thread only. */
                std::vector<logs::Entry> duringRename;
                /** @brief A close held until the rename has resumed its log session; worker thread only. */
                std::function<void()> deferredClose;
            };

            /**
             * @brief Associates a project and its queue with its managed worker thread.
             */
            struct Entry
            {
                /**
                 * @brief Shared ownership of the project, including while queued tasks run.
                 */
                std::shared_ptr<ProjectManager> project;
                /**
                 * @brief Shared queue serviced by the project thread.
                 */
                std::shared_ptr<threads::TaskQueue> queue;
                /**
                 * @brief Identifier of the project worker in the thread manager.
                 */
                threads::ThreadManager::Id thread = 0;
                /** @brief Separate worker for the project's log writes. */
                std::shared_ptr<ProjectLogWorker> logWorker;
                /** @brief Most recently registered project path. */
                std::string path;
                /** @brief Project identity once known. */
                std::string id;
                /** @brief Saved opening order for startup restoration, or empty for a user-opened project. */
                std::optional<std::size_t> restoreOrder;
            };

            /** @brief Project resources retained while shutdown progresses. */
            struct ShutdownEntry
            {
                Entry entry;
                bool closeAttempted = false;
                bool cancelAttempted = false;
                bool threadsStopRequested = false;
                bool logStopping = false;
            };

            /**
             * @brief Process-wide guard against multiple live managers.
             */
            inline static std::atomic<bool> _active{false};
            /**
             * @brief Application identifier supplied when opening projects.
             */
            std::string _applicationId;
            /** @brief Engine directory containing the selected-database location file. */
            std::filesystem::path _applicationDirectory;
            /** @brief Application directory and database ownership; state managers detach before this is destroyed. */
            std::unique_ptr<files::FileManager> _files = std::make_unique<files::FileManager>();
            /** @brief Open application state namespaces, guarded by _mutex. */
            std::unordered_map<std::string, std::unique_ptr<state::StateManager>> _states;
            /**
             * @brief Optional owned thread manager used by the standalone constructor.
             */
            std::unique_ptr<threads::ThreadManager> _ownedThreads;
            /**
             * @brief Non-owning pointer to the owned or externally supplied thread manager.
             */
            threads::ThreadManager* _threads;
            /**
             * @brief Identifier of the application queue worker.
             */
            threads::ThreadManager::Id _applicationThread = 0;
            /**
             * @brief Queue for application-level work, separate from project queues.
             */
            std::shared_ptr<threads::TaskQueue> _applicationQueue = std::make_shared<threads::TaskQueue>();
            /** @brief Independent worker for forwarding prepared Console entries. */
            threads::ThreadManager::Id _consoleThread = 0;
            /** @brief Queue of Console deliveries; it does not wait for log persistence. */
            std::shared_ptr<threads::TaskQueue> _consoleQueue = std::make_shared<threads::TaskQueue>();
            /** @brief Console entries the Engine owns; only the Console worker changes them. */
            console::EntryList _consoleEntries;
            /** @brief Whether new Console deliveries are disabled during final local teardown. */
            std::atomic<bool> _consoleStopping{false};
            /** @brief Worker for application log writes and history reads. */
            threads::ThreadManager::Id _logThread = 0;
            /** @brief Serializes application log writes and asynchronous history reads. */
            std::shared_ptr<threads::TaskQueue> _logQueue = std::make_shared<threads::TaskQueue>();
            /** @brief Protects the opening-tag and project-ID log routes. */
            std::mutex _projectLogsMutex;
            /** @brief Routes project IDs and temporary opening tags to their dedicated workers. */
            std::unordered_map<std::string, std::shared_ptr<ProjectLogWorker>> _projectLogRoutes;
            /** @brief Resolves registered project paths to log workers; guarded by _projectLogsMutex. */
            std::unordered_map<std::string, std::shared_ptr<ProjectLogWorker>> _projectLogPaths;
            /**
             * @brief Whether shutdown has progressed past application queue termination; guarded by _mutex.
             */
            bool _shutdown = false; // guarded by _mutex
            /** @brief Shutdown state and project ownership; guarded by _mutex. */
            ShutdownPhase _shutdownPhase = ShutdownPhase::running;
            std::unordered_map<ProjectManager*, ShutdownEntry> _shutdownEntries;
            /** @brief Shutdown snapshot and capture state; guarded by _mutex. */
            ProjectSession _shutdownSession;
            bool _shutdownSessionCaptured = false;
            /** @brief Monotonic ordering for active-project announcements; guarded by _mutex. */
            std::uint64_t _activeAnnouncementRevision = 0;
            /** @brief Identifies application work accepted before shutdown on its worker thread. */
            inline static thread_local FrayManager* _acceptedApplicationTask = nullptr;
            /**
             * @brief Protects the project registry, ordering, closing state, shutdown state, and notifiers.
             */
            std::mutex _mutex;
            /**
             * @brief Rename callback receiving project ID, canonical path key, and name; guarded by _mutex.
             */
            std::function<void(const std::string& id, const std::string& path, const std::string& name)> _renameNotifier;
            /** @brief Reports asynchronously failed project renames; guarded by _mutex. */
            std::function<void(const std::string& id)> _renameFailureNotifier;
            /**
             * @brief Callback mapping an opening log tag to a project ID; guarded by _mutex.
             */
            std::function<void(const std::string& openingTag, const std::string& id)> _logResolvedNotifier;
            /**
             * @brief Callback reporting a project closed by shutdown: name, ID, result, whether it was packaged, and resulting path; guarded by _mutex.
             */
            std::function<void(const std::string& name, const std::string& id, F_err result, bool packaged,
                               const std::string& path)> _shutdownCloseNotifier;
            /**
             * @brief Registry mapping canonical project path keys to owned project entries.
             */
            using Projects = std::unordered_map<std::string, Entry>;
            /**
             * @brief Project entries keyed by canonical working path; guarded by _mutex.
             */
            Projects _projects;
            /** @brief Latest queued database-choice action for each canonical project path, guarded by _mutex. */
            std::unordered_map<std::string, OpeningDecisionStatus> _openingDecisions;
            /** @brief Latest project open for each canonical path, guarded by _mutex. */
            std::unordered_map<std::string, OpeningStatus> _openingStatuses;
            /** @brief Publisher for opening state changes, guarded by _mutex. */
            std::function<void(const OpeningStatus&)> _openingNotifier;
            /** @brief Closed project workers retained until they have both stopped; guarded by _mutex. */
            std::vector<Entry> _retiredProjects;
            /**
             * @brief Non-owning projects in opening order; guarded by _mutex.
             */
            std::vector<ProjectManager*> _openOrder;
            /**
             * @brief Non-owning projects with a queued close in progress; guarded by _mutex.
             */
            std::unordered_set<ProjectManager*> _closingProjects;
            /** @brief Latest close state by project path, retained after removal; guarded by _mutex. */
            std::unordered_map<std::string, ProjectManager::CloseStatus> _closeStatuses;
            /** @brief Original path for each active close, guarded by _mutex. */
            std::unordered_map<ProjectManager*, std::string> _closeStatusKeys;
            /** @brief Latest aggregate close state; guarded by _mutex. */
            std::optional<ProjectManager::CloseStatus> _closeAllStatus;
            /** @brief Projects still included in the active aggregate close; guarded by _mutex. */
            std::unordered_set<ProjectManager*> _closeAllProjects;
            /** @brief Whether an aggregate close member failed; guarded by _mutex. */
            bool _closeAllFailed = false;
            /** @brief Revision of the pending-close snapshot, guarded by _mutex. */
            std::uint64_t _closingRevision = 0;
            /** @brief Queues a snapshot notification; invoked under _mutex and must not block. */
            std::function<void(const ProjectClosingStatuses&)> _closingNotifier;
            /**
             * @brief Store for engine and project log entries.
             */
            logs::LogStore _logs;
            /**
             * @brief Maps non-owning project pointers to their open log IDs; guarded by _mutex.
             */
            std::unordered_map<ProjectManager*, std::string> _logIds;

            /**
             * @brief Builds the pending-close snapshot without taking a project lock.
             * Caller holds _mutex, including when a project worker is stalled.
             * @return Current revision and projects whose close has been queued.
             */
            ProjectClosingStatuses closingStatusesLocked()
            {
                ProjectClosingStatuses statuses;
                statuses.set_revision(_closingRevision);
                for (const auto& entry : _projects)
                {
                    if (!_closingProjects.count(entry.second.project.get()))
                        continue;
                    if (_shutdownEntries.count(entry.second.project.get()))
                        continue;
                    const auto id = _logIds.find(entry.second.project.get());
                    if (id == _logIds.end())
                    {
                        std::fprintf(stderr, "Cannot report closing project: project identity is unavailable.\n");
                        continue;
                    }
                    auto* status = statuses.add_projects();
                    status->set_id(id->second);
                    status->set_path(entry.first);
                    status->set_name(std::filesystem::path(entry.first).filename().string());
                }
                for (const auto& item : _shutdownEntries)
                {
                    const auto& entry = item.second.entry;
                    auto* status = statuses.add_projects();
                    status->set_id(entry.id.empty() ? openingTag(item.first) : entry.id);
                    status->set_path(entry.path);
                    status->set_name(std::filesystem::path(entry.path).filename().string());
                }
                return statuses;
            }

            /** @brief Publishes the current pending-close snapshot while holding _mutex. */
            void publishClosingLocked()
            {
                ++_closingRevision;
                if (_closingNotifier)
                    _closingNotifier(closingStatusesLocked());
            }
            /**
             * @brief Retains a prompt request and its eventual response until consumed.
             */
            struct PendingPrompt
            {
                /**
                 * @brief Original request used to validate the response.
                 */
                PromptRequest request;
                /**
                 * @brief Renderer response or locally generated cancellation.
                 */
                PromptResponse response;
                /**
                 * @brief Whether a response is ready to consume.
                 */
                bool completed = false;
            };
            /**
             * @brief Protects pending prompts and prompt shutdown state.
             */
            std::mutex _promptMutex;
            /**
             * @brief Pending prompts indexed by request message ID; guarded by _promptMutex.
             */
            std::unordered_map<uint64_t, PendingPrompt> _pendingPrompts;
            /**
             * @brief Rejects new prompts after closing begins; guarded by _promptMutex.
             */
            bool _promptClosing = false;

            /**
             * @brief Canonicalizes a project path, removing a .fry extension.
             * @param path Project folder or archive path; empty and embedded-NUL paths are invalid.
             * @param error Receives invalid_argument or a filesystem error on failure.
             * @return Canonical working-path key, or an empty string on error.
             */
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

            /**
             * @brief Resolves a message's project target to its log identity without changing dispatch.
             * @param target Project path, unique name, stable ID, or opening tag.
             * @return Stable ID or opening tag when registered; otherwise the original target.
             */
            std::string logProjectIdentity(
                const std::string& target)
            {
                if (target.empty())
                    return target;
                {
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    if (_projectLogRoutes.count(target))
                        return target;
                    const auto path = _projectLogPaths.find(target);
                    if (path != _projectLogPaths.end())
                        return path->second->identity;
                }

                const std::filesystem::path input(target);
                std::string key;
                if (input.is_absolute() || input.has_parent_path())
                {
                    std::error_code error;
                    key = projectKey(target, error);
                    if (error)
                    {
                        std::fprintf(stderr, "Cannot resolve project log target %s: %s.\n",
                                     target.c_str(), error.message().c_str());
                        return target;
                    }
                }

                std::string identity;
                bool ambiguous = false;
                {
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    for (const auto& item : _projectLogPaths)
                    {
                        if ((!key.empty() && item.first != key) ||
                            (key.empty() && std::filesystem::path(item.first).filename() != input))
                            continue;
                        if (!identity.empty())
                        {
                            ambiguous = true;
                            break;
                        }
                        identity = item.second->identity;
                    }
                }
                if (!identity.empty() && !ambiguous)
                    return identity;
                std::fprintf(stderr, "Cannot resolve project log target %s%s; using the application log.\n",
                             target.c_str(), ambiguous ? " (ambiguous)" : "");
                return target;
            }

            /**
             * @brief Looks up a project by path or unique bare name; caller must hold _mutex.
             * @param target Project path or bare name.
             * @param error Receives NONE, PROJECT_NOT_FOUND, or PROJECT_AMBIGUOUS.
             * @param includeClosed Whether to include entries that are neither open nor opening.
             * @return Matching registry iterator, or _projects.end() on failure.
             */
            Projects::iterator lookup(
                const std::string& target,
                F_err& error,
                bool includeClosed = false)
            {
                error = errors::PROJECT_NOT_FOUND;
                const std::filesystem::path input(target);
                if (input.is_absolute() || input.has_parent_path())
                {
                    std::error_code pathError;
                    const std::string key = projectKey(target, pathError);
                    if (pathError)
                    {
                        log::engineError("Cannot resolve project path: %s", pathError.message().c_str());
                        return _projects.end();
                    }
                    auto found = _projects.find(key);
                    if (found != _projects.end() &&
                        (includeClosed || found->second.project->isOpen() || found->second.project->isOpening()))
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
                        (!includeClosed && !it->second.project->isOpen() && !it->second.project->isOpening()))
                        continue;
                    if (match != _projects.end())
                    {
                        error = errors::PROJECT_AMBIGUOUS;
                        log::engineError("Multiple projects are named %s; use the full path.", target.c_str());
                        return _projects.end();
                    }
                    match = it;
                }
                if (match != _projects.end())
                    error = errors::NONE;
                return match;
            }

            /**
             * @brief Looks up and copies an entry under _mutex.
             * @param name Project path or unique bare name.
             * @param error Receives the lookup result.
             * @param includeClosed Whether to include closed entries.
             * @return Shared-ownership entry copy, or nullopt if no unique match exists.
             */
            std::optional<Entry> find(
                const std::string& name,
                F_err& error,
                bool includeClosed = false)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = lookup(name, error, includeClosed);
                return found == _projects.end() ? std::nullopt : std::optional<Entry>(found->second);
            }

            /**
             * @brief Queues a database-choice action and records its result locally.
             * @param name Project path or unique bare name.
             * @param action Action to apply.
             * @param choice Database selection used when resolving.
             * @param shutdownAction Whether this is the manager's own shutdown cancellation.
             * @return NONE when queued, or a lookup or dispatch error.
             */
            F_err queueOpeningDecision(
                const std::string& name,
                OpeningDecision action,
                const DatabaseChoice& choice,
                bool shutdownAction = false)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (_shutdown || (_shutdownPhase != ShutdownPhase::running && !shutdownAction &&
                                  _acceptedApplicationTask != this))
                {
                    log::engineError("Cannot change a database choice: the Engine is shutting down.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                F_err error;
                const auto found = lookup(name, error);
                if (found == _projects.end() || !found->second.project->isOpening())
                {
                    log::engineError("No project is waiting for a database choice: %s", name.c_str());
                    return error == errors::PROJECT_AMBIGUOUS ? error : errors::FAILED_OPEN_PROJECT;
                }
                const std::string key = found->first;
                const auto previous = _openingDecisions.find(key);
                if (previous != _openingDecisions.end() && !previous->second.result)
                {
                    log::engineError("A database-choice action is already queued: %s", name.c_str());
                    return errors::FAILED_OPEN_PROJECT;
                }
                const auto project = found->second.project;
                const auto queue = found->second.queue;
                _openingDecisions.insert_or_assign(key, OpeningDecisionStatus{action, std::nullopt});
                if (!queue->post([this, key, project, queue, action, choice]
                {
                    F_err result = errors::FAILED_OPEN_PROJECT;
                    const std::string tag = openingTag(project.get());
                    try
                    {
                        const log::ProjectScope scope(tag);
                        if (action == OpeningDecision::resolve)
                        {
                            result = project->resolveDatabase(choice);
                            if (result == errors::NONE)
                                result = registerOpenedProject(project.get());
                            if (result != errors::NONE && !project->isOpen() && project->databaseCandidates().empty())
                            {
                                _logs.discardOpening(tag);
                                queue->shutdown();
                            }
                        }
                        else
                        {
                            result = project->cancelOpen();
                            if (result == errors::NONE)
                            {
                                _logs.discardOpening(tag);
                                std::lock_guard<std::mutex> lock(_mutex);
                                const auto found = _projects.find(key);
                                if (found == _projects.end() || found->second.project != project)
                                {
                                    log::engineError("Cannot remove project: it is no longer registered.");
                                    result = errors::FAILED_OPEN_PROJECT;
                                }
                                else
                                {
                                    forgetProject(project.get());
                                    retainRetiredLocked(std::move(found->second));
                                    _projects.erase(found);
                                }
                            }
                        }
                    }
                    catch (const std::exception& exception)
                    {
                        log::engineError("Database-choice action failed: %s", exception.what());
                        result = errors::FAILED_OPEN_PROJECT;
                    }
                    if (result != errors::NONE)
                        log::engineError("Database-choice action failed for %s (error %lld).",
                                         key.c_str(), static_cast<long long>(result));
                    std::lock_guard<std::mutex> lock(_mutex);
                    _openingDecisions.at(key).result = result;
                }))
                {
                    _openingDecisions.at(key).result = errors::FAILED_OPEN_PROJECT;
                    log::engineError("Cannot change a database choice: the project queue is stopped.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                return errors::NONE;
            }

            /**
             * @brief Shuts down a project queue and joins its worker.
             * Call outside _mutex and not on the worker being joined.
             * @param entry Project entry whose worker is retired.
             */
            void retire(
                Entry& entry)
            {
                entry.queue->shutdown();
                _threads->join(entry.thread);
                if (entry.logWorker)
                {
                    {
                        std::lock_guard<std::mutex> lock(_projectLogsMutex);
                        for (auto it = _projectLogRoutes.begin(); it != _projectLogRoutes.end();)
                            if (it->second == entry.logWorker)
                                it = _projectLogRoutes.erase(it);
                            else
                                ++it;
                        for (auto it = _projectLogPaths.begin(); it != _projectLogPaths.end();)
                            if (it->second == entry.logWorker)
                                it = _projectLogPaths.erase(it);
                            else
                                ++it;
                    }
                    entry.logWorker->queue->shutdown();
                    _threads->join(entry.logWorker->thread);
                }
            }

            /**
             * @brief Stops an entry's queues and retains it until its workers can safely be joined.
             * Caller holds _mutex; neither worker is joined here.
             * @param entry Removed project entry.
             */
            void retainRetiredLocked(
                Entry entry)
            {
                entry.queue->shutdown();
                if (entry.logWorker)
                    entry.logWorker->queue->shutdown();
                _retiredProjects.push_back(std::move(entry));
            }

            /**
             * @brief Joins already-finished retired workers without waiting for active projects.
             * Call outside _mutex and outside a retired worker.
             */
            void reapRetired()
            {
                std::vector<Entry> readyEntries;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto it = _retiredProjects.begin(); it != _retiredProjects.end();)
                    {
                        if (_threads->running(it->thread) ||
                            (it->logWorker && _threads->running(it->logWorker->thread)))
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

            /**
             * @brief Removes a project from open order and closes its tracked log.
             * Caller holds _mutex; this does not remove the registry entry.
             * @param project Non-owning project pointer to forget.
             */
            void forgetProject(
                ProjectManager* project)
            {
                _openOrder.erase(std::remove(_openOrder.begin(), _openOrder.end(), project), _openOrder.end());
                const auto logged = _logIds.find(project);
                if (logged != _logIds.end())
                {
                    _logs.closeProject(logged->second);
                    _logIds.erase(logged);
                }
            }

            /**
             * @brief Tests whether a project is the currently active eligible project.
             * Caller holds _mutex.
             * @param project Registered project to check.
             * @return True when it is the most recently opened non-closing project.
             */
            bool isActiveProjectLocked(
                const ProjectManager* project) const
            {
                for (auto active = _openOrder.rbegin(); active != _openOrder.rend(); ++active)
                    if ((*active)->isOpen() && !_closingProjects.count(*active))
                        return *active == project;
                return false;
            }

            /**
             * @brief Writes the captured project session to application state.
             * Caller holds _mutex.
             * @return NONE on success, otherwise a state error.
             */
            F_err saveShutdownSessionLocked()
            {
                const auto found = _states.find("Fray");
                if (!_files->isOpen() || found == _states.end() || !found->second->isOpen())
                    return errors::FAILED_SAVE_STATE;
                const std::string bytes = _shutdownSession.SerializeAsString();
                return found->second->set("application.session.lastOpenProjects",
                    state::StateManager::Binary(bytes.begin(), bytes.end()));
            }

            /**
             * @brief Captures open project identities and paths before shutdown starts closing them.
             * Caller holds _mutex after accepted application work has drained.
             */
            void captureShutdownSessionLocked()
            {
                _shutdownSessionCaptured = true;
                if (!_files->isOpen())
                    return;
                _shutdownSession.Clear();
                for (auto* project : _openOrder)
                {
                    if (!project->isOpen() || _closingProjects.count(project))
                        continue;
                    const auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found == _projects.end() || found->second.id.empty())
                        continue;
                    auto* saved = _shutdownSession.add_projects();
                    saved->set_id(found->second.id);
                    saved->set_path(found->second.path);
                    _shutdownSession.set_active_id(found->second.id);
                }
                if (saveShutdownSessionLocked() != errors::NONE)
                    log::engineError("Cannot save the open-project session.");
            }

            /**
             * @brief Updates the shutdown snapshot after a queued rename has finished.
             * @param id Stable project identity.
             * @param path Final working-folder path before close or packaging.
             */
            void updateShutdownSessionPath(
                const std::string& id,
                const std::string& path)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdownSessionCaptured || !_files->isOpen())
                    return;
                for (auto& project : *_shutdownSession.mutable_projects())
                    if (project.id() == id && project.path() != path)
                    {
                        project.set_path(path);
                        if (saveShutdownSessionLocked() != errors::NONE)
                            log::engineError("Cannot update the open-project session after a rename.");
                        return;
                    }
            }

            /**
             * @brief Creates the temporary log tag used while a project opens.
             * @param project Project whose address identifies the opening.
             * @return Temporary opening tag.
             */
            static std::string openingTag(
                const ProjectManager* project)
            {
                return "opening:" + std::to_string(reinterpret_cast<std::uintptr_t>(project));
            }

            /**
             * @brief Reports an asynchronous rename failure without holding the manager mutex.
             * @param id Stable project identity.
             */
            void notifyRenameFailure(
                const std::string& id)
            {
                std::function<void(const std::string&)> notifier;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    notifier = _renameFailureNotifier;
                }
                if (notifier)
                    notifier(id);
            }

            /**
             * @brief Resumes logging and releases any close deferred behind a rename on the log worker.
             * @param id Project log identity.
             * @param worker Project log worker.
             * @param queue Project task queue.
             * @param project Project retained while the rename finishes.
             * @param folder Final working folder.
             * @param result Project rename result.
             */
            void finishLogRename(
                const std::string& id,
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::shared_ptr<threads::TaskQueue>& queue,
                const std::shared_ptr<ProjectManager>& project,
                const std::filesystem::path& folder,
                F_err result)
            {
                bool resumed = false;
                try
                {
                    resumed = _logs.moveProject(id, folder);
                }
                catch (const std::exception& error)
                {
                    std::fprintf(stderr, "Cannot resume project log after rename: %s\n", error.what());
                }
                if (!resumed)
                    result = errors::FAILED_RENAME_PROJECT;
                for (const auto& entry : worker->duringRename)
                    try
                    {
                        if (resumed)
                            _logs.persist(entry);
                        else
                            _logs.persistApplication(entry);
                    }
                    catch (const std::exception& error)
                    {
                        std::fprintf(stderr, "Cannot store log entry after rename: %s\n", error.what());
                        result = errors::FAILED_RENAME_PROJECT;
                    }
                worker->duringRename.clear();
                worker->renaming = false;
                project->finishRename(result);
                if (result != errors::NONE)
                    notifyRenameFailure(id);
                if (!queue->post([project] { project->replayRenameChanges(); }))
                    std::fprintf(stderr, "Cannot replay rename changes: project queue is stopped.\n");
                auto close = std::move(worker->deferredClose);
                if (close)
                    close();
            }

            /**
             * @brief Registers queued project-log rename coordination after opening.
             * Call without holding _mutex because this installs a project callback.
             * @param project Open project whose log follows folder renames.
             */
            void attachLog(
                ProjectManager* project)
            {
                const auto id = project->id();
                std::shared_ptr<ProjectLogWorker> worker;
                std::shared_ptr<threads::TaskQueue> queue;
                std::weak_ptr<ProjectManager> owned;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found == _projects.end() || !found->second.logWorker)
                    {
                        std::fprintf(stderr, "Cannot attach project log: project worker is unavailable.\n");
                        return;
                    }
                    worker = found->second.logWorker;
                    queue = found->second.queue;
                    owned = found->second.project;
                }
                std::lock_guard<std::recursive_mutex> projectLock(project->_mutex);
                project->_renameDispatcher = [this, id, worker, queue, owned](ProjectManager::RenameRequest request)
                {
                    const auto project = owned.lock();
                    if (!project)
                        return false;
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    if (worker->closing)
                        return false;
                    return worker->queue->post([this, id, worker, queue, project, request = std::move(request)]
                    {
                        worker->renaming = true;
                        bool suspended = false;
                        try
                        {
                            suspended = _logs.suspendProject(id);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(stderr, "Cannot suspend project log: %s\n", error.what());
                        }
                        if (!suspended)
                        {
                            worker->renaming = false;
                            project->finishRename(errors::FAILED_RENAME_PROJECT);
                            notifyRenameFailure(id);
                            std::fprintf(stderr, "Cannot suspend project log for rename.\n");
                            if (!queue->post([project] { project->replayRenameChanges(); }))
                                std::fprintf(stderr, "Cannot replay rename changes: project queue is stopped.\n");
                            return;
                        }
                        if (!queue->post([this, id, worker, queue, project, request]
                        {
                            F_err result = errors::FAILED_RENAME_PROJECT;
                            std::filesystem::path folder;
                            {
                                std::lock_guard<std::recursive_mutex> lock(project->_mutex);
                                const log::ProjectScope tag(project->_projectId);
                                try
                                {
                                    const auto current = project->refreshRenameRequest(request);
                                    result = project->applyName(current.name, current.workspace,
                                                                current.renameFolder, current.databaseStem);
                                }
                                catch (const std::exception& error)
                                {
                                    log::engineError("Cannot rename project: %s", error.what());
                                }
                                folder = project->_files.workingDirectory();
                            }
                            if (!worker->queue->post([this, id, worker, queue, project, folder, result]
                            {
                                finishLogRename(id, worker, queue, project, folder, result);
                            }))
                            {
                                project->finishRename(errors::FAILED_RENAME_PROJECT);
                                notifyRenameFailure(id);
                                std::fprintf(stderr, "Cannot resume project log: log worker is stopped.\n");
                            }
                        }))
                        {
                            finishLogRename(id, worker, queue, project, request.workspace,
                                            errors::FAILED_RENAME_PROJECT);
                            std::fprintf(stderr, "Cannot finish project rename: project queue is stopped.\n");
                        }
                    });
                };
            }

            /**
             * @brief Reserves a unique identity and updates a copied project's persisted identity if necessary.
             * The registry reservation prevents concurrent project workers from choosing the same identity.
             * @param project Open project to register.
             * @return NONE on success, otherwise a state or registration error.
             */
            F_err reserveProjectIdentity(
                ProjectManager* project)
            {
                const std::string original = project->id();
                if (original.empty())
                {
                    log::engineError("Cannot register a project with an empty identity.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                std::string reserved;
                for (;;)
                {
                    const std::string candidate = ProjectManager::newProjectId();
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found == _projects.end() || !project->isOpen())
                    {
                        log::engineError("Cannot reserve identity for an unregistered project.");
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    const auto used = [this, project](const std::string& id)
                    {
                        return std::any_of(_projects.begin(), _projects.end(),
                            [project, &id](const auto& entry)
                            { return entry.second.project.get() != project && entry.second.project->isOpen() &&
                                     entry.second.id == id; });
                    };
                    if (!used(original))
                        reserved = original;
                    else if (!used(candidate))
                        reserved = candidate;
                    else
                        continue;
                    found->second.id = reserved;
                    break;
                }
                if (reserved == original)
                    return errors::NONE;
                const F_err result = project->reassignProjectId(reserved);
                if (result != errors::NONE)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found != _projects.end() && found->second.id == reserved)
                        found->second.id.clear();
                    log::engineError("Cannot assign a unique identity to a copied project.");
                    return result;
                }
                log::engineWarn("A copied project had a duplicate identity; a new identity was assigned.");
                return errors::NONE;
            }

            /**
             * @brief Reserves identity and registers a successfully opened project.
             * @param project Project on its own worker.
             * @return NONE on success, otherwise an identity or state error.
             */
            F_err registerOpenedProject(
                ProjectManager* project)
            {
                const F_err result = reserveProjectIdentity(project);
                if (result != errors::NONE)
                {
                    project->setLogCloseBarrier(nullptr);
                    if (project->closeNow(false, nullptr, true) != errors::NONE)
                        log::engineError("Cannot release a project after its identity could not be registered.");
                    return result;
                }
                recordOpen(project);
                log::threadProject() = project->id();
                attachLog(project);
                return errors::NONE;
            }

            /**
             * @brief Records an open project, opens its log, and resolves its opening tag.
             * Opens and flushes the project log without holding the manager mutex. Log entries received
             * during opening are held on the log worker until the session is ready.
             * @param project Project to register if still open and present.
             */
            void recordOpen(
                ProjectManager* project)
            {
                // The project's id and folder are read before taking _mutex, because the project can call back into it.
                const std::string id = project->isOpen() ? project->id() : std::string();
                const auto folder = project->fileManager().workingDirectory();
                std::function<void(const std::string&, const std::string&)> resolved;
                std::shared_ptr<ProjectLogWorker> worker;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found == _projects.end() || !project->isOpen())
                        return;
                    forgetProject(project);
                    if (found->second.restoreOrder)
                    {
                        const auto position = std::find_if(_openOrder.begin(), _openOrder.end(),
                            [this, &found](ProjectManager* other)
                            {
                                const auto entry = std::find_if(_projects.begin(), _projects.end(),
                                    [other](const auto& item) { return item.second.project.get() == other; });
                                return entry == _projects.end() || !entry->second.restoreOrder ||
                                    *entry->second.restoreOrder > *found->second.restoreOrder;
                            });
                        _openOrder.insert(position, project);
                    }
                    else
                        _openOrder.push_back(project);
                    found->second.id = id;
                    if (!id.empty())
                    {
                        std::lock_guard<std::mutex> logLock(_projectLogsMutex);
                        worker = found->second.logWorker;
                        if (!worker->queue->post([worker] { worker->opening = true; }))
                        {
                            throw std::runtime_error("Cannot queue project log opening: project log worker is shutting down.");
                        }
                        _logIds[project] = id;
                        worker->identity = id;
                        _projectLogRoutes[id] = worker;
                        resolved = _logResolvedNotifier;
                    }
                }
                if (worker)
                {
                    try
                    {
                        _logs.openProject(id, folder, openingTag(project));
                    }
                    catch (...)
                    {
                        if (!worker->queue->post([this, worker, id, tag = openingTag(project)]
                        {
                            try
                            {
                                _logs.discardOpening(tag);
                            }
                            catch (const std::exception& error)
                            {
                                std::fprintf(stderr, "Cannot discard opening logs: %s\n", error.what());
                            }
                            for (const auto& entry : worker->duringOpening)
                            {
                                try
                                {
                                    auto fallback = entry;
                                    if (fallback.project == tag)
                                        fallback.project = id;
                                    _logs.persistApplication(fallback);
                                }
                                catch (const std::exception& error)
                                {
                                    std::fprintf(stderr, "Cannot store buffered project log: %s\n", error.what());
                                }
                            }
                            worker->duringOpening.clear();
                            worker->opening = false;
                        }))
                            std::fprintf(stderr, "Cannot release buffered project logs: project log worker is shutting down.\n");
                        throw;
                    }
                    if (!worker->queue->post([this, worker]
                    {
                        for (const auto& entry : worker->duringOpening)
                        {
                            try
                            {
                                _logs.persist(entry);
                            }
                            catch (const std::exception& error)
                            {
                                std::fprintf(stderr, "Cannot store buffered project log: %s\n", error.what());
                            }
                        }
                        worker->duringOpening.clear();
                        worker->opening = false;
                    }))
                        std::fprintf(stderr, "Cannot release buffered project logs: project log worker is shutting down.\n");
                }
                if (resolved)
                    resolved(openingTag(project), id);
            }

            /**
             * @brief Updates the registry and notifies listeners after a project rename.
             * Takes _mutex, retains a colliding closed entry for later retirement, and calls the notifier outside it.
             * @param project Renamed project.
             * @param path New working path to canonicalize.
             */
            void rekey(
                ProjectManager* project,
                const std::filesystem::path& path)
            {
                std::error_code error;
                const std::string key = projectKey(path.string(), error);
                if (error)
                {
                    log::engineError("Cannot update renamed project path: %s", error.message().c_str());
                    return;
                }
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    auto found = std::find_if(_projects.begin(), _projects.end(),
                        [project](const auto& entry) { return entry.second.project.get() == project; });
                    if (found == _projects.end() || found->first == key)
                        return;
                    const auto collision = _projects.find(key);
                    if (collision != _projects.end())
                    {
                        if (collision->second.project->isOpen() || collision->second.project->isOpening())
                        {
                            log::engineError("Cannot register renamed project: %s is already open.", key.c_str());
                            return;
                        }
                        retainRetiredLocked(std::move(collision->second));
                        _projects.erase(collision);
                    }
                    auto node = _projects.extract(found);
                    {
                        std::lock_guard<std::mutex> logLock(_projectLogsMutex);
                        _projectLogPaths.erase(node.key());
                        _projectLogPaths[key] = node.mapped().logWorker;
                    }
                    node.key() = key;
                    node.mapped().path = key;
                    _projects.insert(std::move(node));
                }
                std::function<void(const std::string&, const std::string&, const std::string&)> notify;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    notify = _renameNotifier;
                }
                if (notify)
                    notify(project->id(), key, project->name());
            }

            /**
             * @brief Adds missing application preference defaults without replacing saved values.
             * @param state Open default application state.
             * @return NONE on success, otherwise the first state error.
             */
            F_err applyApplicationDefaults(
                state::StateManager& state)
            {
                F_err result = errors::NONE;
                const auto apply = [&](const std::string& key, const auto& value)
                {
                    if (result != errors::NONE)
                        return;
                    F_bool exists = false;
                    result = state.contains(key, exists);
                    if (result == errors::NONE && !exists)
                        result = state.set(key, value);
                };
                apply("application.preferences.defaultSaveLocation", std::string());
                apply("application.preferences.reopenProjectsOnLaunch", false);
                apply("application.preferences.packageOnClose", false);
                apply("application.info.stateKind", "application");
                return result;
            }

            /**
             * @brief Verifies that an existing state table is an application database.
             * @param state Open state namespace.
             * @return NONE if the application marker is valid, otherwise a state error.
             */
            F_err validateApplicationState(
                state::StateManager& state)
            {
                std::string kind;
                const F_err result = state.get("application.info.stateKind", kind);
                if (result != errors::NONE || kind != "application")
                {
                    log::engineError("Cannot open application state: database is not an application database.");
                    return errors::FAILED_OPEN_STORE;
                }
                return errors::NONE;
            }

            /**
             * @brief Validates the types of saved application preferences that are present.
             * @param state Open default application state.
             * @return NONE when valid, otherwise the first state error.
             */
            F_err validateApplicationPreferences(
                state::StateManager& state)
            {
                std::string folder;
                bool reopen = false;
                bool package = false;
                const auto check = [&](const std::string& key, auto& value)
                {
                    F_bool exists = false;
                    const F_err result = state.contains(key, exists);
                    return result != errors::NONE || !exists ? result : state.get(key, value);
                };
                F_err result = check("application.preferences.defaultSaveLocation", folder);
                if (result == errors::NONE)
                    result = check("application.preferences.reopenProjectsOnLaunch", reopen);
                if (result == errors::NONE)
                    result = check("application.preferences.packageOnClose", package);
                if (result != errors::NONE)
                    log::engineError("Cannot open application state: a preference has an invalid value.");
                return result;
            }

            /**
             * @brief Claims the process-wide manager slot and starts application, log, and Console workers.
             * @throws std::logic_error If another manager is active.
             */
            void init()
            {
                bool expected = false;
                if (!_active.compare_exchange_strong(expected, true))
                    throw std::logic_error("Only one FrayManager may exist in an engine process.");
                try
                {
                    // Runs application-level work so it never waits on a project or on message routing.
                    _applicationThread = _threads->spawn("application", [queue = _applicationQueue](threads::StopToken)
                                                         { queue->run(); });
                    _consoleThread = _threads->spawn("console", [queue = _consoleQueue](threads::StopToken)
                                                    { queue->run(); });
                    _logThread = _threads->spawn("application-logs", [queue = _logQueue](threads::StopToken)
                                                { queue->run(); });
                }
                catch (const std::system_error&)
                {
                    _applicationQueue->shutdown();
                    _consoleQueue->shutdown();
                    _threads->join(_applicationThread);
                    _threads->join(_consoleThread);
                    _active = false;
                    throw;
                }
                catch (const std::bad_alloc&)
                {
                    _applicationQueue->shutdown();
                    _consoleQueue->shutdown();
                    _threads->join(_applicationThread);
                    _threads->join(_consoleThread);
                    _active = false;
                    throw;
                }
            }

        public:
            /**
             * @brief Returns the manager-owned log store by reference.
             */
            logs::LogStore& logStore() { return _logs; }

            /**
             * @brief Sends a prepared log line to the appropriate renderer windows.
             * Live log display is separate from durable storage.
             * The helper serializes and sends the prepared entry, like forwarding a copy of a filed report.
             * See fray::FrayManager::handleLogMessage for incoming log handling.
             * @param entry Prepared line to forward.
             * @param ipc IPC manager used to send it; must remain alive during the call.
             * @param includeLoading Whether this line belongs in the startup window.
             */
            void forwardLogEntry(
                const logs::Entry& entry,
                ipc::IPCManager& ipc,
                bool includeLoading);

            /**
             * @brief Queues a prepared entry for Console delivery independently of persistence.
             * @param entry Prepared entry copied into the queue.
             * @param ipc IPC manager that must remain alive until stopConsoleDelivery completes.
             * @param includeLoading Whether this line belongs in the startup window.
             */
            void queueConsoleEntry(
                const logs::Entry& entry,
                ipc::IPCManager& ipc,
                bool includeLoading = true)
            {
                if (!_consoleQueue->post([this, entry, &ipc, includeLoading] { forwardLogEntry(entry, ipc, includeLoading); }))
                    std::fprintf(stderr, "Cannot queue Console entry: Console worker is shutting down.\n");
            }

            /**
             * @brief Splits a stamped command into its disk log record and its Console entry, honoring the message's flags.
             * Splitting the outputs lets disk retention and display be independently selected.
             * The stamped UID ties the two copies together, like matching a report to its display card.
             * See fray::FrayManager::handleReceipt for later receipt updates.
             * The record is written under the command's UID unless MESSAGE_FLAG_NO_LOG is set; the Console is sent a COMMAND_CONSOLE_ADD
             * unless MESSAGE_FLAG_NO_CONSOLE is set. Both go onto their own queues and return at once; neither waits for the other or for delivery.
             * @param incoming Command stamped with its UID.
             * @param ipc IPC manager that must remain alive until stopConsoleDelivery completes.
             * @param received True when the Engine itself is the destination, so the entry is added as already received;
             *                 false when a receipt from the destination is still to come.
             */
            void recordCommand(
                const message::InData& incoming,
                ipc::IPCManager& ipc,
                bool received);

            /**
             * @brief Handles a MSG_RECEIPT: logs it under its own UID and tells the Console the original command arrived.
             * Receipts update observed arrival independently of the original send, without proving command execution.
             * The UID matches the receipt to its Console card, like attaching a delivery slip to an order.
             * See fray::FrayManager::recordCommand for the original entry.
             * The log record is skipped when the original had MESSAGE_FLAG_NO_LOG, and the Console message when it had
             * MESSAGE_FLAG_NO_CONSOLE. A known entry gets a COMMAND_CONSOLE_UPDATE; if the Engine no longer holds the UID, a
             * COMMAND_CONSOLE_ADD is sent instead, as already received, built from what the receipt carries.
             * This is the only place a receipt becomes a Console message. Invalid receipts are logged and ignored.
             * @param incoming Receipt from the destination process, carrying a Receipt payload.
             * @param ipc IPC manager that must remain alive until stopConsoleDelivery completes.
             */
            void handleReceipt(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            /**
             * @brief Handles COMMAND_NOTIFY: logs the notification and adds it to the Console as a notification entry.
             * Central recording keeps the Console and log representations based on the same notification.
             * It validates and forwards the payload like checking a notice before filing it.
             * See fray::FrayManager::addNotification for shared recording.
             * The log record is skipped when MESSAGE_FLAG_NO_LOG is set and the Console message when MESSAGE_FLAG_NO_CONSOLE is set.
             * Both go onto their own queues and return at once. Invalid payloads are logged and ignored.
             * @param incoming Notification stamped with its UID.
             * @param ipc IPC manager that must remain alive until stopConsoleDelivery completes.
             */
            void handleNotification(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            /**
             * @brief Logs a notification and adds it to the Console, as handleNotification does for received ones.
             * Shared content lets Engine-generated and received notifications use the same record.
             * It prepares the two outputs like filing and displaying copies of one notice.
             * See fray::FrayManager::handleNotification for received notifications.
             * Safe from any thread; both go onto their own queues and return at once.
             * @param sender Process the notification is attributed to.
             * @param severity Notification severity.
             * @param title Nonempty title.
             * @param description Optional detail text.
             * @param project Stable project ID, or empty for the application.
             * @param flags Message flags selecting whether it is logged and shown in the Console.
             * @param ipc IPC manager that must remain alive until stopConsoleDelivery completes.
             * @param uid Entry UID; empty generates a new one.
             * @param destination Process the notification was addressed to.
             */
            void addNotification(
                ProcessKind sender,
                NotificationSeverity severity,
                const std::string& title,
                const std::string& description,
                const std::string& project,
                std::uint32_t flags,
                ipc::IPCManager& ipc,
                const std::string& uid = "",
                ProcessKind destination = PROCESS_KIND_ENGINE);

            /**
             * @brief Describes a command as a Console entry.
             * The Console needs a readable entry before later receipts can update it.
             * This copies routing metadata and marks the entry pending, like creating a tracking card.
             * See fray::FrayManager::recordCommand for the caller.
             * @param incoming Command stamped with its UID.
             * @return A pending command entry with its current timestamp in microseconds.
             */
            ConsoleEntry describeCommand(
                const message::InData& incoming);

            /**
             * @brief Sends a Console entry to the Renderer without waiting; a dropped send is not retried.
             * Console updates are delivered independently of the work that produced them.
             * It serializes and queues an add or update frame, like mailing a display card.
             * See fray::FrayManager::recordCommand for an entry producer.
             * @param operation COMMAND_CONSOLE_ADD or COMMAND_CONSOLE_UPDATE.
             * @param entry Entry to send.
             * @param ipc IPC manager used to send the frame.
             */
            static void sendConsoleEntry(
                Command operation,
                const ConsoleEntry& entry,
                ipc::IPCManager& ipc);

            /**
             * @brief Stops and drains Console delivery before its IPC manager is destroyed.
             * Call from the controlling thread, not from the Console worker.
             */
            void stopConsoleDelivery()
            {
                beginConsoleShutdown();
                _threads->join(_consoleThread);
            }

            /** @brief Stops accepting Console deliveries while allowing its queued work to drain. */
            void beginConsoleShutdown()
            {
                _consoleStopping = true;
                _consoleQueue->shutdown();
            }

            /** @brief Returns whether the Console delivery worker has finished its local queue. */
            bool consoleStopped() const
            {
                return !_threads->running(_consoleThread);
            }

            /**
             * @brief Queues persistence on the project's worker or the application worker.
             * @param entry Prepared entry to persist.
             */
            void persistLogEntry(
                const logs::Entry& entry)
            {
                if (!entry.project.empty())
                {
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    const auto found = _projectLogRoutes.find(entry.project);
                    if (found != _projectLogRoutes.end() && !found->second->closing)
                    {
                        const auto worker = found->second;
                        if (!worker->queue->post([this, entry, worker]
                        {
                            if (worker->opening)
                                worker->duringOpening.push_back(entry);
                            else if (worker->renaming)
                                worker->duringRename.push_back(entry);
                            else
                                _logs.persist(entry);
                        }))
                            std::fprintf(stderr, "Cannot queue project log entry: project log worker is shutting down.\n");
                        return;
                    }
                }
                if (!_logQueue->post([this, entry] { _logs.persistApplication(entry); }))
                    std::fprintf(stderr, "Cannot queue log entry: application log worker is shutting down.\n");
            }

            /**
             * @brief Identifies a log entry and submits it independently to Console and persistence.
             * Application writes are submitted before Console delivery so a subsequent history request sees them.
             * @param entry Unstamped log entry.
             * @param ipc Optional IPC manager used for Console delivery.
             * @param includeLoading Whether this line belongs in the startup window.
             */
            void recordLogEntry(
                logs::Entry entry,
                ipc::IPCManager* ipc,
                bool includeLoading = true)
            {
                const auto prepared = _logs.prepare(std::move(entry));
                if (!prepared)
                    return;
                if (prepared->project.empty())
                    persistLogEntry(*prepared);
                if (prepared->consoleVisible && ipc && !_consoleStopping.load())
                    queueConsoleEntry(*prepared, *ipc, includeLoading);
                if (!prepared->project.empty())
                    persistLogEntry(*prepared);
            }

            /**
             * @brief Prepares an Engine log line and independently queues Console delivery and persistence.
             * @param level Log severity.
             * @param thread Originating thread identifier.
             * @param project Project ID or temporary opening tag.
             * @param text Log text.
             * @param ipc Optional non-owning IPC manager; null stores without forwarding.
             * @param arrivedUs Captured arrival time in microseconds, or zero to stamp now.
             * @param consoleVisible Whether this entry may be delivered to the Console.
             */
            void recordEngineLog(
                const char* level,
                F_long thread,
                const std::string& project,
                const char* text,
                ipc::IPCManager* ipc,
                std::uint64_t arrivedUs = 0,
                bool consoleVisible = true)
            {
                logs::Entry entry;
                entry.arrivedUs = arrivedUs;
                entry.process = static_cast<int>(PROCESS_KIND_ENGINE);
                entry.level = level;
                entry.thread = static_cast<std::uint32_t>(thread);
                entry.project = project;
                entry.text = text;
                entry.consoleVisible = consoleVisible;
                if (std::string(level) == "SES")
                    entry.kind = LOG_ENTRY_KIND_SESSION;
                recordLogEntry(std::move(entry), ipc);
            }

            /**
             * @brief Constructs a manager with its own thread manager and application worker.
             * @param applicationId Identifier passed to projects.
             * @throws std::logic_error If another manager is active.
             */
            explicit FrayManager(
                const std::string& applicationId = "Fray")
                : _applicationId(applicationId),
                  _ownedThreads(std::make_unique<threads::ThreadManager>()),
                  _threads(_ownedThreads.get())
            {
                init();
            }

            /**
             * @brief Constructs a manager using an externally owned thread manager.
             * @param threads Thread manager that must outlive this manager.
             * @param applicationId Identifier passed to projects.
             * @throws std::logic_error If another manager is active.
             */
            explicit FrayManager(
                threads::ThreadManager& threads,
                const std::string& applicationId = "Fray")
                : _applicationId(applicationId), _threads(&threads)
            {
                init();
            }
            /**
             * @brief Copy construction is disabled because the manager owns running work.
             */
            FrayManager(
                const FrayManager&) = delete;
            /**
             * @brief Copy assignment is disabled because the manager owns running work.
             */
            FrayManager& operator=(
                const FrayManager&) = delete;

            /**
             * @brief Shuts down owned work and releases the process-wide manager slot.
             */
            ~FrayManager()
            {
                finishShutdown();
                _active = false;
            }

            /**
             * @brief Opens the application directory and its default state namespace.
             * @param directory Existing directory containing the application database.
             * @return NONE on success, otherwise a file or state opening error.
             */
            F_err openApplicationState(
                const std::filesystem::path& directory)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (_shutdownPhase != ShutdownPhase::running || _files->isOpen())
                {
                    log::engineError("Cannot open application state: already open or shutting down.");
                    return errors::FAILED_OPEN_STORE;
                }
                std::error_code directoryError;
                const auto resolvedDirectory = std::filesystem::canonical(directory, directoryError);
                if (directoryError || !std::filesystem::is_directory(resolvedDirectory, directoryError) || directoryError)
                {
                    log::engineError("Cannot open application state: invalid Engine directory.");
                    return errors::FAILED_OPEN_STORE;
                }
                _applicationDirectory = resolvedDirectory;
                std::filesystem::path selected;
                F_err result = state::readApplicationLocation(_applicationDirectory, selected);
                if (result != errors::NONE)
                    return result;
                if (!selected.empty())
                    return switchApplicationStateLocked(selected, false);
                result = _files->openDirectory(_applicationDirectory, _applicationId);
                if (result != errors::NONE)
                    return result;
                const auto database = _files->workingDirectory() / _files->databaseFileName();
                std::error_code error;
                const bool existing = std::filesystem::exists(database, error);
                if (error)
                {
                    log::engineError("Cannot inspect application database: %s", error.message().c_str());
                    if (_files->close() != errors::NONE)
                        log::engineError("Cannot close application files after inspection failed.");
                    return errors::FAILED_OPEN_STORE;
                }
                auto manager = std::make_unique<state::StateManager>();
                result = manager->open(*_files, "Fray", _applicationId, existing);
                if (result == errors::NONE && existing)
                    result = validateApplicationState(*manager);
                if (result == errors::NONE)
                    result = validateApplicationPreferences(*manager);
                if (result == errors::NONE)
                    result = applyApplicationDefaults(*manager);
                if (result != errors::NONE)
                {
                    if (manager->isOpen() && manager->close() != errors::NONE)
                        log::engineError("Cannot close application state after initialization failed.");
                    if (_files->close() != errors::NONE)
                        log::engineError("Cannot close application files after state initialization failed.");
                    return result;
                }
                _states.emplace("Fray", std::move(manager));
                return errors::NONE;
            }

            /**
             * @brief Loads the Engine-owned application button stylesheet.
             * @param defaults Packaged stylesheet used only on first load.
             * @param css Receives the saved stylesheet.
             * @return NONE on success, otherwise a file error.
             */
            F_err loadButtonStyle(
                const std::string& defaults,
                std::string& css)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return style::loadButtonStyle(_applicationDirectory, defaults, css);
            }

            /**
             * @brief Saves the Engine-owned application button stylesheet.
             * @param css Complete stylesheet text.
             * @return NONE on success, otherwise a file error.
             */
            F_err saveButtonStyle(
                const std::string& css)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return style::saveButtonStyle(_applicationDirectory, css);
            }

        private:
            /**
             * @brief Switches to an existing application database while retaining the current one on failure.
             * Caller must hold _mutex.
             * @param path Existing application database file.
             * @param persist Whether to update the Engine-adjacent selected-database location.
             * @return NONE on success, otherwise a file or state error.
             */
            F_err switchApplicationStateLocked(
                const std::filesystem::path& path,
                bool persist)
            {
                if (_shutdownPhase != ShutdownPhase::running || _applicationDirectory.empty())
                {
                    log::engineError("Cannot switch application state: Engine directory is unavailable or shutting down.");
                    return errors::FAILED_OPEN_STORE;
                }
                std::error_code error;
                const auto status = std::filesystem::symlink_status(path, error);
                if (error || !std::filesystem::is_regular_file(status))
                {
                    log::engineError("Cannot switch application state: file is not an existing regular file.");
                    return errors::FAILED_OPEN_STORE;
                }
                if (_files->isOpen())
                {
                    const auto current = _files->workingDirectory() / _files->databaseFileName();
                    if (std::filesystem::equivalent(current, path, error) && !error)
                        return persist ? state::writeApplicationLocation(_applicationDirectory, current) : errors::NONE;
                    if (error)
                    {
                        log::engineError("Cannot compare application database paths: %s", error.message().c_str());
                        return errors::FAILED_OPEN_STORE;
                    }
                }
                auto files = std::make_unique<files::FileManager>();
                F_err result = files->openDatabase(path);
                if (result != errors::NONE)
                    return result;
                auto manager = std::make_unique<state::StateManager>();
                result = manager->open(*files, "Fray", _applicationId, true);
                if (result == errors::NONE)
                    result = validateApplicationState(*manager);
                if (result == errors::NONE)
                    result = validateApplicationPreferences(*manager);
                if (result == errors::NONE)
                    result = applyApplicationDefaults(*manager);
                if (result != errors::NONE)
                    return result;
                std::unordered_map<std::string, std::unique_ptr<state::StateManager>> states;
                states.emplace("Fray", std::move(manager));
                for (const auto& entry : _states)
                {
                    if (entry.first == "Fray" || !entry.second->isOpen())
                        continue;
                    auto extra = std::make_unique<state::StateManager>();
                    result = extra->open(*files, entry.first, _applicationId);
                    if (result != errors::NONE)
                        return result;
                    states.emplace(entry.first, std::move(extra));
                }
                const auto selected = files->workingDirectory() / files->databaseFileName();
                if (persist)
                {
                    result = state::writeApplicationLocation(_applicationDirectory, selected);
                    if (result != errors::NONE)
                        return result;
                }
                auto previousFiles = std::move(_files);
                auto previousStates = std::move(_states);
                _files = std::move(files);
                _states = std::move(states);
                for (auto& entry : previousStates)
                    if (entry.second->isOpen() && entry.second->close() != errors::NONE)
                        log::engineError("Cannot close previous application state: %s", entry.first.c_str());
                previousStates.clear();
                if (previousFiles->isOpen() && previousFiles->close() != errors::NONE)
                    log::engineError("Cannot close previous application files after switching.");
                return errors::NONE;
            }

        public:
            /**
             * @brief Selects and persists an existing application database without replacing active state on failure.
             * Previously borrowed application state references become invalid after a successful switch.
             * @param path Existing application database file.
             * @return NONE on success, otherwise a file or state error.
             */
            F_err switchApplicationState(
                const std::filesystem::path& path)
            {
                if (!path.is_absolute() || path.string().find('\0') != std::string::npos)
                {
                    log::engineError("Cannot switch application state: database path must be absolute.");
                    return errors::FAILED_OPEN_STORE;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                return switchApplicationStateLocked(path, true);
            }

            /**
             * @brief Returns the currently open application database path.
             * @return Database path, or an empty path if application state is not open.
             */
            std::filesystem::path applicationStatePath()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _files->isOpen() ? _files->workingDirectory() / _files->databaseFileName()
                                        : std::filesystem::path();
            }

            /**
             * @brief Reads an authoritative application preferences snapshot.
             * @param output Receives the complete snapshot on success.
             * @return NONE on success, otherwise a state error.
             */
            F_err readApplicationPreferences(
                ApplicationPreferences& output)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (!_files->isOpen() || found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot read application preferences: store is not open.");
                    return errors::FAILED_LOAD_STATE;
                }
                std::string folder;
                bool reopen = false;
                bool package = false;
                F_err result = found->second->get("application.preferences.defaultSaveLocation", folder);
                if (result == errors::NONE)
                    result = found->second->get("application.preferences.reopenProjectsOnLaunch", reopen);
                if (result == errors::NONE)
                    result = found->second->get("application.preferences.packageOnClose", package);
                if (result != errors::NONE)
                    return result;
                output.Clear();
                output.set_default_save_location(folder);
                output.set_reopen_projects_on_launch(reopen);
                output.set_package_on_close(package);
                output.set_database_path((_files->workingDirectory() / _files->databaseFileName()).string());
                return errors::NONE;
            }

            /**
             * @brief Resets only application preference values in one database transaction.
             * @return NONE on success, otherwise a state error.
             */
            F_err resetApplicationPreferences()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot reset application preferences: store is not open.");
                    return errors::FAILED_SAVE_STATE;
                }
                auto& state = *found->second;
                return state.withDatabase([&](sqlite3* db)
                {
                    if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot start preferences reset: %s", sqlite3_errmsg(db));
                        return errors::FAILED_SAVE_STATE;
                    }
                    F_err result = state.set("application.preferences.defaultSaveLocation", "");
                    if (result == errors::NONE)
                        result = state.set("application.preferences.reopenProjectsOnLaunch", false);
                    if (result == errors::NONE)
                        result = state.set("application.preferences.packageOnClose", false);
                    if (result == errors::NONE && sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_OK)
                        return errors::NONE;
                    log::engineError("Cannot reset application preferences: %s", sqlite3_errmsg(db));
                    if (sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                        log::engineError("Cannot roll back preferences reset: %s", sqlite3_errmsg(db));
                    return errors::FAILED_SAVE_STATE;
                });
            }

            /**
             * @brief Opens an additional application state namespace.
             * @param name State namespace to open.
             * @return NONE on success or if already open; otherwise a state opening error.
             */
            F_err openState(
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (_shutdownPhase != ShutdownPhase::running || !_files->isOpen())
                {
                    log::engineError("Cannot open application state: files are closed or shutting down.");
                    return errors::FAILED_OPEN_STORE;
                }
                const auto found = _states.find(name);
                if (found != _states.end() && found->second->isOpen())
                    return errors::NONE;
                auto manager = std::make_unique<state::StateManager>();
                const F_err result = manager->open(*_files, name, _applicationId);
                if (result != errors::NONE)
                    return result;
                _states[name] = std::move(manager);
                return errors::NONE;
            }

            /**
             * @brief Returns a borrowed reference to an open application state namespace.
             * @param name State namespace to find.
             * @return Open state manager; the caller must coordinate its lifetime with shutdown.
             * @throws std::out_of_range If the namespace is not open.
             */
            state::StateManager& state(
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find(name);
                if (found == _states.end() || !found->second->isOpen())
                    throw std::out_of_range("Application state manager is not open: " + name);
                return *found->second;
            }

            /**
             * @brief Writes a value in the default application state namespace.
             * @tparam T Value type supported by StateManager.
             * @param key State key to write.
             * @param value Value to persist.
             * @return NONE on success, otherwise a state error.
             */
            template<typename T>
            F_err set(
                const std::string& key,
                const T& value)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot save application state: store is not open.");
                    return errors::FAILED_SAVE_STATE;
                }
                return found->second->set(key, value);
            }

            /**
             * @brief Reads a value from the default application state namespace.
             * @tparam T Value type supported by StateManager.
             * @param key State key to read.
             * @param value Receives the value on success.
             * @return NONE on success, otherwise a state error.
             */
            template<typename T>
            F_err get(
                const std::string& key,
                T& value)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot load application state: store is not open.");
                    return errors::FAILED_LOAD_STATE;
                }
                return found->second->get(key, value);
            }

            /**
             * @brief Starts or retries Engine-owned shutdown without joining any worker.
             * Previously accepted application work drains; new application work is rejected.
             */
            void requestShutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdownPhase == ShutdownPhase::ready)
                        return;
                    if (_shutdownPhase == ShutdownPhase::running)
                    {
                        _shutdownPhase = ShutdownPhase::stopping;
                        _applicationQueue->shutdown();
                    }
                    else
                    {
                        for (auto& item : _shutdownEntries)
                            if (!_closingProjects.count(item.first))
                            {
                                item.second.closeAttempted = false;
                                item.second.cancelAttempted = false;
                            }
                    }
                }
                cancelPrompts("Application is shutting down.", true);
                advanceShutdown();
            }

            /** @brief Requests shutdown without waiting for project work or worker termination. */
            void shutdown()
            {
                requestShutdown();
            }

            /**
             * @brief Advances shutdown using only local state and nonblocking queue operations.
             * Pending opens, closes and worker termination are checked independently.
             * @return Current shutdown phase.
             */
            ShutdownPhase advanceShutdown()
            {
                std::vector<std::string> cancellations;
                bool changed = false;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdownPhase != ShutdownPhase::stopping)
                        return _shutdownPhase;
                    const bool applicationDrained = !_threads->running(_applicationThread);
                    if (applicationDrained && !_shutdownSessionCaptured)
                        captureShutdownSessionLocked();
                    const auto track = [&](const Entry& entry)
                    {
                        const bool active = entry.project->isOpen() || entry.project->isOpening() ||
                            _closingProjects.count(entry.project.get()) || _threads->running(entry.thread) ||
                            (entry.logWorker && _threads->running(entry.logWorker->thread));
                        if (!active && !_shutdownEntries.count(entry.project.get()))
                            return;
                        auto inserted = _shutdownEntries.try_emplace(entry.project.get(), ShutdownEntry{entry});
                        if (inserted.second)
                            changed = true;
                        else if (inserted.first->second.entry.path != entry.path ||
                                 inserted.first->second.entry.id != entry.id)
                        {
                            inserted.first->second.entry.path = entry.path;
                            inserted.first->second.entry.id = entry.id;
                            changed = true;
                        }
                    };
                    for (const auto& entry : _projects)
                        track(entry.second);
                    for (const auto& entry : _retiredProjects)
                        track(entry);

                    for (auto it = _shutdownEntries.begin(); it != _shutdownEntries.end();)
                    {
                        auto& tracked = it->second;
                        const auto& entry = tracked.entry;
                        ProjectManager* project = entry.project.get();
                        const auto registered = _projects.find(entry.path);
                        const bool present = registered != _projects.end() && registered->second.project == entry.project;
                        const auto opening = _openingStatuses.find(entry.path);
                        const auto decision = _openingDecisions.find(entry.path);
                        const bool openingPending = opening != _openingStatuses.end() && !opening->second.result;
                        const bool decisionPending = decision != _openingDecisions.end() && !decision->second.result;
                        if (_closingProjects.count(project))
                            tracked.closeAttempted = true;
                        else if (applicationDrained && present && !openingPending && !decisionPending && project->isOpening())
                        {
                            if (!tracked.cancelAttempted)
                            {
                                tracked.cancelAttempted = true;
                                cancellations.push_back(entry.path);
                            }
                        }
                        else if (applicationDrained && present && !openingPending && !decisionPending && project->isOpen())
                        {
                            if (!tracked.closeAttempted)
                            {
                                tracked.closeAttempted = true;
                                const F_err result = enqueueProjectTaskLocked("", true, true,
                                    [this, path = entry.path](ProjectManager& target, const std::shared_ptr<threads::TaskQueue>& queue)
                                    {
                                        CloseTaskGuard guard{*this, target, queue, true};
                                        // Closing clears the paths, so note them first.
                                        const std::string projectName = target.name();
                                        const std::string projectId = target.id();
                                        const std::string workingPath = target.fileManager().workingDirectory().string();
                                        const std::string archivePath = target.fileManager().archivePath().string();
                                        updateShutdownSessionPath(projectId, workingPath);
                                        bool packaged = false;
                                        const F_err result = target.closeNow(false, &packaged);
                                        std::function<void(const std::string&, const std::string&, F_err, bool, const std::string&)> notify;
                                        {
                                            std::lock_guard<std::mutex> notifyLock(_mutex);
                                            notify = _shutdownCloseNotifier;
                                        }
                                        // Reported before the close counts as finished, so Console delivery cannot stop first.
                                        if (notify)
                                            notify(projectName, projectId, result, packaged, packaged ? archivePath : workingPath);
                                        guard.finish(result);
                                        if (result != errors::NONE)
                                            log::engineError("Shutdown close failed for %s (error %lld); retry shutdown after resolving it.",
                                                             path.c_str(), static_cast<long long>(result));
                                    }, project);
                                if (result != errors::NONE)
                                    log::engineError("Cannot queue shutdown close for %s (error %lld).",
                                                     entry.path.c_str(), static_cast<long long>(result));
                            }
                        }
                        else if (!project->isOpen() && !project->isOpening() && !openingPending &&
                                 !decisionPending && !_closingProjects.count(project))
                        {
                            if (!tracked.threadsStopRequested)
                            {
                                project->requestStopThreads();
                                tracked.threadsStopRequested = true;
                            }
                            entry.queue->shutdown();
                            if (!_threads->running(entry.thread) && entry.logWorker && !tracked.logStopping)
                            {
                                std::lock_guard<std::mutex> logLock(_projectLogsMutex);
                                entry.logWorker->closing = true;
                                entry.logWorker->queue->shutdown();
                                tracked.logStopping = true;
                            }
                            if (!_threads->running(entry.thread) &&
                                (!entry.logWorker || !_threads->running(entry.logWorker->thread)))
                            {
                                it = _shutdownEntries.erase(it);
                                changed = true;
                                continue;
                            }
                        }
                        ++it;
                    }
                    if (changed)
                        publishClosingLocked();
                    if (cancellations.empty() && _shutdownEntries.empty() && applicationDrained)
                        _shutdownPhase = ShutdownPhase::ready;
                }
                for (const auto& path : cancellations)
                    if (queueOpeningDecision(path, OpeningDecision::cancel, DatabaseChoice{}, true) != errors::NONE)
                        log::engineError("Cannot cancel project opening during shutdown: %s", path.c_str());
                return shutdownPhase();
            }

            /**
             * @brief Reads shutdown progress without advancing it.
             * @return Current Engine-local shutdown phase.
             */
            ShutdownPhase shutdownPhase()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _shutdownPhase;
            }

            /**
             * @brief Releases local workers after shutdown is ready.
             * The normal Engine path calls this only after advanceShutdown reports ready. If an owner
             * destroys the manager early, this safety fallback joins its active local workers.
             * Call on the controlling thread, never from a worker being joined.
             */
            void finishShutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdown)
                        return;
                }
                cancelPrompts("Application is shutting down.", true);
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _renameNotifier = nullptr;
                    _renameFailureNotifier = nullptr;
                    _logResolvedNotifier = nullptr;
                    _shutdownCloseNotifier = nullptr;
                    _closingNotifier = nullptr;
                    _openingNotifier = nullptr;
                }
                _applicationQueue->shutdown();
                _threads->join(_applicationThread);
                stopConsoleDelivery();
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _shutdown = true;
                }
                if (close() != errors::NONE)
                    log::engineError("Some project closes could not be queued during final cleanup.");
                std::vector<Entry> projects;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto& entry : _projects)
                    {
                        projects.push_back(entry.second);
                        const auto owned = entry.second.project;
                        const auto queue = entry.second.queue;
                        if (!queue->post([this, owned, queue]
                        {
                            if (owned->isOpening())
                            {
                                if (owned->cancelOpen() != errors::NONE)
                                    log::engineError("Could not cancel project opening during final cleanup.");
                                else
                                    _logs.discardOpening(openingTag(owned.get()));
                                queue->shutdown();
                                return;
                            }
                            bool closing;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                closing = _closingProjects.count(owned.get()) != 0;
                            }
                            if (closing)
                                return;
                            if (owned->isOpen())
                            {
                                const F_err result = queueProjectClose("", [](ProjectManager& target, bool& packaged)
                                {
                                    return target.closeNow(false, &packaged);
                                }, {}, owned.get());
                                if (result == errors::NONE)
                                    return;
                                log::engineError("Could not queue project close during final cleanup.");
                            }
                            queue->shutdown();
                        }))
                        {
                            if (_threads->running(entry.second.thread))
                                log::engineWarn("Project queue was already stopped during final cleanup.");
                        }
                    }
                    projects.insert(projects.end(), _retiredProjects.begin(), _retiredProjects.end());
                }
                // Only this manager's own threads; the shared ThreadManager may hold others.
                for (auto& entry : projects)
                    _threads->join(entry.thread);
                const auto closed = closeAllStatus();
                if (closed && closed->result && *closed->result != errors::NONE)
                    log::engineError("Some projects could not be closed; check their archives and working folders.");
                for (auto& entry : projects)
                    if (entry.logWorker)
                        entry.logWorker->queue->shutdown();
                for (auto& entry : projects)
                    if (entry.logWorker)
                        _threads->join(entry.logWorker->thread);
                for (auto& entry : _retiredProjects)
                    retire(entry);
                _retiredProjects.clear();
                {
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    _projectLogRoutes.clear();
                    _projectLogPaths.clear();
                }
                _projects.clear();
                _shutdownEntries.clear();
                _openOrder.clear();
                _closingProjects.clear();
                _closeAllProjects.clear();
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto& entry : _states)
                        if (entry.second->isOpen() && entry.second->close() != errors::NONE)
                            log::engineError("Cannot close application state: %s", entry.first.c_str());
                    _states.clear();
                    if (_files->isOpen() && _files->close() != errors::NONE)
                        log::engineError("Cannot close application files.");
                }
                _logQueue->shutdown();
                _threads->join(_logThread);
            }

            /**
             * @brief Completes outstanding prompts as dismissed with an error under _promptMutex.
             * @param reason Error text placed in each incomplete response.
             * @param closing Whether to reject future prompt requests.
             */
            void cancelPrompts(
                const std::string& reason,
                bool closing = false)
            {
                std::lock_guard<std::mutex> lock(_promptMutex);
                if (closing)
                    _promptClosing = true;
                for (auto& entry : _pendingPrompts)
                {
                    if (entry.second.completed)
                        continue;
                    entry.second.response.set_request_id(entry.first);
                    entry.second.response.set_dismissed(true);
                    entry.second.response.set_error(reason);
                    entry.second.completed = true;
                }
            }

            /**
             * @brief Consumes a completed prompt response under _promptMutex.
             * @param requestId Message ID returned by requestPrompt.
             * @param response Receives the response on success; unchanged otherwise.
             * @return True if a completed response was removed; false if missing or incomplete.
             */
            bool takePromptResponse(
                uint64_t requestId,
                PromptResponse& response)
            {
                std::lock_guard<std::mutex> lock(_promptMutex);
                const auto found = _pendingPrompts.find(requestId);
                if (found == _pendingPrompts.end() || !found->second.completed)
                    return false;
                response = std::move(found->second.response);
                _pendingPrompts.erase(found);
                return true;
            }

            /**
             * @brief Returns the application identifier by reference.
             */
            const std::string& applicationId() const { return _applicationId; }

            /**
             * @brief Posts work to the application thread without waiting for it.
             * @param task Work to enqueue.
             * @return True if accepted, false if the queue has shut down.
             */
            bool postApplication(
                std::function<void()> task)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (_shutdownPhase != ShutdownPhase::running)
                {
                    log::engineError("Cannot queue application work: shutdown is in progress.");
                    return false;
                }
                return _applicationQueue->post([this, task = std::move(task)]
                {
                    struct Restore
                    {
                        FrayManager* previous;
                        /** @brief Restores the previous application task marker. */
                        ~Restore() { _acceptedApplicationTask = previous; }
                    } restore{_acceptedApplicationTask};
                    _acceptedApplicationTask = this;
                    task();
                });
            }

            /**
             * @brief Routes an incoming Engine message, dispatching project work asynchronously.
             * The Engine must validate and route requests without requiring processes to wait for each other.
             * It dispatches each recognized command to local state or a worker queue, like a central sorting desk.
             * See fray::FrayManager::handleProjectMessage for project-scoped work.
             * Called by the Engine message thread; may stop IPC or enqueue application work.
             * @param incoming Parsed incoming message.
             * @param ipc IPC manager used for replies; must outlive queued work.
             */
            void handleApplicationMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            /**
             * @brief Sends a renderer prompt and tracks its response under _promptMutex.
             * A user choice arrives independently of the function that requested it.
             * The method validates and records the request before sending, like filing a numbered question.
             * See fray::FrayManager::takePromptResponse for consuming a completed response.
             * @param ipc IPC manager used to send the request.
             * @param request Prompt with a nonblank title and nonblank labeled buttons.
             * @param requestId Receives the generated message ID only on success.
             * @return True if queued; false for invalid input, shutdown, frame construction failure, or send failure.
             */
            bool requestPrompt(
                ipc::IPCManager& ipc,
                const PromptRequest& request,
                uint64_t& requestId);

            /**
             * @brief Queues a project open on its own worker.
             * @param path Project folder or archive path.
             * @param choice Folder/archive conflict policy.
             * @param cancelOnDatabaseConflict Whether to cancel a pending database choice automatically.
             * @param mode Whether to open, create, or resolve an existing folder.
             * @param origin Optional message origin for publishing the eventual result.
             * @param restoreOrder Optional saved ordering used for startup restoration.
             * @param expectedId Optional saved identity that a restored project must match.
             * @return NONE when queued, or an immediate validation or dispatch error.
             */
            F_err openProject(
                const std::string& path,
                files::ConflictChoice choice = files::ConflictChoice::Ask,
                bool cancelOnDatabaseConflict = false,
                files::OpenMode mode = files::OpenMode::OpenOrCreate,
                std::optional<OpeningOrigin> origin = std::nullopt,
                std::optional<std::size_t> restoreOrder = std::nullopt,
                const std::string& expectedId = "")
            {
                reapRetired();
                bool down;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    down = _shutdown || (_shutdownPhase != ShutdownPhase::running && _acceptedApplicationTask != this);
                }
                if (down)
                {
                    log::engineError("Cannot open project: FrayManager is shut down.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                if (path.empty())
                {
                    log::engineError("Cannot open project: path is empty.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                std::error_code error;
                const std::string key = projectKey(path, error);
                if (error)
                {
                    log::engineError("Cannot resolve project path: %s", error.message().c_str());
                    return errors::FAILED_OPEN_PROJECT;
                }
                bool alreadyOpen = false;
                ProjectManager* project = nullptr;
                std::shared_ptr<threads::TaskQueue> queue;
                std::optional<bool> newProjectPackageDefault;
                bool posted = false;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdown || (_shutdownPhase != ShutdownPhase::running && _acceptedApplicationTask != this))
                    {
                        log::engineError("Cannot open project: FrayManager is shut down.");
                        return errors::FAILED_OPEN_PROJECT;
                    }
                    const auto opening = _openingStatuses.find(key);
                    if (opening != _openingStatuses.end() && !opening->second.result)
                        alreadyOpen = true;
                    const auto closing = _closeStatuses.find(key);
                    if (closing != _closeStatuses.end() && closing->second.closing)
                        alreadyOpen = true;
                    const auto decision = _openingDecisions.find(key);
                    if (decision != _openingDecisions.end() && !decision->second.result)
                        alreadyOpen = true;
                    const auto found = _projects.find(key);
                    if (!alreadyOpen && found != _projects.end())
                    {
                        if (found->second.project->isOpen() || found->second.project->isOpening() ||
                            _closingProjects.count(found->second.project.get()))
                            alreadyOpen = true;
                        else
                        {
                            forgetProject(found->second.project.get());
                            retainRetiredLocked(std::move(found->second));
                            _projects.erase(found);
                        }
                    }
                    if (!alreadyOpen)
                    {
                        const bool mayCreate = mode == files::OpenMode::OpenOrCreate || mode == files::OpenMode::CreateNew ||
                            mode == files::OpenMode::CreateInFolder || mode == files::OpenMode::CreateInFolderResolve;
                        if (mayCreate && _files->isOpen())
                        {
                            const auto state = _states.find("Fray");
                            if (state == _states.end() || !state->second->isOpen())
                            {
                                log::engineError("Cannot create project: application state is unavailable.");
                                return errors::FAILED_LOAD_STATE;
                            }
                            bool value = false;
                            const F_err result = state->second->get("application.preferences.packageOnClose", value);
                            if (result != errors::NONE)
                            {
                                log::engineError("Cannot create project: application packaging default is invalid.");
                                return result;
                            }
                            newProjectPackageDefault = value;
                        }
                        _openingDecisions.erase(key);
                        _closeStatuses.erase(key);
                        Entry entry;
                        entry.path = key;
                        entry.restoreOrder = restoreOrder;
                        entry.project = std::make_shared<ProjectManager>();
                        entry.queue = std::make_shared<threads::TaskQueue>();
                        entry.logWorker = std::make_shared<ProjectLogWorker>();
                        project = entry.project.get();
                        queue = entry.queue;
                        project->setLogCloseBarrier(
                            [worker = entry.logWorker] { return worker->closeReady.load(); });
                        const auto tag = openingTag(project);
                        _logs.beginOpening(tag);
                        {
                            std::lock_guard<std::mutex> logLock(_projectLogsMutex);
                            entry.logWorker->identity = tag;
                            _projectLogRoutes.emplace(tag, entry.logWorker);
                            _projectLogPaths[key] = entry.logWorker;
                        }
                        {
                            // First line under the tag, so the Console shows the session divider before any entry for this project.
                            log::ProjectScope scope(tag);
                            log::engineSession(std::filesystem::path(key).stem().string());
                        }
                        project->setCloseDispatcher([this, project](bool package)
                        {
                            return queueProjectClose("", [package](ProjectManager& target, bool& packaged)
                            {
                                return target.closeNow(package, &packaged);
                            }, {}, project);
                        });
                        project->beginOpening();
                        project->setRenameCallback([this, project](const std::filesystem::path& renamed)
                                                   {
                                                       rekey(project, renamed);
                                                   });
                        try
                        {
                            entry.logWorker->thread = _threads->spawn("project-logs:" + key,
                                [worker = entry.logWorker](threads::StopToken) { worker->queue->run(); });
                            entry.thread = _threads->spawn("project:" + key, [queue, project](threads::StopToken)
                            {
                                queue->run([project] { return project->hasThreads(); });
                            });
                            _projects.emplace(key, entry);
                            _openingStatuses.insert_or_assign(key, OpeningStatus{path, std::nullopt, origin, restoreOrder.has_value()});
                            posted = queue->post([this, owned = entry.project, queue, key, path, choice,
                                                  cancelOnDatabaseConflict, mode, newProjectPackageDefault, expectedId]
                            {
                                ProjectManager* project = owned.get();
                                F_err result = errors::FAILED_OPEN_PROJECT;
                                try
                                {
                                    {
                                        const log::ProjectScope tag(openingTag(project));
                                        result = project->open(path, _applicationId, choice, _threads, queue, mode,
                                                               newProjectPackageDefault);
                                    }
                                    if (result == errors::NONE && !expectedId.empty() && project->id() != expectedId)
                                    {
                                        log::engineError("Cannot restore project: saved identity does not match %s.", path.c_str());
                                        project->setLogCloseBarrier(nullptr);
                                        if (project->closeNow(false, nullptr, true) != errors::NONE)
                                        {
                                            log::engineError("Cannot release a project with an unexpected identity.");
                                            if (registerOpenedProject(project) != errors::NONE)
                                                log::engineError("Cannot register the unreleased project.");
                                        }
                                        result = errors::FAILED_OPEN_PROJECT;
                                    }
                                    if (result == errors::NONE)
                                        result = registerOpenedProject(project);
                                    if (result != errors::NONE && result != errors::DATABASE_CONFLICT && !project->isOpen())
                                        _logs.discardOpening(openingTag(project));
                                    if (result == errors::DATABASE_CONFLICT && cancelOnDatabaseConflict)
                                    {
                                        if (project->cancelOpen() != errors::NONE)
                                            log::engineError("Could not cancel the pending database choice.");
                                        else
                                        {
                                            _logs.discardOpening(openingTag(project));
                                            queue->shutdown();
                                        }
                                    }
                                    if (result != errors::NONE && result != errors::DATABASE_CONFLICT && !project->isOpen())
                                        queue->shutdown();
                                }
                                catch (const std::exception& exception)
                                {
                                    log::engineError("Could not open project: %s", exception.what());
                                    result = errors::FAILED_OPEN_PROJECT;
                                    if (!project->isOpen())
                                    {
                                        {
                                            std::lock_guard<std::recursive_mutex> lock(project->_mutex);
                                            project->abandon(true);
                                        }
                                        _logs.discardOpening(openingTag(project));
                                        queue->shutdown();
                                    }
                                }
                                OpeningStatus status;
                                std::function<void(const OpeningStatus&)> notify;
                                {
                                    std::lock_guard<std::mutex> lock(_mutex);
                                    auto& current = _openingStatuses.at(key);
                                    current.result = result;
                                    current.remainsOpen = project->isOpen();
                                    status = current;
                                    notify = _openingNotifier;
                                }
                                if (notify)
                                    notify(status);
                            });
                            if (!posted)
                            {
                                _openingStatuses.at(key).result = errors::FAILED_OPEN_PROJECT;
                                _logs.discardOpening(tag);
                                auto registered = _projects.find(key);
                                retainRetiredLocked(std::move(registered->second));
                                _projects.erase(registered);
                            }
                        }
                        catch (const std::exception&)
                        {
                            const auto registered = _projects.find(key);
                            if (registered != _projects.end() && registered->second.project == entry.project)
                                _projects.erase(registered);
                            _openingStatuses.erase(key);
                            {
                                std::lock_guard<std::mutex> logLock(_projectLogsMutex);
                                _projectLogRoutes.erase(tag);
                                _projectLogPaths.erase(key);
                            }
                            _logs.discardOpening(tag);
                            entry.queue->shutdown();
                            entry.logWorker->queue->shutdown();
                            _threads->join(entry.thread);
                            _threads->join(entry.logWorker->thread);
                            throw;
                        }
                    }
                }
                if (alreadyOpen)
                {
                    log::engineError("Project is already open: %s", key.c_str());
                    return errors::PROJECT_ALREADY_OPEN;
                }
                if (!posted)
                {
                    log::engineError("Cannot open project: project queue is stopped.");
                    return errors::FAILED_OPEN_PROJECT;
                }
                return errors::NONE;
            }

            /**
             * @brief Reads the latest project-open state for a folder or archive path.
             * @param path Project folder or archive path.
             * @return The open state, or nullopt if no open was queued for that path.
             */
            std::optional<OpeningStatus> openingStatus(
                const std::string& path)
            {
                std::error_code error;
                const std::string key = projectKey(path, error);
                if (error)
                {
                    log::engineError("Cannot resolve project path: %s", error.message().c_str());
                    return std::nullopt;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _openingStatuses.find(key);
                return found == _openingStatuses.end() ? std::nullopt : std::optional<OpeningStatus>(found->second);
            }

            /**
             * @brief Installs a publisher for completed project-open states.
             * @param notifier Publisher invoked outside the manager lock; empty clears it.
             */
            void setOpeningNotifier(
                std::function<void(const OpeningStatus&)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _openingNotifier = std::move(notifier);
            }

            /**
             * @brief Lists candidate databases for an opening project.
             * @param name Project path or unique bare name.
             * @return Candidate paths, or an empty vector if no matching project or candidates exist.
             */
            std::vector<std::string> databaseCandidates(
                const std::string& name)
            {
                F_err error;
                auto entry = find(name, error);
                if (!entry && error == errors::PROJECT_NOT_FOUND)
                    log::engineError("No project is waiting for a database choice: %s", name.c_str());
                return entry ? entry->project->databaseCandidates() : std::vector<std::string>();
            }

            /**
             * @brief Queues a database choice on the project thread.
             * Inspect openingDecisionStatus() for its eventual result.
             * @param name Project path or unique bare name.
             * @param choice Database selection to apply.
             * @return NONE when queued, PROJECT_AMBIGUOUS for an ambiguous name, or FAILED_OPEN_PROJECT for lookup or queue failure.
             */
            F_err resolveDatabase(
                const std::string& name,
                const DatabaseChoice& choice)
            {
                return queueOpeningDecision(name, OpeningDecision::resolve, choice);
            }

            /**
             * @brief Queues cancellation of a pending open and retires it after cancellation.
             * Inspect openingDecisionStatus() for its eventual result.
             * @param name Project path or unique bare name.
             * @return NONE when queued, PROJECT_AMBIGUOUS for an ambiguous name, or FAILED_OPEN_PROJECT for lookup or queue failure.
             */
            F_err cancelProject(
                const std::string& name)
            {
                return queueOpeningDecision(name, OpeningDecision::cancel, DatabaseChoice{});
            }

            /**
             * @brief Reads the latest queued database-choice action for a project path.
             * The result remains available after cancellation until the path is opened again.
             * @param path Project folder or archive path.
             * @return Current action and optional result, or nullopt if no action has been queued for this path.
             */
            std::optional<OpeningDecisionStatus> openingDecisionStatus(
                const std::string& path)
            {
                std::error_code error;
                const std::string key = projectKey(path, error);
                if (error)
                {
                    log::engineError("Cannot resolve project path: %s", error.message().c_str());
                    return std::nullopt;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _openingDecisions.find(key);
                return found == _openingDecisions.end() ? std::nullopt
                                                         : std::optional<OpeningDecisionStatus>(found->second);
            }

            /**
             * @brief Returns a non-owning reference to an open project under registry lookup.
             * The reference is valid only while the project remains registered.
             * @param name Project path or unique bare name.
             * @return Matching open project.
             * @throws std::invalid_argument If the name is ambiguous.
             * @throws std::out_of_range If the project is not open.
             */
            ProjectManager& project(
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                F_err error;
                const auto found = lookup(name, error);
                if (error == errors::PROJECT_AMBIGUOUS)
                    throw std::invalid_argument("Multiple projects have this name; use the full path: " + name);
                if (found == _projects.end() || !found->second.project->isOpen())
                    throw std::out_of_range("Project is not open: " + name);
                return *found->second.project;
            }

        private:
            /**
             * @brief Closes the project log on its worker, then returns close work to the project queue.
             * @param project Project retained until the close task runs.
             * @param queue Project's task queue.
             * @param worker Project's log worker.
             * @param id Project log identity.
             * @param task Project close work.
             */
            void queueLogClose(
                const std::shared_ptr<ProjectManager>& project,
                const std::shared_ptr<threads::TaskQueue>& queue,
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::string& id,
                std::function<void(ProjectManager&, const std::shared_ptr<threads::TaskQueue>&)> task)
            {
                worker->closeReady = false;
                bool posted;
                {
                    // Finish any rename already in progress before enqueuing the log close.
                    std::lock_guard<std::recursive_mutex> projectLock(project->_mutex);
                    std::lock_guard<std::mutex> lock(_projectLogsMutex);
                    worker->closing = true;
                    auto close = [this, project, queue, worker, id, task]
                    {
                        bool closed = false;
                        try
                        {
                            closed = _logs.closeProject(id);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(stderr, "Cannot close project log: %s\n", error.what());
                        }
                        if (!closed)
                        {
                            std::lock_guard<std::mutex> lock(_projectLogsMutex);
                            worker->closing = false;
                        }
                        worker->closeReady = closed;
                        if (!queue->post([project, queue, task] { task(*project, queue); }))
                            std::fprintf(stderr, "Cannot finish project close: project queue is stopped.\n");
                    };
                    posted = worker->queue->post([worker, close = std::move(close)]
                    {
                        if (worker->renaming)
                            worker->deferredClose = close;
                        else
                            close();
                    });
                    if (!posted)
                        worker->closing = false;
                }
                if (!posted)
                {
                    std::fprintf(stderr, "Cannot close project log: project log worker is stopped.\n");
                    task(*project, queue);
                }
            }

            /**
             * @brief Finds an open project and posts work to its queue under _mutex.
             * @param target Path or unique bare name; empty can select the latest project.
             * @param allowLatest Whether an empty target selects the most recently opened project.
             * @param closing Whether to mark the project as closing until the task finishes.
             * @param task Work receiving the project and its shared queue on the project thread.
             * @param exact Optional registered project to select instead of target.
             * @return NONE if queued, PROJECT_NOT_FOUND or PROJECT_AMBIGUOUS for lookup failure, or FAILED_CLOSE_PROJECT if closing or the queue is stopped.
             */
            F_err enqueueProjectTask(
                const std::string& target,
                bool allowLatest,
                bool closing,
                std::function<void(ProjectManager&, const std::shared_ptr<threads::TaskQueue>&)> task,
                ProjectManager* exact = nullptr)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return enqueueProjectTaskLocked(target, allowLatest, closing, std::move(task), exact);
            }

            /**
             * @brief Selects and queues project work while the caller holds _mutex.
             * @param target Path or unique bare name; empty can select the latest project.
             * @param allowLatest Whether an empty target selects the latest project.
             * @param closing Whether this is a close task.
             * @param task Work receiving the selected project and its queue.
             * @param exact Optional registered project to select instead of target.
             * @return NONE when queued, otherwise a lookup or dispatch error.
             */
            F_err enqueueProjectTaskLocked(
                const std::string& target,
                bool allowLatest,
                bool closing,
                std::function<void(ProjectManager&, const std::shared_ptr<threads::TaskQueue>&)> task,
                ProjectManager* exact)
            {
                if (!closing && _shutdownPhase != ShutdownPhase::running && _acceptedApplicationTask != this)
                {
                    log::engineError("Cannot dispatch project work: shutdown is in progress.");
                    return errors::FAILED_CLOSE_PROJECT;
                }
                _openOrder.erase(std::remove_if(_openOrder.begin(), _openOrder.end(),
                    [](ProjectManager* project) { return !project->isOpen(); }), _openOrder.end());
                std::shared_ptr<ProjectManager> project;
                std::shared_ptr<threads::TaskQueue> queue;
                std::shared_ptr<ProjectLogWorker> logWorker;
                F_err lookupError = errors::PROJECT_NOT_FOUND;
                if (exact)
                {
                    for (auto& entry : _projects)
                        if (entry.second.project.get() == exact && exact->isOpen())
                        {
                            project = entry.second.project;
                            queue = entry.second.queue;
                            logWorker = entry.second.logWorker;
                            break;
                        }
                }
                else if (target.empty() && allowLatest)
                {
                    if (!_openOrder.empty())
                        for (auto& entry : _projects)
                            if (entry.second.project.get() == _openOrder.back())
                            {
                                project = entry.second.project;
                                queue = entry.second.queue;
                                logWorker = entry.second.logWorker;
                                break;
                            }
                }
                else if (!target.empty())
                {
                    const auto found = lookup(target, lookupError);
                    if (found != _projects.end() && found->second.project->isOpen())
                    {
                        project = found->second.project;
                        queue = found->second.queue;
                        logWorker = found->second.logWorker;
                    }
                    else if (lookupError == errors::NONE)
                        lookupError = errors::PROJECT_NOT_FOUND;
                }
                if (!project || !queue)
                {
                    log::engineError("Cannot dispatch project task: %s",
                                     lookupError == errors::PROJECT_AMBIGUOUS
                                         ? "multiple projects have this name; use the full path."
                                         : "no matching project is open.");
                    return lookupError;
                }
                if (_closingProjects.count(project.get()))
                {
                    log::engineError("Cannot dispatch project task: project is already closing.");
                    return errors::FAILED_CLOSE_PROJECT;
                }
                std::string logId;
                if (closing)
                {
                    const auto id = _logIds.find(project.get());
                    if (!logWorker || id == _logIds.end())
                    {
                        log::engineError("Cannot close project: project log is not registered.");
                        return errors::FAILED_CLOSE_PROJECT;
                    }
                    logId = id->second;
                    const auto registered = std::find_if(_projects.begin(), _projects.end(),
                        [&project](const auto& entry) { return entry.second.project == project; });
                    if (registered == _projects.end())
                    {
                        log::engineError("Cannot close project: it is no longer registered.");
                        return errors::FAILED_CLOSE_PROJECT;
                    }
                    _closeStatusKeys[project.get()] = registered->first;
                    _closeStatuses.insert_or_assign(registered->first,
                        ProjectManager::CloseStatus{true, std::nullopt});
                    _closingProjects.insert(project.get());
                    project->_closePending = true;
                    {
                        std::lock_guard<std::mutex> closeLock(project->_closeDispatchMutex);
                        project->_closeStatus = ProjectManager::CloseStatus{true, std::nullopt};
                    }
                }
                if (!queue->post([this, project, queue, logWorker, logId, closing, task = std::move(task)]
                {
                    if (closing)
                        queueLogClose(project, queue, logWorker, logId, task);
                    else
                        task(*project, queue);
                }))
                {
                    if (closing)
                    {
                        _closingProjects.erase(project.get());
                        project->_closePending = false;
                        _closeStatuses.at(_closeStatusKeys.at(project.get())) =
                            ProjectManager::CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
                        _closeStatusKeys.erase(project.get());
                        std::lock_guard<std::mutex> closeLock(project->_closeDispatchMutex);
                        project->_closeStatus = ProjectManager::CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
                    }
                    log::engineError("Cannot dispatch project task: its queue is stopped.");
                    return errors::FAILED_CLOSE_PROJECT;
                }
                if (closing)
                    publishClosingLocked();
                return errors::NONE;
            }

            /**
             * @brief Records an aggregate member's result while holding _mutex.
             * @param project Project whose close finished or could not be dispatched.
             * @param result Close result.
             */
            void finishCloseAllMemberLocked(
                ProjectManager* project,
                F_err result)
            {
                if (!_closeAllProjects.erase(project))
                    return;
                if (result != errors::NONE)
                    _closeAllFailed = true;
                if (_closeAllProjects.empty())
                    _closeAllStatus = ProjectManager::CloseStatus{
                        false, _closeAllFailed ? errors::FAILED_CLOSE_PROJECT : errors::NONE};
            }

            /**
             * @brief Clears the closing marker and, on success, forgets the project and stops its queue.
             * Takes _mutex and updates any active aggregate close.
             * @param project Project whose close finished.
             * @param queue Project queue to shut down on success.
             * @param result Close result; NONE indicates success.
             * @param removeOnSuccess Whether to remove the project from the registry.
             */
            void finishProjectClose(
                ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue,
                F_err result,
                bool removeOnSuccess = false)
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const bool changed = _closingProjects.erase(&project) != 0;
                    project._closePending = false;
                    const auto statusKey = _closeStatusKeys.find(&project);
                    if (statusKey != _closeStatusKeys.end())
                    {
                        _closeStatuses.at(statusKey->second) = ProjectManager::CloseStatus{false, result};
                        _closeStatusKeys.erase(statusKey);
                    }
                    if (result == errors::NONE)
                    {
                        forgetProject(&project);
                        queue->shutdown();
                        if (removeOnSuccess)
                        {
                            const auto found = std::find_if(_projects.begin(), _projects.end(),
                                [&project](const auto& entry) { return entry.second.project.get() == &project; });
                            if (found != _projects.end())
                            {
                                retainRetiredLocked(std::move(found->second));
                                _projects.erase(found);
                            }
                            else
                                std::fprintf(stderr, "Cannot retire closed project: it is no longer registered.\n");
                        }
                    }
                    else if (_shutdown)
                        queue->shutdown();
                    finishCloseAllMemberLocked(&project, result);
                    if (changed)
                        publishClosingLocked();
                    {
                        std::lock_guard<std::mutex> closeLock(project._closeDispatchMutex);
                        project._closeStatus = ProjectManager::CloseStatus{false, result};
                    }
                }
            }

            /**
             * @brief Ensures a queued close clears its closing marker even on early exit.
             */
            struct CloseTaskGuard
            {
                /**
                 * @brief Non-owning manager that tracks the close.
                 */
                FrayManager& manager;
                /**
                 * @brief Non-owning project being closed.
                 */
                ProjectManager& project;
                /**
                 * @brief Non-owning reference to the shared project queue handle.
                 */
                const std::shared_ptr<threads::TaskQueue>& queue;
                /**
                 * @brief Whether close completion still needs to be recorded.
                 */
                bool active;
                /** @brief Whether successful completion removes the registered project. */
                bool removeOnSuccess = false;

                /**
                 * @brief Finishes an active close according to whether the project remains open.
                 */
                ~CloseTaskGuard()
                {
                    if (active)
                        manager.finishProjectClose(project, queue,
                            project.isOpen() ? errors::FAILED_CLOSE_PROJECT : errors::NONE, removeOnSuccess);
                }

                /**
                 * @brief Records the close result once and disarms the guard.
                 * @param result Close result; NONE indicates success.
                 */
                void finish(
                    F_err result)
                {
                    if (active)
                    {
                        manager.finishProjectClose(project, queue, result, removeOnSuccess);
                        active = false;
                    }
                }
            };

            /**
             * @brief Queues a close operation; an empty target selects the latest open project.
             * If supplied, completion runs on the project thread, or on the caller if dispatch fails.
             * @param target Project path, unique bare name, or empty for latest.
             * @param operation Close work receiving the project and a packaged output flag.
             * @param completion Callback receiving project name or target, result, and whether packaging occurred.
             * @param exact Optional registered project to select instead of target.
             * @param removeOnSuccess Whether successful close removes the registry entry.
             * @return NONE when queued, or the dispatch error.
             */
            F_err queueProjectClose(
                const std::string& target,
                std::function<F_err(ProjectManager&, bool&)> operation,
                std::function<void(const std::string&, F_err, bool)> completion,
                ProjectManager* exact = nullptr,
                bool removeOnSuccess = false)
            {
                const F_err result = enqueueProjectTask(target, true, true,
                    [this, operation = std::move(operation), completion, removeOnSuccess](ProjectManager& project,
                        const std::shared_ptr<threads::TaskQueue>& queue)
                    {
                        CloseTaskGuard guard{*this, project, queue, true, removeOnSuccess};
                        const std::string name = project.name();
                        bool packaged = false;
                        const F_err result = operation(project, packaged);
                        guard.finish(result);
                        if (completion)
                            completion(name, result, packaged);
                    }, exact);
                if (result != errors::NONE && completion)
                    completion(target, result, false);
                return result;
            }

            /**
             * @brief Validates and dispatches a project message to its project queue.
             * Project work must run independently on the correct project's worker.
             * The dispatcher validates routing and posts a task, like forwarding an addressed work order.
             * See fray::ProjectManager::handleProjectMessage for processing on the queue.
             * @param incoming Parsed message to route.
             * @param ipc IPC manager for asynchronous replies; must outlive queued work.
             */
            void handleProjectMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            /**
             * @brief Announces the most recently opened eligible project and its saved layout.
             * The renderer needs a current project and layout when the active selection changes.
             * It posts a snapshot from the project queue, like sending an updated workspace card.
             * See fray::FrayManager::watchRenames for related notifications.
             * Selects under _mutex, reads layout on the project thread, and queues renderer messages.
             * @param ipc IPC manager that must outlive queued work and registered callbacks.
             */
            void announceActiveProject(
                ipc::IPCManager& ipc);

            /**
             * @brief Installs independent project-opening result and active-project announcements.
             * Completed opens and restores must update requesters and the renderer without blocking their workers.
             * The callback reacts to opening status changes, like a desk issuing a completion notice.
             * See fray::sendProjectOpenResult for the targeted result.
             * @param ipc IPC manager that must outlive queued work.
             */
            void watchProjectOpenings(
                ipc::IPCManager& ipc);

            /**
             * @brief Copies a stored log entry into its protobuf representation.
             * @param entry Stored log entry.
             * @param out Protobuf to populate.
             */
            static void toProto(
                const logs::Entry& entry,
                LogEntry& out)
            {
                out.set_arrived_us(entry.arrivedUs);
                out.set_uid(entry.uid);
                out.set_process(static_cast<ProcessKind>(entry.process));
                out.set_level(entry.level);
                out.set_thread(entry.thread);
                out.set_project(entry.project);
                out.set_text(entry.text);
                out.set_kind(static_cast<LogEntryKind>(entry.kind));
                out.set_destination(static_cast<ProcessKind>(entry.destination));
                out.set_operation(entry.operation);
                out.set_ref_uid(entry.refUid);
            }

            /**
             * @brief Stores and forwards incoming log entries or sends a filtered log page.
             * Live and historical log requests share the Engine's log store.
             * It records external lines or builds a bounded page, like filing and retrieving reports.
             * See fray::FrayManager::forwardLogEntry for live delivery.
             * @param incoming Parsed log message.
             * @param ipc IPC manager used to send renderer messages.
             */
            void handleLogMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            /**
             * @brief Installs callbacks forwarding project renames and resolved opening log tags.
             * The renderer needs project identity updates as operations complete.
             * These callbacks queue notifications, like sending address updates as they are recorded.
             * See fray::projectRenamedFrame for the rename payload.
             * Callbacks capture ipc by reference and are cleared on shutdown.
             * @param ipc IPC manager that must outlive the callbacks.
             */
            void watchRenames(
                ipc::IPCManager& ipc);

        public:
            /**
             * @brief Queues restoration of the saved project session when enabled.
             * Reopening the previous session must not block startup while projects open.
             * The method validates saved identities and paths, then posts opens to the application queue.
             * It acts like handing a saved list to a clerk. See fray::FrayManager::watchProjectOpenings for results.
             * @param ipc IPC manager that must outlive queued work.
             * @return NONE when restoration is disabled, absent, or queued; otherwise a state or dispatch error.
             */
            F_err restoreProjects(
                ipc::IPCManager& ipc);

            /**
             * @brief Installs a nonblocking pending-close snapshot notifier and sends its initial snapshot.
             * @param notifier Callback invoked under _mutex; it must only queue work and must not reenter this manager.
             */
            void setClosingNotifier(
                std::function<void(const ProjectClosingStatuses&)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                {
                    _closingNotifier = std::move(notifier);
                    if (_closingNotifier)
                        _closingNotifier(closingStatusesLocked());
                }
            }

            /**
             * @brief Callback receiving a renamed project's ID, new path key, and name.
             */
            using RenameNotifier = std::function<void(const std::string& id, const std::string& path,
                                                      const std::string& name)>;

            /**
             * @brief Installs the rename callback under _mutex unless the manager is marked shut down.
             * @param notifier Callback receiving project ID, new path key, and name; empty clears it.
             */
            void setRenameNotifier(
                RenameNotifier notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _renameNotifier = std::move(notifier);
            }

            /**
             * @brief Installs a notifier for asynchronously failed project renames.
             * @param notifier Callback receiving the stable project ID.
             */
            void setRenameFailureNotifier(
                std::function<void(const std::string&)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _renameFailureNotifier = std::move(notifier);
            }

            /**
             * @brief Installs the callback reporting projects closed by shutdown, under _mutex unless the manager is marked shut down.
             * @param notifier Callback receiving name, ID, result, packaged flag and path; empty clears it. It runs on a project worker and must only queue work.
             */
            void setShutdownCloseNotifier(
                std::function<void(const std::string& name, const std::string& id, F_err result, bool packaged,
                                   const std::string& path)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _shutdownCloseNotifier = std::move(notifier);
            }

            /**
             * @brief Installs the opening-log resolution callback under _mutex unless the manager is marked shut down.
             * @param notifier Callback receiving the temporary opening tag and project ID; empty clears it.
             */
            void setLogResolvedNotifier(
                std::function<void(const std::string& openingTag, const std::string& id)> notifier)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_shutdown)
                    _logResolvedNotifier = std::move(notifier);
            }

            /**
             * @brief Queues a project close without waiting for completion.
             * @param target Project path, unique bare name, or empty for the latest project.
             * @param package Whether to package the project when closing.
             * @param completion Callback receiving name or target, close result, and whether packaging occurred; runs on the project thread or caller on dispatch failure.
             */
            void requestCloseProject(
                const std::string& target,
                bool package,
                std::function<void(const std::string&, F_err, bool)> completion)
            {
                queueProjectClose(target, [package](ProjectManager& project, bool& packaged)
                {
                    return project.closeNow(package, &packaged);
                }, std::move(completion));
            }

            /**
             * @brief Queues a project close and removes its registry entry on success.
             * Retired workers are joined later, after they have stopped.
             * @param name Project path or unique bare name; a closed registered entry can also be removed.
             * @return NONE when queued or a closed entry was removed, otherwise a lookup or dispatch error.
             */
            F_err closeProject(
                const std::string& name)
            {
                reapRetired();
                std::shared_ptr<ProjectManager> project;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    F_err error;
                    auto found = lookup(name, error);
                    if (found == _projects.end() && error == errors::PROJECT_NOT_FOUND)
                        found = lookup(name, error, true);
                    if (found == _projects.end())
                    {
                        log::engineError("Cannot close project: project is not open: %s", name.c_str());
                        return error == errors::PROJECT_AMBIGUOUS ? error : errors::FAILED_CLOSE_PROJECT;
                    }
                    project = found->second.project;
                    if (_closingProjects.count(project.get()) || project->isOpening())
                    {
                        log::engineError("Cannot close project: project is already closing or opening.");
                        return errors::FAILED_CLOSE_PROJECT;
                    }
                    if (!project->isOpen())
                    {
                        _closeStatuses.insert_or_assign(found->first,
                            ProjectManager::CloseStatus{false, errors::NONE});
                        forgetProject(project.get());
                        retainRetiredLocked(std::move(found->second));
                        _projects.erase(found);
                        return errors::NONE;
                    }
                }
                return queueProjectClose(name, [](ProjectManager& target, bool& packaged)
                {
                    return target.closeNow(false, &packaged);
                }, {}, project.get(), true);
            }

            /**
             * @brief Reads the latest project close state, including after registry removal.
             * @param name Project path or unique bare name.
             * @return Close state, or nullopt if no unique matching close is recorded.
             */
            std::optional<ProjectManager::CloseStatus> closeStatus(
                const std::string& name)
            {
                if (name.empty() || name.find('\0') != std::string::npos)
                {
                    log::engineError("Cannot read project close status: invalid project name.");
                    return std::nullopt;
                }
                std::filesystem::path input(name);
                std::lock_guard<std::mutex> lock(_mutex);
                if (input.is_absolute() || input.has_parent_path())
                {
                    std::error_code error;
                    const auto key = projectKey(name, error);
                    if (error)
                    {
                        log::engineError("Cannot resolve project path: %s", error.message().c_str());
                        return std::nullopt;
                    }
                    const auto found = _closeStatuses.find(key);
                    return found == _closeStatuses.end() ? std::nullopt
                                                        : std::optional<ProjectManager::CloseStatus>(found->second);
                }
                if (input.extension() == ".fry")
                    input.replace_extension();
                const ProjectManager::CloseStatus* match = nullptr;
                for (const auto& entry : _closeStatuses)
                {
                    if (std::filesystem::path(entry.first).filename() != input)
                        continue;
                    if (match)
                    {
                        log::engineError("Multiple close statuses match %s; use the full path.", name.c_str());
                        return std::nullopt;
                    }
                    match = &entry.second;
                }
                return match ? std::optional<ProjectManager::CloseStatus>(*match) : std::nullopt;
            }

            /**
             * @brief Queues all open project closes independently; entries remain registered.
             * Already queued closes are included; repeated calls while pending add any newly open projects.
             * @return NONE when accepted, or FAILED_CLOSE_PROJECT if any dispatch was rejected.
             */
            F_err close()
            {
                reapRetired();
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_closeAllStatus || !_closeAllStatus->closing)
                {
                    _closeAllProjects.clear();
                    _closeAllFailed = false;
                }
                for (const auto& entry : _projects)
                    if (entry.second.project->isOpen() || _closingProjects.count(entry.second.project.get()))
                        _closeAllProjects.insert(entry.second.project.get());
                if (_closeAllProjects.empty())
                {
                    _closeAllStatus = ProjectManager::CloseStatus{false, errors::NONE};
                    return errors::NONE;
                }
                _closeAllStatus = ProjectManager::CloseStatus{true, std::nullopt};
                bool rejected = false;
                for (const auto& entry : _projects)
                {
                    auto project = entry.second.project;
                    if (!_closeAllProjects.count(project.get()) || _closingProjects.count(project.get()))
                        continue;
                    const F_err queued = enqueueProjectTaskLocked("", true, true,
                        [this](ProjectManager& target, const std::shared_ptr<threads::TaskQueue>& queue)
                        {
                            CloseTaskGuard guard{*this, target, queue, true};
                            const F_err result = target.closeNow();
                            guard.finish(result);
                        }, project.get());
                    if (queued != errors::NONE)
                    {
                        rejected = true;
                        finishCloseAllMemberLocked(project.get(), queued);
                    }
                }
                return rejected ? errors::FAILED_CLOSE_PROJECT : errors::NONE;
            }

            /**
             * @brief Reads the latest aggregate close state.
             * @return Pending or completed state, or nullopt before the first close-all request.
             */
            std::optional<ProjectManager::CloseStatus> closeAllStatus()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _closeAllStatus;
            }
    };
}

#endif
