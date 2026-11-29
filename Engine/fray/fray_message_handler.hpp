#ifndef FRAY_MESSAGE_HANDLER_HPP
#define FRAY_MESSAGE_HANDLER_HPP

#include "fray_manager.hpp"
#include "ipc_manager.hpp"
#include "project_message_handler.hpp"

#include <algorithm>
#include <cctype>

namespace fray
{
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

    inline void FrayManager::handleApplicationMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (prefix.commandId == COMMAND_QUIT &&
            prefix.destinationKind == PROCESS_KIND_ENGINE &&
            prefix.senderKind == PROCESS_KIND_ELECTRON_MAIN)
        {
            log::engineInfo("Quit requested by the UI.");
            ipc.stop();
            return;
        }
        if (prefix.commandId == COMMAND_LOG_ENTRY || prefix.commandId == COMMAND_LOG_PAGE_REQUEST)
        {
            handleLogMessage(incoming, ipc);
            return;
        }
        if (prefix.commandId == COMMAND_PROMPT_RESPONSE)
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
        if (prefix.commandId == COMMAND_CLOSE_PROJECT ||
            (incoming.header.has_target_project() && prefix.commandId != COMMAND_CREATE_PROJECT))
        {
            handleProjectMessage(incoming, ipc);
            return;
        }
        if (prefix.commandId == COMMAND_CREATE_PROJECT)
        {
            if (prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN &&
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER)
            {
                log::engineError("Cannot create project: unsupported sender.");
                return;
            }
            const auto sendResult = [&ipc, sender = prefix.senderKind, senderId = prefix.senderId,
                                     requestId = incoming.header.message_id()](const std::string& path, F_err result,
                                                                              bool creating)
            {
                ProjectCreateResult payload;
                payload.set_request_id(requestId);
                payload.set_path(path);
                if (result == errors::NONE)
                {
                    // The working folder shares the archive's name and location.
                    std::filesystem::path working(path);
                    if (working.extension() == ".fry")
                        working.replace_extension();
                    payload.set_working_path(working.string());
                    payload.set_status(creating ? PROJECT_CREATE_SUCCEEDED : PROJECT_OPEN_SUCCEEDED);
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
                message::FrameOptions options{sender, COMMAND_PROJECT_CREATE_RESULT, senderId};
                options.payload = payload.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_PROJECT_CREATE_RESULT;
                ipc.sendBuilt(options);
            };
            ProjectCreateRequest request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CREATE_REQUEST ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !ProjectCreateChoice_IsValid(request.choice()))
            {
                log::engineError("Cannot create project: invalid request.");
                sendResult("", errors::INVALID_MESSAGE, true);
                return;
            }
            const std::string path = request.path();
            const std::filesystem::path target(path);
            if (path.find('\0') != std::string::npos || !target.is_absolute() ||
                !ProjectManager::validProjectName(target.filename().string()))
            {
                log::engineError("Cannot create project: invalid absolute path.");
                sendResult(path, errors::INVALID_MESSAGE, true);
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
            if (!postApplication([this, &ipc, path, choice, mode, creating, sendResult]
            {
                (void)openProject(path, choice, [this, &ipc, path, creating, sendResult](F_err result)
                                  {
                                      sendResult(path, result, creating);
                                      if (result == errors::NONE)
                                          announceActiveProject(ipc);
                                  }, true, mode);
            }))
            {
                log::engineError("Cannot create project: application thread is shutting down.");
                sendResult(path, errors::FAILED_OPEN_PROJECT, creating);
            }
            return;
        }
    }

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

    // Lines from every process are written here and shown by the renderer; the renderer pages back through them.
    inline void FrayManager::handleLogMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF)
            return;
        if (prefix.commandId == COMMAND_LOG_ENTRY)
        {
            LogEntry entry;
            if (prefix.senderKind == PROCESS_KIND_ENGINE ||
                !entry.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
                return;
            logs::Entry stored;
            stored.process = static_cast<int>(prefix.senderKind);
            stored.level = entry.level();
            stored.thread = entry.thread();
            stored.project = entry.project();
            stored.text = entry.text();
            forwardLogEntry(_logs.write(std::move(stored)), ipc);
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
