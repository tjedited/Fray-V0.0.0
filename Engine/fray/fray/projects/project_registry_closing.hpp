#ifndef FRAY_PROJECT_REGISTRY_CLOSING_HPP
#define FRAY_PROJECT_REGISTRY_CLOSING_HPP

#include "project_registry.hpp"

namespace fray::projects
{
    inline F_void ProjectRegistry::requestCloseProject(
        const std::string& target,
        F_bool package,
        std::function<F_void(const std::string&, F_err, F_bool)> completion)
    {
        queueProjectClose(
            target,
            [package](projects::ProjectManager& project, F_bool& packaged)
            { return project.closeNow(package, &packaged); },
            std::move(completion));
    }

    inline F_err ProjectRegistry::closeProject(
        const std::string& name)
    {
        reapRetired();
        std::shared_ptr<projects::ProjectManager> project;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            F_err error;
            auto found = lookup(name, error);
            if (found == _projects.end() && error == errors::PROJECT_NOT_FOUND)
                found = lookup(name, error, true);
            if (found == _projects.end())
            {
                logs::engineError("%s %s", errors::description(errors::CLOSE_PROJECT_NOT_OPEN),
                                  name.c_str());
                return error == errors::PROJECT_AMBIGUOUS ? error
                                                          : errors::FAILED_CLOSE_PROJECT;
            }
            project = found->second.project;
            if (_closingProjects.count(project.get()) || project->isOpening())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_TRANSITION_PENDING));
                return errors::FAILED_CLOSE_PROJECT;
            }
            if (!project->isOpen())
            {
                _closeStatuses.insert_or_assign(
                    found->first, projects::ProjectManager::CloseStatus{false, errors::NONE});
                forgetProject(project.get());
                retainRetiredLocked(std::move(found->second));
                _projects.erase(found);
                return errors::NONE;
            }
        }
        ERR(queueProjectClose(
            name,
            [](projects::ProjectManager& target, F_bool& packaged)
            { return target.closeNow(false, &packaged); },
            {},
            project.get(),
            true));
        return errors::NONE;
    }

    inline std::optional<projects::ProjectManager::CloseStatus> ProjectRegistry::closeStatus(
        const std::string& name)
    {
        if (name.empty() || name.find('\0') != std::string::npos)
        {
            logs::engineError("%s", errors::description(errors::INVALID_CLOSE_STATUS_NAME));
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
                logs::engineError("%s %s",
                    errors::description(errors::FAILED_RESOLVE_PROJECT_PATH), error.message().c_str());
                return std::nullopt;
            }
            const auto found = _closeStatuses.find(key);
            return found == _closeStatuses.end()
                       ? std::nullopt
                       : std::optional<projects::ProjectManager::CloseStatus>(found->second);
        }
        if (input.extension() == ".fry")
            input.replace_extension();
        const projects::ProjectManager::CloseStatus* match = nullptr;
        for (const auto& entry : _closeStatuses)
        {
            if (std::filesystem::path(entry.first).filename() != input)
                continue;
            if (match)
            {
                logs::engineError("%s %s", errors::description(errors::AMBIGUOUS_CLOSE_STATUS),
                                  name.c_str());
                return std::nullopt;
            }
            match = &entry.second;
        }
        return match ? std::optional<projects::ProjectManager::CloseStatus>(*match)
                     : std::nullopt;
    }

    inline F_err ProjectRegistry::close()
    {
        reapRetired();
        std::lock_guard<std::mutex> lock(_mutex);
        if (!_closeAllStatus || !_closeAllStatus->closing)
        {
            _closeAllProjects.clear();
            _closeAllFailed = false;
        }
        for (const auto& entry : _projects)
            if (entry.second.project->isOpen() ||
                _closingProjects.count(entry.second.project.get()))
                _closeAllProjects.insert(entry.second.project.get());
        if (_closeAllProjects.empty())
        {
            _closeAllStatus = projects::ProjectManager::CloseStatus{false, errors::NONE};
            return errors::NONE;
        }
        _closeAllStatus = projects::ProjectManager::CloseStatus{true, std::nullopt};
        F_bool rejected = false;
        for (const auto& entry : _projects)
        {
            auto project = entry.second.project;
            if (!_closeAllProjects.count(project.get()) ||
                _closingProjects.count(project.get()))
                continue;
            const F_err queued = enqueueProjectTaskLocked(
                "",
                true,
                true,
                [this](projects::ProjectManager& target,
                       const std::shared_ptr<threads::TaskQueue>& queue)
                {
                    CloseTaskGuard guard{*this, target, queue, true};
                    const F_err result = target.closeNow();
                    guard.finish(result);
                },
                project.get());
            if (queued != errors::NONE)
            {
                rejected = true;
                finishCloseAllMemberLocked(project.get(), queued);
            }
        }
        return rejected ? errors::FAILED_CLOSE_PROJECT : errors::NONE;
    }

    inline std::optional<projects::ProjectManager::CloseStatus> ProjectRegistry::closeAllStatus()
    {
        std::lock_guard<std::mutex> lock(_mutex);
        return _closeAllStatus;
    }

    inline F_err ProjectRegistry::enqueueProjectTask(
        const std::string& target,
        F_bool allowLatest,
        F_bool closing,
        std::function<F_void(projects::ProjectManager&,
                           const std::shared_ptr<threads::TaskQueue>&)> task,
        projects::ProjectManager* exact)
    {
        std::lock_guard<std::mutex> lock(_mutex);
        ERR(enqueueProjectTaskLocked(target, allowLatest, closing, std::move(task), exact));
        return errors::NONE;
    }

    inline F_err ProjectRegistry::enqueueProjectTaskLocked(
        const std::string& target,
        F_bool allowLatest,
        F_bool closing,
        std::function<F_void(projects::ProjectManager&,
                           const std::shared_ptr<threads::TaskQueue>&)> task,
        projects::ProjectManager* exact)
    {
        if (!closing && _shutdownPhase != ShutdownPhase::running &&
            _acceptedApplicationTask != this)
        {
            logs::engineError("%s", errors::description(errors::PROJECT_DISPATCH_STOPPING));
            return errors::FAILED_CLOSE_PROJECT;
        }
        _openOrder.erase(std::remove_if(_openOrder.begin(),
                                        _openOrder.end(),
                                        [](projects::ProjectManager* project)
                                        { return !project->isOpen(); }),
                         _openOrder.end());
        std::shared_ptr<projects::ProjectManager> project;
        std::shared_ptr<threads::TaskQueue> queue;
        std::optional<logs::LogSource> logSource;
        F_err lookupError = errors::PROJECT_NOT_FOUND;
        if (exact)
        {
            for (auto& entry : _projects)
                if (entry.second.project.get() == exact && exact->isOpen())
                {
                    project = entry.second.project;
                    queue = entry.second.queue;
                    logSource = entry.second.logSource;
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
                        logSource = entry.second.logSource;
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
                logSource = found->second.logSource;
            }
            else if (lookupError == errors::NONE)
                lookupError = errors::PROJECT_NOT_FOUND;
        }
        if (!project || !queue)
        {
            return lookupError;
        }
        if (_closingProjects.count(project.get()))
        {
            logs::engineError("%s", errors::description(errors::PROJECT_CLOSING));
            return errors::FAILED_CLOSE_PROJECT;
        }
        if (closing)
        {
            const auto source = _projectLogSources.find(project.get());
            if (!logSource || source == _projectLogSources.end())
            {
                logs::engineError("%s", errors::description(errors::PROJECT_LOG_MISSING));
                return errors::FAILED_CLOSE_PROJECT;
            }
            const auto registered = std::find_if(_projects.begin(),
                                                 _projects.end(),
                                                 [&project](const auto& entry)
                                                 { return entry.second.project == project; });
            if (registered == _projects.end())
            {
                logs::engineError("%s", errors::description(errors::CLOSE_PROJECT_UNREGISTERED));
                return errors::FAILED_CLOSE_PROJECT;
            }
            _closeStatusKeys[project.get()] = registered->first;
            _closeStatuses.insert_or_assign(
                registered->first, projects::ProjectManager::CloseStatus{true, std::nullopt});
            _closingProjects.insert(project.get());
            project->_closePending = true;
            {
                std::lock_guard<std::mutex> closeLock(project->_closeDispatchMutex);
                project->_closeStatus =
                    projects::ProjectManager::CloseStatus{true, std::nullopt};
            }
        }
        if (!queue->post(
                [this, project, queue, logSource, closing, task = std::move(task)]
                {
                    if (closing)
                        queueLogClose(project, queue, *logSource, task);
                    else
                        task(*project, queue);
                }))
        {
            if (closing)
            {
                _closingProjects.erase(project.get());
                project->_closePending = false;
                _closeStatuses.at(_closeStatusKeys.at(project.get())) =
                    projects::ProjectManager::CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
                _closeStatusKeys.erase(project.get());
                std::lock_guard<std::mutex> closeLock(project->_closeDispatchMutex);
                project->_closeStatus =
                    projects::ProjectManager::CloseStatus{false, errors::FAILED_CLOSE_PROJECT};
            }
            logs::engineError("%s", errors::description(errors::PROJECT_QUEUE_STOPPED));
            return errors::FAILED_CLOSE_PROJECT;
        }
        if (closing)
            publishClosingLocked();
        return errors::NONE;
    }

    inline ProjectClosingStatuses ProjectRegistry::closingStatusesLocked()
    {
        ProjectClosingStatuses statuses;
        statuses.set_revision(_closingRevision);
        for (const auto& entry : _projects)
        {
            if (!_closingProjects.count(entry.second.project.get()))
                continue;
            if (_shutdownEntries.count(entry.second.project.get()))
                continue;
            const auto source = _projectLogSources.find(entry.second.project.get());
            if (source == _projectLogSources.end())
            {
                std::fprintf(stderr, "%s\n",
                    errors::description(errors::CLOSE_IDENTITY_UNAVAILABLE));
                continue;
            }
            auto* status = statuses.add_projects();
            status->set_id(source->second.id);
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

    inline F_void ProjectRegistry::publishClosingLocked()
    {
        ++_closingRevision;
        if (_closingNotifier)
            _closingNotifier(closingStatusesLocked());
    }

    inline F_void ProjectRegistry::finishCloseAllMemberLocked(
        projects::ProjectManager* project,
        F_err result)
    {
        if (!_closeAllProjects.erase(project))
            return;
        if (result != errors::NONE)
            _closeAllFailed = true;
        if (_closeAllProjects.empty())
            _closeAllStatus = projects::ProjectManager::CloseStatus{
                false, _closeAllFailed ? errors::FAILED_CLOSE_PROJECT : errors::NONE};
    }

    inline F_void ProjectRegistry::finishProjectClose(
        projects::ProjectManager& project,
        const std::shared_ptr<threads::TaskQueue>& queue,
        F_err result,
        F_bool removeOnSuccess)
    {
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const F_bool changed = _closingProjects.erase(&project) != 0;
            project._closePending = false;
            const auto statusKey = _closeStatusKeys.find(&project);
            if (statusKey != _closeStatusKeys.end())
            {
                _closeStatuses.at(statusKey->second) =
                    projects::ProjectManager::CloseStatus{false, result};
                _closeStatusKeys.erase(statusKey);
            }
            if (result == errors::NONE)
            {
                forgetProject(&project);
                queue->shutdown();
                if (removeOnSuccess)
                {
                    const auto found =
                        std::find_if(_projects.begin(),
                                     _projects.end(),
                                     [&project](const auto& entry)
                                     { return entry.second.project.get() == &project; });
                    if (found != _projects.end())
                    {
                        retainRetiredLocked(std::move(found->second));
                        _projects.erase(found);
                    }
                    else
                        std::fprintf(stderr, "%s\n",
                            errors::description(errors::CLOSE_TARGET_REMOVED));
                }
            }
            else if (_shutdown)
                queue->shutdown();
            finishCloseAllMemberLocked(&project, result);
            if (changed)
                publishClosingLocked();
            {
                std::lock_guard<std::mutex> closeLock(project._closeDispatchMutex);
                project._closeStatus = projects::ProjectManager::CloseStatus{false, result};
            }
        }
    }

    inline F_err ProjectRegistry::queueProjectClose(
        const std::string& target,
        std::function<F_err(projects::ProjectManager&, F_bool&)> operation,
        std::function<F_void(const std::string&, F_err, F_bool)> completion,
        projects::ProjectManager* exact,
        F_bool removeOnSuccess)
    {
        const F_err result = enqueueProjectTask(
            target,
            true,
            true,
            [this, operation = std::move(operation), completion, removeOnSuccess](
                projects::ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue)
            {
                CloseTaskGuard guard{*this, project, queue, true, removeOnSuccess};
                const std::string name = project.name();
                F_bool packaged = false;
                const F_err result = operation(project, packaged);
                guard.finish(result);
                if (completion)
                    completion(name, result, packaged);
            },
            exact);
        if (result != errors::NONE && completion)
            completion(target, result, false);
        return result;
    }

}

#endif
