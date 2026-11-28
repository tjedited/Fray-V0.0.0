#ifndef FRAY_PROJECT_MESSAGE_HANDLER_HPP
#define FRAY_PROJECT_MESSAGE_HANDLER_HPP

#include "message.hpp"
#include "project_manager.hpp"
#include "fray_manager.hpp"
#include "ipc_manager.hpp"

namespace fray
{
    struct ProjectMessageResult
    {
        F_err status;
        std::optional<message::FrameOptions> response;
    };

    inline message::FrameOptions projectCloseResult(
        const message::InData& incoming,
        const std::string& name,
        F_err result,
        bool packaged)
    {
        ProjectCloseResult payload;
        payload.set_request_id(incoming.header.message_id());
        payload.set_name(name);
        payload.set_success(result == errors::NONE);
        payload.set_packaged(packaged);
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

    // Called on the selected project's queue.
    inline ProjectMessageResult ProjectManager::handleProjectMessage(
        const message::InData& incoming)
    {
        if (incoming.prefix.commandId == COMMAND_CLOSE_PROJECT)
        {
            ProjectCloseRequest request;
            if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CLOSE_REQUEST ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
            {
                log::engineError("Cannot close project: invalid request.");
                return {errors::INVALID_MESSAGE, projectCloseResult(incoming, name(), errors::INVALID_MESSAGE, false)};
            }
            const std::string projectName = name();
            bool packaged = false;
            const F_err result = close(request.package(), &packaged);
            return {result, projectCloseResult(incoming, projectName, result, packaged)};
        }
        log::engineError("Cannot handle project message: unsupported command %u.", incoming.prefix.commandId);
        return {errors::INVALID_MESSAGE, std::nullopt};
    }

    inline void FrayManager::handleProjectMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        const bool closing = prefix.commandId == COMMAND_CLOSE_PROJECT;
        if (closing && prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN &&
            prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER)
        {
            log::engineError("Cannot handle project message: unsupported sender.");
            return;
        }
        const std::string target = incoming.header.target_project();
        ProjectCloseRequest closeRequest;
        if (prefix.destinationKind != PROCESS_KIND_ENGINE || target.find('\0') != std::string::npos ||
            (closing && (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                         incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CLOSE_REQUEST ||
                         !closeRequest.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))))
        {
            log::engineError("Cannot handle project message: invalid request.");
            if (closing)
                ipc.sendBuilt(projectCloseResult(incoming, target, errors::INVALID_MESSAGE, false));
            return;
        }
        const F_err result = enqueueProjectTask(target, closing, closing,
            [this, incoming, &ipc, closing](ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue)
            {
                CloseTaskGuard guard{*this, project, queue, closing};
                auto result = project.handleProjectMessage(incoming);
                guard.finish(result.status);
                if (result.response)
                    ipc.sendBuilt(*result.response);
            });
        if (result != errors::NONE && closing)
            ipc.sendBuilt(projectCloseResult(incoming, target, result, false));
    }
}

#endif
