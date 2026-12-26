/**
 * @file
 * @brief Handles application-level Engine messages and sends asynchronous results.
 * Application requests need validation and independent dispatch without making processes wait on each other.
 * The handlers route commands to local queues and construct later updates, like a dispatch desk forwarding
 * work to specialists. See fray::FrayManager::handleApplicationMessage for the entry point.
 */
#ifndef FRAY_MESSAGE_HANDLER_HPP
#define FRAY_MESSAGE_HANDLER_HPP

#include "fray_manager.hpp"
#include "../ipc/ipc_manager.hpp"
#include "startup/fray_startup.hpp"
#include "console/prompt_handler.hpp"
#include "projects/project_message_handler.hpp"
#include "projects/project_dispatch.hpp"
#include "projects/project_lifecycle.hpp"
#include "console/console_message_handler.hpp"

#include <algorithm>
#include <chrono>
#include <cctype>
#include <google/protobuf/util/json_util.h>

namespace fray
{

    /**
     * @brief Sends the current application preferences and an optional operation error.
     * The renderer needs an authoritative snapshot after reading or changing preferences.
     * This reads the Engine state and queues a protobuf frame, like mailing the latest settings card.
     * See fray::FrayManager::handleApplicationMessage for request dispatch.
     * @param application Engine-owned application manager.
     * @param ipc IPC manager used for delivery.
     * @param renderer Destination renderer instance.
     * @param error Operation error to display, or empty on success.
     */
    inline F_void sendApplicationPreferences(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const std::string& error = "")
    {
        ApplicationPreferences preferences;
        if (application.readApplicationPreferences(preferences) != errors::NONE)
            preferences.set_error(errors::message(errors::PREFERENCES_READ_FAILED));
        else if (!error.empty())
            preferences.set_error(error);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_APPLICATION_PREFERENCES, renderer};
        options.payload = preferences.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_APPLICATION_PREFERENCES;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        WRN(ipc.sendBuilt(options));
    }

    /**
     * @brief Publishes the selected database's projectless workspace and any operation error.
     * The renderer needs a current document and generation to record edits safely.
     * This sends an independent snapshot, like mailing the current card and cabinet generation.
     * See fray::FrayManager::readApplicationWorkspace for the atomic read.
     * @param application Application state owner.
     * @param ipc IPC manager for independent delivery.
     * @param renderer Destination renderer.
     * @param edit Renderer edit identity, or zero for a snapshot.
     * @param error Operation error to report, or empty on success.
     */
    inline F_void sendApplicationWorkspace(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        F_ulonglong edit = 0,
        const std::string& error = "")
    {
        std::optional<history::Node> head;
        F_ulonglong epoch = 0;
        ApplicationWorkspace workspace;
        workspace.set_save(edit != 0);
        workspace.set_edit(edit);
        if (application.readApplicationWorkspace(head, epoch) != errors::NONE)
            workspace.set_error(errors::message(errors::WORKSPACE_READ_FAILED));
        else
        {
            workspace.set_epoch(epoch);
            if (head)
                workspace.set_layout(head->payload);
            workspace.set_error(error);
        }
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_APPLICATION_WORKSPACE, renderer};
        options.payload = workspace.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_APPLICATION_WORKSPACE;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        WRN(ipc.sendBuilt(options));
    }

    /**
     * @brief Publishes the selected database's comparison columns and retained drafts.
     * The renderer needs both documents and their database generation for guarded updates.
     * This sends an independent snapshot, like mailing a bookmark and its scratchpad.
     * See fray::FrayManager::readApplicationStyleWorkbench for the atomic read.
     * @param application Application state owner.
     * @param ipc IPC manager for independent delivery.
     * @param renderer Destination renderer.
     * @param edit Renderer edit identity, or zero for a snapshot.
     * @param error Operation error to report, or empty on success.
     * @param snapshotId Renderer snapshot identity, or zero for unsolicited snapshots.
     * @param styleEdit Registry edit identity for a coordinated save, or zero.
     */
    inline F_void sendStyleWorkbench(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        F_ulonglong edit = 0,
        const std::string& error = "",
        F_ulonglong snapshotId = 0,
        F_ulonglong styleEdit = 0)
    {
        std::optional<history::Node> head;
        std::string drafts;
        F_ulonglong epoch = 0;
        StyleWorkbench workbench;
        workbench.set_save(edit != 0);
        workbench.set_edit(edit);
        workbench.set_snapshot_id(snapshotId);
        workbench.set_style_edit(styleEdit);
        std::string styles;
        if (application.readApplicationStyleWorkbench(head, drafts, epoch,
            styleEdit || snapshotId ? &styles : nullptr) != errors::NONE)
            workbench.set_error(errors::message(errors::WORKBENCH_READ_FAILED));
        else
        {
            workbench.set_epoch(epoch);
            if (head) workbench.set_columns(head->payload);
            workbench.set_drafts(drafts);
            workbench.set_styles(styles);
            workbench.set_error(error);
        }
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_STYLE_WORKBENCH, renderer};
        options.payload = workbench.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_STYLE_WORKBENCH;
        options.flags = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;
        WRN(ipc.sendBuilt(options));
    }

    /**
     * @brief Builds the result of an application preference history step.
     * The shared history response needs a UTF-8 payload that identifies the restored application values.
     * This encodes the snapshot as protobuf JSON, like including a readable settings card with the result.
     * See fray::sendApplicationPreferences for the separately published authoritative snapshot.
     * @param renderer Destination renderer instance.
     * @param preferences Current application preference snapshot.
     * @param head Current preference history head, if one exists.
     * @param changed Whether the step restored a snapshot.
     * @param options Receives the outgoing frame options on success.
     * @return NONE on success, or FAILED_HISTORY if the snapshot cannot be encoded.
     */
    inline F_err applicationPreferenceHistoryFrame(
        F_ulong renderer,
        const ApplicationPreferences& preferences,
        const std::optional<history::Node>& head,
        F_bool changed,
        message::FrameOptions& options)
    {
        HistoryRestored restored;
        restored.set_domain(applicationPreferencesDomain);
        restored.set_changed(changed);
        if (head)
            restored.set_revision(head->revision);
        if (changed)
        {
            std::string payload;
            const auto jsonStatus = google::protobuf::util::MessageToJsonString(preferences, &payload);
            if (!jsonStatus.ok())
            {
                logs::engineError("%s %s",
                    errors::message(errors::RESTORED_PREFERENCES_ENCODING),
                    jsonStatus.ToString().c_str());
                return errors::FAILED_HISTORY;
            }
            restored.set_payload(payload);
        }
        options = message::FrameOptions{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_HISTORY_RESTORED, renderer};
        options.payload = restored.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_HISTORY_RESTORED;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        return errors::NONE;
    }

    /**
     * @details A quit begins local shutdown, prompt replies update pending state, and project creation is posted to the
     * application queue. An explicitly scoped application-preferences history step also runs there.
     * No send guarantees that another process received or executed the message.
     */
    inline F_void FrayManager::handleApplicationMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (prefix.category != MESSAGE_CATEGORY_COMMAND)
        {
            logs::engineWarn("%s", errors::description(errors::INVALID_APPLICATION_OPERATION));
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
                logs::engineError("%s", errors::description(errors::INVALID_QUIT_COMMAND));
                return;
            }
            logs::engineInfo("Quit requested by the UI.");
            requestShutdown();
            ipc.pollShutdown();
            return;
        }
        if (prefix.operationId == COMMAND_LOG_ENTRY)
        {
            _console.handleLogMessage(incoming, ipc);
            return;
        }
        if (prefix.operationId == COMMAND_LOADING_READY_TO_SHOW)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::LOADING_WINDOW_ID ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.header.message_type() != MESSAGE_TYPE_NONE ||
                incoming.header.has_target_project() || incoming.payloadSize() != 0)
            {
                logs::engineError("%s", errors::description(errors::INVALID_LOADING_INTENT));
                return;
            }
            _startup->loadingReadyToShow();
            return;
        }
        if (prefix.operationId == COMMAND_MAIN_FRAME_READY)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.header.message_type() != MESSAGE_TYPE_NONE ||
                incoming.header.has_target_project() || incoming.payloadSize() != 0)
            {
                logs::engineError("%s", errors::description(errors::INVALID_FRAME_ANNOUNCEMENT));
                return;
            }
            _startup->mainFrameIsReady();
            return;
        }
        if (prefix.operationId == COMMAND_STARTUP_FAILED)
        {
            StartupFailure failure;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_STARTUP_FAILURE || incoming.header.has_target_project() ||
                !failure.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) || failure.error().empty())
            {
                logs::engineError("%s", errors::description(errors::INVALID_STARTUP_FAILURE));
                return;
            }
            _startup->startupFailed(failure.error());
            return;
        }
        if (prefix.operationId == COMMAND_NOTIFY)
        {
            handleNotification(incoming, ipc);
            return;
        }
        if (prefix.operationId == COMMAND_WINDOW_SIZES)
        {
            WindowSizes sizes;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_MAIN || prefix.senderId != 0 ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_WINDOW_SIZES ||
                !sizes.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())))
            {
                logs::engineError("%s", errors::description(errors::INVALID_WINDOW_SIZES));
                return;
            }
            if (!postApplication([this, sizes]
            {
                if (saveWindowSizes(sizes) != errors::NONE)
                    logs::engineError("%s", errors::description(errors::WINDOW_SIZES_WRITE_FAILED));
            }))
                logs::engineError("%s", errors::description(errors::WINDOW_SIZES_STOPPING));
            return;
        }
        if (prefix.operationId == COMMAND_COMPONENT_VARIANTS_REQUEST)
        {
            ComponentVariants request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_COMPONENT_VARIANTS ||
                !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                !request.error().empty() || request.contents().size() > style::maximumStyleSize ||
                request.before().size() > style::maximumStyleSize ||
                request.contents().find('\0') != std::string::npos ||
                request.before().find('\0') != std::string::npos ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0)
                                : (!request.before().empty() || request.epoch() != 0)))
            {
                logs::engineError("%s", errors::description(errors::INVALID_VARIANT_REQUEST));
                return;
            }
            const auto renderer = prefix.senderId;
            /** @brief Sends the independently produced registry result to the renderer. */
            const auto deliver = [&ipc, renderer](const ComponentVariants& variants)
            {
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_COMPONENT_VARIANTS, renderer};
                options.payload = variants.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_COMPONENT_VARIANTS;
                options.flags = MESSAGE_FLAG_NO_CONSOLE;
                WRN(ipc.sendBuilt(options));
            };
            /** @brief Performs the registry file operation on the application queue. */
            if (!postApplication([this, request, deliver]
            {
                ComponentVariants result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                std::string contents = request.contents();
                F_ulonglong epoch = 0;
                const F_err status = request.save() ? saveNativeComponentVariants(request.before(), contents, request.epoch())
                                                    : loadNativeComponentVariants(contents, &epoch);
                if (request.save()) epoch = applicationHistoryEpoch();
                result.set_epoch(epoch);
                if (status == errors::NONE) result.set_contents(contents);
                else result.set_error(request.save() ? errors::message(errors::VARIANT_SAVE_FAILED)
                                                     : errors::message(errors::VARIANT_LOAD_FAILED));
                deliver(result);
            }))
            {
                logs::engineError("%s", errors::description(errors::VARIANTS_STOPPING));
                ComponentVariants result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                result.set_error(errors::message(errors::VARIANTS_SHUTDOWN));
                deliver(result);
            }
            return;
        }
        if (prefix.operationId == COMMAND_STYLE_WORKBENCH_REQUEST)
        {
            StyleWorkbench request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_STYLE_WORKBENCH ||
                !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                !request.error().empty() ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0 || request.snapshot_id() != 0 ||
                                   ((request.style_edit() != 0) != !request.styles_before().empty()) ||
                                   request.styles_before().empty() != request.styles().empty())
                                : (request.edit() != 0 || request.epoch() != 0 ||
                                   !request.before().empty() || !request.columns().empty() ||
                                   !request.drafts_before().empty() || !request.drafts().empty() ||
                                   request.style_edit() != 0 || !request.styles_before().empty() || !request.styles().empty())))
            {
                logs::engineError("%s", errors::description(errors::INVALID_WORKBENCH_REQUEST));
                return;
            }
            const auto renderer = prefix.senderId;
            if (!postApplication([this, &ipc, renderer, request]
            {
                const F_err result = request.save()
                    ? recordApplicationStyleWorkbench(request.before(), request.columns(),
                                                      request.drafts_before(), request.drafts(), request.epoch(),
                                                      request.styles_before(), request.styles())
                    : errors::NONE;
                if (result != errors::NONE)
                    logs::engineError("%s %s",
                        errors::message(errors::WORKBENCH_UPDATE_FAILED),
                        errors::description(result));
                sendStyleWorkbench(*this, ipc, renderer, request.edit(), result == errors::NONE ? "" :
                    errors::message(errors::WORKBENCH_SAVE_FAILED), request.snapshot_id(), request.style_edit());
            }))
            {
                logs::engineError("%s", errors::description(errors::WORKBENCH_STOPPING));
                sendStyleWorkbench(*this, ipc, renderer, request.edit(),
                                   errors::message(errors::WORKBENCH_SHUTDOWN), request.snapshot_id(), request.style_edit());
            }
            return;
        }
        if (prefix.operationId == COMMAND_APPLICATION_WORKSPACE_REQUEST)
        {
            ApplicationWorkspace request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_APPLICATION_WORKSPACE ||
                !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                !request.error().empty() ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0)
                                : (request.edit() != 0 || request.epoch() != 0 ||
                                   !request.before().empty() || !request.layout().empty())))
            {
                logs::engineError("%s", errors::description(errors::INVALID_WORKSPACE_REQUEST));
                return;
            }
            const auto renderer = prefix.senderId;
            if (!postApplication([this, &ipc, renderer, request]
            {
                const F_err result = request.save()
                    ? recordApplicationWorkspace(request.before(), request.layout(), request.epoch()) : errors::NONE;
                if (result != errors::NONE)
                    logs::engineError("%s %s",
                        errors::message(errors::WORKSPACE_UPDATE_FAILED),
                        errors::description(result));
                sendApplicationWorkspace(*this, ipc, renderer, request.edit(), result == errors::NONE ? "" :
                    errors::message(errors::WORKSPACE_SAVE_FAILED));
            }))
            {
                logs::engineError("%s", errors::description(errors::WORKSPACE_STOPPING));
                sendApplicationWorkspace(*this, ipc, renderer, request.edit(),
                                         errors::message(errors::WORKSPACE_SHUTDOWN));
            }
            return;
        }
        if (prefix.operationId == COMMAND_APPLICATION_PREFERENCES_REQUEST ||
            prefix.operationId == COMMAND_APPLICATION_PREFERENCE_CHANGE)
        {
            const F_bool changing = prefix.operationId == COMMAND_APPLICATION_PREFERENCE_CHANGE;
            ApplicationPreferenceChange change;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() ||
                (changing && (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                              incoming.header.message_type() != MESSAGE_TYPE_APPLICATION_PREFERENCE_CHANGE ||
                              !change.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                              change.change_case() == ApplicationPreferenceChange::CHANGE_NOT_SET)) ||
                (!changing && (incoming.header.payload_type() != PAYLOAD_TYPE_NONE ||
                               incoming.header.message_type() != MESSAGE_TYPE_NONE || incoming.payloadSize() != 0)))
            {
                logs::engineError("%s", errors::description(errors::INVALID_PREFERENCES_REQUEST));
                return;
            }
            const auto renderer = prefix.senderId;
            if (!postApplication([this, &ipc, renderer, changing, change]
            {
                F_err result = errors::NONE;
                const auto previousEpoch = applicationHistoryEpoch();
                if (changing)
                {
                    result = change.change_case() == ApplicationPreferenceChange::kDatabasePath
                        ? switchApplicationState(change.database_path())
                        : changeApplicationPreferences(change);
                }
                if (result != errors::NONE)
                    logs::engineError("%s %s",
                        errors::message(errors::PREFERENCES_UPDATE_FAILED),
                        errors::description(result));
                sendApplicationPreferences(*this, ipc, renderer, result == errors::NONE ? "" :
                    errors::message(errors::PREFERENCES_SAVE_FAILED));
                if (result == errors::NONE && changing && change.change_case() == ApplicationPreferenceChange::kDatabasePath &&
                    applicationHistoryEpoch() != previousEpoch)
                {
                    sendApplicationWorkspace(*this, ipc, renderer);
                    sendStyleWorkbench(*this, ipc, renderer);
                }
            }))
            {
                logs::engineError("%s", errors::description(errors::PREFERENCES_STOPPING));
                sendApplicationPreferences(*this, ipc, renderer, errors::message(errors::PREFERENCES_SHUTDOWN));
            }
            return;
        }
        if (prefix.operationId == COMMAND_HISTORY_STEP && !incoming.header.has_target_project())
        {
            HistoryStep request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_HISTORY_STEP ||
                !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                (request.direction() != HISTORY_DIRECTION_UNDO && request.direction() != HISTORY_DIRECTION_REDO))
            {
                logs::engineError("%s", errors::description(errors::INVALID_APPLICATION_STEP));
                return;
            }
            const auto renderer = prefix.senderId;
            if (request.combined())
            {
                if (!request.domain().empty() || request.request_id() == 0 ||
                    request.project_id().find('\0') != std::string::npos ||
                    request.style_before().size() > style::maximumStyleSize ||
                    request.style_before().find('\0') != std::string::npos ||
                    (!request.style_epoch() && !request.style_before().empty()) ||
                    request.workbench_before().size() > projects::maxLayoutBytes ||
                    request.workbench_before().find('\0') != std::string::npos ||
                    (!request.workbench_epoch() && !request.workbench_before().empty()) ||
                    (request.project_id().empty() && request.from_revision() != 0))
                {
                    logs::engineError("%s", errors::description(errors::INVALID_COMBINED_STEP));
                    return;
                }
                stepCombinedHistory(request, ipc, renderer);
                return;
            }
            if (request.domain() != applicationPreferencesDomain || request.from_revision() != 0 ||
                !request.project_id().empty() || request.request_id() != 0)
            {
                logs::engineError("%s", errors::description(errors::INVALID_APPLICATION_STEP));
                return;
            }
            const F_bool redo = request.direction() == HISTORY_DIRECTION_REDO;
            if (!postApplication([this, &ipc, renderer, redo]
            {
                F_bool changed = false;
                F_err status = stepApplicationPreferences(redo, changed);
                ApplicationPreferences preferences;
                if (status == errors::NONE)
                    status = readApplicationPreferences(preferences);
                std::optional<history::Node> head;
                if (status == errors::NONE)
                {
                    try
                    {
                        status = applicationHistory().head(applicationPreferencesDomain, head);
                    }
                    catch (const std::out_of_range&)
                    {
                        logs::engineError("%s", errors::description(errors::HISTORY_READ_CLOSED));
                        status = errors::FAILED_HISTORY;
                    }
                }
                if (status != errors::NONE)
                {
                    logs::engineError("%s %s",
                        errors::message(errors::PREFERENCE_STEP_FAILED),
                        errors::description(status));
                    sendApplicationPreferences(*this, ipc, renderer, errors::message(errors::PREFERENCES_RESTORE_FAILED));
                    return;
                }
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_HISTORY_RESTORED, renderer};
                if (applicationPreferenceHistoryFrame(renderer, preferences, head, changed, options) != errors::NONE)
                {
                    sendApplicationPreferences(*this, ipc, renderer,
                        errors::message(errors::PREFERENCE_RESULT_ENCODING));
                    return;
                }
                WRN(ipc.sendBuilt(options));
                sendApplicationPreferences(*this, ipc, renderer);
            }))
            {
                logs::engineError("%s", errors::description(errors::PREFERENCE_STEP_STOPPING));
                sendApplicationPreferences(*this, ipc, renderer, errors::message(errors::PREFERENCES_SHUTDOWN));
            }
            return;
        }
        if (prefix.operationId == COMMAND_PROJECT_CLOSING_REQUEST)
        {
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.payload_type() != PAYLOAD_TYPE_NONE || incoming.payloadSize() != 0)
            {
                logs::engineError("%s",
                    errors::description(errors::INVALID_CLOSING_STATUS_REQUEST));
                return;
            }
            setClosingNotifier([this, &ipc](const ProjectClosingStatuses& statuses)
            {
                if (!_console.post([&ipc, statuses]
                {
                    message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROJECT_CLOSING_STATUSES, message::MAIN_WINDOW_ID};
                    options.payload = statuses.SerializeAsString();
                    options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                    options.messageType = MESSAGE_TYPE_PROJECT_CLOSING_STATUSES;
                    options.ttlMs = 5000;
                    options.flags = message::SILENT_FLAGS; // state sync for the Console panel, not an entry of its own
                    WRN(ipc.sendBuilt(options));
                }))
                    std::fprintf(stderr, "%s\n", errors::description(errors::CLOSING_STATUS_STOPPING));
            });
            return;
        }
        if (prefix.operationId == COMMAND_LOG_PAGE_REQUEST)
        {
            _logFunctions->queueHistory([this, incoming, &ipc] { _console.handleLogMessage(incoming, ipc); });
            return;
        }
        if (prefix.operationId == COMMAND_PROMPT_RESPONSE)
        {
            WRN(handlePromptResponse(incoming));
            return;
        }
        if (prefix.operationId == COMMAND_PROJECT_PREFERENCES_REQUEST ||
            prefix.operationId == COMMAND_PROJECT_PREFERENCE_CHANGE)
        {
            const F_bool changing = prefix.operationId == COMMAND_PROJECT_PREFERENCE_CHANGE;
            ProjectPreferencesRequest request;
            ProjectPreferenceChange change;
            const F_bool parsed = incoming.header.payload_type() == PAYLOAD_TYPE_PROTOBUF &&
                (changing
                    ? incoming.header.message_type() == MESSAGE_TYPE_PROJECT_PREFERENCE_CHANGE &&
                        change.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) &&
                        change.change_case() != ProjectPreferenceChange::CHANGE_NOT_SET
                    : incoming.header.message_type() == MESSAGE_TYPE_PROJECT_PREFERENCES_REQUEST &&
                        request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())));
            const std::string id = changing ? change.id() : request.id();
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || !parsed || id.empty() || id.find('\0') != std::string::npos)
            {
                logs::engineError("%s",
                    errors::description(errors::INVALID_PROJECT_PREFERENCES_REQUEST));
                return;
            }
            watchRenames(ipc);
            F_err result = errors::PROJECT_NOT_FOUND;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _registry.activeLocked(id);
                if (found)
                {
                    result = _registry.enqueueProjectTaskLocked("", false, false,
                        [this, &ipc, id, changing, change](projects::ProjectManager& project,
                            const std::shared_ptr<threads::TaskQueue>&)
                        {
                            F_bool active;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                active = _registry.isActiveProjectLocked(&project);
                            }
                            if (!active)
                            {
                                WRN(ipc.sendBuilt(projects::projectPreferencesFrame(id, "", false, errors::message(errors::ACTIVE_PROJECT_CHANGED))));
                                return;
                            }
                            F_err changed = errors::NONE;
                            F_bool renamePending = false;
                            if (changing && change.change_case() == ProjectPreferenceChange::kName)
                            {
                                renamePending = change.name() != project.name();
                                changed = project.rename(change.name());
                            }
                            else if (changing && change.change_case() == ProjectPreferenceChange::kPackageOnClose)
                                changed = project.set("project.preferences.packageOnClose", change.package_on_close());
                            if (changed != errors::NONE)
                            {
                                logs::engineError("%s %s",
                                    errors::message(errors::PROJECT_PREFERENCES_UPDATE_FAILED),
                                    errors::description(changed));
                                WRN(ipc.sendBuilt(projects::projectPreferencesFrame(id, "", false,
                                    errors::message(errors::PROJECT_PREFERENCES_SAVE_FAILED))));
                                return;
                            }
                            if (renamePending)
                                return;
                            F_bool package = false;
                            if (project.get("project.preferences.packageOnClose", package) != errors::NONE)
                            {
                                WRN(ipc.sendBuilt(projects::projectPreferencesFrame(id, "", false,
                                    errors::message(errors::PROJECT_PREFERENCES_READ_FAILED))));
                                return;
                            }
                            WRN(ipc.sendBuilt(projects::projectPreferencesFrame(id, project.name(), package, "")));
                        }, found.get());
                }
            }
            if (result != errors::NONE)
            {
                logs::engineError("%s",
                    errors::description(errors::PROJECT_PREFERENCES_UNAVAILABLE));
                WRN(ipc.sendBuilt(projects::projectPreferencesFrame(id, "", false, errors::message(errors::ACTIVE_PROJECT_UNAVAILABLE))));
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
                logs::engineError("%s", errors::description(errors::INVALID_CREATE_SENDER));
                return;
            }
            const OpeningOrigin requestOrigin{prefix.senderKind, prefix.senderId, incoming.header.message_id(), true};
            ProjectCreateRequest request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
                incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_PROJECT_CREATE_REQUEST ||
                !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
                !ProjectCreateChoice_IsValid(request.choice()))
            {
                logs::engineError("%s", errors::description(errors::INVALID_CREATE_REQUEST));
                projects::sendProjectOpenResult(ipc, requestOrigin, "", errors::INVALID_MESSAGE);
                return;
            }
            const std::string path = request.path();
            const std::filesystem::path target(path);
            if (path.find('\0') != std::string::npos || !target.is_absolute() ||
                !projects::ProjectManager::validProjectName(target.filename().string()))
            {
                logs::engineError("%s", errors::description(errors::INVALID_CREATE_PATH));
                projects::sendProjectOpenResult(ipc, requestOrigin, path, errors::INVALID_MESSAGE);
                return;
            }
            const F_bool creating = request.choice() == PROJECT_CREATE_NEW || request.choice() == PROJECT_CREATE_IN_FOLDER ||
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
                    projects::sendProjectOpenResult(ipc, origin, path, result);
            }))
            {
                logs::engineError("%s", errors::description(errors::CREATE_STOPPING));
                projects::sendProjectOpenResult(ipc, origin, path, errors::FAILED_OPEN_PROJECT);
            }
            return;
        }
    }
}

#include "application/application_history_handler.hpp"

#endif
