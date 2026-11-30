#ifndef FRAY_MESSAGE_HANDLER_HPP
#define FRAY_MESSAGE_HANDLER_HPP

#include "fray_manager.hpp"
#include "ipc_manager.hpp"
#include "project_message_handler.hpp"

#include <algorithm>
#include <cctype>

namespace fray
{
    /**
     * @brief Sends the result of a project-open or create request.
     * @param ipc IPC manager used for the result.
     * @param origin Request sender and message identity.
     * @param path Requested project path.
     * @param result Project-open result.
     */
    inline void sendProjectOpenResult(
        ipc::IPCManager& ipc,
        const FrayManager::OpeningOrigin& origin,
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
            payload.set_error("This project is already open.");
        else if (result == errors::PROJECT_NOT_FOUND)
            payload.set_error("The selected project no longer exists.");
        else if (result == errors::INVALID_PROJECT_DATABASE)
        {
            payload.set_status(PROJECT_INVALID_DATABASE);
            payload.set_error("The selected project has no valid Fray database.");
        }
        else if (result == errors::DATABASE_CONFLICT)
            payload.set_error("The project has multiple possible databases.");
        else if (result == errors::PROJECT_DATABASE_OCCUPIED)
            payload.set_error("A file already occupies the project database path; it was not overwritten.");
        else if (result == errors::INVALID_MESSAGE)
            payload.set_error("The project path or request is invalid.");
        else
            payload.set_error("Could not open the project. See the Engine log for details.");
        message::FrameOptions options{origin.sender, COMMAND_PROJECT_CREATE_RESULT, origin.senderId};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROJECT_CREATE_RESULT;
        ipc.sendBuilt(options);
    }

    /**
     * @brief Validates and sends a prompt to the renderer, tracking its eventual response.
     * Takes _promptMutex while registering and sending; does not wait for a response.
     * @param ipc IPC manager used for the send.
     * @param request Prompt with a nonblank title and nonblank labeled buttons.
     * @param requestId Receives the generated message ID only on success.
     * @return True if sent, false for invalid input, shutdown, frame construction failure, or send failure.
     */
    inline bool FrayManager::requestPrompt(
        ipc::IPCManager& ipc,
        const PromptRequest& request,
        uint64_t& requestId)
    {
        const auto blank = [](const std::string& value)
        {
            return std::all_of(value.begin(), value.end(), [](unsigned char ch) { return std::isspace(ch); });
        };
        if (blank(request.title()) || request.buttons().empty() ||
            std::any_of(request.buttons().begin(), request.buttons().end(),
                        [&](const PromptButton& button) { return blank(button.label()); }))
        {
            log::engineError("Cannot request prompt: title and labeled buttons are required.");
            return false;
        }
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROMPT_REQUEST};
        options.payload = request.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_PROMPT_REQUEST;
        ipc::Frame frame;
        const F_err built = message::FrameBuilder{}.build(options, frame);
        message::InData parsed;
        if (built != errors::NONE || message::parseFrame(frame, parsed) != errors::NONE)
        {
            log::engineError("Cannot build prompt request.");
            return false;
        }
        std::lock_guard<std::mutex> lock(_promptMutex);
        if (_promptClosing)
        {
            log::engineError("Cannot request prompt: application is shutting down.");
            return false;
        }
        const uint64_t id = parsed.header.message_id();
        _pendingPrompts.emplace(id, PendingPrompt{request, {}, false});
        if (!ipc.send(frame))
        {
            _pendingPrompts.erase(id);
            return false;
        }
        requestId = id;
        return true;
    }

    /**
     * @brief Routes an Engine application message, dispatching project work asynchronously.
     * Runs on the Engine message thread; quit starts local shutdown, prompts update under _promptMutex, and create work is posted to the application queue.
     * @param incoming Parsed message to route.
     * @param ipc IPC manager for sends; must outlive queued work.
     */
    inline void FrayManager::handleApplicationMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (prefix.category != MESSAGE_CATEGORY_COMMAND)
        {
            log::engineWarn("Cannot handle application operation: expected a command.");
            return;
        }
        if (prefix.operationId == COMMAND_QUIT)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE ||
                incoming.header.message_type() != MESSAGE_TYPE_NONE ||
                incoming.header.has_target_project() || incoming.payloadSize() != 0)
            {
                log::engineError("Cannot request shutdown: invalid quit command.");
                return;
            }
            log::engineInfo("Quit requested by the UI.");
            requestShutdown();
            ipc.pollShutdown();
            return;
        }
        if (prefix.operationId == COMMAND_LOG_ENTRY)
        {
            handleLogMessage(incoming, ipc);
            return;
        }
        if (prefix.operationId == COMMAND_PROJECT_CLOSING_REQUEST)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.payloadSize() != 0)
            {
                log::engineError("Cannot request project closing statuses: invalid request.");
                return;
            }
            setClosingNotifier([this, &ipc](const ProjectClosingStatuses& statuses)
            {
                if (!_consoleQueue->post([&ipc, statuses]
                {
                    message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_CLOSING_STATUSES};
                    options.payload = statuses.SerializeAsString();
                    options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                    options.messageType = MESSAGE_TYPE_PROJECT_CLOSING_STATUSES;
                    options.ttlMs = 5000;
                    ipc.sendBuilt(options);
                }))
                    std::fprintf(stderr, "Cannot queue project closing statuses: Console worker is shutting down.\n");
            });
            return;
        }
        if (prefix.operationId == COMMAND_LOG_PAGE_REQUEST)
        {
            auto remaining = std::make_shared<std::atomic<std::size_t>>(1);
            const auto completed = [this, incoming, &ipc, remaining]
            {
                if (remaining->fetch_sub(1) == 1 &&
                    !_logQueue->post([this, incoming, &ipc] { handleLogMessage(incoming, ipc); }))
                    std::fprintf(stderr, "Cannot queue log page request: application log worker is shutting down.\n");
            };
            {
                std::lock_guard<std::mutex> lock(_projectLogsMutex);
                std::unordered_set<ProjectLogWorker*> seen;
                for (const auto& route : _projectLogRoutes)
                {
                    if (!seen.insert(route.second.get()).second)
                        continue;
                    ++*remaining;
                    if (!route.second->queue->post(completed))
                    {
                        std::fprintf(stderr, "Cannot queue project log history barrier: worker is shutting down.\n");
                        completed();
                    }
                }
            }
            completed();
            return;
        }
        if (prefix.operationId == COMMAND_PROMPT_RESPONSE)
        {
            PromptResponse response;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROMPT_RESPONSE ||
                !response.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
            {
                log::engineError("Cannot handle prompt response: invalid sender or payload.");
                return;
            }
            std::lock_guard<std::mutex> lock(_promptMutex);
            const auto found = _pendingPrompts.find(response.request_id());
            if (found == _pendingPrompts.end() || found->second.completed)
            {
                log::engineError("Cannot handle prompt response: unknown request.");
                return;
            }
            const auto& request = found->second.request;
            const bool validChoice = std::any_of(request.buttons().begin(), request.buttons().end(),
                [&](const PromptButton& button) { return button.value() == response.value(); });
            if (response.error().empty() &&
                ((response.dismissed() && request.has_dismissible() && !request.dismissible()) ||
                 (!response.dismissed() && !validChoice)))
            {
                log::engineError("Cannot handle prompt response: invalid choice.");
                return;
            }
            found->second.response = std::move(response);
            found->second.completed = true;
            return;
        }
        if (prefix.operationId == COMMAND_CLOSE_PROJECT ||
            (incoming.header.has_target_project() && prefix.operationId != COMMAND_CREATE_PROJECT))
        {
            handleProjectMessage(incoming, ipc);
            return;
        }
        if (prefix.operationId == COMMAND_CREATE_PROJECT)
        {
            if (prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN &&
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER)
            {
                log::engineError("Cannot create project: unsupported sender.");
                return;
            }
            const OpeningOrigin requestOrigin{prefix.senderKind, prefix.senderId, incoming.header.message_id(), true};
            ProjectCreateRequest request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CREATE_REQUEST ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !ProjectCreateChoice_IsValid(request.choice()))
            {
                log::engineError("Cannot create project: invalid request.");
                sendProjectOpenResult(ipc, requestOrigin, "", errors::INVALID_MESSAGE);
                return;
            }
            const std::string path = request.path();
            const std::filesystem::path target(path);
            if (path.find('\0') != std::string::npos || !target.is_absolute() ||
                !ProjectManager::validProjectName(target.filename().string()))
            {
                log::engineError("Cannot create project: invalid absolute path.");
                sendProjectOpenResult(ipc, requestOrigin, path, errors::INVALID_MESSAGE);
                return;
            }
            const bool creating = request.choice() == PROJECT_CREATE_NEW || request.choice() == PROJECT_CREATE_IN_FOLDER ||
                                  request.choice() == PROJECT_CREATE_IN_FOLDER_RESOLVE;
            const auto choice = request.choice() == PROJECT_OPEN_ARCHIVE || request.choice() == PROJECT_SELECT_ARCHIVE
                                    ? files::ConflictChoice::Archive :
                                request.choice() == PROJECT_OPEN_FOLDER || request.choice() == PROJECT_SELECT_FOLDER ||
                                request.choice() == PROJECT_CREATE_IN_FOLDER_RESOLVE
                                    ? files::ConflictChoice::Folder :
                                files::ConflictChoice::Ask;
            const auto mode = request.choice() == PROJECT_CREATE_IN_FOLDER_RESOLVE ? files::OpenMode::CreateInFolderResolve :
                              request.choice() == PROJECT_CREATE_IN_FOLDER ? files::OpenMode::CreateInFolder :
                              request.choice() == PROJECT_CREATE_NEW ? files::OpenMode::CreateNew :
                              request.choice() == PROJECT_SELECT_ARCHIVE || request.choice() == PROJECT_SELECT_FOLDER
                                  ? files::OpenMode::OpenSelected : files::OpenMode::OpenExisting;
            const OpeningOrigin origin{prefix.senderKind, prefix.senderId, incoming.header.message_id(), creating};
            setOpeningNotifier([this, &ipc](const OpeningStatus& status)
            {
                if (!status.origin || !status.result)
                    return;
                sendProjectOpenResult(ipc, *status.origin, status.path, *status.result);
                if (*status.result == errors::NONE)
                    announceActiveProject(ipc);
            });
            if (!postApplication([this, &ipc, path, choice, mode, origin]
            {
                const F_err result = openProject(path, choice, true, mode, origin);
                if (result != errors::NONE)
                    sendProjectOpenResult(ipc, origin, path, result);
            }))
            {
                log::engineError("Cannot create project: application thread is shutting down.");
                sendProjectOpenResult(ipc, origin, path, errors::FAILED_OPEN_PROJECT);
            }
            return;
        }
    }

    /**
     * @brief Sends a prepared log entry to the renderer with a five-second lifetime.
     * @param entry Prepared entry to serialize.
     * @param ipc IPC manager used to send the frame.
     */
    inline void FrayManager::forwardLogEntry(
        const logs::Entry& entry,
        ipc::IPCManager& ipc)
    {
        LogEntry payload;
        toProto(entry, payload);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_ENTRY};
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_ENTRY;
        options.ttlMs = 5000;
        ipc.sendBuilt(options);
    }

    /**
     * @brief Stores and forwards external log entries or sends filtered log pages to the renderer.
     * Invalid payloads and unsupported senders are ignored.
     * @param incoming Parsed log entry or page request.
     * @param ipc IPC manager used for renderer sends.
     */
    inline void FrayManager::handleLogMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF)
            return;
        if (prefix.operationId == COMMAND_LOG_ENTRY)
        {
            LogEntry entry;
            if (prefix.senderKind == PROCESS_KIND_ENGINE ||
                !entry.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
                return;
            logs::Entry stored;
            stored.uid = identity::hex(prefix.uid);
            stored.process = static_cast<int>(prefix.senderKind);
            stored.level = entry.level();
            stored.thread = entry.thread();
            stored.project = entry.project();
            stored.text = entry.text();
            recordLogEntry(std::move(stored), &ipc);
            return;
        }
        LogPageRequest request;
        if (prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
            !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
            return;
        logs::Query query;
        query.beforeUs = request.before_us();
        query.limit = std::min<std::uint32_t>(request.limit() ? request.limit() : 200, 1000);
        for (const int process : request.processes())
            query.processes.push_back(process);
        for (const auto& level : request.levels())
            query.levels.push_back(level);
        query.filterProject = request.has_project();
        query.project = request.project();
        query.contains = request.contains();
        const logs::Page page = _logs.page(query);
        LogPage reply;
        reply.set_request_id(request.request_id());
        reply.set_exhausted(page.exhausted);
        for (const auto& found : page.entries)
            toProto(found, *reply.add_entries());
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_PAGE};
        options.payload = reply.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_PAGE;
        ipc.sendBuilt(options);
    }
}

#endif
