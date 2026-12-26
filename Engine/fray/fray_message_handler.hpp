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
#include "ipc_manager.hpp"
#include "project_message_handler.hpp"

#include <algorithm>
#include <chrono>
#include <cctype>
#include <google/protobuf/util/json_util.h>

namespace fray
{
    inline F_err FrayManager::startLoading(
        const std::string& name,
        const std::string& version,
        const std::string& styleRegistry,
        const std::string& windowSizes)
    {
        if (!_startup)
        {
            logs::engineError("Cannot start application startup before FrayManager initialization.");
            return errors::FAILED_START;
        }
        try
        {
            auto& ipc = configuredIPC();
            return _startup->start(
                [&ipc](const message::FrameOptions& options) { ipc.sendBuilt(options); },
                [this] { return shutdownPhase() == ShutdownPhase::running; },
                name, version, styleRegistry, windowSizes);
        }
        catch (const std::logic_error& error)
        {
            logs::engineError("Cannot start application startup: %s", error.what());
            return errors::FAILED_START;
        }
        catch (const std::bad_alloc& error)
        {
            logs::engineError("Cannot start application startup: %s", error.what());
            return errors::FAILED_START;
        }
    }

    // Defined in project_message_handler.hpp.
    inline message::FrameOptions projectPreferencesFrame(
        const std::string& id,
        const std::string& name,
        bool packageOnClose,
        const std::string& error);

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
    inline void sendApplicationWorkspace(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        std::uint64_t edit = 0,
        const std::string& error = "")
    {
        std::optional<history::Node> head;
        std::uint64_t epoch = 0;
        ApplicationWorkspace workspace;
        workspace.set_save(edit != 0);
        workspace.set_edit(edit);
        if (application.readApplicationWorkspace(head, epoch) != errors::NONE)
            workspace.set_error("Could not read the application workspace. See the Engine log.");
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
        ipc.sendBuilt(options);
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
    inline void sendStyleWorkbench(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        std::uint64_t edit = 0,
        const std::string& error = "",
        std::uint64_t snapshotId = 0,
        std::uint64_t styleEdit = 0)
    {
        std::optional<history::Node> head;
        std::string drafts;
        std::uint64_t epoch = 0;
        StyleWorkbench workbench;
        workbench.set_save(edit != 0);
        workbench.set_edit(edit);
        workbench.set_snapshot_id(snapshotId);
        workbench.set_style_edit(styleEdit);
        std::string styles;
        if (application.readApplicationStyleWorkbench(head, drafts, epoch,
            styleEdit || snapshotId ? &styles : nullptr) != errors::NONE)
            workbench.set_error("Could not read the style workbench. See the Engine log.");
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
        ipc.sendBuilt(options);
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
        bool changed,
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
                logs::engineError("Cannot encode restored application preferences: %s", jsonStatus.ToString().c_str());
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
     * @brief Sends the outcome of a combined history request.
     * The renderer needs to distinguish an unchanged result from a failed step.
     * The frame echoes the request identity and project, like returning an addressed work order.
     * See fray::FrayManager::stepCombinedHistory for selection.
     * @param ipc IPC manager for independent delivery.
     * @param renderer Destination renderer.
     * @param request Original combined request.
     * @param target Restored node, or empty when no action was selected.
     * @param error Error text, or empty on success.
     * @param epoch Database generation for an application-domain restoration, otherwise zero.
     * @param paired Optional partner restored by a linked style/layout action.
     */
    inline void sendCombinedHistoryResult(
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const HistoryStep& request,
        const std::optional<history::Node>& target,
        const std::string& error = "",
        std::uint64_t epoch = 0,
        const std::optional<history::Node>& paired = std::nullopt)
    {
        HistoryRestored result;
        result.set_id(request.project_id());
        result.set_from_revision(request.from_revision());
        result.set_request_id(request.request_id());
        result.set_error(error);
        result.set_application_epoch(epoch);
        if (target)
        {
            result.set_changed(true);
            result.set_domain(target->domain);
            result.set_revision(target->revision);
            result.set_payload(target->payload);
            if (paired)
            {
                result.set_style_registry(target->domain == applicationStyleDomain ? target->payload : paired->payload);
                result.set_workbench_columns(target->domain == applicationStyleWorkbenchDomain ? target->payload : paired->payload);
            }
        }
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_HISTORY_RESTORED, renderer};
        options.payload = result.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_HISTORY_RESTORED;
        options.flags = MESSAGE_FLAG_NO_CONSOLE;
        ipc.sendBuilt(options);
    }

    /**
     * @brief Applies a selected application history action and publishes its authoritative result.
     * Different application domains restore their own state without interpreting each other's payloads.
     * The guarded step dispatches to the owning domain, like returning a revised card to its own drawer.
     * See fray::FrayManager::stepApplicationPreferences, fray::FrayManager::stepApplicationWorkspace,
     * fray::FrayManager::stepApplicationStyles, and fray::FrayManager::stepApplicationStyleWorkbench.
     * @param application Application state owner.
     * @param ipc IPC manager for independent delivery.
     * @param renderer Destination renderer.
     * @param request Original combined history request.
     * @param selected Captured application candidate.
     * @param epoch Application database generation captured with the candidate.
     */
    inline void applyCombinedApplicationHistory(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const HistoryStep& request,
        const history::Selection& selected,
        std::uint64_t epoch)
    {
        if (selected.step && (selected.step->action.domain == applicationStyleDomain ||
            selected.step->action.domain == applicationStyleWorkbenchDomain))
        {
            std::optional<history::Node> paired;
            if (application.applicationHistory().partner(selected.step->action, paired) != errors::NONE)
            {
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt, "Could not read linked style history.");
                return;
            }
            if (paired)
            {
                std::vector<history::Node> restored;
                if (request.style_epoch() != epoch || request.workbench_epoch() != epoch ||
                    application.stepApplicationStyleGroup(request.direction() == HISTORY_DIRECTION_REDO,
                        selected, epoch, request.project_id(), request.style_before(), request.workbench_before(),
                        restored) != errors::NONE || restored.size() != 2)
                {
                    sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                        "Could not restore linked styles and slots. See the Engine log.");
                    return;
                }
                sendCombinedHistoryResult(ipc, renderer, request, restored[0], "", epoch, restored[1]);
                return;
            }
        }
        if (selected.step && selected.step->action.domain == applicationStyleDomain)
        {
            if (!request.style_epoch() || request.style_epoch() != epoch)
            {
                logs::engineError("Cannot apply combined style history: renderer styles are unsynchronized.");
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          "Component styles have unsaved changes or are still synchronizing.");
                return;
            }
            std::optional<history::Node> head;
            if (application.stepApplicationStyles(request.direction() == HISTORY_DIRECTION_REDO,
                                                  selected, epoch, request.project_id(), request.style_before(), head) != errors::NONE || !head)
            {
                logs::engineError("Cannot apply combined application style history.");
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          "Could not restore application style history. See the Engine log.");
                return;
            }
            sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
            return;
        }
        if (selected.step && selected.step->action.domain == applicationStyleWorkbenchDomain)
        {
            if (!request.workbench_epoch() || request.workbench_epoch() != epoch)
            {
                logs::engineError("Cannot apply combined style workbench history: renderer workbench is unsynchronized.");
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          "Style workbench changes are unsaved or still synchronizing.");
                return;
            }
            std::optional<history::Node> head;
            if (application.stepApplicationStyleWorkbench(request.direction() == HISTORY_DIRECTION_REDO,
                                                          selected, epoch, request.project_id(),
                                                          request.workbench_before(), head) != errors::NONE || !head)
            {
                logs::engineError("Cannot apply combined style workbench history.");
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          "Could not restore style workbench history. Please try again.");
                return;
            }
            sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
            return;
        }
        if (selected.step && selected.step->action.domain == applicationWorkspaceDomain)
        {
            std::optional<history::Node> head;
            if (application.stepApplicationWorkspace(request.direction() == HISTORY_DIRECTION_REDO,
                                                     selected, epoch, request.project_id(), head) != errors::NONE || !head)
            {
                logs::engineError("Cannot apply combined application workspace history.");
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          "Could not restore application workspace history. Please try again.");
                return;
            }
            sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
            return;
        }
        if (!selected.step || selected.step->action.domain != applicationPreferencesDomain)
        {
            logs::engineError("Cannot apply combined application history: unsupported domain.");
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      "The selected application history domain cannot be restored.");
            return;
        }
        bool changed = false;
        if (application.stepApplicationPreferences(
                request.direction() == HISTORY_DIRECTION_REDO, changed, &*selected.step, epoch, selected.changes,
                request.project_id()) != errors::NONE ||
            !changed)
        {
            logs::engineError("Cannot apply combined application history: selection is stale or unavailable.");
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      "Could not restore application history. Please try again.");
            return;
        }
        ApplicationPreferences preferences;
        std::optional<history::Node> head;
        F_err status = application.readApplicationPreferences(preferences);
        try
        {
            if (status == errors::NONE)
                status = application.applicationHistory().head(applicationPreferencesDomain, head);
        }
        catch (const std::out_of_range&)
        {
            logs::engineError("Cannot read restored application history: store is not open.");
            status = errors::FAILED_HISTORY;
        }
        std::string payload;
        if (status == errors::NONE && head)
        {
            const auto json = google::protobuf::util::MessageToJsonString(preferences, &payload);
            if (!json.ok())
            {
                logs::engineError("Cannot encode restored application preferences: %s", json.ToString().c_str());
                status = errors::FAILED_HISTORY;
            }
        }
        sendApplicationPreferences(application, ipc, renderer, "");
        if (status != errors::NONE || !head)
        {
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      "Preferences were restored, but the history result could not be read.");
            return;
        }
        head->payload = std::move(payload);
        sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
    }

    /**
     * @details Each queue captures its own journal before the application queue compares action order.
     * A changed database, project selection, or intervening project dispatch rejects the request rather
     * than applying a stale decision. Missing renderer revisions cannot be safely ordered and are rejected.
     */
    inline void FrayManager::stepCombinedHistory(
        const HistoryStep& request,
        ipc::IPCManager& ipc,
        F_ulong renderer)
    {
        const auto fail = [&ipc, renderer, request](const std::string& reason)
        {
            logs::engineError("Cannot step combined history: %s", reason.c_str());
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt, reason);
        };
        if (!postApplication([this, &ipc, renderer, request, fail]
        {
            const auto dispatchRevision = ++_projectHistoryDispatchRevision;
            std::uint64_t epoch;
            const bool redo = request.direction() == HISTORY_DIRECTION_REDO;
            std::string undoUid;
            history::Selection applicationSelection;
            bool selected;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                epoch = _applicationHistoryEpoch;
                const auto state = _states.find("Fray");
                selected = state != _states.end() && state->second->isOpen();
                if (selected)
                {
                    history::HistoryManager history(*state->second);
                    if (!redo && !request.project_id().empty())
                        undoUid = identity::hex(identity::generate());
                    selected = recoverNativeStylesLocked(*state->second) == errors::NONE &&
                               history.snapshot("", redo, applicationSelection) == errors::NONE;
                }
            }
            if (!selected)
            {
                fail("Could not read application history.");
                return;
            }
            if (request.project_id().empty())
            {
                bool active = false;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    active = std::any_of(_openOrder.begin(), _openOrder.end(),
                        [this](const auto* project) { return isActiveProjectLocked(project); });
                }
                if (active)
                    fail("The active project changed. Please try again.");
                else if (applicationSelection.step)
                    applyCombinedApplicationHistory(*this, ipc, renderer, request, applicationSelection, epoch);
                else
                    sendCombinedHistoryResult(ipc, renderer, request, std::nullopt);
                return;
            }

            F_err queued = errors::PROJECT_NOT_FOUND;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = std::find_if(_projects.begin(), _projects.end(),
                    [this, &request](const auto& entry)
                    {
                        return entry.second.id == request.project_id() &&
                            isActiveProjectLocked(entry.second.project.get());
                    });
                if (found != _projects.end())
                {
                    const auto retained = found->second.project;
                    queued = enqueueProjectTaskLocked("", false, false,
                        [this, &ipc, renderer, request, fail, applicationSelection, epoch, dispatchRevision, retained, redo, undoUid]
                        (ProjectManager& project, const std::shared_ptr<threads::TaskQueue>&)
                        {
                            bool active;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                active = isActiveProjectLocked(&project);
                            }
                            if (!active)
                            {
                                fail("The active project changed. Please try again.");
                                return;
                            }
                            history::Selection projectSelection;
                            try
                            {
                                auto history = project.history();
                                std::optional<history::Node> current;
                                if (history.find(layoutDomain, request.from_revision(), current) != errors::NONE)
                                {
                                    fail("Could not read project history.");
                                    return;
                                }
                                if (!current)
                                {
                                    fail("The displayed layout revision is missing from project history.");
                                    return;
                                }
                                std::optional<history::Node> head;
                                if (history.head(layoutDomain, head) != errors::NONE)
                                {
                                    fail("Could not select project history.");
                                    return;
                                }
                                if (!head || head->id != current->id)
                                {
                                    fail("The displayed layout no longer matches project history.");
                                    return;
                                }
                                if (history.snapshot("", redo, projectSelection) != errors::NONE)
                                {
                                    fail("Could not select project history.");
                                    return;
                                }
                            }
                            catch (const std::out_of_range&)
                            {
                                fail("Project history is unavailable.");
                                return;
                            }
                            if (!postApplication([this, &ipc, renderer, request, fail, applicationSelection,
                                                  projectSelection, epoch, dispatchRevision, retained, redo, undoUid]
                            {
                                std::optional<std::int64_t> projectOrder;
                                bool current = false;
                                bool valid;
                                {
                                    std::lock_guard<std::mutex> lock(_mutex);
                                    const auto state = _states.find("Fray");
                                    valid = _applicationHistoryEpoch == epoch &&
                                        _projectHistoryDispatchRevision.load() == dispatchRevision &&
                                        isActiveProjectLocked(retained.get()) &&
                                        state != _states.end() && state->second->isOpen();
                                    if (valid)
                                    {
                                        history::HistoryManager history(*state->second);
                                        valid = history.isCurrent(applicationSelection, current) == errors::NONE && current &&
                                            (!projectSelection.step ||
                                             history.orderFor(redo ? projectSelection.step->undoUid
                                                                   : projectSelection.step->action.uid, projectOrder) == errors::NONE);
                                    }
                                }
                                if (!valid)
                                {
                                    fail("History changed while selecting an action. Please try again.");
                                    return;
                                }
                                if (!applicationSelection.step && !projectSelection.step)
                                {
                                    sendCombinedHistoryResult(ipc, renderer, request, std::nullopt);
                                    return;
                                }
                                const bool chooseProject = projectSelection.step &&
                                    (!applicationSelection.step || (projectOrder
                                        ? (redo ? *projectOrder > applicationSelection.step->undoSequence
                                                : *projectOrder > applicationSelection.step->action.sequence)
                                        : redo));
                                if (!chooseProject)
                                {
                                    applyCombinedApplicationHistory(*this, ipc, renderer, request, applicationSelection, epoch);
                                    return;
                                }
                                const F_err result = enqueueProjectTask("", false, false,
                                    [this, &ipc, renderer, request, fail, applicationSelection, projectSelection, epoch, dispatchRevision, redo, undoUid]
                                    (ProjectManager& project, const std::shared_ptr<threads::TaskQueue>&)
                                    {
                                        std::string error;
                                        std::optional<history::Node> head;
                                        bool applied = false;
                                        try
                                        {
                                            std::lock_guard<std::mutex> lock(_mutex);
                                            const auto state = _states.find("Fray");
                                            bool current = false;
                                            if (!isActiveProjectLocked(&project) || _applicationHistoryEpoch != epoch ||
                                                _projectHistoryDispatchRevision.load() != dispatchRevision ||
                                                state == _states.end() || !state->second->isOpen() ||
                                                history::HistoryManager(*state->second).isCurrent(applicationSelection, current) != errors::NONE ||
                                                !current)
                                                error = "History changed while selecting an action. Please try again.";
                                            else
                                            {
                                                auto history = project.history();
                                                std::int64_t undoOrder = 0;
                                                if (!redo && history::HistoryManager(*state->second).reserveOrder(undoUid, undoOrder) != errors::NONE)
                                                    error = "Could not order the project undo. Please try again.";
                                                else if (history.apply(*projectSelection.step, redo, projectSelection.changes,
                                                                       redo ? "" : undoUid) != errors::NONE)
                                                    error = "Project history changed. Please try again.";
                                                else
                                                {
                                                    applied = true;
                                                    if (history.head(projectSelection.step->action.domain, head) != errors::NONE || !head)
                                                        error = "Project history changed, but its result could not be read.";
                                                }
                                            }
                                        }
                                        catch (const std::out_of_range&)
                                        {
                                            error = "Project history is unavailable.";
                                        }
                                        if (!error.empty())
                                        {
                                            fail(error);
                                            if (applied)
                                                announceActiveProject(ipc);
                                            return;
                                        }
                                        sendCombinedHistoryResult(ipc, renderer, request, head);
                                    }, retained.get());
                                if (result != errors::NONE)
                                    fail("The active project is unavailable.");
                            }))
                                fail("Application history is unavailable during shutdown.");
                        }, retained.get());
                }
            }
            if (queued != errors::NONE)
                fail("The active project is unavailable.");
        }))
            fail("Application history is unavailable during shutdown.");
    }

    /**
     * @brief Sends the result of a project-open or create request.
     * Requesters need to distinguish successful opens, conflicts and failures without waiting for project work.
     * It translates the result into a targeted protobuf response, like returning a completed application form.
     * See fray::FrayManager::watchProjectOpenings for completed asynchronous opens.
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
     * @brief Queues a restoration failure for the main renderer.
     * Session and individual project failures need the same destination and result format.
     * It forwards the available path and error through the project-result sender, like addressing each notice to the same desk.
     * See fray::sendProjectOpenResult for message construction.
     * @param ipc IPC manager used to queue the result.
     * @param path Project path, or empty for a session-level failure.
     * @param result Original restoration error.
     * @return The original error, not message-delivery status.
     */
    inline F_err sendProjectRestoreFailure(
        ipc::IPCManager& ipc,
        const std::string& path,
        F_err result)
    {
        sendProjectOpenResult(ipc,
            FrayManager::OpeningOrigin{PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID, 0, false},
            path, result);
        return result;
    }

    /**
     * @details Restored projects with errors are reported to the main renderer; successful or still-open projects can trigger
     * an active-project announcement.
     */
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
                sendProjectRestoreFailure(ipc, status.path, *status.result);
            if ((*status.result == errors::NONE || status.remainsOpen) && (status.origin || status.restoring))
                announceActiveProject(ipc);
        });
    }

    /**
     * @details Saved paths must be absolute and distinct, and the active identity must belong to the saved session.
     * Session failures are queued for the renderer before returning; individual open failures are reported asynchronously.
     */
    inline F_err FrayManager::restoreProjects()
    {
        auto& ipc = configuredIPC();
        bool enabled = false;
        F_err result = get("application.preferences.reopenProjectsOnLaunch", enabled);
        if (result != errors::NONE)
            return sendProjectRestoreFailure(ipc, "", result);
        if (!enabled)
            return errors::NONE;
        state::StateManager::Binary bytes;
        result = get("application.session.lastOpenProjects", bytes);
        if (result == errors::STATE_NOT_FOUND)
            return errors::NONE;
        ProjectSession session;
        if (result != errors::NONE || bytes.size() > 1024 * 1024 ||
            !session.ParseFromArray(bytes.data(), static_cast<int>(bytes.size())))
        {
            logs::engineError("Cannot restore projects: saved session is invalid.");
            return sendProjectRestoreFailure(ipc, "", errors::FAILED_LOAD_STATE);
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
                logs::engineError("Cannot restore projects: saved project identity or path is invalid.");
                return sendProjectRestoreFailure(ipc, "", errors::FAILED_LOAD_STATE);
            }
            ids.insert(project.id());
        }
        if ((session.projects().empty() && !session.active_id().empty()) ||
            (!session.projects().empty() && !ids.count(session.active_id())))
        {
            logs::engineError("Cannot restore projects: saved active project is invalid.");
            return sendProjectRestoreFailure(ipc, "", errors::FAILED_LOAD_STATE);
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
                    sendProjectRestoreFailure(ipc, project.path(), opened);
            }
        }))
        {
            logs::engineError("Cannot queue project restoration: application worker is stopping.");
            return sendProjectRestoreFailure(ipc, "", errors::FAILED_OPEN_PROJECT);
        }
        return errors::NONE;
    }

    /**
     * @details Invalid or shutdown-time requests are rejected; a synchronous send failure removes the pending entry.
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
            logs::engineError("Cannot request prompt: title and labeled buttons are required.");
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
            logs::engineError("Cannot build prompt request.");
            return false;
        }
        std::lock_guard<std::mutex> lock(_promptMutex);
        if (_promptClosing)
        {
            logs::engineError("Cannot request prompt: application is shutting down.");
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
     * @details A quit begins local shutdown, prompt replies update pending state, and project creation is posted to the
     * application queue. An explicitly scoped application-preferences history step also runs there.
     * No send guarantees that another process received or executed the message.
     */
    inline void FrayManager::handleApplicationMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (prefix.category != MESSAGE_CATEGORY_COMMAND)
        {
            logs::engineWarn("Cannot handle application operation: expected a command.");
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
                logs::engineError("Cannot request shutdown: invalid quit command.");
                return;
            }
            logs::engineInfo("Quit requested by the UI.");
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
                logs::engineError("Cannot show loading window: invalid readiness intent.");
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
                logs::engineError("Cannot record main frame readiness: invalid announcement.");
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
                !failure.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) || failure.error().empty())
            {
                logs::engineError("Cannot record startup failure: invalid announcement.");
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
                !sizes.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
            {
                logs::engineError("Cannot save window sizes: invalid message.");
                return;
            }
            if (!postApplication([this, sizes]
            {
                if (saveWindowSizes(sizes) != errors::NONE)
                    logs::engineError("Cannot persist window sizes.");
            }))
                logs::engineError("Cannot save window sizes: application worker is stopping.");
            return;
        }
        if (prefix.operationId == COMMAND_COMPONENT_VARIANTS_REQUEST)
        {
            ComponentVariants request;
            if (prefix.destinationKind != PROCESS_KIND_ENGINE || prefix.destinationId != 0 ||
                prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER || prefix.senderId != message::MAIN_WINDOW_ID ||
                incoming.header.has_target_project() || incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                incoming.header.message_type() != MESSAGE_TYPE_COMPONENT_VARIANTS ||
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !request.error().empty() || request.contents().size() > style::maximumStyleSize ||
                request.before().size() > style::maximumStyleSize ||
                request.contents().find('\0') != std::string::npos ||
                request.before().find('\0') != std::string::npos ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0)
                                : (!request.before().empty() || request.epoch() != 0)))
            {
                logs::engineError("Cannot handle component variants: invalid request.");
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
                ipc.sendBuilt(options);
            };
            /** @brief Performs the registry file operation on the application queue. */
            if (!postApplication([this, request, deliver]
            {
                ComponentVariants result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                std::string contents = request.contents();
                std::uint64_t epoch = 0;
                const F_err status = request.save() ? saveNativeComponentVariants(request.before(), contents, request.epoch())
                                                    : loadNativeComponentVariants(contents, &epoch);
                if (request.save()) epoch = applicationHistoryEpoch();
                result.set_epoch(epoch);
                if (status == errors::NONE) result.set_contents(contents);
                else result.set_error(request.save() ? "Could not save component variants. See the Engine log."
                                                     : "Could not load component variants. See the Engine log.");
                deliver(result);
            }))
            {
                logs::engineError("Cannot handle component variants: application worker is stopping.");
                ComponentVariants result;
                result.set_save(request.save());
                result.set_edit(request.edit());
                result.set_error("Component variants are unavailable during shutdown.");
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
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !request.error().empty() ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0 || request.snapshot_id() != 0 ||
                                   ((request.style_edit() != 0) != !request.styles_before().empty()) ||
                                   request.styles_before().empty() != request.styles().empty())
                                : (request.edit() != 0 || request.epoch() != 0 ||
                                   !request.before().empty() || !request.columns().empty() ||
                                   !request.drafts_before().empty() || !request.drafts().empty() ||
                                   request.style_edit() != 0 || !request.styles_before().empty() || !request.styles().empty())))
            {
                logs::engineError("Cannot handle style workbench: invalid request.");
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
                    logs::engineError("Cannot update style workbench: %s", errors::description(result));
                sendStyleWorkbench(*this, ipc, renderer, request.edit(), result == errors::NONE ? "" :
                    "Could not save the style workbench.", request.snapshot_id(), request.style_edit());
            }))
            {
                logs::engineError("Cannot handle style workbench: application worker is stopping.");
                sendStyleWorkbench(*this, ipc, renderer, request.edit(),
                                   "Style workbench is unavailable during shutdown.", request.snapshot_id(), request.style_edit());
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
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                !request.error().empty() ||
                (request.save() ? (request.edit() == 0 || request.epoch() == 0)
                                : (request.edit() != 0 || request.epoch() != 0 ||
                                   !request.before().empty() || !request.layout().empty())))
            {
                logs::engineError("Cannot handle application workspace: invalid request.");
                return;
            }
            const auto renderer = prefix.senderId;
            if (!postApplication([this, &ipc, renderer, request]
            {
                const F_err result = request.save()
                    ? recordApplicationWorkspace(request.before(), request.layout(), request.epoch()) : errors::NONE;
                if (result != errors::NONE)
                    logs::engineError("Cannot update application workspace: %s", errors::description(result));
                sendApplicationWorkspace(*this, ipc, renderer, request.edit(), result == errors::NONE ? "" :
                    "Could not save the application workspace. The saved workspace has been reloaded.");
            }))
            {
                logs::engineError("Cannot handle application workspace: application worker is stopping.");
                sendApplicationWorkspace(*this, ipc, renderer, request.edit(),
                                         "Application workspace is unavailable during shutdown.");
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
                logs::engineError("Cannot handle application preferences: invalid request.");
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
                    logs::engineError("Cannot update application preferences: %s", errors::description(result));
                sendApplicationPreferences(*this, ipc, renderer, result == errors::NONE ? "" :
                    "Could not update application preferences. See the Engine log.");
                if (result == errors::NONE && changing && change.change_case() == ApplicationPreferenceChange::kDatabasePath &&
                    applicationHistoryEpoch() != previousEpoch)
                {
                    sendApplicationWorkspace(*this, ipc, renderer);
                    sendStyleWorkbench(*this, ipc, renderer);
                }
            }))
            {
                logs::engineError("Cannot handle application preferences: application worker is stopping.");
                sendApplicationPreferences(*this, ipc, renderer, "Application preferences are unavailable during shutdown.");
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
                !request.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())) ||
                (request.direction() != HISTORY_DIRECTION_UNDO && request.direction() != HISTORY_DIRECTION_REDO))
            {
                logs::engineError("Cannot step application history: invalid request.");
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
                    request.workbench_before().size() > maxLayoutBytes ||
                    request.workbench_before().find('\0') != std::string::npos ||
                    (!request.workbench_epoch() && !request.workbench_before().empty()) ||
                    (request.project_id().empty() && request.from_revision() != 0))
                {
                    logs::engineError("Cannot step combined history: invalid request.");
                    return;
                }
                stepCombinedHistory(request, ipc, renderer);
                return;
            }
            if (request.domain() != applicationPreferencesDomain || request.from_revision() != 0 ||
                !request.project_id().empty() || request.request_id() != 0)
            {
                logs::engineError("Cannot step application history: invalid request.");
                return;
            }
            const bool redo = request.direction() == HISTORY_DIRECTION_REDO;
            if (!postApplication([this, &ipc, renderer, redo]
            {
                bool changed = false;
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
                        logs::engineError("Cannot read application history: store is not open.");
                        status = errors::FAILED_HISTORY;
                    }
                }
                if (status != errors::NONE)
                {
                    logs::engineError("Cannot step application preferences history: %s", errors::description(status));
                    sendApplicationPreferences(*this, ipc, renderer, "Could not restore application preferences. See the Engine log.");
                    return;
                }
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_HISTORY_RESTORED, renderer};
                if (applicationPreferenceHistoryFrame(renderer, preferences, head, changed, options) != errors::NONE)
                {
                    sendApplicationPreferences(*this, ipc, renderer,
                        "Preferences were restored, but the history result could not be encoded. See the Engine log.");
                    return;
                }
                ipc.sendBuilt(options);
                sendApplicationPreferences(*this, ipc, renderer);
            }))
            {
                logs::engineError("Cannot step application preferences history: application worker is stopping.");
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
                logs::engineError("Cannot request project closing statuses: invalid request.");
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
            _logFunctions->queueHistory([this, incoming, &ipc] { handleLogMessage(incoming, ipc); });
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
                logs::engineError("Cannot handle prompt response: invalid sender or payload.");
                return;
            }
            std::lock_guard<std::mutex> lock(_promptMutex);
            const auto found = _pendingPrompts.find(response.request_id());
            if (found == _pendingPrompts.end() || found->second.completed)
            {
                logs::engineError("Cannot handle prompt response: unknown request.");
                return;
            }
            const auto& request = found->second.request;
            const bool validChoice = std::any_of(request.buttons().begin(), request.buttons().end(),
                [&](const PromptButton& button) { return button.value() == response.value(); });
            if (response.error().empty() &&
                ((response.dismissed() && request.has_dismissible() && !request.dismissible()) ||
                 (!response.dismissed() && !validChoice)))
            {
                logs::engineError("Cannot handle prompt response: invalid choice.");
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
                logs::engineError("Cannot handle project preferences: invalid request.");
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
                                logs::engineError("Cannot update project preferences: %s", errors::description(changed));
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
                logs::engineError("Cannot update project preferences: project is not active or unavailable.");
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
                logs::engineError("Cannot create project: unsupported sender.");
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
                logs::engineError("Cannot create project: invalid request.");
                sendProjectOpenResult(ipc, requestOrigin, "", errors::INVALID_MESSAGE);
                return;
            }
            const std::string path = request.path();
            const std::filesystem::path target(path);
            if (path.find('\0') != std::string::npos || !target.is_absolute() ||
                !ProjectManager::validProjectName(target.filename().string()))
            {
                logs::engineError("Cannot create project: invalid absolute path.");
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
                logs::engineError("Cannot create project: application thread is shutting down.");
                sendProjectOpenResult(ipc, origin, path, errors::FAILED_OPEN_PROJECT);
            }
            return;
        }
    }

    /**
     * @details The entry records multicast recipients when present and falls back to the numeric operation for unknown names.
     */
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
            toProtoSource(
                projectLogSource(logProjectIdentity(incoming.header.target_project())),
                *entry.mutable_source());
        const std::string& name = Command_Name(static_cast<int>(prefix.operationId));
        entry.set_title(name.empty() ? "COMMAND_" + std::to_string(prefix.operationId) : name);
        entry.set_detail(std::string("From ") + message::processName(prefix.senderKind) + " to " +
                         message::processName(prefix.destinationKind) + ".");
        entry.set_status(CONSOLE_COMMAND_STATUS_PENDING);
        return entry;
    }

    /**
     * @details The frame has a five-second queue lifetime and is not an acknowledgement of delivery.
     */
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

    /**
     * @details The Console entry shares the prepared log row's arrival time when a log record is prepared.
     */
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
            stored.source = fromProtoSource(entry.source());
            stored.kind = LOG_ENTRY_KIND_COMMAND;
            stored.destination = static_cast<int>(incoming.prefix.destinationKind);
            stored.operation = incoming.prefix.operationId;
            stored.text = "Command " + entry.title() + " from " + message::processName(incoming.prefix.senderKind) + " to " +
                          message::processName(incoming.prefix.destinationKind) + ": message_id=" +
                          std::to_string(incoming.header.message_id()) + " payload_bytes=" +
                          std::to_string(incoming.payloadSize()) + ".";
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
            {
                // The entry shares its log row's arrival time, so it sorts exactly where the row was written.
                entry.set_timestamp_us(prepared->arrivedUs);
                _logFunctions->persist(*prepared);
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

    /**
     * @details A missing title or invalid protobuf payload is logged and ignored.
     */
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
            logs::engineError("Invalid notification from %s.", message::processName(incoming.prefix.senderKind));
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

    /**
     * @details An absent UID is generated locally; severity selects the stored log level.
     */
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
        toProtoSource(
            project.empty() ? logs::LogSource{} : projectLogSource(project),
            *entry.mutable_source());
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
            stored.source = fromProtoSource(entry.source());
            stored.kind = LOG_ENTRY_KIND_NOTIFICATION;
            stored.operation = static_cast<std::uint64_t>(severity);
            stored.text = title + (description.empty() ? "" : "\n" + description);
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
            {
                entry.set_timestamp_us(prepared->arrivedUs);
                _logFunctions->persist(*prepared);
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

    /**
     * @details If the original Console entry is no longer retained, receipt metadata supplies a replacement entry.
     */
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
            logs::engineError("Invalid receipt from %s.", message::processName(incoming.prefix.senderKind));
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
            stored.source = project.empty() ? logs::LogSource{} : projectLogSource(project);
            stored.kind = LOG_ENTRY_KIND_RECEIPT;
            stored.destination = static_cast<int>(receipt.destination());
            stored.operation = receipt.operation();
            stored.refUid = receipt.uid();
            stored.text = std::string(message::processName(incoming.prefix.senderKind)) + " received message " +
                          receipt.uid() + ".";
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
                _logFunctions->persist(*prepared);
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
        toProtoSource(
            project.empty() ? logs::LogSource{} : projectLogSource(project),
            *fallback.mutable_source());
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
     * @details When included in an active loading window the frame is multicast and has no expiry; otherwise its
     * queue lifetime is five seconds.
     */
    inline void FrayManager::forwardLogEntry(
        const logs::Entry& entry,
        ipc::IPCManager& ipc,
        bool includeLoading)
    {
        LogEntry payload;
        toProto(entry, payload);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_ENTRY, message::MAIN_WINDOW_ID};
        if (includeLoading && _startup->loadingWindowActive())
        {
            options.destination = PROCESS_KIND_MULTICAST;
            options.destinationId = 0;
            options.recipients = {{PROCESS_KIND_ELECTRON_RENDERER, 0},
                                  {PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID}};
        }
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_ENTRY;
        options.ttlMs = includeLoading && _startup->loadingWindowActive() ? 0 : 5000;
        ipc.sendBuilt(options);
    }

    /**
     * @details History requests default to 200 entries and are capped at 1,000; invalid payloads and unsupported senders are ignored.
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
            stored.source = fromProtoSource(entry.source());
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
        if (request.has_source())
            query.source = fromProtoSource(request.source());
        query.contains = request.contains();
        query.consoleOnly = true;
        const logs::Page page = _logFunctions->page(query);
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
