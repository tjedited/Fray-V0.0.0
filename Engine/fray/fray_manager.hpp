/**
 * @file
 * @brief Coordinates Engine application state, projects, worker queues, prompts, and logs.
 * The Engine needs one owner for application resources and independently progressing project work.
 * The manager tracks queues and state like a central office coordinating separate work desks.
 * See fray::FrayManager for ownership and operations.
 */
#ifndef FRAY_MANAGER_HPP
#define FRAY_MANAGER_HPP

#include <atomic>
#include <algorithm>
#include <cstdio>
#include <cstdint>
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
#include <utility>
#include <vector>

#include "console_list.hpp"
#include "application_state_location.hpp"
#include "application_style.hpp"
#include "application_style_history.hpp"
#include "engine_log_sink.hpp"
#include "history_manager.hpp"
#include "log_manager.hpp"
#include "log_store.hpp"
#include "project_manager.hpp"
#include "startup_manager.hpp"
#include "thread_manager.hpp"
#include "fray.pb.h"

namespace fray
{
    namespace ipc { class IPCManager; }
    namespace message { struct InData; }

    /** @brief History domain for application preference snapshots. */
    inline constexpr const char* applicationPreferencesDomain = "application:preferences";
    /** @brief History domain for the workspace shown when no project is active. */
    inline constexpr const char* applicationWorkspaceDomain = "application:workspace";
    /** @brief History domain for the shared native component variant registry. */
    inline constexpr const char* applicationStyleDomain = "application:styles";
    /** @brief History domain for Style Editor comparison column selections. */
    inline constexpr const char* applicationStyleWorkbenchDomain = "application:style-workbench";

    /**
     * @brief Owns and coordinates projects, their queues, application work, prompts, and logs.
     * Application state and project workers need a single Engine-side authority without making processes wait on one another.
     * The manager records local status and dispatches tasks to separate queues, like a central office coordinating independent desks.
     * See fray::FrayManager::openProject for project startup.
     * Project work runs on separate project threads; drive manager operations from one controlling thread.
     */
    class FrayManager
    {
        public:
            /** @brief The queued action applied to a project's database choice. */
            enum class OpeningDecision
            {
                resolve, /**< Apply a selected database. */
                cancel   /**< Cancel the pending open. */
            };

            /**
             * @brief Latest database-choice action and its result, once it finishes.
             * The caller needs to observe completion independently of queue acceptance.
             * An optional result marks pending work, like a work order awaiting a result.
             * See fray::FrayManager::openingDecisionStatus for retrieval.
             */
            struct OpeningDecisionStatus
            {
                /** @brief Queued action. */
                OpeningDecision action;
                /** @brief Final result, or empty while pending. */
                std::optional<F_err> result;
            };

            /**
             * @brief Address of the process that requested a project open.
             * A completed open needs enough context to report its result to the original requester.
             * This retains the sender and request metadata, like a return address on a work order.
             * See fray::FrayManager::openProject for submission.
             */
            struct OpeningOrigin
            {
                /** @brief Requesting process kind. */
                ProcessKind sender;
                /** @brief Requesting process instance. */
                F_ulong senderId;
                /** @brief Original request identifier. */
                std::uint64_t requestId;
                /** @brief Whether the request was for project creation. */
                bool creating;
            };

            /**
             * @brief A queued project open and its result, once finished.
             * An open may finish later on its project worker.
             * This snapshot retains the request and optional outcome, like a progress card for a work order.
             * See fray::FrayManager::openingStatus for retrieval.
             */
            struct OpeningStatus
            {
                /** @brief Requested project path. */
                std::string path;
                /** @brief Final result, or empty while pending. */
                std::optional<F_err> result;
                /** @brief Requesting process, when supplied. */
                std::optional<OpeningOrigin> origin;
                /** @brief Whether this open restores a saved session. */
                bool restoring = false;
                /** @brief Whether the project remains open after the operation. */
                bool remainsOpen = false;
            };

            /** @brief Progress of an Engine-owned shutdown request. */
            enum class ShutdownPhase
            {
                running,  /**< Normal application work is accepted. */
                stopping, /**< Local shutdown is progressing. */
                ready     /**< Tracked local work has stopped. */
            };

        private:
            /**
             * @brief Dedicated queue and worker for one project's log writes.
             * Project logging must progress independently of other projects and Console delivery.
             * The worker tracks queued entries and opening or rename buffers, like a project-specific filing desk.
             * See fray::FrayManager::persistLogEntry for routing.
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
             * Queued tasks need the project and its resources to remain alive until they finish.
             * This registry entry holds shared handles and worker IDs, like a personnel and resource record.
             * See fray::FrayManager::openProject for creation.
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

            /**
             * @brief Project resources retained while shutdown progresses.
             * Local shutdown must track independent project and log workers without joining active work.
             * This entry records attempted steps and retained resources, like a per-project shutdown checklist.
             * See fray::FrayManager::advanceShutdown for progression.
             */
            struct ShutdownEntry
            {
                /** @brief Project and worker resources retained during shutdown. */
                Entry entry;
                /** @brief Whether a close has been attempted. */
                bool closeAttempted = false;
                /** @brief Whether an opening cancellation has been attempted. */
                bool cancelAttempted = false;
                /** @brief Whether project thread stop was requested. */
                bool threadsStopRequested = false;
                /** @brief Whether the log worker has been asked to stop. */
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
            /** @brief Borrowed thread registry, configured before initialization. */
            threads::ThreadManager* _threads = nullptr;
            /** @brief Application-owned startup policy, created during initialization. */
            std::optional<StartupManager> _startup;
            /** @brief Font reader configured before the startup coordinator exists. */
            std::optional<std::function<std::vector<std::string>()>> _startupFontReader;
            /** @brief Whether initialization completed on the controlling thread. */
            bool _initialized = false;
            /** @brief Whether this manager claimed the process-wide active slot. */
            bool _ownsActiveSlot = false;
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
            /** @brief Serializes log delivery submission with Console shutdown. */
            std::mutex _consoleLogMutex;
            /** @brief Borrowed application transport, configured before initialization. */
            std::atomic<ipc::IPCManager*> _ipcManager{nullptr};
            /** @brief Whether Engine logs may be sent to the Console. */
            std::atomic<bool> _engineLogForwarding{true};
            /** @brief App-owned recording function attached to the Engine log sink. */
            log::EngineLogRecorder _engineLogRecorder;
            /** @brief Borrowed startup sink, configured before initialization. */
            log::EngineLogSink* _engineLogSink = nullptr;
            /** @brief Owns the connection to the borrowed startup log sink. */
            std::unique_ptr<log::EngineLogSink::Attachment> _engineLogAttachment;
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
            /** @brief Project resources tracked until their local workers stop. */
            std::unordered_map<ProjectManager*, ShutdownEntry> _shutdownEntries;
            /** @brief Shutdown snapshot and capture state; guarded by _mutex. */
            ProjectSession _shutdownSession;
            /** @brief Whether the shutdown session has been captured. */
            bool _shutdownSessionCaptured = false;
            /** @brief Monotonic ordering for active-project announcements; guarded by _mutex. */
            std::uint64_t _activeAnnouncementRevision = 0;
            /** @brief Changes whenever the selected application database changes; guarded by _mutex. */
            std::uint64_t _applicationHistoryEpoch = 0;
            /** @brief Counts project-history dispatches, including work queued after a combined selection. */
            std::atomic<std::uint64_t> _projectHistoryDispatchRevision{0};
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
             * Lookup and lifecycle operations need one registry keyed consistently by working path.
             * The map associates each key with retained project resources, like an indexed project directory.
             * See fray::FrayManager::projectKey for key normalization.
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
             * Closing status must remain observable even if a project worker stalls.
             * The manager copies registry and shutdown data under its own mutex, like reading a central tracking board.
             * See fray::FrayManager::publishClosingLocked for publication.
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

            /**
             * @brief Publishes the current pending-close snapshot while holding _mutex.
             * Observers need a revisioned view as local close state changes.
             * It increments the revision and invokes the notifier with a snapshot, like updating a tracking board.
             * The notifier must not block or reenter the manager. See fray::FrayManager::setClosingNotifier for registration.
             */
            void publishClosingLocked()
            {
                ++_closingRevision;
                if (_closingNotifier)
                    _closingNotifier(closingStatusesLocked());
            }
            /**
             * @brief Retains a prompt request and its eventual response until consumed.
             * A response can arrive independently after the request was sent.
             * The record keeps request, response and completion state, like a numbered question with space for an answer.
             * See fray::FrayManager::takePromptResponse for consumption.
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
             * Folder and archive forms must refer to the same project registry key.
             * It weakly canonicalizes the path and strips the archive suffix, like standardizing a filing address.
             * See fray::FrayManager::lookup for registry lookup.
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
             * Logs need a stable project identity even when a message names a path or a temporary opening.
             * It checks known routes and uniquely matching paths, like matching an address to a file label.
             * Ambiguous or unresolved targets are logged and left unchanged. See fray::FrayManager::persistLogEntry for routing.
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
             * Project operations need to reject ambiguous names rather than target an arbitrary project.
             * Paths use canonical keys; bare names scan eligible entries, like finding a file by address or unique label.
             * See fray::FrayManager::find for a shared-ownership copy.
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
             * Work outside the registry lock needs retained project and queue ownership.
             * It copies the matching entry while locked, like taking a resource card from the registry.
             * See fray::FrayManager::lookup for matching rules.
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
             * Resolving or cancelling a conflicted open must run on its project worker.
             * The manager records a pending action and posts the work, like adding a decision to a project desk's inbox.
             * Acceptance is not completion. See fray::FrayManager::openingDecisionStatus for the result.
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
             * Retired local resources must not outlive their worker threads.
             * This stops and joins the project and log workers, like closing a desk after its staff leaves.
             * See fray::FrayManager::reapRetired for the non-active-worker path.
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
             * Removing a registry entry must not destroy resources still used by local workers.
             * It shuts the queues and moves the entry to a retirement list, like holding a closed desk's records until staff leave.
             * See fray::FrayManager::reapRetired for later cleanup.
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
             * Retired entries need cleanup without blocking on still-running project work.
             * It selects stopped workers under the registry lock and joins them outside it, like collecting completed work cards.
             * See fray::FrayManager::retire for the joins.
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
             * Closed projects should no longer be selected as active or keep an open log session.
             * This removes local bookkeeping, like removing a desk from the active roster.
             * See fray::FrayManager::finishProjectClose for close completion.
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
             * Active-project announcements must exclude closed or closing entries.
             * The reverse open-order scan picks the latest eligible project, like selecting the newest active card.
             * See fray::FrayManager::announceActiveProject for announcements.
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
             * @brief Checks whether the active project still matches a captured identity.
             * Cross-scope history must not apply after the active workspace changes.
             * The scan compares the current eligible project, like checking a work order's destination.
             * See fray::FrayManager::isActiveProjectLocked for active-project selection.
             * Caller holds _mutex.
             * @param id Expected project identity, or empty when no project is active.
             * @return True when the current active project matches.
             */
            bool matchesActiveProjectLocked(
                const std::string& id) const
            {
                const auto active = std::find_if(_projects.begin(), _projects.end(),
                    [this](const auto& entry) { return isActiveProjectLocked(entry.second.project.get()); });
                return active == _projects.end() ? id.empty() : active->second.id == id;
            }

            /**
             * @brief Writes the captured project session to application state.
             * Startup restoration needs the saved list from the Engine's shutdown snapshot.
             * The serialized snapshot is stored in the default state namespace, like filing a roster for the next session.
             * See fray::FrayManager::captureShutdownSessionLocked for capture.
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
             * Closing projects clears information needed for later restoration.
             * The manager snapshots eligible projects in open order and saves them, like recording a roster before closing desks.
             * See fray::FrayManager::restoreProjects for restoration.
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
             * A project path may change after the initial shutdown snapshot.
             * The manager replaces the matching saved path and persists the snapshot, like correcting a roster address.
             * See fray::FrayManager::saveShutdownSessionLocked for persistence.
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
             * Opening logs need an identity before a stable project ID is registered.
             * The tag incorporates the project address, like a temporary claim ticket.
             * See fray::FrayManager::recordOpen for resolving the tag.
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
             * Observers need to learn about a failed rename after queued work completes.
             * The manager copies the notifier under lock and invokes it afterward, like sending a failure notice outside the registry office.
             * See fray::FrayManager::setRenameFailureNotifier for registration.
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
             * A project folder move cannot leave its log connection or buffered entries behind.
             * The worker resumes the log, flushes buffered entries and releases deferred close work, like moving a filing desk before reopening it.
             * See fray::FrayManager::attachLog for rename coordination.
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
             * Project folder renames and log writes need ordered local coordination.
             * The installed dispatcher suspends logging, runs the rename and resumes logging on the respective queues, like moving a filing desk between tasks.
             * See fray::FrayManager::finishLogRename for completion.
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
             * Two open projects must not share a stable identity.
             * The registry reserves an unused ID and reassigns copied projects when needed, like issuing distinct file numbers.
             * See fray::FrayManager::registerOpenedProject for registration.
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
             * An opened project needs a unique identity and its own log route before normal operation.
             * It reserves the ID, records the open and attaches rename coordination, like registering a new desk.
             * See fray::FrayManager::recordOpen for log and order bookkeeping.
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
             * Later project activity needs stable ordering and a stable log identity.
             * The manager updates the registry and opens the project log, like replacing a temporary ticket with a permanent file.
             * See fray::FrayManager::openingTag for the temporary identity.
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
             * A changed working folder must be reflected in project and log path lookups.
             * The manager rekeys the entry and reports the new address, like updating a directory after a move.
             * See fray::FrayManager::projectKey for normalization.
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
             * New or incomplete application state needs valid defaults while retaining user choices.
             * Each absent key is initialized independently, like filling blank fields on an existing form.
             * See fray::FrayManager::validateApplicationPreferences for type checks.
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
             * A selected database must not be mistaken for unrelated project state.
             * The manager checks its application-kind marker, like checking a file's label before opening it.
             * See fray::FrayManager::switchApplicationState for database selection.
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
             * Saved preference values must be readable before the database becomes active.
             * The manager reads present keys into their expected types, like checking a form before accepting it.
             * See fray::FrayManager::applyApplicationDefaults for missing values.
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
             * @brief Retrieves the configured application transport.
             * Application operations must not silently proceed without their IPC dependency.
             * It checks the borrowed pointer before returning it, like verifying a courier is assigned.
             * See fray::FrayManager::setIPCManager for configuration.
             * @return Configured IPC manager.
             * @throws std::logic_error If IPC has not been configured or has been released.
             */
            ipc::IPCManager& configuredIPC() const
            {
                auto* ipc = _ipcManager.load();
                if (!_initialized || !ipc)
                    throw std::logic_error("FrayManager is not initialized with an IPC manager.");
                return *ipc;
            }

        public:
            /**
             * @brief Assigns the thread registry before initialization.
             * Workers need a registry that remains alive for the manager's lifetime.
             * This retains a borrowed pointer, like assigning the office a staff roster.
             * See fray::FrayManager::init for worker creation.
             * @param threads Registry that must outlive this manager.
             * @throws std::logic_error If already configured, initialized, or shut down.
             */
            void setThreadManager(
                threads::ThreadManager& threads)
            {
                if (_threads || _initialized || _shutdown)
                    throw std::logic_error("FrayManager thread manager is already configured or unavailable.");
                _threads = &threads;
            }

            /**
             * @brief Assigns the application's borrowed IPC manager before initialization.
             * Startup, restoration, and Engine-log delivery share one transport.
             * This retains its address, like assigning one courier to the office.
             * See fray::FrayManager::stopConsoleDelivery for the delivery lifetime boundary.
             * @param ipc IPC manager that must remain alive through application cleanup.
             * @throws std::logic_error If already configured, initialized, or shut down.
             */
            void setIPCManager(
                ipc::IPCManager& ipc)
            {
                if (_ipcManager.load() || _initialized || _shutdown)
                    throw std::logic_error("FrayManager IPC manager is already configured or unavailable.");
                _engineLogRecorder = [this](const F_char* level, F_long thread, const std::string& project,
                                            const F_char* text, std::uint64_t arrivedUs, bool consoleVisible)
                {
                    recordEngineLog(level, thread, project, text,
                                    _engineLogForwarding.load() ? _ipcManager.load() : nullptr,
                                    arrivedUs, consoleVisible);
                };
                _ipcManager.store(&ipc);
            }

            /**
             * @brief Assigns the startup log sink before initialization.
             * Early Engine logs need an owner that can replay them after the application starts.
             * The manager borrows the sink and attaches it during initialization, like assigning an inbox before opening.
             * See fray::FrayManager::init for replay and fray::FrayManager::shutdown for detachment.
             * @param sink Startup sink that must outlive this manager.
             * @throws std::logic_error If already configured, initialized, or shut down.
             */
            void setLogSink(
                log::EngineLogSink& sink)
            {
                if (_engineLogSink || _initialized || _shutdown)
                    throw std::logic_error("Engine log sink is already configured or unavailable.");
                _engineLogSink = &sink;
            }

            /**
             * @brief Initializes startup, workers, and the configured Engine log sink.
             * Explicit setup allows dependencies to be configured before workers begin.
             * It starts local workers and replays buffered logs, like opening an office after assigning its staff.
             * See fray::FrayManager::shutdown for cleanup.
             * Call once on the controlling thread after setting the thread manager.
             * IPC is optional for standalone work but must be configured before initialization for operations that use it.
             * If a log sink is configured, IPC must be initialized first so replay can queue Console messages.
             * @return NONE on success, or FAILED_START if dependencies, worker startup, or sink attachment fail.
             */
            F_err init()
            {
                if (!_threads || _initialized || _shutdown || (_engineLogSink && !_engineLogRecorder))
                {
                    log::engineError("FrayManager cannot initialize with missing dependencies or after initialization.");
                    return errors::FAILED_START;
                }
                bool expected = false;
                if (!_active.compare_exchange_strong(expected, true))
                {
                    log::engineError("Only one FrayManager may exist in an engine process.");
                    return errors::FAILED_START;
                }
                _ownsActiveSlot = true;
                const auto fail = [&](const char* reason)
                {
                    _applicationQueue->shutdown();
                    _consoleQueue->shutdown();
                    _threads->join(_applicationThread);
                    _threads->join(_consoleThread);
                    _engineLogAttachment.reset();
                    _logQueue->shutdown();
                    _threads->join(_logThread);
                    _startup.reset();
                    _initialized = false;
                    _shutdown = true;
                    _ownsActiveSlot = false;
                    _active = false;
                    log::engineError("Cannot initialize FrayManager: %s", reason);
                    return errors::FAILED_START;
                };
                try
                {
                    _startup.emplace(*_threads);
                    if (_startupFontReader)
                    {
                        _startup->setFontReader(std::move(*_startupFontReader));
                        _startupFontReader.reset();
                    }
                    // Runs application-level work so it never waits on a project or on message routing.
                    _applicationThread = _threads->spawn("application", [queue = _applicationQueue](threads::StopToken)
                                                         { queue->run(); });
                    _consoleThread = _threads->spawn("console", [queue = _consoleQueue](threads::StopToken)
                                                    { queue->run(); });
                    _logThread = _threads->spawn("application-logs", [queue = _logQueue](threads::StopToken)
                                                { queue->run(); });
                    _initialized = true;
                    if (_engineLogSink)
                        _engineLogAttachment = std::make_unique<log::EngineLogSink::Attachment>(
                            *_engineLogSink, _engineLogRecorder);
                }
                catch (const std::logic_error& error)
                {
                    return fail(error.what());
                }
                catch (const std::system_error& error)
                {
                    return fail(error.what());
                }
                catch (const std::bad_alloc& error)
                {
                    return fail(error.what());
                }
                catch (const boost::system::system_error& error)
                {
                    return fail(error.what());
                }
                return errors::NONE;
            }

            /**
             * @brief Reports whether initialization completed and shutdown has not begun.
             * Callers need to distinguish a configured application from one ready to handle messages.
             * It checks the local lifecycle state, like checking whether an office is staffed.
             * See fray::FrayManager::init for startup.
             * Call on the controlling thread.
             * @return True when the application is initialized and available.
             */
            bool isInitialized() const
            {
                return _initialized && !_shutdown;
            }

        public:
            /**
             * @brief Selects the installed-font reader before startup begins.
             * Font discovery belongs to the application, while tests can supply a controlled inventory.
             * This passes the reader to the startup coordinator, like assigning a catalog to an inventory clerk.
             * See fray::StartupManager::setFontReader for the lifecycle restriction.
             * @param reader Function run on the font worker.
             */
            void setStartupFontReader(
                std::function<std::vector<std::string>()> reader)
            {
                if (_startup)
                    _startup->setFontReader(std::move(reader));
                else if (!_shutdown)
                    _startupFontReader = std::move(reader);
                else
                    throw std::logic_error("Cannot configure the font reader after shutdown.");
            }

            /**
             * @brief Records an IPC readiness observation for startup.
             * Startup needs independent neighbor reports without exposing its coordinator to the router.
             * This forwards the observation like a report delivered to the startup desk.
             * See fray::StartupManager::observeReadiness for the asynchronous update.
             * @param kind Neighbor process kind.
             * @param id Neighbor instance.
             * @param ready Whether the router considers the neighbor ready.
             */
            void observeStartupReadiness(
                ProcessKind kind,
                F_ulong id,
                bool ready)
            {
                if (!_startup)
                    throw std::logic_error("FrayManager has not been initialized.");
                _startup->observeReadiness(kind, id, ready);
            }

            /**
             * @brief Reports whether Main's initial startup queue must be retained.
             * IPC must keep initial launch messages while Main has not yet reported readiness.
             * This reads the startup coordinator's outbox label without exposing its other operations.
             * See fray::StartupManager::mainPending for the underlying state.
             * @return True until Main first reports readiness.
             */
            bool startupMainPending() const
            {
                if (!_startup)
                    throw std::logic_error("FrayManager has not been initialized.");
                return _startup->mainPending();
            }

            /**
             * @brief Stops local startup workers before IPC is released.
             * The startup coordinator may submit messages through IPC until its workers finish.
             * This closes the startup desk before its mail slot is removed.
             * See fray::StartupManager::stop for local worker cleanup.
             */
            void stopStartup() { if (_startup) _startup->stop(); }

            /**
             * @brief Starts the UI startup checklist and font scan without waiting for other processes.
             * The application owns the startup policy while IPC only carries its outgoing messages.
             * This connects the local coordinator to the transport, like giving a startup desk a mail slot.
             * See fray::StartupManager::start for asynchronous event handling.
             * @param name Public build name.
             * @param version Application version.
             * @param styleRegistry Initial window styles.
             * @param windowSizes Initial native window sizes.
             */
            void startLoading(
                const std::string& name,
                const std::string& version,
                const std::string& styleRegistry,
                const std::string& windowSizes);

            /**
             * @brief Sets the destination for application and fallback log sessions.
             * Application logs need their own folder without exposing the manager's storage operations.
             * The manager updates its log store, like assigning a shelf for application journals.
             * See fray::FrayManager::persistLogEntry for asynchronous log routing.
             * @param folder Directory containing application session files.
             */
            void setApplicationLogFolder(
                const std::filesystem::path& folder)
            {
                _logs.setApplicationFolder(folder);
            }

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
             * Display should not wait for a disk write to finish.
             * The Console worker forwards a copied entry, like placing a display card in a separate outbox.
             * Submission is synchronized with Console shutdown before the borrowed IPC pointer is used.
             * See fray::FrayManager::forwardLogEntry for forwarding.
             * @param entry Prepared entry copied into the queue.
             * @param ipc Non-null IPC manager that must remain alive until stopConsoleDelivery completes.
             * @param includeLoading Whether this line belongs in the startup window.
             */
            void queueConsoleEntry(
                const logs::Entry& entry,
                ipc::IPCManager* ipc,
                bool includeLoading = true)
            {
                if (!ipc)
                {
                    std::fprintf(stderr, "Cannot queue Console entry: IPC manager is missing.\n");
                    return;
                }
                std::lock_guard<std::mutex> lock(_consoleLogMutex);
                if (_consoleStopping.load())
                    return;
                if (!_consoleQueue->post([this, entry, ipc, includeLoading] { forwardLogEntry(entry, *ipc, includeLoading); }))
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
             * Queued Console tasks borrow the IPC manager and must finish before it disappears.
             * This closes the queue and joins its local worker, like closing an outbox before removing its courier.
             * See fray::FrayManager::beginConsoleShutdown for the nonjoining step.
             * Call from the controlling thread, not from the Console worker.
             */
            void stopConsoleDelivery()
            {
                if (!_initialized)
                {
                    std::fprintf(stderr, "Cannot stop Console delivery before FrayManager initialization.\n");
                    return;
                }
                beginConsoleShutdown();
                _threads->join(_consoleThread);
            }

            /**
             * @brief Stops accepting Console deliveries while allowing its queued work to drain.
             * Shutdown must prevent new deliveries while preserving already queued local work.
             * It marks delivery stopping, releases the Engine-log transport, and shuts the queue,
             * like closing an outbox to new cards.
             * See fray::FrayManager::consoleStopped for local progress.
             */
            void beginConsoleShutdown()
            {
                if (!_initialized)
                {
                    std::fprintf(stderr, "Cannot stop Console delivery before FrayManager initialization.\n");
                    return;
                }
                std::lock_guard<std::mutex> lock(_consoleLogMutex);
                _consoleStopping = true;
                stopEngineLogForwarding();
                _consoleQueue->shutdown();
            }

            /**
             * @brief Returns whether the Console delivery worker has finished its local queue.
             * Shutdown progression needs to check local delivery without joining an active worker.
             * It queries the thread manager, like checking whether the outbox clerk has left.
             * See fray::FrayManager::beginConsoleShutdown for initiating the drain.
             * @return True when the local Console worker is no longer running.
             */
            bool consoleStopped() const
            {
                return !_threads->running(_consoleThread);
            }

            /**
             * @brief Queues persistence on the project's worker or the application worker.
             * Project logs and application logs have separate storage queues.
             * The manager selects a project route when available and buffers entries during opening or rename, like sorting reports into filing desks.
             * Otherwise it uses the application log queue. See fray::FrayManager::recordLogEntry for preparation.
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
             * A live Console entry and durable log record share prepared content but do not wait on one another.
             * The manager prepares the entry and posts each selected output to its own queue, like filing and displaying copies of a report.
             * See fray::FrayManager::persistLogEntry for storage routing.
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
                if (!_initialized)
                {
                    std::fprintf(stderr, "Cannot record a log entry before FrayManager initialization.\n");
                    return;
                }
                const auto prepared = _logs.prepare(std::move(entry));
                if (!prepared)
                    return;
                if (prepared->project.empty())
                    persistLogEntry(*prepared);
                if (prepared->consoleVisible && ipc && !_consoleStopping.load())
                    queueConsoleEntry(*prepared, ipc, includeLoading);
                if (!prepared->project.empty())
                    persistLogEntry(*prepared);
            }

            /**
             * @brief Prepares an Engine log line and independently queues Console delivery and persistence.
             * Engine-originated logs need the same shared recording path as other entries.
             * It assembles metadata into an entry and submits it, like filling out a standard report.
             * See fray::FrayManager::recordLogEntry for queueing.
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
             * @brief Stops forwarding newly captured Engine logs while retaining disk logging.
             * Shutdown must stop Engine-log delivery without disabling persistence or other IPC work.
             * It disables forwarding without releasing the shared transport, like closing a delivery window while filing continues.
             * See fray::FrayManager::stopConsoleDelivery for draining already queued deliveries.
             * Safe from any thread; an in-flight recording may still queue delivery, and the IPC manager
             * must remain alive until Console delivery has stopped.
             */
            void stopEngineLogForwarding()
            {
                _engineLogForwarding.store(false);
            }

            /**
             * @brief Constructs an uninitialized application manager.
             * Dependencies must be assigned before local workers begin.
             * The constructor retains the application identity, like naming an office before staffing it.
             * See fray::FrayManager::init for worker startup.
             * @param applicationId Identifier passed to projects.
             */
            explicit FrayManager(
                const std::string& applicationId = "Fray")
                : _applicationId(applicationId) {}

            /**
             * @brief Constructs a manager using an externally owned thread manager.
             * An application can configure a registry during construction without starting workers.
             * The constructor borrows that registry, like assigning an office an existing staff roster.
             * See fray::FrayManager::init for startup.
             * @param threads Thread manager that must outlive this manager.
             * @param applicationId Identifier passed to projects.
             */
            explicit FrayManager(
                threads::ThreadManager& threads,
                const std::string& applicationId = "Fray")
                : _applicationId(applicationId), _threads(&threads)
            {}
            /**
             * @brief Copy construction is disabled because the manager owns running work.
             * Duplicating worker and registry ownership would make cleanup ambiguous.
             * The deleted constructor prevents copies, like prohibiting duplicate ownership of one office.
             * See fray::FrayManager::shutdown for cleanup.
             */
            FrayManager(
                const FrayManager&) = delete;
            /**
             * @brief Copy assignment is disabled because the manager owns running work.
             * Replacing a live manager's resources by copying would make their ownership ambiguous.
             * The deleted assignment prevents this, like prohibiting reassignment of an active office.
             * See fray::FrayManager::shutdown for cleanup.
             */
            FrayManager& operator=(
                const FrayManager&) = delete;

            /**
             * @brief Shuts down owned work and releases the process-wide manager slot.
             * Local workers and resources must be released before a new manager can claim the slot.
             * Destruction invokes final cleanup and clears the guard, like closing an office before vacating it.
             * The fallback can join active workers. See fray::FrayManager::shutdown for details.
             */
            ~FrayManager()
            {
                shutdown();
                if (_ownsActiveSlot)
                    _active = false;
            }

        private:
            /**
             * @brief Completes a committed style-file replacement if its expected contents are still present.
             * A crash may interrupt a style history update after SQLite commits but before the file is replaced.
             * The work order is replayed only against its expected or already-replaced file, like checking a label before filing.
             * See fray::style::stageReplacement. Caller must hold _mutex.
             * @param state Open application state.
             * @return NONE on success, otherwise a recovery, conflict, or file error.
             */
            F_err recoverNativeStylesLocked(
                state::StateManager& state)
            {
                style::Recovery recovery;
                F_err result = style::readRecovery(state, recovery);
                if (result != errors::NONE) return result;
                if (recovery.rebase)
                {
                    log::engineError("Cannot recover application styles: database switch is incomplete.");
                    return errors::FAILED_HISTORY;
                }
                if (!recovery.before) return errors::NONE;
                std::string current;
                result = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, "", current, false);
                if (result != errors::NONE) return result;
                if (current != *recovery.before && current != *recovery.after)
                {
                    log::engineError("Cannot recover application styles: the shared file changed externally.");
                    return errors::FAILED_HISTORY;
                }
                if (current != *recovery.after)
                {
                    result = style::saveStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, *recovery.after);
                    if (result != errors::NONE) return result;
                }
                return style::updateRecovery(state, false, true);
            }

            /**
             * @brief Resets a selected database's style history without changing the shared file.
             * A different database's old style branch must not replace the current shared styles.
             * The reset and marker removal share a savepoint, like clearing one bookmark and its switch notice together.
             * See fray::FrayManager::switchApplicationStateLocked. Caller must hold _mutex.
             * @param state Selected application state.
             * @return NONE on success, otherwise a database error.
             */
            F_err rebaseNativeStylesLocked(
                state::StateManager& state)
            {
                return state.withDatabase([&](sqlite3* db) -> F_err
                {
                    if (sqlite3_exec(db, "SAVEPOINT fray_style_rebase", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot begin style baseline reset: %s", sqlite3_errmsg(db));
                        return errors::FAILED_HISTORY;
                    }
                    F_err result = history::HistoryManager(state).resetDomain(applicationStyleDomain);
                    if (result == errors::NONE) result = style::updateRecovery(state, false, true);
                    if (result == errors::NONE &&
                        sqlite3_exec(db, "RELEASE fray_style_rebase", nullptr, nullptr, nullptr) == SQLITE_OK)
                        return errors::NONE;
                    log::engineError("Cannot reset style baseline: %s", sqlite3_errmsg(db));
                    if (sqlite3_exec(db, "ROLLBACK TO fray_style_rebase", nullptr, nullptr, nullptr) != SQLITE_OK ||
                        sqlite3_exec(db, "RELEASE fray_style_rebase", nullptr, nullptr, nullptr) != SQLITE_OK)
                        log::engineError("Cannot roll back style baseline reset: %s", sqlite3_errmsg(db));
                    return errors::FAILED_HISTORY;
                });
            }

            /**
             * @brief Finishes a database-switch reset if its durable marker remains.
             * A crash between saving the selected path and committing its baseline must not revive stale style history.
             * This checks the marker before opening the journal, like completing an interrupted cabinet move.
             * See fray::FrayManager::rebaseNativeStylesLocked. Caller must hold _mutex.
             * @param state Selected application state.
             * @return NONE on success, otherwise a database error.
             */
            F_err finishStyleRebaseLocked(
                state::StateManager& state)
            {
                style::Recovery recovery;
                const F_err result = style::readRecovery(state, recovery);
                if (result != errors::NONE) return result;
                return recovery.rebase ? rebaseNativeStylesLocked(state) : errors::NONE;
            }

        public:
            /**
             * @brief Opens the application directory and its default state namespace.
             * Application preferences and session state need an authoritative database.
             * The manager opens the selected or default database, validates it and supplies missing defaults, like preparing a central filing cabinet.
             * See fray::FrayManager::switchApplicationState for selecting an existing database.
             * @param directory Existing directory containing the application database.
             * @return NONE on success, otherwise a file or state opening error.
             */
            F_err openApplicationState(
                const std::filesystem::path& directory)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_initialized || _shutdownPhase != ShutdownPhase::running || _files->isOpen())
                {
                    log::engineError("Cannot open application state: not initialized, already open, or shutting down.");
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
                if (result == errors::NONE)
                    result = finishStyleRebaseLocked(*manager);
                if (result != errors::NONE)
                {
                    if (manager->isOpen() && manager->close() != errors::NONE)
                        log::engineError("Cannot close application state after initialization failed.");
                    if (_files->close() != errors::NONE)
                        log::engineError("Cannot close application files after state initialization failed.");
                    return result;
                }
                _states.emplace("Fray", std::move(manager));
                ++_applicationHistoryEpoch;
                return errors::NONE;
            }

            /**
             * @brief Loads the application-wide native button variant registry.
             * Native variants need a persistent application-level file.
             * The manager completes any pending replacement before using the checked file reader, like finishing
             * an interrupted filing job before retrieving the catalog. See fray::FrayManager::recoverNativeStylesLocked.
             * @param defaults Registry contents for first use.
             * @param contents Receives the saved registry.
             * @param epoch Optional output for the selected database generation.
             * @return NONE on success, otherwise a recovery, database, or file error.
             */
            F_err loadNativeButtonVariants(
                const std::string& defaults,
                std::string& contents,
                std::uint64_t* epoch = nullptr)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (epoch) *epoch = _applicationHistoryEpoch;
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot load application styles: state is not open.");
                    return errors::FAILED_LOAD_STATE;
                }
                const F_err result = recoverNativeStylesLocked(*found->second);
                if (result != errors::NONE) return result;
                return style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, defaults, contents);
            }

            /**
             * @brief Loads normal window dimensions independently of style history.
             * Window sizes must survive restarts without making resize events undoable.
             * The separate Engine-owned file acts like a current measurement card.
             * See fray::FrayManager::saveWindowSizes for updates.
             * @param contents Receives the saved size document, or an empty object before the first resize.
             * @return NONE on success, otherwise a file error.
             */
            F_err loadWindowSizes(
                std::string& contents)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return style::loadStyleFile(_applicationDirectory, style::windowSizesFile, "{}", contents);
            }

            /**
             * @brief Saves checked normal window dimensions without recording application history.
             * Resize observations need their own durable current values rather than a stream of undo steps.
             * The atomic file writer replaces the measurement card.
             * See fray::style::saveStyleFile for the file operation.
             * @param sizes Dimensions received from Main.
             * @return NONE on success, otherwise a validation or file error.
             */
            F_err saveWindowSizes(
                const WindowSizes& sizes)
            {
                const auto valid = [](std::uint32_t value) { return value > 0 && value <= 100000; };
                if (!valid(sizes.main_width()) || !valid(sizes.main_height()) ||
                    !valid(sizes.loading_width()) || !valid(sizes.loading_height()))
                {
                    log::engineError("Cannot save window sizes: invalid dimensions.");
                    return errors::INVALID_MESSAGE;
                }
                const std::string value = "{\"main\":{\"width\":" + std::to_string(sizes.main_width()) +
                    ",\"height\":" + std::to_string(sizes.main_height()) + "},\"loading\":{\"width\":" +
                    std::to_string(sizes.loading_width()) + ",\"height\":" + std::to_string(sizes.loading_height()) + "}}";
                std::lock_guard<std::mutex> lock(_mutex);
                return style::saveStyleFile(_applicationDirectory, style::windowSizesFile, value);
            }

            /**
             * @brief Records and saves an application-wide native component variant edit.
             * The shared file and its history must survive failures without overwriting newer edits.
             * A guarded transaction stages the replacement before completing the file work order.
             * See fray::FrayManager::recoverNativeStylesLocked for recovery.
             * @param before Registry contents on which the edit was based.
             * @param contents Complete edited registry contents.
             * @param epoch Database generation observed by the renderer.
             * @return NONE on success, otherwise a stale state, recovery, database, or file error.
             */
            F_err saveNativeButtonVariants(
                const std::string& before,
                const std::string& contents,
                std::uint64_t epoch)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (before.size() > style::maximumStyleSize || contents.size() > style::maximumStyleSize ||
                    before.find('\0') != std::string::npos || contents.find('\0') != std::string::npos)
                {
                    log::engineError("Cannot save application styles: invalid contents.");
                    return errors::INVALID_MESSAGE;
                }
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot save application styles: state is not open.");
                    return errors::FAILED_SAVE_STATE;
                }
                if (epoch != _applicationHistoryEpoch)
                {
                    log::engineError("Cannot save application styles: database changed.");
                    return errors::FAILED_HISTORY;
                }
                auto& state = *found->second;
                F_err result = recoverNativeStylesLocked(state);
                if (result != errors::NONE) return result;
                std::string current;
                result = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, "", current, false);
                if (result != errors::NONE) return result;
                if (current != before)
                {
                    log::engineError("Cannot save application styles: shared file changed.");
                    return errors::FAILED_HISTORY;
                }
                if (before == contents) return errors::NONE;
                result = applicationHistoryTransactionLocked([&](state::StateManager& store, history::HistoryManager& history) -> F_err
                {
                    std::optional<history::Node> action;
                    if (style::recordRevision(history, applicationStyleDomain, before, contents, action) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    return style::stageReplacement(store, before, contents);
                });
                if (result != errors::NONE) return result;
                return recoverNativeStylesLocked(state);
            }

        private:
            /**
             * @brief Switches to an existing application database while retaining the current one on failure.
             * A replacement must be validated before the active state is swapped.
             * It validates replacement namespaces and resets their style baseline before exchanging ownership,
             * like preparing a new filing cabinet without replacing the shared catalog.
             * A durable reset marker protects startup if the location file changes before the database transaction commits.
             * See fray::FrayManager::switchApplicationState for the public entry point.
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
                    const auto current = _states.find("Fray");
                    if (!_files->isOpen() || current == _states.end() || !current->second->isOpen())
                    {
                        log::engineError("Cannot switch application state: current database is unavailable.");
                        return errors::FAILED_OPEN_STORE;
                    }
                    result = recoverNativeStylesLocked(*current->second);
                    if (result != errors::NONE) return result;
                    auto& target = *states.at("Fray");
                    result = style::updateRecovery(target, true, false);
                    if (result != errors::NONE)
                        return result;
                    const auto previous = _files->workingDirectory() / _files->databaseFileName();
                    result = target.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                        {
                            log::engineError("Cannot begin application switch: %s", sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        F_err status = rebaseNativeStylesLocked(target);
                        bool locationWritten = false;
                        if (status == errors::NONE)
                        {
                            status = state::writeApplicationLocation(_applicationDirectory, selected);
                            locationWritten = status == errors::NONE;
                        }
                        if (status == errors::NONE && sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_OK)
                            return errors::NONE;
                        if (status == errors::NONE)
                        {
                            log::engineError("Cannot commit application switch: %s", sqlite3_errmsg(db));
                            status = errors::FAILED_HISTORY;
                        }
                        if (sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                            log::engineError("Cannot roll back application switch: %s", sqlite3_errmsg(db));
                        if (locationWritten && state::writeApplicationLocation(_applicationDirectory, previous) != errors::NONE)
                            log::engineError("Cannot restore application database location after failed switch.");
                        return status;
                    });
                    if (result != errors::NONE) return result;
                }
                else if ((result = finishStyleRebaseLocked(*states.at("Fray"))) != errors::NONE)
                    return result;
                auto previousFiles = std::move(_files);
                auto previousStates = std::move(_states);
                _files = std::move(files);
                _states = std::move(states);
                ++_applicationHistoryEpoch;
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
             * The user can choose a different authoritative application store without losing the current one on validation failure.
             * The manager validates the absolute path and stages the switch, like checking a replacement cabinet before moving files.
             * See fray::FrayManager::switchApplicationStateLocked for staging.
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
             * Preference displays need the actual selected database location.
             * This reads the path under the manager lock, like checking the active cabinet's label.
             * See fray::FrayManager::switchApplicationState for selection.
             * @return Database path, or an empty path if application state is not open.
             */
            std::filesystem::path applicationStatePath()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _files->isOpen() ? _files->workingDirectory() / _files->databaseFileName()
                                        : std::filesystem::path();
            }

            /**
             * @brief Identifies the current application database selection within this Engine session.
             * Queued cross-scope history work must not apply after a database switch.
             * The counter changes when ownership switches, like a generation number on a filing cabinet.
             * See fray::FrayManager::switchApplicationState for database selection.
             * @return Current selection generation.
             */
            std::uint64_t applicationHistoryEpoch()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _applicationHistoryEpoch;
            }

        private:
            /**
             * @brief Reads the preference values without the selected database path.
             * History must not treat a database switch as a preference edit.
             * The helper copies the three stored values into a snapshot, like copying a settings card without its cabinet label.
             * See fray::FrayManager::readApplicationPreferences for the complete public snapshot.
             * @param state Open application state.
             * @param output Receives the preference values.
             * @return NONE on success, otherwise a state error.
             */
            static F_err readPreferenceValues(
                state::StateManager& state,
                ApplicationPreferences& output)
            {
                std::string folder;
                bool reopen = false;
                bool package = false;
                F_err result = state.get("application.preferences.defaultSaveLocation", folder);
                if (result == errors::NONE)
                    result = state.get("application.preferences.reopenProjectsOnLaunch", reopen);
                if (result == errors::NONE)
                    result = state.get("application.preferences.packageOnClose", package);
                if (result != errors::NONE)
                    return result;
                output.Clear();
                output.set_default_save_location(folder);
                output.set_reopen_projects_on_launch(reopen);
                output.set_package_on_close(package);
                return errors::NONE;
            }

            /**
             * @brief Writes all preference values from a history snapshot.
             * Reset and restoration must update the values together without changing the selected database.
             * The helper writes the three fields, like replacing a settings card inside its existing cabinet.
             * See fray::FrayManager::applicationHistoryTransaction for the enclosing transaction.
             * @param state Open application state.
             * @param values Preference values to write.
             * @return NONE on success, otherwise the first state error.
             */
            static F_err writePreferenceValues(
                state::StateManager& state,
                const ApplicationPreferences& values)
            {
                F_err result = state.set("application.preferences.defaultSaveLocation", values.default_save_location());
                if (result == errors::NONE)
                    result = state.set("application.preferences.reopenProjectsOnLaunch", values.reopen_projects_on_launch());
                if (result == errors::NONE)
                    result = state.set("application.preferences.packageOnClose", values.package_on_close());
                return result;
            }

            /**
             * @brief Runs an application state and history operation in one database transaction.
             * A failed state write or journal operation must not leave the two out of sync.
             * The helper holds the state lock and commits or rolls back both, like filing a card and its
             * journal entry together. See fray::FrayManager::changeApplicationPreferences for a caller.
             * Caller must hold _mutex.
             * @tparam Function Callable receiving the open state and its history manager.
             * @param function Transaction body.
             * @return NONE on commit, otherwise the operation or transaction error.
             */
            template<typename Function>
            F_err applicationHistoryTransactionLocked(
                Function&& function)
            {
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot update application history: store is not open.");
                    return errors::FAILED_SAVE_STATE;
                }
                auto& state = *found->second;
                history::HistoryManager history(state);
                return state.withDatabase([&](sqlite3* db) -> F_err
                {
                    if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot start application history transaction: %s", sqlite3_errmsg(db));
                        return errors::FAILED_SAVE_STATE;
                    }
                    F_err result = function(state, history);
                    if (result == errors::NONE)
                    {
                        if (sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_OK)
                            return errors::NONE;
                        log::engineError("Cannot commit application history transaction: %s", sqlite3_errmsg(db));
                        result = errors::FAILED_SAVE_STATE;
                    }
                    if (sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                        log::engineError("Cannot roll back application history transaction: %s", sqlite3_errmsg(db));
                    return result;
                });
            }

            /**
             * @brief Runs an application history transaction under the manager lock.
             * Ordinary callers must serialize their database work with application-state switches.
             * This locks the manager before filing the transaction.
             * See fray::FrayManager::applicationHistoryTransactionLocked for the transaction itself.
             * @tparam Function Callable receiving the open state and its history manager.
             * @param function Transaction body.
             * @return NONE on commit, otherwise the operation or transaction error.
             */
            template<typename Function>
            F_err applicationHistoryTransaction(
                Function&& function)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return applicationHistoryTransactionLocked(std::forward<Function>(function));
            }

            /**
             * @brief Reads the optional Style Editor scratchpad without treating a new database as an error.
             * A scratchpad may not exist until the first draft is saved.
             * This checks the drawer before reading it.
             * See fray::FrayManager::readApplicationStyleWorkbench for its caller.
             * @param state Open application state.
             * @param drafts Receives the serialized scratchpad, or empty when absent.
             * @return NONE on success, otherwise a state error.
             */
            static F_err readStyleWorkbenchDrafts(
                state::StateManager& state,
                std::string& drafts)
            {
                drafts.clear();
                return state.withDatabase([&](sqlite3* db) -> F_err
                {
                    if (sqlite3_exec(db, "CREATE TABLE IF NOT EXISTS fray_style_workbench_drafts "
                        "(id INTEGER PRIMARY KEY CHECK(id=1), drafts TEXT NOT NULL)", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot initialize style workbench drafts: %s", sqlite3_errmsg(db));
                        return errors::FAILED_LOAD_STATE;
                    }
                    sqlite3_stmt* raw = nullptr;
                    if (sqlite3_prepare_v2(db, "SELECT drafts FROM fray_style_workbench_drafts WHERE id=1",
                                           -1, &raw, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot read style workbench drafts: %s", sqlite3_errmsg(db));
                        sqlite3_finalize(raw);
                        return errors::FAILED_LOAD_STATE;
                    }
                    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> query(raw, sqlite3_finalize);
                    const int result = sqlite3_step(query.get());
                    if (result == SQLITE_DONE) return errors::NONE;
                    if (result != SQLITE_ROW || sqlite3_column_type(query.get(), 0) != SQLITE_TEXT)
                    {
                        log::engineError("Cannot read style workbench drafts: invalid data or database error.");
                        return errors::FAILED_LOAD_STATE;
                    }
                    const auto* text = sqlite3_column_text(query.get(), 0);
                    if (!text)
                    {
                        log::engineError("Cannot read style workbench drafts: invalid text.");
                        return errors::FAILED_LOAD_STATE;
                    }
                    drafts.assign(reinterpret_cast<const char*>(text), sqlite3_column_bytes(query.get(), 0));
                    return errors::NONE;
                });
            }

            /**
             * @brief Saves the Style Editor scratchpad inside its enclosing application transaction.
             * Draft text needs durable storage without logging its full contents on every keystroke.
             * This replaces one private scratchpad row, like filing notes without publishing them to the console.
             * See fray::FrayManager::readStyleWorkbenchDrafts for its reader.
             * @param state Open application state.
             * @param drafts Serialized scratchpad.
             * @return NONE on success, otherwise a state error.
             */
            static F_err writeStyleWorkbenchDrafts(
                state::StateManager& state,
                const std::string& drafts)
            {
                return state.withDatabase([&](sqlite3* db) -> F_err
                {
                    sqlite3_stmt* raw = nullptr;
                    if (sqlite3_prepare_v2(db, "INSERT INTO fray_style_workbench_drafts(id, drafts) VALUES(1, ?1) "
                        "ON CONFLICT(id) DO UPDATE SET drafts=excluded.drafts", -1, &raw, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Cannot prepare style workbench drafts: %s", sqlite3_errmsg(db));
                        sqlite3_finalize(raw);
                        return errors::FAILED_SAVE_STATE;
                    }
                    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(raw, sqlite3_finalize);
                    if (sqlite3_bind_text64(statement.get(), 1, drafts.data(), drafts.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK ||
                        sqlite3_step(statement.get()) != SQLITE_DONE)
                    {
                        log::engineError("Cannot save style workbench drafts: %s", sqlite3_errmsg(db));
                        return errors::FAILED_SAVE_STATE;
                    }
                    return errors::NONE;
                });
            }

        public:
            /**
             * @brief Reads comparison columns and their retained unfinished drafts.
             * Drafts must survive removed columns and restarts without making each keystroke an undo step.
             * This reads the journal bookmark and its separate scratchpad together, like checking a desk and its notes.
             * See fray::FrayManager::recordApplicationStyleWorkbench for guarded updates.
             * @param head Current columns, or empty before the first column change.
             * @param drafts Retained draft document, or empty before the first draft update.
             * @param epoch Selected application database generation.
             * @param styles Optional destination for the recovered shared registry.
             * @return NONE on success, otherwise a state or history error.
             */
            F_err readApplicationStyleWorkbench(
                std::optional<history::Node>& head,
                std::string& drafts,
                std::uint64_t& epoch,
                std::string* styles = nullptr)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                head.reset();
                drafts.clear();
                epoch = _applicationHistoryEpoch;
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot read style workbench: store is not open.");
                    return errors::FAILED_LOAD_STATE;
                }
                auto& state = *found->second;
                if (styles)
                {
                    const F_err status = recoverNativeStylesLocked(state);
                    if (status != errors::NONE) return status;
                    const F_err loaded = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile,
                        "", *styles, false);
                    if (loaded != errors::NONE) return loaded;
                }
                const F_err draftStatus = readStyleWorkbenchDrafts(state, drafts);
                if (draftStatus != errors::NONE) return draftStatus;
                return history::HistoryManager(state).head(applicationStyleWorkbenchDomain, head);
            }

            /**
             * @brief Records comparison column changes and independently persists unfinished drafts.
             * Draft edits should survive restart but must not each become a shared undo action.
             * A guarded transaction files changed columns in history and updates the scratchpad atomically,
             * like saving a journal entry alongside its loose notes.
             * Coordinated style edits link both revisions and stage their file recovery in that same transaction.
             * See fray::FrayManager::readApplicationStyleWorkbench for the current documents.
             * Invoke on the application queue.
             * @param before Previous serialized columns.
             * @param after Updated serialized columns.
             * @param draftsBefore Previous serialized drafts, or empty before the first save.
             * @param draftsAfter Updated serialized drafts.
             * @param epoch Database generation observed by the editor.
             * @param stylesBefore Expected shared registry for a coordinated edit, or empty for a layout-only edit.
             * @param stylesAfter Edited shared registry, or empty for a layout-only edit.
             * @return NONE on success, otherwise an invalid input, stale state, or history error.
             */
            F_err recordApplicationStyleWorkbench(
                const std::string& before,
                const std::string& after,
                const std::string& draftsBefore,
                const std::string& draftsAfter,
                std::uint64_t epoch,
                const std::string& stylesBefore = "",
                const std::string& stylesAfter = "")
            {
                if (before.empty() || after.empty() || draftsAfter.empty() ||
                    before.size() > maxLayoutBytes || after.size() > maxLayoutBytes ||
                    draftsBefore.size() > maxLayoutBytes || draftsAfter.size() > maxLayoutBytes ||
                    stylesBefore.empty() != stylesAfter.empty() || stylesBefore.size() > style::maximumStyleSize ||
                    stylesAfter.size() > style::maximumStyleSize || stylesBefore.find('\0') != std::string::npos ||
                    stylesAfter.find('\0') != std::string::npos)
                {
                    log::engineError("Cannot record style workbench: invalid document size.");
                    return errors::INVALID_MESSAGE;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot record style workbench: store is not open.");
                    return errors::FAILED_HISTORY;
                }
                if (!stylesBefore.empty())
                {
                    F_err status = recoverNativeStylesLocked(*found->second);
                    if (status != errors::NONE) return status;
                    std::string current;
                    status = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, "", current, false);
                    if (status != errors::NONE) return status;
                    if (current != stylesBefore)
                    {
                        log::engineError("Cannot record style workbench: shared styles changed.");
                        return errors::FAILED_HISTORY;
                    }
                }
                const F_err status = applicationHistoryTransactionLocked([&](state::StateManager& state, history::HistoryManager& history) -> F_err
                {
                    if (epoch != _applicationHistoryEpoch)
                    {
                        log::engineError("Cannot record style workbench: database changed.");
                        return errors::FAILED_HISTORY;
                    }
                    std::optional<history::Node> head;
                    std::optional<history::Node> latest;
                    std::string currentDrafts;
                    const F_err draftStatus = readStyleWorkbenchDrafts(state, currentDrafts);
                    if (draftStatus != errors::NONE) return draftStatus;
                    if (history.head(applicationStyleWorkbenchDomain, head) != errors::NONE ||
                        history.latest(applicationStyleWorkbenchDomain, latest) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (currentDrafts != draftsBefore || (head && head->payload != before) || (!head && latest) ||
                        (latest && latest->revision >= static_cast<std::uint64_t>(INT64_MAX)))
                    {
                        log::engineError("Cannot record style workbench: history or drafts are stale.");
                        return errors::FAILED_HISTORY;
                    }
                    std::optional<history::Node> styleAction;
                    if (!stylesBefore.empty() && style::recordRevision(history, applicationStyleDomain,
                        stylesBefore, stylesAfter, styleAction) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (before != after)
                    {
                        bool created = false;
                        if (!head && (history.record(applicationStyleWorkbenchDomain, 0, before, created) != errors::NONE || !created))
                            return errors::FAILED_HISTORY;
                        const std::uint64_t revision = latest ? latest->revision + 1 : 1;
                        if (history.record(applicationStyleWorkbenchDomain, revision, after, created) != errors::NONE || !created)
                            return errors::FAILED_HISTORY;
                        if (styleAction)
                        {
                            std::optional<history::Node> columnAction;
                            if (history.head(applicationStyleWorkbenchDomain, columnAction) != errors::NONE || !columnAction ||
                                history.group(*styleAction, *columnAction) != errors::NONE)
                                return errors::FAILED_HISTORY;
                        }
                    }
                    if (styleAction && style::stageReplacement(state, stylesBefore, stylesAfter) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (currentDrafts != draftsAfter)
                        return writeStyleWorkbenchDrafts(state, draftsAfter);
                    return errors::NONE;
                });
                if (status != errors::NONE || stylesBefore.empty()) return status;
                return recoverNativeStylesLocked(*found->second);
            }

            /**
             * @brief Restores linked styles and slot layout as one guarded history action.
             * Neither bookmark may move alone, and the shared file needs the existing durable recovery intent.
             * The transaction moves both cards and stages their file replacement. See fray::history::HistoryManager::applyGroup.
             * Invoke on the application queue.
             * @param redo True for redo, false for undo.
             * @param selected Captured linked action and database change counter.
             * @param epoch Captured application database generation.
             * @param projectId Expected active project.
             * @param stylesBefore Displayed synchronized registry.
             * @param columnsBefore Displayed synchronized slot layout.
             * @param restored Receives both destination nodes after successful recovery.
             * @return NONE on success, otherwise a stale selection, database, recovery, or file error.
             */
            F_err stepApplicationStyleGroup(
                bool redo,
                const history::Selection& selected,
                std::uint64_t epoch,
                const std::string& projectId,
                const std::string& stylesBefore,
                const std::string& columnsBefore,
                std::vector<history::Node>& restored)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                restored.clear();
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen() || !selected.step ||
                    epoch != _applicationHistoryEpoch || !matchesActiveProjectLocked(projectId))
                {
                    log::engineError("Cannot restore linked styles: selection or database changed.");
                    return errors::FAILED_HISTORY;
                }
                auto& state = *found->second;
                F_err status = recoverNativeStylesLocked(state);
                if (status != errors::NONE) return status;
                std::string current;
                status = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, "", current, false);
                if (status != errors::NONE) return status;
                if (current != stylesBefore)
                {
                    log::engineError("Cannot restore linked styles: displayed registry changed.");
                    return errors::FAILED_HISTORY;
                }
                std::vector<history::Node> result;
                status = applicationHistoryTransactionLocked([&](state::StateManager& store, history::HistoryManager& history) -> F_err
                {
                    std::optional<history::Node> columns;
                    std::optional<history::Node> styleHead;
                    if (history.head(applicationStyleWorkbenchDomain, columns) != errors::NONE ||
                        !columns || columns->payload != columnsBefore ||
                        history.head(applicationStyleDomain, styleHead) != errors::NONE ||
                        !styleHead || styleHead->payload != current ||
                        history.applyGroup(selected, redo, result) != errors::NONE)
                    {
                        log::engineError("Cannot restore linked styles: displayed columns or history changed.");
                        return errors::FAILED_HISTORY;
                    }
                    const auto styles = std::find_if(result.begin(), result.end(), [](const history::Node& node)
                        { return node.domain == applicationStyleDomain; });
                    const auto workbench = std::find_if(result.begin(), result.end(), [](const history::Node& node)
                        { return node.domain == applicationStyleWorkbenchDomain; });
                    if (result.size() != 2 || styles == result.end() || workbench == result.end())
                    {
                        log::engineError("Cannot restore linked styles: invalid linked domains.");
                        return errors::FAILED_HISTORY;
                    }
                    return style::stageReplacement(store, current, styles->payload);
                });
                if (status != errors::NONE) return status;
                status = recoverNativeStylesLocked(state);
                if (status == errors::NONE) restored = std::move(result);
                return status;
            }

            /**
             * @brief Applies a selected comparison-column history action without replacing newer drafts.
             * Column undo must not roll back text being edited in the separate scratchpad.
             * The transaction moves the guarded bookmark while leaving its notes intact.
             * See fray::history::HistoryManager::snapshot for selecting the action.
             * Invoke on the application queue.
             * @param redo True for redo, false for undo.
             * @param selected Captured history action and database change counter.
             * @param epoch Database generation captured with the selection.
             * @param projectId Expected active project identity, or empty for none.
             * @param before Displayed, synchronized column document.
             * @param restored Receives the authoritative destination node on success.
             * @return NONE on success, otherwise a stale selection or history error.
             */
            F_err stepApplicationStyleWorkbench(
                bool redo,
                const history::Selection& selected,
                std::uint64_t epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                restored.reset();
                std::optional<history::Node> result;
                const F_err status = applicationHistoryTransaction([&](state::StateManager&, history::HistoryManager& history) -> F_err
                {
                    if (!selected.step || selected.step->action.domain != applicationStyleWorkbenchDomain ||
                        epoch != _applicationHistoryEpoch || !matchesActiveProjectLocked(projectId))
                    {
                        log::engineError("Cannot restore style workbench: selection is stale or invalid.");
                        return errors::FAILED_HISTORY;
                    }
                    std::optional<history::Node> head;
                    if (history.head(applicationStyleWorkbenchDomain, head) != errors::NONE ||
                        !head || head->payload != before)
                    {
                        log::engineError("Cannot restore style workbench: displayed columns changed.");
                        return errors::FAILED_HISTORY;
                    }
                    if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                        history.head(applicationStyleWorkbenchDomain, result) != errors::NONE || !result)
                        return errors::FAILED_HISTORY;
                    return errors::NONE;
                });
                if (status == errors::NONE)
                    restored = std::move(result);
                return status;
            }

            /**
             * @brief Reads the selected database's projectless workspace history head.
             * Workspace synchronization needs the document and database generation from the same selection.
             * The manager copies the current bookmark under its lock, like reading a card and cabinet label together.
             * See fray::FrayManager::recordApplicationWorkspace for guarded edits.
             * @param head Receives the current document node, or empty for a new database.
             * @param epoch Receives the selected database generation.
             * @return NONE on success, otherwise a state or history error.
             */
            F_err readApplicationWorkspace(
                std::optional<history::Node>& head,
                std::uint64_t& epoch)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                head.reset();
                epoch = _applicationHistoryEpoch;
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    log::engineError("Cannot read application workspace: store is not open.");
                    return errors::FAILED_LOAD_STATE;
                }
                return history::HistoryManager(*found->second).head(applicationWorkspaceDomain, head);
            }

            /**
             * @brief Records one projectless workspace edit in the selected application database.
             * A delayed edit must not overwrite a newer document or enter a different database.
             * The transaction verifies the prior document and generation, then records a baseline and edit as needed,
             * like filing a revised workspace card alongside its previous version.
             * See fray::FrayManager::readApplicationWorkspace for the database generation.
             * Invoke on the application queue.
             * @param before Serialized document on which the edit was based.
             * @param after Serialized document after the edit.
             * @param epoch Database generation observed by the editor.
             * @return NONE on success, otherwise an invalid input, stale state, or history error.
             */
            F_err recordApplicationWorkspace(
                const std::string& before,
                const std::string& after,
                std::uint64_t epoch)
            {
                if (before.empty() || after.empty() || before.size() > maxLayoutBytes || after.size() > maxLayoutBytes)
                {
                    log::engineError("Cannot record application workspace: invalid document size.");
                    return errors::INVALID_MESSAGE;
                }
                return applicationHistoryTransaction([&](state::StateManager&, history::HistoryManager& history) -> F_err
                {
                    if (epoch != _applicationHistoryEpoch)
                    {
                        log::engineError("Cannot record application workspace: database changed.");
                        return errors::FAILED_HISTORY;
                    }
                    std::optional<history::Node> head;
                    std::optional<history::Node> latest;
                    if (history.head(applicationWorkspaceDomain, head) != errors::NONE ||
                        history.latest(applicationWorkspaceDomain, latest) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if ((head && head->payload != before) || (!head && latest) ||
                        (latest && latest->revision >= static_cast<std::uint64_t>(INT64_MAX)))
                    {
                        log::engineError("Cannot record application workspace: history is stale or invalid.");
                        return errors::FAILED_HISTORY;
                    }
                    if (before == after)
                        return errors::NONE;
                    bool created = false;
                    if (!head && (history.record(applicationWorkspaceDomain, 0, before, created) != errors::NONE || !created))
                        return errors::FAILED_HISTORY;
                    const std::uint64_t revision = latest ? latest->revision + 1 : 1;
                    if (history.record(applicationWorkspaceDomain, revision, after, created) != errors::NONE || !created)
                        return errors::FAILED_HISTORY;
                    return errors::NONE;
                });
            }

            /**
             * @brief Applies a previously selected projectless workspace history action.
             * A queued decision must not change a workspace after its database or active project changes.
             * The transaction checks the captured generation, project and journal stamp before moving the bookmark,
             * like validating a work order before changing its filing position.
             * See fray::history::HistoryManager::snapshot for selecting the action.
             * Invoke on the application queue.
             * @param redo True for redo, false for undo.
             * @param selected Captured workspace action and database change counter.
             * @param epoch Database generation captured with the selection.
             * @param projectId Expected active project identity, or empty for none.
             * @param restored Receives the authoritative destination node on success.
             * @return NONE on success, otherwise a stale selection or history error.
             */
            F_err stepApplicationWorkspace(
                bool redo,
                const history::Selection& selected,
                std::uint64_t epoch,
                const std::string& projectId,
                std::optional<history::Node>& restored)
            {
                restored.reset();
                std::optional<history::Node> result;
                const F_err status = applicationHistoryTransaction([&](state::StateManager&, history::HistoryManager& history) -> F_err
                {
                    if (!selected.step || selected.step->action.domain != applicationWorkspaceDomain ||
                        epoch != _applicationHistoryEpoch || !matchesActiveProjectLocked(projectId))
                    {
                        log::engineError("Cannot restore application workspace: selection is stale or invalid.");
                        return errors::FAILED_HISTORY;
                    }
                    if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                        history.head(applicationWorkspaceDomain, result) != errors::NONE || !result)
                        return errors::FAILED_HISTORY;
                    return errors::NONE;
                });
                if (status == errors::NONE)
                    restored = std::move(result);
                return status;
            }

            /**
             * @brief Applies a selected style-history step and replaces the shared registry.
             * A delayed selection or externally changed file must not overwrite newer styles.
             * The transaction advances history and records a recoverable file work order before replacement.
             * See fray::FrayManager::recoverNativeStylesLocked. Invoke on the application queue.
             * @param redo True for redo, false for undo.
             * @param selected Captured style action and database change counter.
             * @param epoch Database generation captured with the selection.
             * @param projectId Expected active project identity, or empty for none.
             * @param before Registry displayed when the history request was sent.
             * @param restored Receives the destination node after successful replacement.
             * @return NONE on success, otherwise a stale selection, recovery, or file error.
             */
            F_err stepApplicationStyles(
                bool redo,
                const history::Selection& selected,
                std::uint64_t epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                restored.reset();
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen() || !selected.step ||
                    selected.step->action.domain != applicationStyleDomain || epoch != _applicationHistoryEpoch ||
                    !matchesActiveProjectLocked(projectId))
                {
                    log::engineError("Cannot restore application styles: selection is stale or invalid.");
                    return errors::FAILED_HISTORY;
                }
                auto& state = *found->second;
                F_err status = recoverNativeStylesLocked(state);
                if (status != errors::NONE) return status;
                std::string current;
                status = style::loadStyleFile(_applicationDirectory, style::nativeButtonVariantsFile, "", current, false);
                if (status != errors::NONE) return status;
                if (current != before)
                {
                    log::engineError("Cannot restore application styles: displayed registry changed.");
                    return errors::FAILED_HISTORY;
                }
                std::optional<history::Node> result;
                status = applicationHistoryTransactionLocked([&](state::StateManager& store, history::HistoryManager& history) -> F_err
                {
                    std::optional<history::Node> head;
                    if (history.head(applicationStyleDomain, head) != errors::NONE || !head || head->payload != current)
                    {
                        log::engineError("Cannot restore application styles: shared file or history changed.");
                        return errors::FAILED_HISTORY;
                    }
                    if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                        history.head(applicationStyleDomain, result) != errors::NONE || !result)
                        return errors::FAILED_HISTORY;
                    return style::stageReplacement(store, current, result->payload);
                });
                if (status != errors::NONE) return status;
                status = recoverNativeStylesLocked(state);
                if (status == errors::NONE) restored = std::move(result);
                return status;
            }

            /**
             * @brief Reads an authoritative application preferences snapshot.
             * Consumers need a consistent set of saved preferences and the current database path.
             * Values are read under the manager lock before the output is populated, like copying a complete settings card.
             * See fray::FrayManager::resetApplicationPreferences for resetting values.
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
                const F_err result = readPreferenceValues(*found->second, output);
                if (result != errors::NONE)
                    return result;
                output.set_database_path((_files->workingDirectory() / _files->databaseFileName()).string());
                return errors::NONE;
            }

            /**
             * @brief Applies one preference change and records its before and after snapshots.
             * Undo needs durable preference values without treating a database switch as an edit.
             * The transaction validates the request, saves a baseline if needed, and records the new card,
             * like filing settings alongside a journal entry. See fray::FrayManager::stepApplicationPreferences.
             * Invoke on the application queue; selecting a database is handled separately.
             * @param change One preference change or reset request.
             * @return NONE on success, otherwise an invalid request, state, or history error.
             */
            F_err changeApplicationPreferences(
                const ApplicationPreferenceChange& change)
            {
                if (change.change_case() == ApplicationPreferenceChange::kDefaultSaveLocation)
                {
                    const auto& folder = change.default_save_location();
                    const std::filesystem::path path(folder);
                    std::error_code error;
                    if ((!folder.empty() && (!path.is_absolute() || folder.find('\0') != std::string::npos ||
                                             !std::filesystem::is_directory(path, error))) || error)
                    {
                        log::engineError("Cannot set default project location: folder is unavailable.");
                        return errors::INVALID_MESSAGE;
                    }
                }
                return applicationHistoryTransaction([&](state::StateManager& state, history::HistoryManager& history) -> F_err
                {
                    ApplicationPreferences before;
                    F_err result = readPreferenceValues(state, before);
                    if (result != errors::NONE)
                        return result;
                    ApplicationPreferences after = before;
                    switch (change.change_case())
                    {
                        case ApplicationPreferenceChange::kDefaultSaveLocation:
                            after.set_default_save_location(change.default_save_location());
                            break;
                        case ApplicationPreferenceChange::kReopenProjectsOnLaunch:
                            after.set_reopen_projects_on_launch(change.reopen_projects_on_launch());
                            break;
                        case ApplicationPreferenceChange::kPackageOnClose:
                            after.set_package_on_close(change.package_on_close());
                            break;
                        case ApplicationPreferenceChange::kReset:
                            if (!change.reset())
                            {
                                log::engineError("Cannot reset application preferences: invalid request.");
                                return errors::INVALID_MESSAGE;
                            }
                            after.Clear();
                            break;
                        default:
                            log::engineError("Cannot update application preferences: invalid change.");
                            return errors::INVALID_MESSAGE;
                    }

                    std::optional<history::Node> head;
                    if (history.head(applicationPreferencesDomain, head) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    const std::string original = before.SerializeAsString();
                    if (head && head->payload != original)
                    {
                        log::engineError("Cannot update application preferences: history does not match stored values.");
                        return errors::FAILED_HISTORY;
                    }
                    const std::string updated = after.SerializeAsString();
                    if (original == updated)
                        return errors::NONE;

                    std::optional<history::Node> latest;
                    if (history.latest(applicationPreferencesDomain, latest) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if ((!head && latest) || (latest && latest->revision >= static_cast<std::uint64_t>(INT64_MAX)))
                    {
                        log::engineError("Cannot update application preferences: invalid history head or revision.");
                        return errors::FAILED_HISTORY;
                    }
                    bool created = false;
                    if (!head && (history.record(applicationPreferencesDomain, 0, original, created) != errors::NONE || !created))
                        return errors::FAILED_HISTORY;
                    const std::uint64_t revision = latest ? latest->revision + 1 : 1;
                    if (history.record(applicationPreferencesDomain, revision, updated, created) != errors::NONE || !created)
                        return errors::FAILED_HISTORY;
                    return writePreferenceValues(state, after);
                });
            }

            /**
             * @brief Restores the preceding or following application preference snapshot.
             * Preferences and their journal head must move together during history navigation.
             * The transaction moves the bookmark and replaces its settings card, like reopening a saved form.
             * See fray::FrayManager::changeApplicationPreferences for recording.
             * Invoke on the application queue.
             * @param redo True for redo, false for undo.
             * @param changed Set true only when a snapshot was restored.
             * @param selected Optional previously selected action to apply without selecting again.
             * @param selectionEpoch Database generation captured when the action was selected.
             * @param expectedChanges Optional connection counter captured with the selection.
             * @param expectedProjectId Active project identity to verify, or empty string for no active project; omitted for scoped history.
             * @return NONE on success, otherwise a state or history error.
             */
            F_err stepApplicationPreferences(
                bool redo,
                bool& changed,
                const history::Step* selected = nullptr,
                std::uint64_t selectionEpoch = 0,
                const std::optional<std::int64_t>& expectedChanges = std::nullopt,
                const std::optional<std::string>& expectedProjectId = std::nullopt)
            {
                changed = false;
                bool restored = false;
                const F_err result = applicationHistoryTransaction([&](state::StateManager& state, history::HistoryManager& history) -> F_err
                {
                    if (expectedProjectId)
                    {
                        if (!matchesActiveProjectLocked(*expectedProjectId))
                        {
                            log::engineError("Cannot restore application preferences: active project changed.");
                            return errors::FAILED_HISTORY;
                        }
                    }
                    if (selected && (selectionEpoch != _applicationHistoryEpoch ||
                                     selected->action.domain != applicationPreferencesDomain))
                    {
                        log::engineError("Cannot restore application preferences: history selection is stale or invalid.");
                        return errors::FAILED_HISTORY;
                    }
                    ApplicationPreferences current;
                    F_err status = readPreferenceValues(state, current);
                    if (status != errors::NONE)
                        return status;
                    std::optional<history::Node> head;
                    if (history.head(applicationPreferencesDomain, head) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (head && head->payload != current.SerializeAsString())
                    {
                        log::engineError("Cannot restore application preferences: history does not match stored values.");
                        return errors::FAILED_HISTORY;
                    }
                    std::optional<history::Node> target;
                    if (selected)
                    {
                        if (history.apply(*selected, redo, expectedChanges) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (history.head(applicationPreferencesDomain, target) != errors::NONE || !target)
                        {
                            log::engineError("Cannot restore application preferences: selected history target is missing.");
                            return errors::FAILED_HISTORY;
                        }
                    }
                    else if (history.step(applicationPreferencesDomain, redo, target) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (!target)
                        return errors::NONE;
                    ApplicationPreferences values;
                    if (!values.ParseFromString(target->payload) || !values.database_path().empty() || !values.error().empty())
                    {
                        log::engineError("Cannot restore application preferences: invalid history snapshot.");
                        return errors::FAILED_HISTORY;
                    }
                    status = writePreferenceValues(state, values);
                    if (status == errors::NONE)
                        restored = true;
                    return status;
                });
                changed = result == errors::NONE && restored;
                return result;
            }

            /**
             * @brief Resets application preferences as one undoable change.
             * A reset must preserve unrelated state and record its previous values.
             * The helper submits a reset to the transactional preference writer, like filing a default settings card.
             * See fray::FrayManager::changeApplicationPreferences for persistence.
             * @return NONE on success, otherwise a state or history error.
             */
            F_err resetApplicationPreferences()
            {
                ApplicationPreferenceChange change;
                change.set_reset(true);
                return changeApplicationPreferences(change);
            }

            /**
             * @brief Opens an additional application state namespace.
             * Application features can keep separate state tables in the same owned files.
             * The manager creates and retains a state manager under lock, like adding another drawer to a cabinet.
             * See fray::FrayManager::state for borrowing an open namespace.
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
             * Callers may need direct access to an existing namespace without transferring ownership.
             * The manager looks it up under lock and returns its owned object, like lending access to a cabinet drawer.
             * A successful database switch also invalidates the reference. See fray::FrayManager::openState for opening.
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
             * @brief Returns a history manager borrowing the open application state store.
             * Application-level history must remain separate from each project's journal and follow database switches.
             * This opens a journal in the current application cabinet using the same storage as project history.
             * See fray::history::HistoryManager for recording and navigation.
             * Use on the application queue, and do not retain the manager across a database switch or shutdown.
             * @return History manager borrowing the current application state store.
             * @throws std::out_of_range If the application state is not open.
             */
            history::HistoryManager applicationHistory()
            {
                return history::HistoryManager(state("Fray"));
            }

            /**
             * @brief Writes a value in the default application state namespace.
             * Application features need typed persistence without finding the default namespace themselves.
             * The manager looks up the open state and delegates the write, like placing a labeled value in the default drawer.
             * See fray::state::StateManager::set for supported values.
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
             * Application features need typed access to persisted values.
             * The manager looks up the open state and delegates the read, like retrieving a labeled value from the default drawer.
             * See fray::state::StateManager::get for supported values.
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
             * Accepted local work and project closes must progress without blocking a process on another.
             * The manager marks shutdown, stops new application work, cancels prompts and advances local state, like starting a closing checklist.
             * See fray::FrayManager::advanceShutdown for progression.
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

            /**
             * @brief Advances shutdown using only local state and nonblocking queue operations.
             * Pending project and console-independent work must be tracked without joining active workers.
             * The manager snapshots projects, queues closes or cancellations and checks worker progress, like revisiting a closing checklist.
             * A stuck project can keep shutdown in progress. See fray::FrayManager::shutdownPhase for observation.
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
             * Callers need to observe the Engine's local shutdown state separately from triggering work.
             * It reads the phase under the manager lock, like checking a closing checklist.
             * See fray::FrayManager::advanceShutdown for progression.
             * @return Current Engine-local shutdown phase.
             */
            ShutdownPhase shutdownPhase()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _shutdownPhase;
            }

            /**
             * @brief Releases local workers after shutdown is ready.
             * Final teardown must join owned local workers before their resources disappear.
             * It shuts queues, joins workers, closes state, and detaches the log sink before stopping log writes,
             * like clearing an office after its staff leaves.
             * See fray::FrayManager::advanceShutdown for the normal nonblocking progression.
             * The normal Engine path calls this only after advanceShutdown reports ready. If an owner
             * destroys the manager early, this safety fallback joins its active local workers.
             * Call on the controlling thread, never from a worker being joined.
             */
            void shutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdown)
                        return;
                    if (!_initialized)
                    {
                        _shutdown = true;
                        _ipcManager.store(nullptr);
                        return;
                    }
                }
                _startup->stop();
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
                _engineLogAttachment.reset();
                _logQueue->shutdown();
                _threads->join(_logThread);
                _ipcManager.store(nullptr);
            }

            /**
             * @brief Completes outstanding prompts as dismissed with an error under _promptMutex.
             * Pending user choices need a local outcome when the requester can no longer continue.
             * The manager marks incomplete responses dismissed and can reject new requests, like cancelling unanswered numbered questions.
             * See fray::FrayManager::takePromptResponse for consumption.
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
             * A response arrives independently of the original request and should be consumed only once.
             * The manager moves out a completed response and erases its record, like collecting an answered question.
             * See fray::FrayManager::requestPrompt for submission.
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
             * Project and state operations share the manager's application identity.
             * This borrows the stored identifier, like reading an office label.
             * The manager must outlive the reference. See fray::FrayManager::openProject for its use.
             * @return Borrowed application identifier.
             */
            const std::string& applicationId() const { return _applicationId; }

            /**
             * @brief Posts work to the application thread without waiting for it.
             * Application work must run independently of routing and project workers.
             * The manager posts a marked task to its queue, like placing work in the application desk's inbox.
             * Acceptance is not completion. See fray::FrayManager::requestShutdown for queue shutdown.
             * @param task Work to enqueue.
             * @return True if accepted, false if the queue has shut down.
             */
            bool postApplication(
                std::function<void()> task)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_initialized || _shutdownPhase != ShutdownPhase::running)
                {
                    log::engineError("Cannot queue application work: not initialized or shutdown is in progress.");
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
             * Project opening and possible conflict resolution must not block other processes or project workers.
             * The manager registers project and log queues, then posts the open and records its eventual status, like assigning a work order to a new desk.
             * Queue acceptance is not completion. See fray::FrayManager::openingStatus for the result.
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
                if (!_initialized)
                {
                    log::engineError("Cannot open project: FrayManager is not initialized.");
                    return errors::FAILED_OPEN_PROJECT;
                }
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
             * An open may still be running after its initial queue submission.
             * The manager resolves the path and copies its status under lock, like checking a work-order card.
             * See fray::FrayManager::openProject for submission.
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
             * Observers need to react when independent project work finishes.
             * The manager stores a notifier under lock for later invocation, like registering a completion notice.
             * See fray::FrayManager::openingStatus for status snapshots.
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
             * A database conflict can require a user choice before an open proceeds.
             * The manager locates the project and returns its candidates, like listing available files for selection.
             * See fray::FrayManager::resolveDatabase for a choice.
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
             * Applying a choice belongs to the project worker, not the caller's thread.
             * The manager posts the decision and tracks its result, like sending a selection to a project desk.
             * See fray::FrayManager::openingDecisionStatus for completion.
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
             * A conflicted open must be cancellable without waiting on its project worker.
             * The manager queues a cancel decision and tracks its outcome, like withdrawing an unfinished work order.
             * See fray::FrayManager::openingDecisionStatus for completion.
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
             * Callers need an independent result after a choice or cancellation was queued.
             * The manager copies the recorded action and optional result, like checking a decision card.
             * See fray::FrayManager::queueOpeningDecision for submission.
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
             * Callers can access a registered project without taking ownership of it.
             * Lookup enforces a unique match before returning the borrowed object, like lending access to an indexed project file.
             * See fray::FrayManager::lookup for matching rules.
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
             * A project log must finish local writes before its project closes or packages.
             * The log worker closes its session and posts the continuation; a rename can defer it, like clearing a filing desk before closing the project.
             * See fray::FrayManager::finishLogRename for releasing deferred work.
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
             * Project operations need a retained target and serialized worker dispatch.
             * This locks the registry and delegates selection and posting, like handing a work order to the registry desk.
             * See fray::FrayManager::enqueueProjectTaskLocked for selection.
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
             * Dispatch must avoid closed or already-closing projects and track close status.
             * It selects a project, retains its resources and posts the task, like putting an addressed order in the right inbox.
             * Queue acceptance is not completion. See fray::FrayManager::queueLogClose for close coordination.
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
             * Close-all needs a single outcome after all included project closes finish.
             * It removes the member and retains whether any failed, like ticking results off a shared checklist.
             * See fray::FrayManager::closeAllStatus for observation.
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
             * A completed close must update per-project and aggregate status even on failure.
             * The manager records the result and releases successful entries as requested, like closing out a work-order card.
             * See fray::FrayManager::CloseTaskGuard for early-exit handling.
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
             * An interrupted close must not leave the manager permanently marking the project as closing.
             * The guard records a result on explicit completion or destruction, like a work-order check-out.
             * See fray::FrayManager::finishProjectClose for bookkeeping.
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
                 * Early exits still need a result recorded in manager state.
                 * The guard derives a fallback result and finishes the close, like closing an unfinished work-order card.
                 * See fray::FrayManager::finishProjectClose for bookkeeping.
                 */
                ~CloseTaskGuard()
                {
                    if (active)
                        manager.finishProjectClose(project, queue,
                            project.isOpen() ? errors::FAILED_CLOSE_PROJECT : errors::NONE, removeOnSuccess);
                }

                /**
                 * @brief Records the close result once and disarms the guard.
                 * Normal completion should update status without a second destructor update.
                 * The guard records the result and clears its active flag, like signing off a work order.
                 * See fray::FrayManager::finishProjectClose for bookkeeping.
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
             * Closing must be serialized with other work on the selected project.
             * The manager posts the operation and records its result through a guard, like assigning a closing order to a project desk.
             * Queue acceptance is not completion. See fray::FrayManager::closeStatus for observation.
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
             * @brief Dispatches a validated project message with an optional preordered action identity.
             * The application worker can reserve a shared history order before forwarding a layout change.
             * This posts the work to the project queue, like delivering a numbered work order.
             * See fray::FrayManager::handleProjectMessage for the application-queue entry point.
             * @param incoming Parsed message to route.
             * @param ipc IPC manager for asynchronous replies.
             * @param actionUid Optional preordered layout action identity.
             */
            void dispatchProjectMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc,
                const std::string& actionUid);

            /**
             * @brief Coordinates an unscoped application and active-project history request.
             * Independent journals need a common ordering without waiting for another worker.
             * The coordinator exchanges guarded selections between queues, like comparing bookmarks
             * before moving one. See fray::history::HistoryManager::snapshot for selection.
             * @param request Validated combined history request.
             * @param ipc IPC manager for independent results.
             * @param renderer Destination renderer.
             */
            void stepCombinedHistory(
                const HistoryStep& request,
                ipc::IPCManager& ipc,
                F_ulong renderer);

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
             * Historical log responses need a serializable representation of stored fields.
             * This copies the entry's metadata into the output message, like transcribing a filed report onto a response form.
             * See fray::FrayManager::handleLogMessage for log requests.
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
             * Session failures and individual project failures are queued for the main renderer without waiting for delivery.
             * It acts like handing a saved list to a clerk. See fray::FrayManager::watchProjectOpenings for results.
             * @return NONE when restoration is disabled, absent, or queued; otherwise a state or dispatch error.
             * @throws std::logic_error If the IPC manager is not configured.
             */
            F_err restoreProjects();

            /**
             * @brief Installs a nonblocking pending-close snapshot notifier and sends its initial snapshot.
             * Observers need current and subsequent closing status even if project workers stall.
             * The manager stores the notifier and publishes a snapshot under lock, like subscribing to a central tracking board.
             * See fray::FrayManager::publishClosingLocked for later updates.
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
             * Rename observers need a stable identity and updated address together.
             * The callback carries those fields like an address-change notice.
             * See fray::FrayManager::setRenameNotifier for registration.
             */
            using RenameNotifier = std::function<void(const std::string& id, const std::string& path,
                                                      const std::string& name)>;

            /**
             * @brief Installs the rename callback under _mutex unless the manager is marked shut down.
             * Consumers need notifications when a project's registered path changes.
             * The manager retains the callback for later invocation, like subscribing to address-change notices.
             * See fray::FrayManager::rekey for publication.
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
             * A failure after queue submission needs an independent notification.
             * The manager stores the callback for the failed project's identity, like subscribing to failure notices.
             * See fray::FrayManager::notifyRenameFailure for publication.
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
             * Shutdown observers need each project's close result and resulting path.
             * The callback is retained for the project worker to invoke, like registering for closing notices.
             * See fray::FrayManager::advanceShutdown for progression.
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
             * Observers need to relate temporary opening logs to the stable project identity.
             * The manager retains a callback carrying both labels, like issuing a replacement claim ticket.
             * See fray::FrayManager::recordOpen for resolution.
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
             * A requested close must run independently on the project worker.
             * The manager queues the operation and reports its eventual outcome through the supplied completion, like assigning a closing order.
             * See fray::FrayManager::queueProjectClose for dispatch.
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
             * The project should leave the registry only after a successful close.
             * The manager posts close work and retains retired worker resources for later cleanup, like closing a desk before removing its directory entry.
             * See fray::FrayManager::closeStatus for the eventual result.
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
             * Callers need to observe close completion after a project leaves the registry.
             * The manager searches retained statuses by path or unique name, like checking a completed work-order archive.
             * See fray::FrayManager::closeProject for queueing.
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
             * Close-all should initiate work across projects without waiting for each worker.
             * The manager tracks an aggregate and posts separate close tasks, like issuing closing orders to several desks.
             * Acceptance is not completion. See fray::FrayManager::closeAllStatus for the aggregate result.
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
             * Callers need to observe whether all queued project closes have finished.
             * The manager copies the aggregate status under lock, like checking a shared closing checklist.
             * See fray::FrayManager::close for submission.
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
