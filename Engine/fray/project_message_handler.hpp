#ifndef FRAY_PROJECT_MESSAGE_HANDLER_HPP
#define FRAY_PROJECT_MESSAGE_HANDLER_HPP

#include "message.hpp"
#include "project_manager.hpp"
#include "fray_manager.hpp"
#include "ipc_manager.hpp"

namespace fray
{
    // The layout's history domain, and a bound on one serialized layout.
    inline constexpr const char* layoutDomain = "layout:default";
    inline constexpr std::size_t maxLayoutBytes = 1024 * 1024;

    struct ProjectMessageResult
    {
        F_err status;
        std::optional<message::FrameOptions> response;
    };

    inline message::FrameOptions projectRenamedFrame(
        const std::string& id,
        const std::string& path,
        const std::string& name)
    {
        ProjectRenamed payload;
        payload.set_id(id);
        payload.set_path(path);
        payload.set_name(name);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_RENAMED};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_RENAMED;
        return options;
    }

    inline message::FrameOptions projectCloseResult(
        const message::InData& incoming,
        const std::string& name,
        F_err result,
        bool packaged,
        const std::string& path = "")
    {
        ProjectCloseResult payload;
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

    // Resolves one undo or redo and moves the head. The renderer's revision is the truth for the layout, so the
    // layout head follows it first. If the Engine never recorded that revision, it asks for it and finishes
    // later, when the revision arrives.
    inline ProjectMessageResult stepHistory(
        ProjectManager& project,
        const ProjectManager::PendingStep& step)
    {
        const auto frame = [](F_ulong command, MessageType type, const google::protobuf::MessageLite& payload)
        {
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, command};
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

        std::vector<history::Node> heads;
        if (history.heads(heads) != errors::NONE)
            return {errors::FAILED_HISTORY, std::nullopt};
        std::optional<history::Node> target;
        std::int64_t best = 0;
        for (const auto& head : heads)
        {
            if (!step.domain.empty() && head.domain != step.domain)
                continue;
            std::optional<history::Node> candidate;
            std::int64_t order = 0;
            if (step.redo)
            {
                if (history.child(head, candidate) != errors::NONE)
                    return {errors::FAILED_HISTORY, std::nullopt};
                if (candidate)
                    order = -candidate->sequence;
            }
            else if (head.parentId != 0)
            {
                if (history.parent(head, candidate) != errors::NONE)
                    return {errors::FAILED_HISTORY, std::nullopt};
                order = head.sequence;
            }
            if (candidate && (!target || order > best))
            {
                target = candidate;
                best = order;
            }
        }
        HistoryRestored restored;
        restored.set_id(project.id());
        restored.set_from_revision(step.fromRevision);
        if (target)
        {
            const F_err moved = history.moveHead(target->domain, target->id);
            if (moved != errors::NONE)
                return {moved, std::nullopt};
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
            // Closing clears the paths, so note both before it happens.
            const std::string workingPath = fileManager().workingDirectory().string();
            const std::string archivePath = fileManager().archivePath().string();
            bool packaged = false;
            const F_err result = close(request.package(), &packaged);
            return {result, projectCloseResult(incoming, projectName, result, packaged,
                packaged ? archivePath : workingPath)};
        }
        if (incoming.prefix.commandId == COMMAND_LAYOUT_CHANGED)
        {
            LayoutChanged request;
            if (incoming.prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_LAYOUT_CHANGED ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                request.layout().empty() || request.layout().size() > maxLayoutBytes)
            {
                log::engineError("Cannot record layout: invalid request.");
                return {errors::INVALID_MESSAGE, std::nullopt};
            }
            bool created = false;
            F_err result;
            try
            {
                result = history().record(layoutDomain, request.revision(), request.layout(), created);
            }
            catch (const std::out_of_range&)
            {
                log::engineError("Cannot record layout: project is not open.");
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
        if (incoming.prefix.commandId == COMMAND_HISTORY_STEP)
        {
            HistoryStep request;
            if (incoming.prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_HISTORY_STEP ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                (request.direction() != HISTORY_DIRECTION_UNDO && request.direction() != HISTORY_DIRECTION_REDO))
            {
                log::engineError("Cannot step history: invalid request.");
                return {errors::INVALID_MESSAGE, std::nullopt};
            }
            PendingStep step;
            step.redo = request.direction() == HISTORY_DIRECTION_REDO;
            step.domain = request.domain();
            step.fromRevision = request.from_revision();
            try
            {
                return stepHistory(*this, step);
            }
            catch (const std::out_of_range&)
            {
                log::engineError("Cannot step history: project is not open.");
                return {errors::FAILED_HISTORY, std::nullopt};
            }
        }
        log::engineError("Cannot handle project message: unsupported command %u.", incoming.prefix.commandId);
        return {errors::INVALID_MESSAGE, std::nullopt};
    }

    inline void FrayManager::watchRenames(
        ipc::IPCManager& ipc)
    {
        setRenameNotifier([&ipc](const std::string& id, const std::string& path, const std::string& name)
        {
            ipc.sendBuilt(projectRenamedFrame(id, path, name));
        });
    }

    // Tells the renderer which project is active now, which is the most recently opened one still open, along with
    // its saved layout. Nobody waits on the renderer: it is queued until the renderer is ready.
    inline void FrayManager::announceActiveProject(
        ipc::IPCManager& ipc)
    {
        std::shared_ptr<ProjectManager> project;
        std::shared_ptr<threads::TaskQueue> queue;
        std::string key;
        {
            std::lock_guard<std::mutex> lock(_mutex);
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
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_ACTIVE_PROJECT_CHANGED};
            options.payload = payload.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_ACTIVE_PROJECT_CHANGED;
            ipc.sendBuilt(options);
        };
        if (!project || !queue)
        {
            send(ActiveProjectChanged{});
            return;
        }
        // The saved layout is read on the project's own thread.
        queue->post([project, key, send]
        {
            ActiveProjectChanged payload;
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
                log::engineError("Cannot read the saved layout: project is not open.");
            }
            send(payload);
        });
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
                if (closing && result.status == errors::NONE)
                    announceActiveProject(ipc);
            });
        if (result != errors::NONE && closing)
            ipc.sendBuilt(projectCloseResult(incoming, target, result, false));
        // The renderer may be using a stale path or project; telling it which project is active lets it resync.
        else if (result != errors::NONE && prefix.commandId == COMMAND_LAYOUT_CHANGED)
            announceActiveProject(ipc);
    }
}

#endif
