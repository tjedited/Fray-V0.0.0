#ifndef FRAY_APPLICATION_HISTORY_HANDLER_HPP
#define FRAY_APPLICATION_HISTORY_HANDLER_HPP

#include "../fray_manager.hpp"
#include "../../ipc/ipc_manager.hpp"
#include "../projects/project_message_handler.hpp"
#include <google/protobuf/util/json_util.h>

namespace fray
{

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
    inline F_void sendCombinedHistoryResult(
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const HistoryStep& request,
        const std::optional<history::Node>& target,
        const std::string& error = "",
        F_ulonglong epoch = 0,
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
        WRN(ipc.sendBuilt(options));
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
    inline F_void applyCombinedApplicationHistory(
        FrayManager& application,
        ipc::IPCManager& ipc,
        F_ulong renderer,
        const HistoryStep& request,
        const history::Selection& selected,
        F_ulonglong epoch)
    {
        if (selected.step && (selected.step->action.domain == applicationStyleDomain ||
            selected.step->action.domain == applicationStyleWorkbenchDomain))
        {
            std::optional<history::Node> paired;
            if (application.applicationHistory().partner(selected.step->action, paired) != errors::NONE)
            {
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt, errors::message(errors::LINKED_HISTORY_READ_FAILED));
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
                        errors::message(errors::LINKED_HISTORY_RESTORE_FAILED));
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
                logs::engineError("%s", errors::description(errors::UNSYNCED_RENDERER_STYLES));
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          errors::message(errors::STYLE_CHANGES_PENDING));
                return;
            }
            std::optional<history::Node> head;
            if (application.stepApplicationStyles(request.direction() == HISTORY_DIRECTION_REDO,
                                                  selected, epoch, request.project_id(), request.style_before(), head) != errors::NONE || !head)
            {
                logs::engineError("%s", errors::description(errors::COMBINED_STYLE_FAILED));
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          errors::message(errors::STYLE_RESTORE_FAILED));
                return;
            }
            sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
            return;
        }
        if (selected.step && selected.step->action.domain == applicationStyleWorkbenchDomain)
        {
            if (!request.workbench_epoch() || request.workbench_epoch() != epoch)
            {
                logs::engineError("%s", errors::description(errors::UNSYNCED_RENDERER_WORKBENCH));
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          errors::message(errors::WORKBENCH_CHANGES_PENDING));
                return;
            }
            std::optional<history::Node> head;
            if (application.stepApplicationStyleWorkbench(request.direction() == HISTORY_DIRECTION_REDO,
                                                          selected, epoch, request.project_id(),
                                                          request.workbench_before(), head) != errors::NONE || !head)
            {
                logs::engineError("%s", errors::description(errors::COMBINED_WORKBENCH_FAILED));
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          errors::message(errors::WORKBENCH_RESTORE_FAILED));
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
                logs::engineError("%s", errors::description(errors::COMBINED_WORKSPACE_FAILED));
                sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                          errors::message(errors::WORKSPACE_RESTORE_FAILED));
                return;
            }
            sendCombinedHistoryResult(ipc, renderer, request, head, "", epoch);
            return;
        }
        if (!selected.step || selected.step->action.domain != applicationPreferencesDomain)
        {
            logs::engineError("%s", errors::description(errors::UNSUPPORTED_COMBINED_DOMAIN));
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      errors::message(errors::DOMAIN_RESTORE_FAILED));
            return;
        }
        F_bool changed = false;
        if (application.stepApplicationPreferences(
                request.direction() == HISTORY_DIRECTION_REDO, changed, &*selected.step, epoch, selected.changes,
                request.project_id()) != errors::NONE ||
            !changed)
        {
            logs::engineError("%s", errors::description(errors::STALE_APPLICATION_SELECTION));
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      errors::message(errors::APPLICATION_RESTORE_FAILED));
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
            logs::engineError("%s", errors::description(errors::RESTORED_STORE_CLOSED));
            status = errors::FAILED_HISTORY;
        }
        std::string payload;
        if (status == errors::NONE && head)
        {
            const auto json = google::protobuf::util::MessageToJsonString(preferences, &payload);
            if (!json.ok())
            {
                logs::engineError("%s %s",
                    errors::message(errors::RESTORED_PREFERENCES_ENCODING),
                    json.ToString().c_str());
                status = errors::FAILED_HISTORY;
            }
        }
        sendApplicationPreferences(application, ipc, renderer, "");
        if (status != errors::NONE || !head)
        {
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt,
                                      errors::message(errors::RESTORED_HISTORY_READ_FAILED));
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
    inline F_void FrayManager::stepCombinedHistory(
        const HistoryStep& request,
        ipc::IPCManager& ipc,
        F_ulong renderer)
    {
        const auto fail = [&ipc, renderer, request](const std::string& reason)
        {
            logs::engineError("%s %s",
                errors::message(errors::COMBINED_STEP_FAILED),
                reason.c_str());
            sendCombinedHistoryResult(ipc, renderer, request, std::nullopt, reason);
        };
        if (!postApplication([this, &ipc, renderer, request, fail]
        {
            const auto dispatchRevision = _history.nextDispatch();
            F_ulonglong epoch;
            const F_bool redo = request.direction() == HISTORY_DIRECTION_REDO;
            std::string undoUid;
            history::Selection applicationSelection;
            F_bool selected;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                epoch = _state.epochLocked();
                auto* state = _state.storeLocked();
                selected = state != nullptr;
                if (selected)
                {
                    history::HistoryManager history(*state);
                    if (!redo && !request.project_id().empty())
                        undoUid = identity::hex(identity::generate());
                    selected = _state.recoverNativeStylesLocked(*state) == errors::NONE &&
                               history.snapshot("", redo, applicationSelection) == errors::NONE;
                }
            }
            if (!selected)
            {
                fail(errors::message(errors::APPLICATION_HISTORY_READ_FAILED));
                return;
            }
            if (request.project_id().empty())
            {
                F_bool active = false;
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    active = !_registry.matchesActiveProjectLocked("");
                }
                if (active)
                    fail(errors::message(errors::RETRY_ACTIVE_PROJECT));
                else if (applicationSelection.step)
                    applyCombinedApplicationHistory(*this, ipc, renderer, request, applicationSelection, epoch);
                else
                    sendCombinedHistoryResult(ipc, renderer, request, std::nullopt);
                return;
            }

            F_err queued = errors::PROJECT_NOT_FOUND;
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _registry.activeLocked(request.project_id());
                if (found)
                {
                    const auto retained = found;
                    queued = _registry.enqueueProjectTaskLocked("", false, false,
                        [this, &ipc, renderer, request, fail, applicationSelection, epoch, dispatchRevision, retained, redo, undoUid]
                        (projects::ProjectManager& project, const std::shared_ptr<threads::TaskQueue>&)
                        {
                            F_bool active;
                            {
                                std::lock_guard<std::mutex> lock(_mutex);
                                active = _registry.isActiveProjectLocked(&project);
                            }
                            if (!active)
                            {
                                fail(errors::message(errors::RETRY_ACTIVE_PROJECT));
                                return;
                            }
                            history::Selection projectSelection;
                            try
                            {
                                auto history = project.history();
                                std::optional<history::Node> current;
                                if (history.find(projects::layoutDomain, request.from_revision(), current) != errors::NONE)
                                {
                                    fail(errors::message(errors::PROJECT_HISTORY_READ_FAILED));
                                    return;
                                }
                                if (!current)
                                {
                                    fail(errors::message(errors::MISSING_LAYOUT_REVISION));
                                    return;
                                }
                                std::optional<history::Node> head;
                                if (history.head(projects::layoutDomain, head) != errors::NONE)
                                {
                                    fail(errors::message(errors::PROJECT_HISTORY_SELECTION_FAILED));
                                    return;
                                }
                                if (!head || head->id != current->id)
                                {
                                    fail(errors::message(errors::STALE_LAYOUT_REVISION));
                                    return;
                                }
                                if (history.snapshot("", redo, projectSelection) != errors::NONE)
                                {
                                    fail(errors::message(errors::PROJECT_HISTORY_SELECTION_FAILED));
                                    return;
                                }
                            }
                            catch (const std::out_of_range&)
                            {
                                fail(errors::message(errors::PROJECT_HISTORY_UNAVAILABLE));
                                return;
                            }
                            if (!postApplication([this, &ipc, renderer, request, fail, applicationSelection,
                                                  projectSelection, epoch, dispatchRevision, retained, redo, undoUid]
                            {
                                std::optional<F_longlong> projectOrder;
                                F_bool current = false;
                                F_bool valid;
                                {
                                    std::lock_guard<std::mutex> lock(_mutex);
                                    auto* state = _state.storeLocked();
                                    valid = _state.epochLocked() == epoch &&
                                        _history.currentDispatch(dispatchRevision) &&
                                        _registry.isActiveProjectLocked(retained.get()) &&
                                        state != nullptr;
                                    if (valid)
                                    {
                                        history::HistoryManager history(*state);
                                        valid = history.isCurrent(applicationSelection, current) == errors::NONE && current &&
                                            (!projectSelection.step ||
                                             history.orderFor(redo ? projectSelection.step->undoUid
                                                                   : projectSelection.step->action.uid, projectOrder) == errors::NONE);
                                    }
                                }
                                if (!valid)
                                {
                                    fail(errors::message(errors::HISTORY_SELECTION_CHANGED));
                                    return;
                                }
                                if (!applicationSelection.step && !projectSelection.step)
                                {
                                    sendCombinedHistoryResult(ipc, renderer, request, std::nullopt);
                                    return;
                                }
                                const F_bool chooseProject = projectSelection.step &&
                                    (!applicationSelection.step || (projectOrder
                                        ? (redo ? *projectOrder > applicationSelection.step->undoSequence
                                                : *projectOrder > applicationSelection.step->action.sequence)
                                        : redo));
                                if (!chooseProject)
                                {
                                    applyCombinedApplicationHistory(*this, ipc, renderer, request, applicationSelection, epoch);
                                    return;
                                }
                                const F_err result = _registry.enqueueProjectTask("", false, false,
                                    [this, &ipc, renderer, request, fail, applicationSelection, projectSelection, epoch, dispatchRevision, redo, undoUid]
                                    (projects::ProjectManager& project, const std::shared_ptr<threads::TaskQueue>&)
                                    {
                                        std::string error;
                                        std::optional<history::Node> head;
                                        F_bool applied = false;
                                        try
                                        {
                                            std::lock_guard<std::mutex> lock(_mutex);
                                            auto* state = _state.storeLocked();
                                            F_bool current = false;
                                            if (!_registry.isActiveProjectLocked(&project) || _state.epochLocked() != epoch ||
                                                !_history.currentDispatch(dispatchRevision) ||
                                                !state ||
                                                history::HistoryManager(*state).isCurrent(applicationSelection, current) != errors::NONE ||
                                                !current)
                                                error = errors::message(errors::HISTORY_SELECTION_CHANGED);
                                            else
                                            {
                                                auto history = project.history();
                                                F_longlong undoOrder = 0;
                                                if (!redo && history::HistoryManager(*state).reserveOrder(undoUid, undoOrder) != errors::NONE)
                                                    error = errors::message(errors::PROJECT_UNDO_ORDER_FAILED);
                                                else if (history.apply(*projectSelection.step, redo, projectSelection.changes,
                                                                       redo ? "" : undoUid) != errors::NONE)
                                                    error = errors::message(errors::PROJECT_HISTORY_CHANGED);
                                                else
                                                {
                                                    applied = true;
                                                    if (history.head(projectSelection.step->action.domain, head) != errors::NONE || !head)
                                                        error = errors::message(errors::PROJECT_RESULT_READ_FAILED);
                                                }
                                            }
                                        }
                                        catch (const std::out_of_range&)
                                        {
                                            error = errors::message(errors::PROJECT_HISTORY_UNAVAILABLE);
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
                                    fail(errors::message(errors::ACTIVE_PROJECT_UNAVAILABLE));
                            }))
                                fail(errors::message(errors::HISTORY_SHUTDOWN));
                        }, retained.get());
                }
            }
            if (queued != errors::NONE)
                fail(errors::message(errors::ACTIVE_PROJECT_UNAVAILABLE));
        }))
            fail(errors::message(errors::HISTORY_SHUTDOWN));
    }
}

#endif
