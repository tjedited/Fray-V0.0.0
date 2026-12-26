#ifndef FRAY_PROJECT_REGISTRY_LOGGING_HPP
#define FRAY_PROJECT_REGISTRY_LOGGING_HPP

#include "project_registry.hpp"

namespace fray::projects
{
    inline std::string ProjectRegistry::logProjectIdentity(
        const std::string& target)
    {
        if (target.empty())
            return target;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto identity = _projectLogIdentities.find(target);
            if (identity != _projectLogIdentities.end())
                return identity->second.id;
        }

        const std::filesystem::path input(target);
        std::string key;
        if (input.is_absolute() || input.has_parent_path())
        {
            std::error_code error;
            key = projectKey(target, error);
            if (error)
            {
                std::fprintf(stderr, "%s %s %s\n",
                    errors::description(errors::INVALID_LOG_TARGET),
                    target.c_str(),
                             error.message().c_str());
                return target;
            }
        }

        std::optional<logs::LogSource> identity;
        F_bool ambiguous = false;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto path = _projectLogPaths.find(key);
            if (!key.empty() && path != _projectLogPaths.end())
                return path->second.id;
            for (const auto& item : _projectLogPaths)
            {
                if ((!key.empty() && item.first != key) ||
                    (key.empty() && std::filesystem::path(item.first).filename() != input))
                    continue;
                if (identity && !(*identity == item.second))
                {
                    ambiguous = true;
                    break;
                }
                identity = item.second;
            }
        }
        if (identity && !ambiguous)
            return identity->id;
        std::fprintf(stderr, "%s %s %s\n", errors::description(errors::UNRESOLVED_LOG_TARGET),
                     target.c_str(),
                     ambiguous ? " (ambiguous)" : "");
        return target;
    }

    inline F_void ProjectRegistry::notifyRenameFailure(
        const std::string& id)
    {
        std::function<F_void(const std::string&)> notifier;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            notifier = _renameFailureNotifier;
        }
        if (notifier)
            notifier(id);
    }

    inline F_void ProjectRegistry::finishLogRename(
        const std::string& id,
        const logs::LogSource& source,
        const std::shared_ptr<threads::TaskQueue>& queue,
        const std::shared_ptr<projects::ProjectManager>& project,
        const std::filesystem::path& folder,
        F_err result)
    {
        const F_err logResult = _logFunctions->resumeSource(source, folder / "logs");
        if (logResult != errors::NONE)
            result = errors::FAILED_RENAME_PROJECT;
        project->finishRename(result);
        if (result != errors::NONE)
            notifyRenameFailure(id);
        if (!queue->post([project] { project->replayRenameChanges(); }))
            std::fprintf(stderr, "%s\n", errors::description(errors::RENAME_REPLAY_REJECTED));
        _logFunctions->releaseDeferredClose(source);
    }

    inline F_void ProjectRegistry::attachLog(
        projects::ProjectManager* project)
    {
        const auto id = project->id();
        logs::LogSource source;
        std::shared_ptr<threads::TaskQueue> queue;
        std::weak_ptr<projects::ProjectManager> owned;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto found = std::find_if(_projects.begin(),
                                            _projects.end(),
                                            [project](const auto& entry)
                                            { return entry.second.project.get() == project; });
            if (found == _projects.end() || !found->second.logSource)
            {
                std::fprintf(stderr, "%s\n",
                    errors::description(errors::PROJECT_LOG_ATTACH_UNAVAILABLE));
                return;
            }
            source = *found->second.logSource;
            queue = found->second.queue;
            owned = found->second.project;
        }
        std::lock_guard<std::recursive_mutex> projectLock(project->_mutex);
        project->_renameDispatcher =
            [this, id, source, queue, owned](projects::ProjectManager::RenameRequest request)
        {
            const auto project = owned.lock();
            if (!project)
                return false;
            return _logFunctions->queueSourceOperation(
                source,
                [this, id, source, queue, project, request = std::move(request)]
                {
                    const F_err suspendResult = _logFunctions->suspendSource(source);
                    if (suspendResult != errors::NONE)
                    {
                        project->finishRename(errors::FAILED_RENAME_PROJECT);
                        notifyRenameFailure(id);
                        if (!queue->post([project] { project->replayRenameChanges(); }))
                            std::fprintf(stderr, "%s\n",
                                errors::description(errors::RENAME_REPLAY_REJECTED));
                        return;
                    }
                    if (!queue->post(
                            [this, id, source, queue, project, request]
                            {
                                F_err result = errors::FAILED_RENAME_PROJECT;
                                std::filesystem::path folder;
                                {
                                    std::lock_guard<std::recursive_mutex> lock(project->_mutex);
                                    const logs::LogScope tag(
                                        projectLogSource(project->_projectId));
                                    try
                                    {
                                        const auto current =
                                            project->refreshRenameRequest(request);
                                        result = project->applyName(current.name,
                                                                    current.workspace,
                                                                    current.renameFolder,
                                                                    current.databaseStem);
                                    }
                                    catch (const std::exception& error)
                                    {
                                        logs::engineError("%s %s",
                                            errors::description(errors::FAILED_PROJECT_RENAME),
                                            error.what());
                                    }
                                    folder = project->_files.workingDirectory();
                                }
                                if (!_logFunctions->postSourceContinuation(
                                        source,
                                        [this, id, source, queue, project, folder, result]
                                        {
                                            finishLogRename(
                                                id, source, queue, project, folder, result);
                                        }))
                                {
                                    project->finishRename(errors::FAILED_RENAME_PROJECT);
                                    notifyRenameFailure(id);
                                    std::fprintf(stderr, "%s\n",
                                        errors::description(errors::FAILED_RESUME_PROJECT_LOG));
                                }
                            }))
                    {
                        finishLogRename(id,
                                        source,
                                        queue,
                                        project,
                                        request.workspace,
                                        errors::FAILED_RENAME_PROJECT);
                        std::fprintf(stderr, "%s\n",
                            errors::description(errors::RENAME_COMPLETION_REJECTED));
                    }
                });
        };
    }

    inline F_void ProjectRegistry::rekey(
        projects::ProjectManager* project,
        const std::filesystem::path& path)
    {
        std::error_code error;
        const std::string key = projectKey(path.string(), error);
        if (error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_UPDATE_RENAMED_PATH),
                              error.message().c_str());
            return;
        }
        {
            std::lock_guard<std::mutex> lock(_mutex);
            auto found = std::find_if(_projects.begin(),
                                      _projects.end(),
                                      [project](const auto& entry)
                                      { return entry.second.project.get() == project; });
            if (found == _projects.end() || found->first == key)
                return;
            const auto collision = _projects.find(key);
            if (collision != _projects.end())
            {
                if (collision->second.project->isOpen() ||
                    collision->second.project->isOpening())
                {
                    logs::engineError("%s %s", errors::description(errors::RENAMED_PATH_OCCUPIED),
                                      key.c_str());
                    return;
                }
                retainRetiredLocked(std::move(collision->second));
                _projects.erase(collision);
            }
            auto node = _projects.extract(found);
            const auto source = _projectLogSources.find(project);
            if (source != _projectLogSources.end())
                _projectLogPaths[key] = source->second;
            _projectLogPaths.erase(node.key());
            node.key() = key;
            node.mapped().path = key;
            _projects.insert(std::move(node));
        }
        std::function<F_void(const std::string&, const std::string&, const std::string&)> notify;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            notify = _renameNotifier;
        }
        if (notify)
            notify(project->id(), key, project->name());
    }

    inline F_void ProjectRegistry::queueLogClose(
        const std::shared_ptr<projects::ProjectManager>& project,
        const std::shared_ptr<threads::TaskQueue>& queue,
        const logs::LogSource& source,
        std::function<F_void(projects::ProjectManager&,
                           const std::shared_ptr<threads::TaskQueue>&)> task)
    {
        F_bool posted;
        {
            // Finish any rename already in progress before enqueuing the log close.
            std::lock_guard<std::recursive_mutex> projectLock(project->_mutex);
            posted = _logFunctions->queueSourceClose(
                source,
                [project, queue, task]
                {
                    if (!queue->post([project, queue, task] { task(*project, queue); }))
                        std::fprintf(stderr, "%s\n",
                            errors::description(errors::LOG_CLOSE_COMPLETION_REJECTED));
                });
        }
        if (!posted)
        {
            std::fprintf(stderr, "%s\n", errors::description(errors::LOG_CLOSE_REJECTED));
            task(*project, queue);
        }
    }

}

#endif
