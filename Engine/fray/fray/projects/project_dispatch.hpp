#ifndef FRAY_PROJECTS_PROJECT_DISPATCH_HPP
#define FRAY_PROJECTS_PROJECT_DISPATCH_HPP

#include "../fray_manager.hpp"
#include "../../ipc/ipc_manager.hpp"
#include "project_message_handler.hpp"

namespace fray
{
    /**
     * @details Layout, history, and close commands first pass through the application queue so their
     * ordering reservations and project dispatch follow the same order as application edits.
     */
    inline F_void FrayManager::handleProjectMessage(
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
            _history.nextDispatch();
            std::string actionUid;
            bool needsOrder = false;
            if (operation == COMMAND_LAYOUT_CHANGED)
            {
                LayoutChanged request;
                needsOrder = incoming.prefix.senderKind == PROCESS_KIND_ELECTRON_RENDERER &&
                    incoming.header.payload_type() == PAYLOAD_TYPE_PROTOBUF &&
                    incoming.header.message_type() == MESSAGE_TYPE_LAYOUT_CHANGED &&
                    request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) &&
                    !request.layout().empty() && request.layout().size() <= projects::maxLayoutBytes;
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
                WRN(ipc.sendBuilt(projects::projectCloseResult(incoming, incoming.header.target_project(), errors::FAILED_CLOSE_PROJECT, false)));
            else if (operation == COMMAND_LAYOUT_CHANGED)
                announceActiveProject(ipc);
        }
    }

    /**
     * @details Close failures receive a reply; failed layout dispatch triggers an active-project resync.
     */
    inline F_void FrayManager::dispatchProjectMessage(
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
                WRN(ipc.sendBuilt(projects::projectCloseResult(incoming, target, errors::INVALID_MESSAGE, false)));
            return;
        }
        const F_err result = _registry.enqueueProjectTask(target, closing, closing,
            [this, incoming, &ipc, closing, actionUid](projects::ProjectManager& project,
                const std::shared_ptr<threads::TaskQueue>& queue)
            {
                auto guard = _registry.guardClose(project, queue, closing);
                auto result = project.handleProjectMessage(incoming, actionUid);
                guard.finish(result.status);
                if (result.response)
                    WRN(ipc.sendBuilt(*result.response));
                if (closing && result.status == errors::NONE)
                    announceActiveProject(ipc);
            });
        if (result != errors::NONE && closing)
            WRN(ipc.sendBuilt(projects::projectCloseResult(incoming, target, result, false)));
        // The renderer may be using a stale path or project; telling it which project is active lets it resync.
        else if (result != errors::NONE && prefix.operationId == COMMAND_LAYOUT_CHANGED)
            announceActiveProject(ipc);
    }
}

#endif
