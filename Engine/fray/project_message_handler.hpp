/**
 * @file
 * @brief Handles project-scoped messages and builds project and history response frames.
 * Project work must run on its own queue without making the Engine wait for the renderer.
 * These handlers validate requests, update project state and prepare independent replies, like a project desk
 * processing addressed forms. See fray::FrayManager::handleProjectMessage for dispatch.
 */
#ifndef FRAY_PROJECT_MESSAGE_HANDLER_HPP
#define FRAY_PROJECT_MESSAGE_HANDLER_HPP

#include "message.hpp"
#include "project_manager.hpp"
#include "fray_manager.hpp"
#include "ipc_manager.hpp"

namespace fray
{
    /**
     * @brief Builds a project preferences snapshot or operation error.
     * The renderer needs a consistent representation for both preference updates and failures.
     * This serializes the values into a no-Console frame, like filling out a status card.
     * See fray::FrayManager::handleApplicationMessage for preference requests.
     * @param id Stable project identity.
     * @param name Current project name, or empty for an error-only update.
     * @param packageOnClose Current packaging preference.
     * @param error Error to show, or empty on success.
     * @return Serialized frame for the main renderer.
     */
    inline message::FrameOptions projectPreferencesFrame(
        const std::string& id,
        const std::string& name,
        bool packageOnClose,
        const std::string& error = "")
    {
        ProjectPreferences payload;
        payload.set_id(id);
        payload.set_name(name);
        payload.set_package_on_close(packageOnClose);
        payload.set_error(error);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_PREFERENCES, message::MAIN_WINDOW_ID};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_PREFERENCES;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        return options;
    }

    /**
     * @brief Project message status and optional response frame.
     * A project operation can finish without producing a message, or return one for later sending.
     * This pairs the status with an optional frame, like a result slip with an optional reply.
     * See fray::ProjectManager::handleProjectMessage for its producer.
     */
    struct ProjectMessageResult
    {
        /**
         * @brief Handler result; NONE denotes success.
         */
        F_err status;
        /**
         * @brief Optional frame to send after handling the message.
         */
        std::optional<message::FrameOptions> response;
    };

    /**
     * @brief Builds a project-renamed notification for the renderer.
     * The renderer needs the stable identity and new path after a rename.
     * This packages them into a protobuf frame, like sending an updated address card.
     * See fray::FrayManager::watchRenames for delivery.
     * @param id Stable project ID.
     * @param path New project path key.
     * @param name New project name.
     * @return Serialized notification frame options.
     */
    inline message::FrameOptions projectRenamedFrame(
        const std::string& id,
        const std::string& path,
        const std::string& name)
    {
        ProjectRenamed payload;
        payload.set_id(id);
        payload.set_path(path);
        payload.set_name(name);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_RENAMED, message::MAIN_WINDOW_ID};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_RENAMED;
        return options;
    }

    /**
     * @brief Builds a close result addressed to the request sender.
     * A close operation needs to report its outcome independently of the original request.
     * It copies the request identity and translates close errors into a response, like returning a completed form.
     * See fray::ProjectManager::handleProjectMessage for the close operation.
     * @param incoming Original request, supplying sender and message ID.
     * @param name Project name or requested target.
     * @param result Close status; non-NONE values produce an error message.
     * @param packaged Whether an archive was produced.
     * @param path Resulting archive or working path, if known.
     * @param id Stable id of the project that was closed, if known.
     * @return Serialized close-result frame options.
     */
    inline message::FrameOptions projectCloseResult(
        const message::InData& incoming,
        const std::string& name,
        F_err result,
        bool packaged,
        const std::string& path = "",
        const std::string& id = "")
    {
        ProjectCloseResult payload;
        payload.set_id(id);
        payload.set_request_id(incoming.header.message_id());
        payload.set_name(name);
        payload.set_success(result == errors::NONE);
        payload.set_packaged(packaged);
        payload.set_path(path);
        if (result == errors::PROJECT_NOT_FOUND)
            payload.set_error("No matching project is open.");
        else if (result == errors::PROJECT_AMBIGUOUS)
            payload.set_error("Multiple projects have this name. Use the full path.");
        else if (result != errors::NONE)
            payload.set_error("Could not close the project. See the Engine log for details.");
        message::FrameOptions options{incoming.prefix.senderKind, COMMAND_PROJECT_CLOSE_RESULT, incoming.prefix.senderId};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_CLOSE_RESULT;
        return options;
    }

    /**
     * @brief Resolves an undo or redo, updating history heads or requesting a missing layout revision.
     * The Engine must reconcile the renderer's displayed revision before stepping project history.
     * It selects the appropriate history node or requests missing revisions without waiting, like finding the
     * right bookmark before turning a page. See fray::history::HistoryManager for the stored history.
     * Run on the project queue; the renderer-provided revision first selects the layout head.
     * @param project Open project whose history and pending step may change.
     * @param step Direction, optional domain, and source layout revision.
     * @return NONE with a history request or restoration frame, or FAILED_HISTORY or a move-head error without a response.
     */
    inline ProjectMessageResult stepHistory(
        ProjectManager& project,
        const ProjectManager::PendingStep& step)
    {
        const auto frame = [&step](F_ulong command, MessageType type, const google::protobuf::MessageLite& payload)
        {
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, command, step.rendererId};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = type;
            return options;
        };
        auto history = project.history();
        std::optional<history::Node> current;
        if (history.find(layoutDomain, step.fromRevision, current) != errors::NONE)
            return {errors::FAILED_HISTORY, std::nullopt};
        if (!current)
        {
            std::optional<history::Node> latest;
            if (history.latest(layoutDomain, latest) != errors::NONE)
                return {errors::FAILED_HISTORY, std::nullopt};
            project.pendingStep = step;
            HistoryRequested request;
            request.set_id(project.id());
            request.set_domain(layoutDomain);
            request.set_after_revision(latest ? latest->revision : 0);
            request.set_through_revision(step.fromRevision);
            return {errors::NONE, frame(COMMAND_HISTORY_REQUESTED, MESSAGE_TYPE_HISTORY_REQUESTED, request)};
        }
        project.pendingStep.reset();
        if (history.moveHead(layoutDomain, current->id) != errors::NONE)
            return {errors::FAILED_HISTORY, std::nullopt};

        std::optional<history::Node> target;
        if (history.step(step.domain, step.redo, target, step.redo ? "" : step.undoUid) != errors::NONE)
            return {errors::FAILED_HISTORY, std::nullopt};
        HistoryRestored restored;
        restored.set_id(project.id());
        restored.set_from_revision(step.fromRevision);
        if (target)
        {
            restored.set_domain(target->domain);
            restored.set_changed(true);
            restored.set_revision(target->revision);
            restored.set_payload(target->payload);
        }
        else
        {
            restored.set_domain(step.domain);
            restored.set_revision(step.fromRevision);
        }
        return {errors::NONE, frame(COMMAND_HISTORY_RESTORED, MESSAGE_TYPE_HISTORY_RESTORED, restored)};
    }

    /**
     * @details Layout updates from the renderer are limited to maxLayoutBytes; a matching update can resume a pending step.
     */
    inline ProjectMessageResult ProjectManager::handleProjectMessage(
        const message::InData& incoming,
        const std::string& actionUid)
    {
        if (incoming.prefix.category != MESSAGE_CATEGORY_COMMAND)
        {
            logs::engineError("Cannot handle project message: expected a command.");
            return {errors::INVALID_MESSAGE, std::nullopt};
        }
        if (incoming.prefix.operationId == COMMAND_CLOSE_PROJECT)
        {
            ProjectCloseRequest request;
            if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CLOSE_REQUEST ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
            {
                logs::engineError("Cannot close project: invalid request.");
                return {errors::INVALID_MESSAGE, projectCloseResult(incoming, name(), errors::INVALID_MESSAGE, false)};
            }
            const std::string projectName = name();
            const std::string projectId = id();
            // Closing clears the paths, so note both before it happens.
            const std::string workingPath = fileManager().workingDirectory().string();
            const std::string archivePath = fileManager().archivePath().string();
            bool packaged = false;
            const F_err result = closeNow(request.package(), &packaged);
            return {result, projectCloseResult(incoming, projectName, result, packaged,
                packaged ? archivePath : workingPath, projectId)};
        }
        if (incoming.prefix.operationId == COMMAND_LAYOUT_CHANGED)
        {
            LayoutChanged request;
            if (incoming.prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_LAYOUT_CHANGED ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                request.layout().empty() || request.layout().size() > maxLayoutBytes)
            {
                logs::engineError("Cannot record layout: invalid request.");
                return {errors::INVALID_MESSAGE, std::nullopt};
            }
            bool created = false;
            F_err result;
            try
            {
                result = history().record(layoutDomain, request.revision(), request.layout(), created, actionUid);
            }
            catch (const std::out_of_range&)
            {
                logs::engineError("Cannot record layout: project is not open.");
                result = errors::FAILED_HISTORY;
            }
            if (result == errors::NONE && pendingStep && pendingStep->fromRevision == request.revision())
            {
                const auto step = *pendingStep;
                pendingStep.reset();
                return stepHistory(*this, step);
            }
            return {result, std::nullopt};
        }
        if (incoming.prefix.operationId == COMMAND_HISTORY_STEP)
        {
            HistoryStep request;
            if (incoming.prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_HISTORY_STEP ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                (request.direction() != HISTORY_DIRECTION_UNDO && request.direction() != HISTORY_DIRECTION_REDO))
            {
                logs::engineError("Cannot step history: invalid request.");
                return {errors::INVALID_MESSAGE, std::nullopt};
            }
            PendingStep step;
            step.redo = request.direction() == HISTORY_DIRECTION_REDO;
            step.domain = request.domain();
            step.fromRevision = request.from_revision();
            step.rendererId = incoming.prefix.senderId;
            step.undoUid = actionUid;
            try
            {
                return stepHistory(*this, step);
            }
            catch (const std::out_of_range&)
            {
                logs::engineError("Cannot step history: project is not open.");
                return {errors::FAILED_HISTORY, std::nullopt};
            }
        }
        logs::engineError("Cannot handle project message: unsupported command %u.", incoming.prefix.operationId);
        return {errors::INVALID_MESSAGE, std::nullopt};
    }

    /**
     * @details Shutdown-close notifications are also recorded by the Engine because the renderer may already be closing.
     */
    inline void FrayManager::watchRenames(
        ipc::IPCManager& ipc)
    {
        setRenameNotifier([&ipc](const std::string& id, const std::string& path, const std::string& name)
        {
            ipc.sendBuilt(projectRenamedFrame(id, path, name));
        });
        setRenameFailureNotifier([&ipc](const std::string& id)
        {
            ipc.sendBuilt(projectPreferencesFrame(id, "", false, "Could not rename project. See the Engine log."));
        });
        // Lines logged while a source opens carry a temporary identity; the renderer learns its stable owner.
        setLogResolvedNotifier([&ipc](const std::string& openingTag, const std::string& id)
        {
            LogSourceResolved payload;
            payload.mutable_opening_source()->set_type(LOG_SOURCE_TYPE_PROJECT);
            payload.mutable_opening_source()->set_id(openingTag);
            payload.mutable_source()->set_type(LOG_SOURCE_TYPE_PROJECT);
            payload.mutable_source()->set_id(id);
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_SOURCE_RESOLVED, message::MAIN_WINDOW_ID};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_LOG_SOURCE_RESOLVED;
            options.ttlMs = 5000;
            ipc.sendBuilt(options);
        });
        // Projects closed by quitting have no requester, so the renderer is told directly.
        setShutdownCloseNotifier([this, &ipc](const std::string& name, const std::string& id, F_err result, bool packaged,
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
                payload.set_error("Could not close the project. See the Engine log for details.");
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_CLOSE_RESULT, message::MAIN_WINDOW_ID};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_PROJECT_CLOSE_RESULT;
            ipc.sendBuilt(options);
            // The Renderer may already be closing, so the Engine records the notification itself.
            const std::string title = result != errors::NONE ? (packaged ? "Could not package project" : "Could not close project")
                                    : packaged ? "Project packaged" : "Project closed";
            addNotification(PROCESS_KIND_ENGINE,
                result == errors::NONE ? NOTIFICATION_SEVERITY_SUCCESS : NOTIFICATION_SEVERITY_ERROR,
                title, result == errors::NONE ? name : payload.error(), id, 0, ipc);
        });
    }

    /**
     * @details An incrementing announcement revision accompanies even an empty selection so the renderer can order updates.
     */
    inline void FrayManager::announceActiveProject(
        ipc::IPCManager& ipc)
    {
        std::shared_ptr<ProjectManager> project;
        std::shared_ptr<threads::TaskQueue> queue;
        std::string key;
        std::uint64_t revision;
        {
            std::lock_guard<std::mutex> lock(_mutex);
            revision = ++_activeAnnouncementRevision;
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
        watchRenames(ipc);
        const auto send = [&ipc](const ActiveProjectChanged& payload)
        {
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_ACTIVE_PROJECT_CHANGED, message::MAIN_WINDOW_ID};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_ACTIVE_PROJECT_CHANGED;
            ipc.sendBuilt(options);
        };
        if (!project || !queue)
        {
            ActiveProjectChanged payload;
            payload.set_active_revision(revision);
            send(payload);
            return;
        }
        // The saved layout is read on the project's own thread.
        if (!queue->post([project, key, send, revision]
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
                if (history.head(layoutDomain, head) == errors::NONE && head)
                {
                    payload.set_has_layout(true);
                    payload.set_layout(head->payload);
                    payload.set_layout_revision(head->revision);
                }
                if (history.latest(layoutDomain, latest) == errors::NONE && latest)
                    payload.set_latest_layout_revision(latest->revision);
            }
            catch (const std::out_of_range&)
            {
                logs::engineError("Cannot read the saved layout: project is not open.");
            }
            send(payload);
        }))
            logs::engineError("Cannot announce active project: project queue is stopped.");
    }

    /**
     * @details Layout, history, and close commands first pass through the application queue so their
     * ordering reservations and project dispatch follow the same order as application edits.
     */
    inline void FrayManager::handleProjectMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto operation = incoming.prefix.operationId;
        if (operation != COMMAND_LAYOUT_CHANGED && operation != COMMAND_HISTORY_STEP && operation != COMMAND_CLOSE_PROJECT)
        {
            dispatchProjectMessage(incoming, ipc, "");
            return;
        }
        if (!postApplication([this, incoming, &ipc, operation]
        {
            ++_projectHistoryDispatchRevision;
            std::string actionUid;
            bool needsOrder = false;
            if (operation == COMMAND_LAYOUT_CHANGED)
            {
                LayoutChanged request;
                needsOrder = incoming.prefix.senderKind == PROCESS_KIND_ELECTRON_RENDERER &&
                    incoming.header.payload_type() == PAYLOAD_TYPE_PROTOBUF &&
                    incoming.header.message_type() == MESSAGE_TYPE_LAYOUT_CHANGED &&
                    request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) &&
                    !request.layout().empty() && request.layout().size() <= maxLayoutBytes;
            }
            else if (operation == COMMAND_HISTORY_STEP)
            {
                HistoryStep request;
                needsOrder = incoming.prefix.senderKind == PROCESS_KIND_ELECTRON_RENDERER &&
                    incoming.header.payload_type() == PAYLOAD_TYPE_PROTOBUF &&
                    incoming.header.message_type() == MESSAGE_TYPE_HISTORY_STEP &&
                    request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) &&
                    request.direction() == HISTORY_DIRECTION_UNDO;
            }
            if (needsOrder)
            {
                actionUid = identity::hex(identity::generate());
                std::int64_t sequence = 0;
                F_err result = errors::FAILED_HISTORY;
                try
                {
                    result = applicationHistory().reserveOrder(actionUid, sequence);
                }
                catch (const std::out_of_range&)
                {
                    logs::engineError("Cannot order project history: application state is unavailable.");
                }
                if (result != errors::NONE)
                {
                    actionUid.clear();
                    addNotification(PROCESS_KIND_ENGINE, NOTIFICATION_SEVERITY_ERROR,
                        "Could not order project history",
                        "The project operation will continue, but its order in application history is unavailable.",
                        "", 0, ipc);
                }
            }
            dispatchProjectMessage(incoming, ipc, actionUid);
        }))
        {
            logs::engineError("Cannot dispatch project message: application worker is stopping.");
            if (operation == COMMAND_CLOSE_PROJECT)
                ipc.sendBuilt(projectCloseResult(incoming, incoming.header.target_project(), errors::FAILED_CLOSE_PROJECT, false));
            else if (operation == COMMAND_LAYOUT_CHANGED)
                announceActiveProject(ipc);
        }
    }

    /**
     * @details Close failures receive a reply; failed layout dispatch triggers an active-project resync.
     */
    inline void FrayManager::dispatchProjectMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc,
        const std::string& actionUid)
    {
        const auto& prefix = incoming.prefix;
        const bool closing = prefix.operationId == COMMAND_CLOSE_PROJECT;
        if (closing && prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN &&
            prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER)
        {
            logs::engineError("Cannot handle project message: unsupported sender.");
            return;
        }
        const std::string target = incoming.header.target_project();
        ProjectCloseRequest closeRequest;
        if (prefix.destinationKind != PROCESS_KIND_ENGINE || target.find('\0') != std::string::npos ||
            (closing && (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                         incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CLOSE_REQUEST ||
                         !closeRequest.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))))
        {
            logs::engineError("Cannot handle project message: invalid request.");
            if (closing)
                ipc.sendBuilt(projectCloseResult(incoming, target, errors::INVALID_MESSAGE, false));
            return;
        }
        const F_err result = enqueueProjectTask(target, closing, closing,
            [this, incoming, &ipc, closing, actionUid](ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue)
            {
                CloseTaskGuard guard{*this, project, queue, closing};
                auto result = project.handleProjectMessage(incoming, actionUid);
                guard.finish(result.status);
                if (result.response)
                    ipc.sendBuilt(*result.response);
                if (closing && result.status == errors::NONE)
                    announceActiveProject(ipc);
            });
        if (result != errors::NONE && closing)
            ipc.sendBuilt(projectCloseResult(incoming, target, result, false));
        // The renderer may be using a stale path or project; telling it which project is active lets it resync.
        else if (result != errors::NONE && prefix.operationId == COMMAND_LAYOUT_CHANGED)
            announceActiveProject(ipc);
    }
}

#endif
