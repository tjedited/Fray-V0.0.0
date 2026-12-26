#ifndef FRAY_PROJECT_REGISTRY_SHUTDOWN_HPP
#define FRAY_PROJECT_REGISTRY_SHUTDOWN_HPP

#include "project_registry.hpp"

namespace fray::projects
{
    inline ShutdownPhase ProjectRegistry::advanceShutdown(
        threads::Id applicationThread)
    {
        std::vector<std::string> cancellations;
        F_bool changed = false;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            if (_shutdownPhase != ShutdownPhase::stopping)
                return _shutdownPhase;
            const F_bool applicationDrained = !threads::running(applicationThread);
            if (applicationDrained && !_shutdownSessionCaptured)
                captureShutdownSessionLocked();
            const auto track = [&](const Entry& entry)
            {
                const F_bool active =
                    entry.project->isOpen() || entry.project->isOpening() ||
                    _closingProjects.count(entry.project.get()) ||
                    threads::running(entry.thread) ||
                    (entry.logSource && _logFunctions->sourceRunning(*entry.logSource));
                if (!active && !_shutdownEntries.count(entry.project.get()))
                    return;
                auto inserted =
                    _shutdownEntries.try_emplace(entry.project.get(), ShutdownEntry{entry});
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
                projects::ProjectManager* project = entry.project.get();
                const auto registered = _projects.find(entry.path);
                const F_bool present = registered != _projects.end() &&
                                     registered->second.project == entry.project;
                const auto opening = _openingStatuses.find(entry.path);
                const auto decision = _openingDecisions.find(entry.path);
                const F_bool openingPending =
                    opening != _openingStatuses.end() && !opening->second.result;
                const F_bool decisionPending =
                    decision != _openingDecisions.end() && !decision->second.result;
                if (_closingProjects.count(project))
                    tracked.closeAttempted = true;
                else if (applicationDrained && present && !openingPending && !decisionPending &&
                         project->isOpening())
                {
                    if (!tracked.cancelAttempted)
                    {
                        tracked.cancelAttempted = true;
                        cancellations.push_back(entry.path);
                    }
                }
                else if (applicationDrained && present && !openingPending && !decisionPending &&
                         project->isOpen())
                {
                    if (!tracked.closeAttempted)
                    {
                        tracked.closeAttempted = true;
                        const F_err result = enqueueProjectTaskLocked(
                            "",
                            true,
                            true,
                            [this, path = entry.path](
                                projects::ProjectManager& target,
                                const std::shared_ptr<threads::TaskQueue>& queue)
                            {
                                CloseTaskGuard guard{*this, target, queue, true};
                                // Closing clears the paths, so note them first.
                                const std::string projectName = target.name();
                                const std::string projectId = target.id();
                                const std::string workingPath =
                                    target.fileManager().workingDirectory().string();
                                const std::string archivePath =
                                    target.fileManager().archivePath().string();
                                updateShutdownSessionPath(projectId, workingPath);
                                F_bool packaged = false;
                                const F_err result = target.closeNow(false, &packaged);
                                std::function<F_void(const std::string&,
                                                   const std::string&,
                                                   F_err,
                                                   F_bool,
                                                   const std::string&)>
                                    notify;
                                {
                                    std::lock_guard<std::mutex> notifyLock(_mutex);
                                    notify = _shutdownCloseNotifier;
                                }
                                // Reported before the close counts as finished, so Console
                                // delivery cannot stop first.
                                if (notify)
                                    notify(projectName,
                                           projectId,
                                           result,
                                           packaged,
                                           packaged ? archivePath : workingPath);
                                guard.finish(result);
                                if (result != errors::NONE)
                                    logs::engineError("%s %s %lld",
                                        errors::description(errors::SHUTDOWN_CLOSE_FAILED),
                                        path.c_str(),
                                        static_cast<F_longlong>(result));
                            },
                            project);
                        if (result != errors::NONE)
                            logs::engineError("%s %s %lld",
                                errors::description(errors::SHUTDOWN_CLOSE_REJECTED),
                                entry.path.c_str(),
                                static_cast<F_longlong>(result));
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
                    if (!threads::running(entry.thread) && entry.logSource &&
                        !tracked.logStopping)
                    {
                        _logFunctions->requestSourceStop(*entry.logSource);
                        tracked.logStopping = true;
                    }
                    if (!threads::running(entry.thread) &&
                        (!entry.logSource || !_logFunctions->sourceRunning(*entry.logSource)))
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
            if (queueOpeningDecision(
                    path, OpeningDecision::cancel, projects::DatabaseChoice{}, true) !=
                errors::NONE)
                logs::engineError("%s %s", errors::description(errors::SHUTDOWN_CANCEL_FAILED),
                                  path.c_str());
        return shutdownPhase();
    }

    inline ShutdownPhase ProjectRegistry::shutdownPhase()
    {
        std::lock_guard<std::mutex> lock(_mutex);
        return _shutdownPhase;
    }

    inline F_void ProjectRegistry::shutdown()
    {
        if (close() != errors::NONE)
            logs::engineError("%s", errors::description(errors::FINAL_CLOSE_REJECTED));
        std::vector<Entry> projects;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            for (auto& entry : _projects)
            {
                projects.push_back(entry.second);
                const auto owned = entry.second.project;
                const auto queue = entry.second.queue;
                if (!queue->post(
                        [this, owned, queue]
                        {
                            if (owned->isOpening())
                            {
                                if (owned->cancelOpen() != errors::NONE)
                                    logs::engineError("%s",
                                        errors::description(errors::FINAL_CANCEL_FAILED));
                                else
                                    _logFunctions->discardOpening(
                                        projectLogSource(openingTag(owned.get())));
                                queue->shutdown();
                                return;
                            }
                            F_bool closing;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                closing = _closingProjects.count(owned.get()) != 0;
                            }
                            if (closing)
                                return;
                            if (owned->isOpen())
                            {
                                const F_err result = queueProjectClose(
                                    "",
                                    [](projects::ProjectManager& target, F_bool& packaged)
                                    { return target.closeNow(false, &packaged); },
                                    {},
                                    owned.get());
                                if (result == errors::NONE)
                                    return;
                                logs::engineError("%s",
                                    errors::description(errors::FINAL_PROJECT_CLOSE_REJECTED));
                            }
                            queue->shutdown();
                        }))
                {
                    if (threads::running(entry.second.thread))
                        logs::engineWarn("%s", errors::description(errors::FINAL_QUEUE_STOPPED));
                }
            }
            projects.insert(projects.end(), _retiredProjects.begin(), _retiredProjects.end());
        }
        // Only this manager's own threads; the shared ThreadManager may hold others.
        for (auto& entry : projects)
            threads::join(entry.thread);
        const auto closed = closeAllStatus();
        if (closed && closed->result && *closed->result != errors::NONE)
            logs::engineError("%s", errors::description(errors::FINAL_CLOSE_FAILED));
        for (auto& entry : projects)
            if (entry.logSource)
                _logFunctions->requestSourceStop(*entry.logSource);
        for (auto& entry : projects)
            if (entry.logSource)
                _logFunctions->joinSource(*entry.logSource);
        for (auto& entry : _retiredProjects)
            retire(entry);
        _retiredProjects.clear();
        _logFunctions->clearSourceRoutes();
        {
            _projectLogSources.clear();
            _projectLogIdentities.clear();
            _projectLogPaths.clear();
        }
        _projects.clear();
        _shutdownEntries.clear();
        _openOrder.clear();
        _closingProjects.clear();
        _closeAllProjects.clear();
    }

    inline F_err ProjectRegistry::saveShutdownSessionLocked()
    {
        auto* store = _state.storeLocked();
        if (!_state.filesOpenLocked() || !store)
            return errors::FAILED_SAVE_STATE;
        const std::string bytes = _shutdownSession.SerializeAsString();
        ERR(store->set("application.session.lastOpenProjects",
                       state::StateManager::Binary(bytes.begin(), bytes.end())));
        return errors::NONE;
    }

    inline F_void ProjectRegistry::captureShutdownSessionLocked()
    {
        _shutdownSessionCaptured = true;
        if (!_state.filesOpenLocked())
            return;
        _shutdownSession.Clear();
        for (auto* project : _openOrder)
        {
            if (!project->isOpen() || _closingProjects.count(project))
                continue;
            const auto found = std::find_if(_projects.begin(),
                                            _projects.end(),
                                            [project](const auto& entry)
                                            { return entry.second.project.get() == project; });
            if (found == _projects.end() || found->second.id.empty())
                continue;
            auto* saved = _shutdownSession.add_projects();
            saved->set_id(found->second.id);
            saved->set_path(found->second.path);
            _shutdownSession.set_active_id(found->second.id);
        }
        if (saveShutdownSessionLocked() != errors::NONE)
            logs::engineError("%s", errors::description(errors::FAILED_SAVE_SESSION));
    }

    inline F_void ProjectRegistry::updateShutdownSessionPath(
        const std::string& id,
        const std::string& path)
    {
        std::lock_guard<std::mutex> lock(_mutex);
        if (!_shutdownSessionCaptured || !_state.filesOpenLocked())
            return;
        for (auto& project : *_shutdownSession.mutable_projects())
            if (project.id() == id && project.path() != path)
            {
                project.set_path(path);
                if (saveShutdownSessionLocked() != errors::NONE)
                    logs::engineError("%s",
                        errors::description(errors::FAILED_UPDATE_RENAMED_SESSION));
                return;
            }
    }

}

#endif
