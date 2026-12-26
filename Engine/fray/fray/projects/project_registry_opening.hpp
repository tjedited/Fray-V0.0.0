#ifndef FRAY_PROJECT_REGISTRY_OPENING_HPP
#define FRAY_PROJECT_REGISTRY_OPENING_HPP

#include "project_registry.hpp"

namespace fray::projects
{
    inline F_err ProjectRegistry::openProject(
        const std::string& path,
        files::ConflictChoice choice,
        F_bool cancelOnDatabaseConflict,
        files::OpenMode mode,
        std::optional<OpeningOrigin> origin,
        std::optional<F_size> restoreOrder,
        const std::string& expectedId)
    {
        if (!_initialized)
        {
            logs::engineError("%s", errors::description(errors::OPEN_BEFORE_START));
            return errors::FAILED_OPEN_PROJECT;
        }
        reapRetired();
        F_bool down;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            down = _shutdown || (_shutdownPhase != ShutdownPhase::running &&
                                 _acceptedApplicationTask != this);
        }
        if (down)
        {
            logs::engineError("%s", errors::description(errors::OPEN_AFTER_SHUTDOWN));
            return errors::FAILED_OPEN_PROJECT;
        }
        if (path.empty())
        {
            logs::engineError("%s", errors::description(errors::EMPTY_PROJECT_PATH));
            return errors::FAILED_OPEN_PROJECT;
        }
        std::error_code error;
        const std::string key = projectKey(path, error);
        if (error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_RESOLVE_PROJECT_PATH),
                error.message().c_str());
            return errors::FAILED_OPEN_PROJECT;
        }
        F_bool alreadyOpen = false;
        projects::ProjectManager* project = nullptr;
        std::shared_ptr<threads::TaskQueue> queue;
        std::optional<F_bool> newProjectPackageDefault;
        F_bool posted = false;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            if (_shutdown ||
                (_shutdownPhase != ShutdownPhase::running && _acceptedApplicationTask != this))
            {
                logs::engineError("%s", errors::description(errors::OPEN_AFTER_SHUTDOWN));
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
                const F_bool mayCreate = mode == files::OpenMode::OpenOrCreate ||
                                       mode == files::OpenMode::CreateNew ||
                                       mode == files::OpenMode::CreateInFolder ||
                                       mode == files::OpenMode::CreateInFolderResolve;
                if (mayCreate && _state.filesOpenLocked())
                {
                    auto* state = _state.storeLocked();
                    if (!state)
                    {
                        logs::engineError("%s",
                            errors::description(errors::PROJECT_DEFAULTS_UNAVAILABLE));
                        return errors::FAILED_LOAD_STATE;
                    }
                    F_bool value = false;
                    ERR(state->get("application.preferences.packageOnClose", value),
                        errors::INVALID_PACKAGE_DEFAULT);
                    newProjectPackageDefault = value;
                }
                _openingDecisions.erase(key);
                _closeStatuses.erase(key);
                Entry entry;
                entry.path = key;
                entry.restoreOrder = restoreOrder;
                entry.project = std::make_shared<projects::ProjectManager>();
                entry.queue = std::make_shared<threads::TaskQueue>();
                project = entry.project.get();
                queue = entry.queue;
                const auto tag = openingTag(project);
                const auto source = projectLogSource(tag);
                entry.logSource = source;
                _logFunctions->beginSource(source);
                project->setLogCloseBarrier([manager = _logFunctions, source]
                                            { return manager->sourceCloseReady(source); });
                _projectLogSources[project] = source;
                _projectLogIdentities[tag] = source;
                _projectLogPaths[key] = source;
                {
                    // First line under the tag, so the Console shows the session divider before
                    // any entry for this project.
                    logs::LogScope scope(source);
                    logs::engineSession(std::filesystem::path(key).stem().string());
                }
                project->setCloseDispatcher(
                    [this, project](F_bool package)
                    {
                        return queueProjectClose(
                            "",
                            [package](projects::ProjectManager& target, F_bool& packaged)
                            { return target.closeNow(package, &packaged); },
                            {},
                            project);
                    });
                project->beginOpening();
                project->setRenameCallback([this, project](const std::filesystem::path& renamed)
                                           { rekey(project, renamed); });
                try
                {
                    _logFunctions->startSource(*entry.logSource, "project-logs:" + key);
                    entry.thread = threads::spawn(
                        "project:" + key,
                        [queue, project](threads::StopToken)
                        { queue->run([project] { return project->hasThreads(); }); });
                    _projects.emplace(key, entry);
                    _openingStatuses.insert_or_assign(
                        key,
                        OpeningStatus{path, std::nullopt, origin, restoreOrder.has_value()});
                    posted = queue->post(
                        [this,
                         owned = entry.project,
                         queue,
                         key,
                         path,
                         choice,
                         cancelOnDatabaseConflict,
                         mode,
                         newProjectPackageDefault,
                         expectedId]
                        {
                            projects::ProjectManager* project = owned.get();
                            F_err result = errors::FAILED_OPEN_PROJECT;
                            try
                            {
                                {
                                    const logs::LogScope tag(
                                        projectLogSource(openingTag(project)));
                                    result = project->open(path,
                                                           _applicationId,
                                                           choice,
                                                           queue,
                                                           mode,
                                                           newProjectPackageDefault);
                                }
                                if (result == errors::NONE && !expectedId.empty() &&
                                    project->id() != expectedId)
                                {
                                    logs::engineError("%s %s",
                                        errors::description(errors::RESTORE_ID_MISMATCH),
                                        path.c_str());
                                    project->setLogCloseBarrier(nullptr);
                                    if (project->closeNow(false, nullptr, true) != errors::NONE)
                                    {
                                        logs::engineError("%s",
                                            errors::description(errors::FAILED_RELEASE_UNEXPECTED_PROJECT));
                                        if (registerOpenedProject(project) != errors::NONE)
                                            logs::engineError("%s",
                                                errors::description(errors::FAILED_REGISTER_UNRELEASED_PROJECT));
                                    }
                                    result = errors::FAILED_OPEN_PROJECT;
                                }
                                if (result == errors::NONE)
                                    result = registerOpenedProject(project);
                                if (result != errors::NONE &&
                                    result != errors::DATABASE_CONFLICT && !project->isOpen())
                                    _logFunctions->discardOpening(
                                        projectLogSource(openingTag(project)));
                                if (result == errors::DATABASE_CONFLICT &&
                                    cancelOnDatabaseConflict)
                                {
                                    if (project->cancelOpen() != errors::NONE)
                                        logs::engineError("%s",
                                            errors::description(errors::FAILED_CANCEL_DATABASE_CHOICE));
                                    else
                                    {
                                        _logFunctions->discardOpening(
                                            projectLogSource(openingTag(project)));
                                        queue->shutdown();
                                    }
                                }
                                if (result != errors::NONE &&
                                    result != errors::DATABASE_CONFLICT && !project->isOpen())
                                    queue->shutdown();
                            }
                            catch (const std::exception& exception)
                            {
                                logs::engineError("%s %s",
                                    errors::description(errors::PROJECT_OPEN_EXCEPTION),
                                    exception.what());
                                result = errors::FAILED_OPEN_PROJECT;
                                if (!project->isOpen())
                                {
                                    {
                                        std::lock_guard<std::recursive_mutex> lock(
                                            project->_mutex);
                                        project->abandon(true);
                                    }
                                    _logFunctions->discardOpening(
                                        projectLogSource(openingTag(project)));
                                    queue->shutdown();
                                }
                            }
                            OpeningStatus status;
                            std::function<F_void(const OpeningStatus&)> notify;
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
                        _logFunctions->discardOpening(source);
                        auto registered = _projects.find(key);
                        retainRetiredLocked(std::move(registered->second));
                        _projects.erase(registered);
                    }
                }
                catch (const std::exception&)
                {
                    const auto registered = _projects.find(key);
                    if (registered != _projects.end() &&
                        registered->second.project == entry.project)
                        _projects.erase(registered);
                    _openingStatuses.erase(key);
                    _logFunctions->retireSource(*entry.logSource);
                    _projectLogSources.erase(project);
                    _projectLogIdentities.erase(tag);
                    _projectLogPaths.erase(key);
                    entry.queue->shutdown();
                    threads::join(entry.thread);
                    throw;
                }
            }
        }
        if (alreadyOpen)
        {
            logs::engineError("%s %s", errors::description(errors::PROJECT_ALREADY_OPEN),
                key.c_str());
            return errors::PROJECT_ALREADY_OPEN;
        }
        if (!posted)
        {
            logs::engineError("%s", errors::description(errors::OPEN_QUEUE_STOPPED));
            return errors::FAILED_OPEN_PROJECT;
        }
        return errors::NONE;
    }

    inline std::optional<ProjectRegistry::OpeningStatus> ProjectRegistry::openingStatus(
        const std::string& path)
    {
        std::error_code error;
        const std::string key = projectKey(path, error);
        if (error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_RESOLVE_PROJECT_PATH),
                error.message().c_str());
            return std::nullopt;
        }
        std::lock_guard<std::mutex> lock(_mutex);
        const auto found = _openingStatuses.find(key);
        return found == _openingStatuses.end() ? std::nullopt
                                               : std::optional<OpeningStatus>(found->second);
    }

    inline F_void ProjectRegistry::setOpeningNotifier(
        std::function<F_void(const OpeningStatus&)> notifier)
    {
        std::lock_guard<std::mutex> lock(_mutex);
        if (!_shutdown)
            _openingNotifier = std::move(notifier);
    }

    inline std::vector<std::string> ProjectRegistry::databaseCandidates(
        const std::string& name)
    {
        F_err error;
        auto entry = find(name, error);
        if (!entry && error == errors::PROJECT_NOT_FOUND)
            logs::engineError("%s %s", errors::description(errors::NO_DATABASE_CHOICE),
                name.c_str());
        return entry ? entry->project->databaseCandidates() : std::vector<std::string>();
    }

    inline F_err ProjectRegistry::resolveDatabase(
        const std::string& name,
        const projects::DatabaseChoice& choice)
    {
        ERR(queueOpeningDecision(name, OpeningDecision::resolve, choice));
        return errors::NONE;
    }

    inline F_err ProjectRegistry::cancelProject(
        const std::string& name)
    {
        ERR(queueOpeningDecision(name, OpeningDecision::cancel, projects::DatabaseChoice{}));
        return errors::NONE;
    }

    inline std::optional<ProjectRegistry::OpeningDecisionStatus> ProjectRegistry::openingDecisionStatus(
        const std::string& path)
    {
        std::error_code error;
        const std::string key = projectKey(path, error);
        if (error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_RESOLVE_PROJECT_PATH),
                error.message().c_str());
            return std::nullopt;
        }
        std::lock_guard<std::mutex> lock(_mutex);
        const auto found = _openingDecisions.find(key);
        return found == _openingDecisions.end()
                   ? std::nullopt
                   : std::optional<OpeningDecisionStatus>(found->second);
    }

    inline projects::ProjectManager& ProjectRegistry::project(
        const std::string& name)
    {
        std::lock_guard<std::mutex> lock(_mutex);
        F_err error;
        const auto found = lookup(name, error);
        if (error == errors::PROJECT_AMBIGUOUS)
            throw std::invalid_argument(
                std::string(errors::description(errors::PROJECT_AMBIGUOUS)) + " " + name);
        if (found == _projects.end() || !found->second.project->isOpen())
            throw std::out_of_range(
                std::string(errors::description(errors::PROJECT_NOT_FOUND)) + " " + name);
        return *found->second.project;
    }

    inline F_err ProjectRegistry::queueOpeningDecision(
        const std::string& name,
        OpeningDecision action,
        const projects::DatabaseChoice& choice,
        F_bool shutdownAction)
    {
        std::lock_guard<std::mutex> lock(_mutex);
        if (_shutdown || (_shutdownPhase != ShutdownPhase::running && !shutdownAction &&
                          _acceptedApplicationTask != this))
        {
            logs::engineError("%s", errors::description(errors::DATABASE_CHOICE_STOPPING));
            return errors::FAILED_OPEN_PROJECT;
        }
        F_err error;
        const auto found = lookup(name, error);
        if (found == _projects.end() || !found->second.project->isOpening())
        {
            logs::engineError("%s %s", errors::description(errors::NO_DATABASE_CHOICE),
                name.c_str());
            return error == errors::PROJECT_AMBIGUOUS ? error : errors::FAILED_OPEN_PROJECT;
        }
        const std::string key = found->first;
        const auto previous = _openingDecisions.find(key);
        if (previous != _openingDecisions.end() && !previous->second.result)
        {
            logs::engineError("%s %s", errors::description(errors::DATABASE_CHOICE_PENDING),
                name.c_str());
            return errors::FAILED_OPEN_PROJECT;
        }
        const auto project = found->second.project;
        const auto queue = found->second.queue;
        _openingDecisions.insert_or_assign(key, OpeningDecisionStatus{action, std::nullopt});
        if (!queue->post(
                [this, key, project, queue, action, choice]
                {
                    F_err result = errors::FAILED_OPEN_PROJECT;
                    const std::string tag = openingTag(project.get());
                    try
                    {
                        const logs::LogScope scope(projectLogSource(tag));
                        if (action == OpeningDecision::resolve)
                        {
                            result = project->resolveDatabase(choice);
                            if (result == errors::NONE)
                                result = registerOpenedProject(project.get());
                            if (result != errors::NONE && !project->isOpen() &&
                                project->databaseCandidates().empty())
                            {
                                _logFunctions->discardOpening(projectLogSource(tag));
                                queue->shutdown();
                            }
                        }
                        else
                        {
                            result = project->cancelOpen();
                            if (result == errors::NONE)
                            {
                                _logFunctions->discardOpening(projectLogSource(tag));
                                std::lock_guard<std::mutex> lock(_mutex);
                                const auto found = _projects.find(key);
                                if (found == _projects.end() ||
                                    found->second.project != project)
                                {
                                    logs::engineError("%s",
                                        errors::description(errors::REMOVE_PROJECT_UNREGISTERED));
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
                        logs::engineError("%s %s",
                            errors::description(errors::DATABASE_CHOICE_EXCEPTION),
                            exception.what());
                        result = errors::FAILED_OPEN_PROJECT;
                    }
                    if (result != errors::NONE)
                        logs::engineError("%s %s %lld",
                            errors::description(errors::FAILED_DATABASE_CHOICE),
                            key.c_str(),
                                          static_cast<F_longlong>(result));
                    std::lock_guard<std::mutex> lock(_mutex);
                    _openingDecisions.at(key).result = result;
                }))
        {
            _openingDecisions.at(key).result = errors::FAILED_OPEN_PROJECT;
            logs::engineError("%s", errors::description(errors::DATABASE_CHOICE_QUEUE_STOPPED));
            return errors::FAILED_OPEN_PROJECT;
        }
        return errors::NONE;
    }

    inline F_err ProjectRegistry::reserveProjectIdentity(
        projects::ProjectManager* project)
    {
        const std::string original = project->id();
        if (original.empty())
        {
            logs::engineError("%s", errors::description(errors::EMPTY_PROJECT_ID));
            return errors::FAILED_OPEN_PROJECT;
        }
        std::string reserved;
        for (;;)
        {
            const std::string candidate = projects::ProjectManager::newProjectId();
            std::lock_guard<std::mutex> lock(_mutex);
            const auto found = std::find_if(_projects.begin(),
                                            _projects.end(),
                                            [project](const auto& entry)
                                            { return entry.second.project.get() == project; });
            if (found == _projects.end() || !project->isOpen())
            {
                logs::engineError("%s", errors::description(errors::UNREGISTERED_PROJECT_ID));
                return errors::FAILED_OPEN_PROJECT;
            }
            const auto used = [this, project](const std::string& id)
            {
                return std::any_of(_projects.begin(),
                                   _projects.end(),
                                   [project, &id](const auto& entry)
                                   {
                                       return entry.second.project.get() != project &&
                                              entry.second.project->isOpen() &&
                                              entry.second.id == id;
                                   });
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
            const auto found = std::find_if(_projects.begin(),
                                            _projects.end(),
                                            [project](const auto& entry)
                                            { return entry.second.project.get() == project; });
            if (found != _projects.end() && found->second.id == reserved)
                found->second.id.clear();
            logs::engineError("%s", errors::description(errors::FAILED_ASSIGN_PROJECT_ID));
            return result;
        }
        logs::engineWarn("%s", errors::description(errors::REASSIGNED_PROJECT_ID));
        return errors::NONE;
    }

    inline F_err ProjectRegistry::registerOpenedProject(
        projects::ProjectManager* project)
    {
        const F_err result = reserveProjectIdentity(project);
        if (result != errors::NONE)
        {
            project->setLogCloseBarrier(nullptr);
            if (project->closeNow(false, nullptr, true) != errors::NONE)
                logs::engineError("%s",
                    errors::description(errors::FAILED_RELEASE_UNREGISTERED_PROJECT));
            return result;
        }
        recordOpen(project);
        logs::currentLogSource() = projectLogSource(project->id());
        attachLog(project);
        return errors::NONE;
    }

    inline F_void ProjectRegistry::recordOpen(
        projects::ProjectManager* project)
    {
        // The project's id and folder are read before taking _mutex, because the project can
        // call back into it.
        const std::string id = project->isOpen() ? project->id() : std::string();
        const auto folder = project->fileManager().workingDirectory();
        std::function<F_void(const std::string&, const std::string&)> resolved;
        std::optional<logs::LogSource> source;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto found = std::find_if(_projects.begin(),
                                            _projects.end(),
                                            [project](const auto& entry)
                                            { return entry.second.project.get() == project; });
            if (found == _projects.end() || !project->isOpen())
                return;
            forgetProject(project);
            if (found->second.restoreOrder)
            {
                const auto position = std::find_if(
                    _openOrder.begin(),
                    _openOrder.end(),
                    [this, &found](projects::ProjectManager* other)
                    {
                        const auto entry =
                            std::find_if(_projects.begin(),
                                         _projects.end(),
                                         [other](const auto& item)
                                         { return item.second.project.get() == other; });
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
                const auto openingSource = projectLogSource(openingTag(project));
                source = projectLogSource(id);
                _logFunctions->registerSource(*source, openingSource);
                _projectLogSources[project] = *source;
                _projectLogIdentities[id] = *source;
                _projectLogPaths[found->first] = *source;
                resolved = _logResolvedNotifier;
            }
        }
        if (source)
            _logFunctions->openSource(*source, folder / "logs");
        if (resolved)
            resolved(openingTag(project), id);
    }

}

#endif
