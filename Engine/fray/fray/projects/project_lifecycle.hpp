#ifndef FRAY_PROJECTS_PROJECT_LIFECYCLE_HPP
#define FRAY_PROJECTS_PROJECT_LIFECYCLE_HPP

#include "../fray_manager.hpp"
#include "../../ipc/ipc_manager.hpp"
#include "project_message_handler.hpp"

namespace fray::projects
{
    inline F_void sendProjectOpenResult(
        ipc::IPCManager& ipc,
        const fray::FrayManager::OpeningOrigin& origin,
        const std::string& path,
        F_err result)
    {
        ProjectCreateResult payload;
        payload.set_request_id(origin.requestId);
        payload.set_path(path);
        if (result == errors::NONE)
        {
            std::filesystem::path working(path);
            if (working.extension() == ".fry")
                working.replace_extension();
            payload.set_working_path(working.string());
            payload.set_status(origin.creating ? PROJECT_CREATE_SUCCEEDED : PROJECT_OPEN_SUCCEEDED);
        }
        else if (result == errors::PROJECT_FOLDER_EXISTS)
            payload.set_status(PROJECT_FOLDER_CONFLICT);
        else if (result == errors::PROJECT_ARCHIVE_EXISTS)
            payload.set_status(PROJECT_ARCHIVE_CONFLICT);
        else if (result == errors::PROJECT_BOTH_EXIST || result == errors::PROJECT_CONFLICT)
            payload.set_status(PROJECT_BOTH_CONFLICT);
        else if (result == errors::PROJECT_ALREADY_OPEN)
            payload.set_error(errors::message(errors::PROJECT_ALREADY_OPEN));
        else if (result == errors::PROJECT_NOT_FOUND)
            payload.set_error(errors::message(errors::PROJECT_NOT_FOUND_OPEN));
        else if (result == errors::INVALID_PROJECT_DATABASE)
        {
            payload.set_status(PROJECT_INVALID_DATABASE);
            payload.set_error(errors::message(errors::INVALID_PROJECT_DATABASE));
        }
        else if (result == errors::DATABASE_CONFLICT)
            payload.set_error(errors::message(errors::PROJECT_DATABASE_AMBIGUOUS));
        else if (result == errors::PROJECT_DATABASE_OCCUPIED)
            payload.set_error(errors::message(errors::PROJECT_DATABASE_OCCUPIED_REPLY));
        else if (result == errors::INVALID_MESSAGE)
            payload.set_error(errors::message(errors::PROJECT_PATH_INVALID));
        else
            payload.set_error(errors::message(errors::PROJECT_OPEN_FAILED_REPLY));
        message::FrameOptions options{
            origin.sender, COMMAND_PROJECT_CREATE_RESULT, origin.senderId};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_CREATE_RESULT;
        WRN(ipc.sendBuilt(options));
    }

    inline F_err sendProjectRestoreFailure(
        ipc::IPCManager& ipc, const std::string& path, F_err result)
    {
        sendProjectOpenResult(
            ipc,
            fray::FrayManager::OpeningOrigin{
                PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID, 0, false},
            path,
            result);
        return result;
    }
} // namespace fray::projects

namespace fray
{
    inline F_void FrayManager::watchProjectOpenings(
        ipc::IPCManager& ipc)
    {
        watchRenames(ipc);
        setOpeningNotifier(
            [this, &ipc](const OpeningStatus& status)
            {
                if (!status.result)
                    return;
                if (status.origin)
                    projects::sendProjectOpenResult(
                        ipc, *status.origin, status.path, *status.result);
                else if (status.restoring && *status.result != errors::NONE)
                    projects::sendProjectRestoreFailure(ipc, status.path, *status.result);
                if ((*status.result == errors::NONE || status.remainsOpen) &&
                    (status.origin || status.restoring))
                    announceActiveProject(ipc);
            });
    }

    inline F_err FrayManager::restoreProjects()
    {
        auto& ipc = configuredIPC();
        const auto report = [&ipc](F_err failure)
        { projects::sendProjectRestoreFailure(ipc, "", failure); };
        F_bool enabled = false;
        F_err result = get("application.preferences.reopenProjectsOnLaunch", enabled);
        if (result != errors::NONE)
            ERR(result, errors::PROJECT_RESTORE_SESSION_INVALID, report);
        if (!enabled)
            return errors::NONE;
        state::StateManager::Binary bytes;
        result = get("application.session.lastOpenProjects", bytes);
        if (result == errors::STATE_NOT_FOUND)
            return errors::NONE;
        ERR(result, errors::PROJECT_RESTORE_SESSION_INVALID, report);
        ProjectSession session;
        if (bytes.size() > 1024 * 1024 ||
            !session.ParseFromArray(bytes.data(), static_cast<F_long>(bytes.size())))
        {
            ERR(errors::FAILED_LOAD_STATE, errors::PROJECT_RESTORE_SESSION_INVALID, report);
        }
        std::unordered_set<std::string> paths;
        std::unordered_set<std::string> ids;
        for (const auto& project : session.projects())
        {
            const std::filesystem::path path(project.path());
            if (project.id().empty() || project.id().find('\0') != std::string::npos ||
                project.path().find('\0') != std::string::npos || !path.is_absolute() ||
                !paths.insert(path.lexically_normal().string()).second)
            {
                ERR(errors::FAILED_LOAD_STATE, errors::PROJECT_RESTORE_IDENTITY_INVALID, report);
            }
            ids.insert(project.id());
        }
        if ((session.projects().empty() && !session.active_id().empty()) ||
            (!session.projects().empty() && !ids.count(session.active_id())))
        {
            ERR(errors::FAILED_LOAD_STATE, errors::PROJECT_RESTORE_ACTIVE_INVALID, report);
        }
        watchProjectOpenings(ipc);
        if (!postApplication(
                [this, &ipc, session]
                {
                    F_long activeIndex = -1;
                    for (F_long i = 0; i < session.projects_size(); ++i)
                        if (session.projects(i).id() == session.active_id())
                            activeIndex = i;
                    F_size rank = 0;
                    for (F_long i = 0; i < session.projects_size(); ++i)
                    {
                        const auto& project = session.projects(i);
                        const F_size order = i == activeIndex
                                                 ? static_cast<F_size>(session.projects_size() - 1)
                                                 : rank++;
                        const F_err opened = openProject(project.path(),
                                                         files::ConflictChoice::Ask,
                                                         true,
                                                         files::OpenMode::OpenExisting,
                                                         std::nullopt,
                                                         order,
                                                         project.id());
                        if (opened != errors::NONE)
                        {
                            const auto report = [&ipc, &project](F_err failure)
                            { projects::sendProjectRestoreFailure(ipc, project.path(), failure); };
                            WRN(opened, errors::PROJECT_RESTORE_SESSION_INVALID, report);
                        }
                    }
                }))
        {
            ERR(errors::FAILED_OPEN_PROJECT, errors::PROJECT_RESTORE_QUEUE_STOPPED, report);
        }
        return errors::NONE;
    }

    inline F_void FrayManager::watchRenames(
        ipc::IPCManager& ipc)
    {
        setRenameNotifier(
            [&ipc](const std::string& id, const std::string& path, const std::string& name)
            { WRN(ipc.sendBuilt(projects::projectRenamedFrame(id, path, name))); });
        setRenameFailureNotifier(
            [&ipc](const std::string& id)
            {
                WRN(ipc.sendBuilt(projects::projectPreferencesFrame(
                    id, "", false, errors::message(errors::PROJECT_RENAME_FAILED_REPLY))));
            });
        // Lines logged while a source opens carry a temporary identity; the renderer learns its
        // stable owner.
        setLogResolvedNotifier(
            [&ipc](const std::string& openingTag, const std::string& id)
            {
                LogSourceResolved payload;
                payload.mutable_opening_source()->set_type(LOG_SOURCE_TYPE_PROJECT);
                payload.mutable_opening_source()->set_id(openingTag);
                payload.mutable_source()->set_type(LOG_SOURCE_TYPE_PROJECT);
                payload.mutable_source()->set_id(id);
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER,
                                              COMMAND_LOG_SOURCE_RESOLVED,
                                              message::MAIN_WINDOW_ID};
                options.payload = payload.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_LOG_SOURCE_RESOLVED;
                options.ttlMs = 5000;
                WRN(ipc.sendBuilt(options));
            });
        // Projects closed by quitting have no requester, so the renderer is told directly.
        setShutdownCloseNotifier(
            [this, &ipc](const std::string& name,
                         const std::string& id,
                         F_err result,
                         F_bool packaged,
                         const std::string& path)
            {
                ProjectCloseResult payload;
                payload.set_id(id);
                payload.set_request_id(0);
                payload.set_name(name);
                payload.set_success(result == errors::NONE);
                payload.set_packaged(packaged);
                payload.set_path(path);
                if (result != errors::NONE)
                    payload.set_error(errors::message(errors::SHUTDOWN_PROJECT_CLOSE_FAILED));
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER,
                                              COMMAND_PROJECT_CLOSE_RESULT,
                                              message::MAIN_WINDOW_ID};
                options.payload = payload.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_PROJECT_CLOSE_RESULT;
                WRN(ipc.sendBuilt(options));
                // The Renderer may already be closing, so the Engine records the notification
                // itself.
                const std::string title =
                    result != errors::NONE
                        ? (packaged ? errors::message(errors::PROJECT_PACKAGE_NOTIFICATION_FAILED)
                                    : errors::message(errors::PROJECT_CLOSE_NOTIFICATION_FAILED))
                    : packaged ? "Project packaged"
                               : "Project closed";
                addNotification(PROCESS_KIND_ENGINE,
                                result == errors::NONE ? NOTIFICATION_SEVERITY_SUCCESS
                                                       : NOTIFICATION_SEVERITY_ERROR,
                                title,
                                result == errors::NONE ? name : payload.error(),
                                id,
                                0,
                                ipc);
            });
    }

    inline F_void FrayManager::announceActiveProject(
        ipc::IPCManager& ipc)
    {
        std::shared_ptr<projects::ProjectManager> project;
        std::shared_ptr<threads::TaskQueue> queue;
        std::string key;
        F_ulonglong revision;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            revision = ++_activeAnnouncementRevision;
            _registry.activeSnapshotLocked(project, queue, key);
        }
        watchRenames(ipc);
        const auto send = [&ipc](const ActiveProjectChanged& payload)
        {
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER,
                                          COMMAND_ACTIVE_PROJECT_CHANGED,
                                          message::MAIN_WINDOW_ID};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_ACTIVE_PROJECT_CHANGED;
            WRN(ipc.sendBuilt(options));
        };
        if (!project || !queue)
        {
            ActiveProjectChanged payload;
            payload.set_active_revision(revision);
            send(payload);
            return;
        }
        // The saved layout is read on the project's own thread.
        if (!queue->post(
                [project, key, send, revision]
                {
                    ActiveProjectChanged payload;
                    payload.set_active_revision(revision);
                    payload.set_path(key);
                    payload.set_name(project->name());
                    payload.set_id(project->id());
                    try
                    {
                        auto history = project->history();
                        std::optional<history::Node> head;
                        std::optional<history::Node> latest;
                        const F_err headStatus = history.head(projects::layoutDomain, head);
                        WRN(headStatus);
                        if (headStatus == errors::NONE && head)
                        {
                            payload.set_has_layout(true);
                            payload.set_layout(head->payload);
                            payload.set_layout_revision(head->revision);
                        }
                        const F_err latestStatus = history.latest(projects::layoutDomain, latest);
                        WRN(latestStatus);
                        if (latestStatus == errors::NONE && latest)
                            payload.set_latest_layout_revision(latest->revision);
                    }
                    catch (const std::out_of_range&)
                    {
                        logs::engineError("%s",
                                          errors::description(errors::PROJECT_LAYOUT_READ_CLOSED));
                    }
                    send(payload);
                }))
            logs::engineError("%s", errors::description(errors::ACTIVE_PROJECT_QUEUE_STOPPED));
    }
} // namespace fray

#endif
