#ifndef FRAY_MESSAGE_HANDLER_HPP
#define FRAY_MESSAGE_HANDLER_HPP

#include "fray_manager.hpp"
#include "ipc_manager.hpp"
#include "project_message_handler.hpp"

#include <algorithm>
#include <chrono>
#include <cctype>

namespace fray
{
    /**
     * @brief Builds a project preference snapshot or operation error.
     * @param id Stable project identity.
     * @param name Current project name, or empty for an error-only update.
     * @param packageOnClose Current packaging preference.
     * @param error Error text, or empty on success.
     * @return Serialized frame for the main renderer.
     */
    inline message::FrameOptions projectPreferencesFrame(
        const std::string& id,
        const std::string& name,
        bool packageOnClose,
        const std::string& error);

    /**
     * @brief Sends the current application preferences and an optional operation error.
     * @param application Engine-owned application manager.
     * @param ipc IPC manager used for delivery.
     * @param renderer Destination renderer instance.
     * @param error Operation error to display, or empty on success.
     */
    inline void sendApplicationPreferences(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const std::string& error = "")
    {
        ApplicationPreferences preferences;
        if (application.readApplicationPreferences(preferences) != errors::NONE)
            preferences.set_error("Could not read application preferences. See the Engine log.");
        else if (!error.empty())
            preferences.set_error(error);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_APPLICATION_PREFERENCES, renderer};
        options.payload = preferences.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_APPLICATION_PREFERENCES;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        ipc.sendBuilt(options);
    }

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

    /** Definition of FrayManager::watchProjectOpenings. */
    inline void FrayManager::watchProjectOpenings(
        ipc::IPCManager& ipc)
    {
        watchRenames(ipc);
        setOpeningNotifier([this, &ipc](const OpeningStatus& status)
        {
            if (!status.result)
                return;
            if (status.origin)
                sendProjectOpenResult(ipc, *status.origin, status.path, *status.result);
            else if (status.restoring && *status.result != errors::NONE)
                sendProjectOpenResult(ipc, OpeningOrigin{PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID, 0, false},
                                      status.path, *status.result);
            if ((*status.result == errors::NONE || status.remainsOpen) && (status.origin || status.restoring))
                announceActiveProject(ipc);
        });
    }

    /** Definition of FrayManager::restoreProjects. */
    inline F_err FrayManager::restoreProjects(
        ipc::IPCManager& ipc)
    {
        bool enabled = false;
        F_err result = get("application.preferences.reopenProjectsOnLaunch", enabled);
        if (result != errors::NONE || !enabled)
            return result;
        state::StateManager::Binary bytes;
        result = get("application.session.lastOpenProjects", bytes);
        if (result == errors::STATE_NOT_FOUND)
            return errors::NONE;
        ProjectSession session;
        if (result != errors::NONE || bytes.size() > 1024 * 1024 ||
            !session.ParseFromArray(bytes.data(), static_cast<int>(bytes.size())))
        {
            log::engineError("Cannot restore projects: saved session is invalid.");
            return errors::FAILED_LOAD_STATE;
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
                log::engineError("Cannot restore projects: saved project identity or path is invalid.");
                return errors::FAILED_LOAD_STATE;
            }
            ids.insert(project.id());
        }
        if ((session.projects().empty() && !session.active_id().empty()) ||
            (!session.projects().empty() && !ids.count(session.active_id())))
        {
            log::engineError("Cannot restore projects: saved active project is invalid.");
            return errors::FAILED_LOAD_STATE;
        }
        watchProjectOpenings(ipc);
        if (!postApplication([this, &ipc, session]
        {
            int activeIndex = -1;
            for (int i = 0; i < session.projects_size(); ++i)
                if (session.projects(i).id() == session.active_id())
                    activeIndex = i;
            std::size_t rank = 0;
            for (int i = 0; i < session.projects_size(); ++i)
            {
                const auto& project = session.projects(i);
                const std::size_t order = i == activeIndex
                    ? static_cast<std::size_t>(session.projects_size() - 1) : rank++;
                const F_err opened = openProject(project.path(), files::ConflictChoice::Ask, true,
                                                 files::OpenMode::OpenExisting, std::nullopt, order, project.id());
                if (opened != errors::NONE)
                    sendProjectOpenResult(ipc, OpeningOrigin{PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID, 0, false},
                                          project.path(), opened);
            }
        }))
        {
            log::engineError("Cannot queue project restoration: application worker is stopping.");
            return errors::FAILED_OPEN_PROJECT;
        }
        return errors::NONE;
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
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROMPT_REQUEST, message::MAIN_WINDOW_ID};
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
        if (prefix.operationId == COMMAND_LOADING_READY_TO_SHOW)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::LOADING_WINDOW_ID ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.header.message_type() != MESSAGE_TYPE_NONE ||
                incoming.header.has_target_project() || incoming.payloadSize() != 0)
            {
                log::engineError("Cannot show loading window: invalid readiness intent.");
                return;
            }
            ipc.loadingReadyToShow();
            return;
        }
        if (prefix.operationId == COMMAND_MAIN_FRAME_READY)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.header.message_type() != MESSAGE_TYPE_NONE ||
                incoming.header.has_target_project() || incoming.payloadSize() != 0)
            {
                log::engineError("Cannot record main frame readiness: invalid announcement.");
                return;
            }
            ipc.mainFrameIsReady();
            return;
        }
        if (prefix.operationId == COMMAND_STARTUP_FAILED)
        {
            StartupFailure failure;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_STARTUP_FAILURE || incoming.header.has_target_project() ||
                !failure.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) || failure.error().empty())
            {
                log::engineError("Cannot record startup failure: invalid announcement.");
                return;
            }
            ipc.startupFailed(failure.error());
            return;
        }
        if (prefix.operationId == COMMAND_NOTIFY)
        {
            handleNotification(incoming, ipc);
            return;
        }
        if (prefix.operationId == COMMAND_APPLICATION_STYLE_REQUEST)
        {
            ApplicationStyle request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_APPLICATION_STYLE ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !request.error().empty() || request.css().size() > style::maximumStyleSize ||
                request.css().find('\0') != std::string::npos)
            {
                log::engineError("Cannot handle application stylesheet: invalid request.");
                return;
            }
            const auto renderer = prefix.senderId;
            /** @brief Delivers an independent stylesheet result.
             * @param style Engine result to publish.
             */
            const auto deliver = [&ipc, renderer](const ApplicationStyle& style)
            {
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_APPLICATION_STYLE, renderer};
                options.payload = style.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_APPLICATION_STYLE;
                options.flags = MESSAGE_FLAG_NO_CONSOLE;
                ipc.sendBuilt(options);
            };
            /** @brief Performs the filesystem operation on the application queue. */
            if (!postApplication([this, request, deliver]
            {
                ApplicationStyle result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                std::string css = request.css();
                const F_err status = request.save() ? saveButtonStyle(css) : loadButtonStyle(css, css);
                if (status == errors::NONE) result.set_css(css);
                else result.set_error(request.save() ? "Could not save button stylesheet. See the Engine log."
                                                     : "Could not load button stylesheet. See the Engine log.");
                deliver(result);
            }))
            {
                log::engineError("Cannot handle application stylesheet: application worker is stopping.");
                ApplicationStyle result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                result.set_error("Application stylesheet is unavailable during shutdown.");
                deliver(result);
            }
            return;
        }
        if (prefix.operationId == COMMAND_APPLICATION_PREFERENCES_REQUEST ||
            prefix.operationId == COMMAND_APPLICATION_PREFERENCE_CHANGE)
        {
            const bool changing = prefix.operationId == COMMAND_APPLICATION_PREFERENCE_CHANGE;
            ApplicationPreferenceChange change;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() ||
                (changing && (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                              incoming.header.message_type() != MESSAGE_TYPE_APPLICATION_PREFERENCE_CHANGE ||
                              !change.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                              change.change_case() == ApplicationPreferenceChange::CHANGE_NOT_SET)) ||
                (!changing && (incoming.header.payload_type() != PAYLOAD_TYPE_NONE ||
                               incoming.header.message_type() != MESSAGE_TYPE_NONE || incoming.payloadSize() != 0)))
            {
                log::engineError("Cannot handle application preferences: invalid request.");
                return;
            }
            const auto renderer = prefix.senderId;
            if (!postApplication([this, &ipc, renderer, changing, change]
            {
                F_err result = errors::NONE;
                if (changing)
                {
                    switch (change.change_case())
                    {
                        case ApplicationPreferenceChange::kDefaultSaveLocation:
                        {
                            const auto& folder = change.default_save_location();
                            const std::filesystem::path path(folder);
                            std::error_code error;
                            if ((!folder.empty() && (!path.is_absolute() || folder.find('\0') != std::string::npos ||
                                                     !std::filesystem::is_directory(path, error))) || error)
                            {
                                log::engineError("Cannot set default project location: folder is unavailable.");
                                result = errors::INVALID_MESSAGE;
                            }
                            else
                                result = set("application.preferences.defaultSaveLocation", folder);
                            break;
                        }
                        case ApplicationPreferenceChange::kReopenProjectsOnLaunch:
                            result = set("application.preferences.reopenProjectsOnLaunch", change.reopen_projects_on_launch());
                            break;
                        case ApplicationPreferenceChange::kPackageOnClose:
                            result = set("application.preferences.packageOnClose", change.package_on_close());
                            break;
                        case ApplicationPreferenceChange::kDatabasePath:
                            result = switchApplicationState(change.database_path());
                            break;
                        case ApplicationPreferenceChange::kReset:
                            result = change.reset() ? resetApplicationPreferences() : errors::INVALID_MESSAGE;
                            break;
                        default:
                            result = errors::INVALID_MESSAGE;
                            break;
                    }
                }
                if (result != errors::NONE)
                    log::engineError("Cannot update application preferences: %s", errors::description(result));
                sendApplicationPreferences(*this, ipc, renderer, result == errors::NONE ? "" :
                    "Could not update application preferences. See the Engine log.");
            }))
            {
                log::engineError("Cannot handle application preferences: application worker is stopping.");
                sendApplicationPreferences(*this, ipc, renderer, "Application preferences are unavailable during shutdown.");
            }
            return;
        }
        if (prefix.operationId == COMMAND_PROJECT_CLOSING_REQUEST)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.payloadSize() != 0)
            {
                log::engineError("Cannot request project closing statuses: invalid request.");
                return;
            }
            setClosingNotifier([this, &ipc](const ProjectClosingStatuses& statuses)
            {
                if (!_consoleQueue->post([&ipc, statuses]
                {
                    message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_CLOSING_STATUSES, message::MAIN_WINDOW_ID};
                    options.payload = statuses.SerializeAsString();
                    options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                    options.messageType = MESSAGE_TYPE_PROJECT_CLOSING_STATUSES;
                    options.ttlMs = 5000;
                    options.flags = message::SILENT_FLAGS; // state sync for the Console panel, not an entry of its own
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
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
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
        if (prefix.operationId == COMMAND_PROJECT_PREFERENCES_REQUEST ||
            prefix.operationId == COMMAND_PROJECT_PREFERENCE_CHANGE)
        {
            const bool changing = prefix.operationId == COMMAND_PROJECT_PREFERENCE_CHANGE;
            ProjectPreferencesRequest request;
            ProjectPreferenceChange change;
            const bool parsed = incoming.header.payload_type() == PAYLOAD_TYPE_PROTOBUF &&
                (changing
                    ? incoming.header.message_type() == MESSAGE_TYPE_PROJECT_PREFERENCE_CHANGE &&
                        change.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) &&
                        change.change_case() != ProjectPreferenceChange::CHANGE_NOT_SET
                    : incoming.header.message_type() == MESSAGE_TYPE_PROJECT_PREFERENCES_REQUEST &&
                        request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())));
            const std::string id = changing ? change.id() : request.id();
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || !parsed || id.empty() || id.find('\0') != std::string::npos)
            {
                log::engineError("Cannot handle project preferences: invalid request.");
                return;
            }
            watchRenames(ipc);
            F_err result = errors::PROJECT_NOT_FOUND;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = std::find_if(_projects.begin(), _projects.end(),
                    [this, &id](const auto& entry) {
                        return entry.second.id == id && isActiveProjectLocked(entry.second.project.get());
                    });
                if (found != _projects.end())
                {
                    result = enqueueProjectTaskLocked("", false, false,
                        [this, &ipc, id, changing, change](ProjectManager& project,
                            const std::shared_ptr<threads::TaskQueue>&)
                        {
                            bool active;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                active = isActiveProjectLocked(&project);
                            }
                            if (!active)
                            {
                                ipc.sendBuilt(projectPreferencesFrame(id, "", false, "The active project changed."));
                                return;
                            }
                            F_err changed = errors::NONE;
                            bool renamePending = false;
                            if (changing && change.change_case() == ProjectPreferenceChange::kName)
                            {
                                renamePending = change.name() != project.name();
                                changed = project.rename(change.name());
                            }
                            else if (changing && change.change_case() == ProjectPreferenceChange::kPackageOnClose)
                                changed = project.set("project.preferences.packageOnClose", change.package_on_close());
                            if (changed != errors::NONE)
                            {
                                log::engineError("Cannot update project preferences: %s", errors::description(changed));
                                ipc.sendBuilt(projectPreferencesFrame(id, "", false,
                                    "Could not update project preferences. See the Engine log."));
                                return;
                            }
                            if (renamePending)
                                return;
                            bool package = false;
                            if (project.get("project.preferences.packageOnClose", package) != errors::NONE)
                            {
                                ipc.sendBuilt(projectPreferencesFrame(id, "", false,
                                    "Could not read project preferences. See the Engine log."));
                                return;
                            }
                            ipc.sendBuilt(projectPreferencesFrame(id, project.name(), package, ""));
                        }, found->second.project.get());
                }
            }
            if (result != errors::NONE)
            {
                log::engineError("Cannot update project preferences: project is not active or unavailable.");
                ipc.sendBuilt(projectPreferencesFrame(id, "", false, "The active project is unavailable."));
            }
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
            // Registered before the project opens so its opening log tag resolves on the first open too.
            watchProjectOpenings(ipc);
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

    /** Definition of FrayManager::describeCommand. */
    inline ConsoleEntry FrayManager::describeCommand(
        const message::InData& incoming)
    {
        const auto& prefix = incoming.prefix;
        ConsoleEntry entry;
        entry.set_uid(identity::hex(prefix.uid));
        entry.set_timestamp_us(static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        entry.set_kind(CONSOLE_ENTRY_KIND_COMMAND);
        entry.set_sender(prefix.senderKind);
        entry.set_destination(prefix.destinationKind);
        if (prefix.destinationKind == PROCESS_KIND_MULTICAST)
            *entry.mutable_recipients() = incoming.header.recipients();
        if (incoming.header.has_target_project())
            entry.set_project(logProjectIdentity(incoming.header.target_project()));
        const std::string& name = Command_Name(static_cast<int>(prefix.operationId));
        entry.set_title(name.empty() ? "COMMAND_" + std::to_string(prefix.operationId) : name);
        entry.set_detail(std::string("From ") + message::processName(prefix.senderKind) + " to " +
                         message::processName(prefix.destinationKind) + ".");
        entry.set_status(CONSOLE_COMMAND_STATUS_PENDING);
        return entry;
    }

    /** Definition of FrayManager::sendConsoleEntry. */
    inline void FrayManager::sendConsoleEntry(
        Command operation,
        const ConsoleEntry& entry,
        ipc::IPCManager& ipc)
    {
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, static_cast<F_ulong>(operation), message::MAIN_WINDOW_ID};
        options.payload = entry.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_CONSOLE_ENTRY;
        options.ttlMs = 5000;
        ipc.sendBuilt(options);
    }

    /** Definition of FrayManager::recordCommand. */
    inline void FrayManager::recordCommand(
        const message::InData& incoming,
        ipc::IPCManager& ipc,
        bool received)
    {
        ConsoleEntry entry = describeCommand(incoming);
        if (entry.uid().empty())
            return;
        const std::uint32_t flags = incoming.header.flags();
        if (message::wantsLog(flags))
        {
            logs::Entry stored;
            stored.uid = entry.uid();
            stored.process = static_cast<int>(incoming.prefix.senderKind);
            stored.level = "INF";
            stored.project = entry.project();
            stored.kind = LOG_ENTRY_KIND_COMMAND;
            stored.destination = static_cast<int>(incoming.prefix.destinationKind);
            stored.operation = incoming.prefix.operationId;
            stored.text = "Command " + entry.title() + " from " + message::processName(incoming.prefix.senderKind) + " to " +
                          message::processName(incoming.prefix.destinationKind) + ": message_id=" +
                          std::to_string(incoming.header.message_id()) + " payload_bytes=" +
                          std::to_string(incoming.payloadSize()) + ".";
            if (auto prepared = _logs.prepare(std::move(stored)))
            {
                // The entry shares its log row's arrival time, so it sorts exactly where the row was written.
                entry.set_timestamp_us(prepared->arrivedUs);
                persistLogEntry(*prepared);
            }
        }
        if (_consoleStopping.load())
            return;
        if (received)
            entry.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
        if (!_consoleQueue->post([this, entry = std::move(entry), flags, &ipc]
        {
            const auto added = _consoleEntries.add(entry);
            if (message::wantsConsole(flags))
                sendConsoleEntry(COMMAND_CONSOLE_ADD, added, ipc);
        }))
            std::fprintf(stderr, "Cannot queue Console entry: Console worker is shutting down.\n");
    }

    /** Definition of FrayManager::handleNotification. */
    inline void FrayManager::handleNotification(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        Notification notification;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
            incoming.header.message_type() != MESSAGE_TYPE_NOTIFICATION ||
            !notification.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
            notification.title().empty())
        {
            log::engineError("Invalid notification from %s.", message::processName(incoming.prefix.senderKind));
            return;
        }
        addNotification(
            static_cast<ProcessKind>(incoming.prefix.senderKind),
            notification.severity(),
            notification.title(),
            notification.description(),
            incoming.header.has_target_project() ? logProjectIdentity(incoming.header.target_project()) : std::string(),
            incoming.header.flags(),
            ipc,
            identity::hex(incoming.prefix.uid),
            static_cast<ProcessKind>(incoming.prefix.destinationKind));
    }

    /** Definition of FrayManager::addNotification. */
    inline void FrayManager::addNotification(
        ProcessKind sender,
        NotificationSeverity severity,
        const std::string& title,
        const std::string& description,
        const std::string& project,
        std::uint32_t flags,
        ipc::IPCManager& ipc,
        const std::string& uid,
        ProcessKind destination)
    {
        ConsoleEntry entry;
        entry.set_uid(uid.empty() ? identity::hex(identity::generate()) : uid);
        entry.set_timestamp_us(static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        entry.set_kind(CONSOLE_ENTRY_KIND_NOTIFICATION);
        entry.set_sender(sender);
        entry.set_destination(destination);
        entry.set_project(project);
        entry.set_title(title);
        entry.set_detail(description);
        entry.set_severity(severity);
        if (message::wantsLog(flags))
        {
            logs::Entry stored;
            stored.uid = entry.uid();
            stored.process = static_cast<int>(sender);
            stored.level = severity == NOTIFICATION_SEVERITY_ERROR ? "ERR"
                         : severity == NOTIFICATION_SEVERITY_WARNING ? "WRN" : "INF";
            stored.project = entry.project();
            stored.kind = LOG_ENTRY_KIND_NOTIFICATION;
            stored.operation = static_cast<std::uint64_t>(severity);
            stored.text = title + (description.empty() ? "" : "\n" + description);
            if (auto prepared = _logs.prepare(std::move(stored)))
            {
                entry.set_timestamp_us(prepared->arrivedUs);
                persistLogEntry(*prepared);
            }
        }
        if (!message::wantsConsole(flags) || _consoleStopping.load())
            return;
        if (!_consoleQueue->post([this, entry = std::move(entry), &ipc]
        {
            sendConsoleEntry(COMMAND_CONSOLE_ADD, _consoleEntries.add(entry), ipc);
        }))
            std::fprintf(stderr, "Cannot queue Console entry: Console worker is shutting down.\n");
    }

    /** Definition of FrayManager::handleReceipt. */
    inline void FrayManager::handleReceipt(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        Receipt receipt;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
            incoming.header.message_type() != MESSAGE_TYPE_RECEIPT ||
            !receipt.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
            receipt.uid().empty())
        {
            log::engineError("Invalid receipt from %s.", message::processName(incoming.prefix.senderKind));
            return;
        }
        const std::string project = incoming.header.has_target_project()
            ? logProjectIdentity(incoming.header.target_project()) : std::string();
        if (message::wantsLog(receipt.flags()))
        {
            logs::Entry stored;
            stored.uid = identity::hex(incoming.prefix.uid);
            stored.process = static_cast<int>(incoming.prefix.senderKind);
            stored.level = "INF";
            stored.project = project;
            stored.kind = LOG_ENTRY_KIND_RECEIPT;
            stored.destination = static_cast<int>(receipt.destination());
            stored.operation = receipt.operation();
            stored.refUid = receipt.uid();
            stored.text = std::string(message::processName(incoming.prefix.senderKind)) + " received message " +
                          receipt.uid() + ".";
            if (auto prepared = _logs.prepare(std::move(stored)))
                persistLogEntry(*prepared);
        }
        if (_consoleStopping.load())
            return;
        // Used only when the Engine no longer holds an entry for this UID: the receipt carries enough to show it anyway.
        ConsoleEntry fallback;
        fallback.set_uid(receipt.uid());
        fallback.set_timestamp_us(static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        fallback.set_kind(CONSOLE_ENTRY_KIND_COMMAND);
        fallback.set_sender(receipt.sender());
        fallback.set_destination(receipt.destination());
        fallback.set_project(project);
        const std::string& name = Command_Name(static_cast<int>(receipt.operation()));
        fallback.set_title(name.empty() ? "COMMAND_" + std::to_string(receipt.operation()) : name);
        fallback.set_detail(std::string("From ") + message::processName(receipt.sender()) + " to " +
                            message::processName(receipt.destination()) + ".");
        const auto sender = incoming.prefix.senderKind;
        const auto senderId = incoming.prefix.senderId;
        const auto flags = receipt.flags();
        if (!_consoleQueue->post([this, fallback = std::move(fallback), sender, senderId, flags, &ipc]
        {
            if (auto changed = _consoleEntries.confirm(fallback, sender, senderId))
                if (message::wantsConsole(flags))
                    sendConsoleEntry(changed->added ? COMMAND_CONSOLE_ADD : COMMAND_CONSOLE_UPDATE, changed->entry, ipc);
        }))
            std::fprintf(stderr, "Cannot queue Console update: Console worker is shutting down.\n");
    }

    /**
     * @brief Sends a prepared log entry to the renderer with a five-second lifetime.
     * @param entry Prepared entry to serialize.
     * @param ipc IPC manager used to send the frame.
     * @param includeLoading Whether this line belongs in the startup window.
     */
    inline void FrayManager::forwardLogEntry(
        const logs::Entry& entry,
        ipc::IPCManager& ipc,
        bool includeLoading)
    {
        LogEntry payload;
        toProto(entry, payload);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_ENTRY, message::MAIN_WINDOW_ID};
        if (includeLoading && ipc.loadingWindowActive())
        {
            options.destination = PROCESS_KIND_MULTICAST;
            options.destinationId = 0;
            options.recipients = {{PROCESS_KIND_ELECTRON_RENDERER, 0},
                                  {PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID}};
        }
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_ENTRY;
        options.ttlMs = includeLoading && ipc.loadingWindowActive() ? 0 : 5000;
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
            stored.consoleVisible = message::wantsConsole(incoming.header.flags());
            const bool includeLoading = prefix.senderKind == PROCESS_KIND_ELECTRON_MAIN ||
                (prefix.senderKind == PROCESS_KIND_ELECTRON_RENDERER && prefix.senderId == message::MAIN_WINDOW_ID);
            recordLogEntry(std::move(stored), &ipc, includeLoading);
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
        query.consoleOnly = true;
        const logs::Page page = _logs.page(query);
        LogPage reply;
        reply.set_request_id(request.request_id());
        reply.set_exhausted(page.exhausted);
        for (const auto& found : page.entries)
            toProto(found, *reply.add_entries());
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_PAGE, incoming.prefix.senderId};
        options.payload = reply.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_PAGE;
        ipc.sendBuilt(options);
    }
}

#endif
