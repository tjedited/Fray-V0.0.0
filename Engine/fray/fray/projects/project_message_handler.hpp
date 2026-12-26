#ifndef FRAY_PROJECT_MESSAGE_HANDLER_HPP
#define FRAY_PROJECT_MESSAGE_HANDLER_HPP

#include "../../ipc/message.hpp"
#include "project_manager.hpp"

namespace fray::projects
{
    inline message::FrameOptions projectPreferencesFrame(
        const std::string& id,
        const std::string& name,
        F_bool packageOnClose,
        const std::string& error = "")
    {
        ProjectPreferences payload;
        payload.set_id(id);
        payload.set_name(name);
        payload.set_package_on_close(packageOnClose);
        payload.set_error(error);
        message::FrameOptions options{
            PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_PREFERENCES, message::MAIN_WINDOW_ID};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_PREFERENCES;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        return options;
    }

    struct ProjectMessageResult
    {
        F_err status;
        std::optional<message::FrameOptions> response;
    };

    inline message::FrameOptions projectRenamedFrame(
        const std::string& id, const std::string& path, const std::string& name)
    {
        ProjectRenamed payload;
        payload.set_id(id);
        payload.set_path(path);
        payload.set_name(name);
        message::FrameOptions options{
            PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_RENAMED, message::MAIN_WINDOW_ID};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_RENAMED;
        return options;
    }

    inline message::FrameOptions projectCloseResult(
        const message::InData& incoming,
        const std::string& name,
        F_err result,
        F_bool packaged,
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
            payload.set_error(errors::message(errors::PROJECT_CLOSE_NOT_FOUND));
        else if (result == errors::PROJECT_AMBIGUOUS)
            payload.set_error(errors::message(errors::PROJECT_CLOSE_AMBIGUOUS));
        else if (result != errors::NONE)
            payload.set_error(errors::message(errors::PROJECT_CLOSE_FAILED_REPLY));
        message::FrameOptions options{
            incoming.prefix.senderKind, COMMAND_PROJECT_CLOSE_RESULT, incoming.prefix.senderId};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_CLOSE_RESULT;
        return options;
    }

    inline ProjectMessageResult stepHistory(
        ProjectManager& project, const ProjectManager::PendingStep& step)
    {
        const auto frame =
            [&step](F_ulong command, MessageType type, const google::protobuf::MessageLite& payload)
        {
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, command, step.rendererId};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = type;
            return options;
        };
        auto history = project.history();
        std::optional<history::Node> current;
        const F_err findStatus = history.find(layoutDomain, step.fromRevision, current);
        if (findStatus != errors::NONE)
        {
            WRN(findStatus);
            return {errors::FAILED_HISTORY, std::nullopt};
        }
        if (!current)
        {
            std::optional<history::Node> latest;
            const F_err latestStatus = history.latest(layoutDomain, latest);
            if (latestStatus != errors::NONE)
            {
                WRN(latestStatus);
                return {errors::FAILED_HISTORY, std::nullopt};
            }
            project.pendingStep = step;
            HistoryRequested request;
            request.set_id(project.id());
            request.set_domain(layoutDomain);
            request.set_after_revision(latest ? latest->revision : 0);
            request.set_through_revision(step.fromRevision);
            return {errors::NONE,
                    frame(COMMAND_HISTORY_REQUESTED, MESSAGE_TYPE_HISTORY_REQUESTED, request)};
        }
        project.pendingStep.reset();
        const F_err moveStatus = history.moveHead(layoutDomain, current->id);
        if (moveStatus != errors::NONE)
        {
            WRN(moveStatus);
            return {errors::FAILED_HISTORY, std::nullopt};
        }

        std::optional<history::Node> target;
        const F_err stepStatus =
            history.step(step.domain, step.redo, target, step.redo ? "" : step.undoUid);
        if (stepStatus != errors::NONE)
        {
            WRN(stepStatus);
            return {errors::FAILED_HISTORY, std::nullopt};
        }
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
        return {errors::NONE,
                frame(COMMAND_HISTORY_RESTORED, MESSAGE_TYPE_HISTORY_RESTORED, restored)};
    }

    inline ProjectMessageResult ProjectManager::handleProjectMessage(
        const message::InData& incoming, const std::string& actionUid)
    {
        if (incoming.prefix.category != MESSAGE_CATEGORY_COMMAND)
        {
            logs::engineError("%s", errors::description(errors::INVALID_PROJECT_COMMAND));
            return {errors::INVALID_MESSAGE, std::nullopt};
        }
        if (incoming.prefix.operationId == COMMAND_CLOSE_PROJECT)
        {
            ProjectCloseRequest request;
            if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CLOSE_REQUEST ||
                !request.ParseFromArray(incoming.payload(),
                                        static_cast<F_long>(incoming.payloadSize())))
            {
                logs::engineError("%s", errors::description(errors::INVALID_PROJECT_CLOSE_REQUEST));
                return {errors::INVALID_MESSAGE,
                        projectCloseResult(incoming, name(), errors::INVALID_MESSAGE, false)};
            }
            const std::string projectName = name();
            const std::string projectId = id();
            // Closing clears the paths, so note both before it happens.
            const std::string workingPath = fileManager().workingDirectory().string();
            const std::string archivePath = fileManager().archivePath().string();
            F_bool packaged = false;
            const F_err result = closeNow(request.package(), &packaged);
            WRN(result);
            return {result,
                    projectCloseResult(incoming,
                                       projectName,
                                       result,
                                       packaged,
                                       packaged ? archivePath : workingPath,
                                       projectId)};
        }
        if (incoming.prefix.operationId == COMMAND_LAYOUT_CHANGED)
        {
            LayoutChanged request;
            if (incoming.prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_LAYOUT_CHANGED ||
                !request.ParseFromArray(incoming.payload(),
                                        static_cast<F_long>(incoming.payloadSize())) ||
                request.layout().empty() || request.layout().size() > maxLayoutBytes)
            {
                logs::engineError("%s", errors::description(errors::INVALID_LAYOUT_REQUEST));
                return {errors::INVALID_MESSAGE, std::nullopt};
            }
            F_bool created = false;
            F_err result;
            try
            {
                result = history().record(
                    layoutDomain, request.revision(), request.layout(), created, actionUid);
                WRN(result);
            }
            catch (const std::out_of_range&)
            {
                logs::engineError("%s", errors::description(errors::PROJECT_LAYOUT_CLOSED));
                result = errors::FAILED_HISTORY;
            }
            if (result == errors::NONE && pendingStep &&
                pendingStep->fromRevision == request.revision())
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
                !request.ParseFromArray(incoming.payload(),
                                        static_cast<F_long>(incoming.payloadSize())) ||
                (request.direction() != HISTORY_DIRECTION_UNDO &&
                 request.direction() != HISTORY_DIRECTION_REDO))
            {
                logs::engineError("%s", errors::description(errors::INVALID_PROJECT_HISTORY_STEP));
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
                logs::engineError("%s", errors::description(errors::PROJECT_HISTORY_CLOSED));
                return {errors::FAILED_HISTORY, std::nullopt};
            }
        }
        logs::engineError("%s %u.",
                          errors::description(errors::UNSUPPORTED_PROJECT_COMMAND),
                          incoming.prefix.operationId);
        return {errors::INVALID_MESSAGE, std::nullopt};
    }

} // namespace fray::projects

#endif
