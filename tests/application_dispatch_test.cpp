#include "project_open_test_helper.hpp"
#include "fray/fray_manager.hpp"
#include "fray/ipc_manager.hpp"

#include <cassert>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <future>
#include <iterator>
#include <memory>
#include <thread>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

void dispatchFromOtherTranslationUnit(fray::FrayManager& app, const fray::message::InData& incoming,
                                      fray::ipc::IPCManager& ipc);

/**
 * @brief Exercises asynchronous application and project message dispatch.
 * Requests must reach the right workers while invalid requests leave state unchanged.
 * This sends commands and inspects their results, like checking work orders at several desks.
 * See fray::FrayManager::handleApplicationMessage for the dispatcher.
 * @param argc Argument count.
 * @param argv Test directory argument.
 * @return Zero when all checks pass.
 */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    fs::current_path(argv[1]);
    assert(std::freopen("dispatch.log", "w", stdout));
    fray::threads::ThreadManager threads;
    fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
    fray::FrayManager app(threads);
    app.setTestLogManager(logManager);
    auto ipc = std::make_unique<fray::ipc::IPCManager>(threads, app);
    app.setIPCManager(*ipc);
    app.setApplicationStateFolder(fs::current_path());
    assert(app.init() == fray::errors::NONE);
    assert(ipc->init() == fray::errors::NONE);

    assert(app.openApplicationState() == fray::errors::NONE);
    /** @brief Routes a component variant operation through the application worker.
     * @param variants Requested registry operation.
     * @param sender Renderer instance sending the operation.
     */
    const auto routeVariants = [&](const fray::ComponentVariants& variants, F_ulong sender)
    {
        const auto payload = variants.SerializeAsString();
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = sender;
        prefix.operationId = fray::COMMAND_COMPONENT_VARIANTS_REQUEST;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_COMPONENT_VARIANTS);
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                        payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
        std::promise<void> barrier;
        assert(app.postApplication([&] { barrier.set_value(); }));
        assert(barrier.get_future().wait_for(10s) == std::future_status::ready);
    };
    fray::ComponentVariants variants;
    variants.set_contents("renderer defaults must not override Engine defaults");
    routeVariants(variants, fray::message::MAIN_WINDOW_ID);
    std::string registry;
    assert(app.loadNativeComponentVariants(registry) == fray::errors::NONE &&
           registry == R"({"version":1,"variants":[]})");
    variants.set_save(true);
    variants.set_edit(1);
    variants.set_before(registry);
    variants.set_epoch(app.applicationHistoryEpoch());
    variants.set_contents(R"({"version":1,"variants":[{"id":"custom-test"}]})");
    routeVariants(variants, fray::message::MAIN_WINDOW_ID);
    assert(app.loadNativeComponentVariants(registry) == fray::errors::NONE && registry == variants.contents());
    fray::history::Selection styleSelection;
    assert(app.applicationHistory().snapshot(fray::applicationStyleDomain, false, styleSelection) ==
           fray::errors::NONE && styleSelection.step);
    fray::HistoryStep styleStep;
    styleStep.set_direction(fray::HISTORY_DIRECTION_UNDO);
    fray::applyCombinedApplicationHistory(app, *ipc, fray::message::MAIN_WINDOW_ID, styleStep, styleSelection,
                                          app.applicationHistoryEpoch());
    assert(app.loadNativeComponentVariants(registry) == fray::errors::NONE && registry == variants.contents());
    styleStep.set_style_epoch(app.applicationHistoryEpoch() + 1);
    fray::applyCombinedApplicationHistory(app, *ipc, fray::message::MAIN_WINDOW_ID, styleStep, styleSelection,
                                          app.applicationHistoryEpoch());
    assert(app.loadNativeComponentVariants(registry) == fray::errors::NONE && registry == variants.contents());
    variants.set_contents("unauthorized");
    routeVariants(variants, 0);
    assert(app.loadNativeComponentVariants(registry) == fray::errors::NONE && registry != "unauthorized");
    /** @brief Sends one preference change and waits only for the test's local application queue barrier. */
    const auto changePreference = [&](const fray::ApplicationPreferenceChange& change, F_ulong sender)
    {
        const auto payload = change.SerializeAsString();
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = sender;
        prefix.operationId = fray::COMMAND_APPLICATION_PREFERENCE_CHANGE;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_APPLICATION_PREFERENCE_CHANGE);
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                        payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
        std::promise<void> barrier;
        assert(app.postApplication([&] { barrier.set_value(); }));
        assert(barrier.get_future().wait_for(10s) == std::future_status::ready);
    };
    fray::ApplicationPreferenceChange preference;
    preference.set_package_on_close(true);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    fray::ApplicationPreferences snapshot;
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE);
    assert(snapshot.package_on_close() && !snapshot.database_path().empty());
    std::optional<fray::history::Node> preferenceHead;
    assert(app.applicationHistory().head("application:preferences", preferenceHead) == fray::errors::NONE &&
           preferenceHead && preferenceHead->revision == 1);
    preference.set_package_on_close(false);
    changePreference(preference, 0);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && snapshot.package_on_close());
    preference.set_default_save_location("relative-folder");
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && snapshot.default_save_location().empty());
    preference.set_reset(true);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && !snapshot.package_on_close());
    assert(app.applicationHistory().head("application:preferences", preferenceHead) == fray::errors::NONE &&
           preferenceHead && preferenceHead->revision == 2);

    /**
     * @brief Sends an application-scoped preference history request through the Engine dispatcher.
     * The test uses a local queue barrier to observe the independently queued operation.
     * See fray::FrayManager::handleApplicationMessage for dispatch.
     * @param direction Undo or redo direction.
     * @param domain Requested history domain.
     * @param sender Renderer instance sending the operation.
     */
    const auto stepApplication = [&](fray::HistoryDirection direction, const std::string& domain, F_ulong sender)
    {
        fray::HistoryStep request;
        request.set_direction(direction);
        request.set_domain(domain);
        const auto payload = request.SerializeAsString();
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = sender;
        prefix.operationId = fray::COMMAND_HISTORY_STEP;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_HISTORY_STEP);
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                        payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
        std::promise<void> barrier;
        assert(app.postApplication([&] { barrier.set_value(); }));
        assert(barrier.get_future().wait_for(10s) == std::future_status::ready);
    };
    stepApplication(fray::HISTORY_DIRECTION_UNDO, fray::applicationPreferencesDomain, fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && snapshot.package_on_close());
    assert(app.applicationHistory().head(fray::applicationPreferencesDomain, preferenceHead) == fray::errors::NONE);
    fray::message::FrameOptions historyFrame{fray::PROCESS_KIND_ELECTRON_RENDERER, fray::COMMAND_HISTORY_RESTORED,
                                             fray::message::MAIN_WINDOW_ID};
    assert(fray::applicationPreferenceHistoryFrame(fray::message::MAIN_WINDOW_ID, snapshot, preferenceHead,
                                                   true, historyFrame) == fray::errors::NONE);
    fray::HistoryRestored restoredPreferences;
    assert(restoredPreferences.ParseFromString(historyFrame.payload));
    assert(restoredPreferences.id().empty() && restoredPreferences.domain() == fray::applicationPreferencesDomain &&
           restoredPreferences.changed() && restoredPreferences.revision() == 1);
    fray::ApplicationPreferences decodedPreferences;
    assert(google::protobuf::util::JsonStringToMessage(restoredPreferences.payload(), &decodedPreferences).ok());
    assert(decodedPreferences.package_on_close() && decodedPreferences.database_path() == snapshot.database_path());
    stepApplication(fray::HISTORY_DIRECTION_REDO, fray::applicationPreferencesDomain, 0);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && snapshot.package_on_close());
    stepApplication(fray::HISTORY_DIRECTION_REDO, "", fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && snapshot.package_on_close());
    stepApplication(fray::HISTORY_DIRECTION_REDO, fray::applicationPreferencesDomain, fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE && !snapshot.package_on_close());

    assert(openProjectForTest(app, "Target") == fray::errors::NONE);
    auto& target = app.project("Target");
    assert(openProjectForTest(app, "Latest") == fray::errors::NONE);

    /**
     * @brief Waits for independently queued test operations to become observable.
     * The production workers do not wait for each other; the test observes their eventual state.
     * This polls a predicate until a fixed deadline, like checking a work order for completion.
     * See fray::FrayManager::stepCombinedHistory for the queued operation.
     * @param predicate State assertion to observe.
     */
    const auto observe = [](const auto& predicate)
    {
        const auto limit = std::chrono::steady_clock::now() + 10s;
        while (!predicate() && std::chrono::steady_clock::now() < limit)
            std::this_thread::sleep_for(5ms);
        assert(predicate());
    };
    auto& combinedProject = app.project("Latest");
    const auto combinedId = combinedProject.id();
    /**
     * @brief Sends one layout through the normal application and project queues.
     * Combined ordering depends on the application's reservation rather than direct project writes.
     * The helper sends a renderer command and observes its saved revision, like submitting a numbered layout.
     * See fray::FrayManager::handleProjectMessage for dispatch.
     * @param revision Layout revision.
     */
    const auto combinedLayout = [&](std::uint64_t revision)
    {
        fray::LayoutChanged layout;
        layout.set_revision(revision);
        layout.set_layout("layout-" + std::to_string(revision));
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = fray::message::MAIN_WINDOW_ID;
        prefix.operationId = fray::COMMAND_LAYOUT_CHANGED;
        fray::Header header;
        header.set_target_project("Latest");
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_LAYOUT_CHANGED);
        const std::string payload = layout.SerializeAsString();
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                         payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
        observe([&]
        {
            std::optional<fray::history::Node> head;
            return combinedProject.history().head(fray::layoutDomain, head) == fray::errors::NONE &&
                head && head->revision == revision;
        });
    };
    /**
     * @brief Sends a combined history request as the main renderer.
     * Navigation must enter through the same asynchronous dispatcher as the menu.
     * This submits a request without waiting, like placing a history order in the Engine inbox.
     * See fray::FrayManager::stepCombinedHistory for selection.
     * @param direction Undo or redo.
     * @param projectId Active project identity, or empty.
     * @param revision Displayed project layout revision.
     * @param requestId Renderer request identity.
     * @param workbenchEpoch Synchronized workbench database generation, or zero.
     * @param workbenchBefore Displayed workbench columns, or empty.
     */
    const auto combinedStep = [&](fray::HistoryDirection direction, const std::string& projectId,
                                  std::uint64_t revision, std::uint64_t requestId,
                                  std::uint64_t workbenchEpoch = 0, const std::string& workbenchBefore = "")
    {
        fray::HistoryStep step;
        step.set_direction(direction);
        step.set_combined(true);
        step.set_project_id(projectId);
        step.set_from_revision(revision);
        step.set_request_id(requestId);
        step.set_workbench_epoch(workbenchEpoch);
        step.set_workbench_before(workbenchBefore);
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = fray::message::MAIN_WINDOW_ID;
        prefix.operationId = fray::COMMAND_HISTORY_STEP;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_HISTORY_STEP);
        const std::string payload = step.SerializeAsString();
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                         payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
    };
    const auto layoutIs = [&](std::uint64_t revision)
    {
        std::optional<fray::history::Node> head;
        return combinedProject.history().head(fray::layoutDomain, head) == fray::errors::NONE &&
            head && head->revision == revision;
    };
    const auto preferenceIs = [&](bool package)
    {
        fray::ApplicationPreferences preferences;
        return app.readApplicationPreferences(preferences) == fray::errors::NONE &&
            preferences.package_on_close() == package;
    };
    combinedLayout(1);
    combinedLayout(2);
    preference.set_package_on_close(true);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    combinedLayout(3);

    fray::history::Selection selectedPreference;
    assert(app.applicationHistory().snapshot("", false, selectedPreference) == fray::errors::NONE &&
           selectedPreference.step);
    bool changed = false;
    assert(app.stepApplicationPreferences(false, changed, &*selectedPreference.step, app.applicationHistoryEpoch(),
                                          selectedPreference.changes, std::string()) == fray::errors::FAILED_HISTORY);
    assert(!changed && preferenceIs(true) && layoutIs(3));

    preference.set_package_on_close(false);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 3, 1);
    observe([&] { return preferenceIs(true); });
    assert(layoutIs(3));
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 3, 2);
    observe([&] { return layoutIs(2); });
    assert(preferenceIs(true));
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 2, 3);
    observe([&] { return preferenceIs(false); });
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 2, 4);
    observe([&] { return layoutIs(1); });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 1, 5);
    observe([&] { return layoutIs(2); });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 2, 6);
    observe([&] { return preferenceIs(true); });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 2, 7);
    observe([&] { return layoutIs(3); });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 3, 8);
    observe([&] { return preferenceIs(false); });

    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 2, 99);
    combinedLayout(4);
    std::optional<fray::history::Node> fourth, fourthParent;
    assert(combinedProject.history().find(fray::layoutDomain, 4, fourth) == fray::errors::NONE && fourth);
    assert(combinedProject.history().parent(*fourth, fourthParent) == fray::errors::NONE &&
           fourthParent && fourthParent->revision == 3);

    bool unlinkedCreated = false;
    assert(combinedProject.history().record(fray::layoutDomain, 5, "unlinked", unlinkedCreated) == fray::errors::NONE &&
           unlinkedCreated);
    const auto originalDatabase = app.applicationStatePath();
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(fs::current_path(), "CombinedAlternate") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    assert(app.switchApplicationState(fs::current_path() / "CombinedAlternate.sqlite") == fray::errors::NONE);
    assert(layoutIs(5) && preferenceIs(false));
    preference.set_package_on_close(true);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 5, 9);
    observe([&] { return preferenceIs(false); });
    assert(layoutIs(5));
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 5, 10);
    observe([&] { return layoutIs(4); });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 4, 11);
    observe([&] { return layoutIs(5); });
    assert(preferenceIs(false));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 12);
    observe([&] { return preferenceIs(true); });
    assert(app.switchApplicationState(originalDatabase) == fray::errors::NONE);
    assert(layoutIs(5) && preferenceIs(false));

    std::optional<fray::history::Node> workspaceHead;
    std::uint64_t workspaceEpoch = 0;
    assert(app.readApplicationWorkspace(workspaceHead, workspaceEpoch) == fray::errors::NONE && !workspaceHead);
    assert(app.recordApplicationWorkspace("workspace baseline", "workspace edited", workspaceEpoch) == fray::errors::NONE);
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 5, 13);
    observe([&]
    {
        std::uint64_t epoch = 0;
        return app.readApplicationWorkspace(workspaceHead, epoch) == fray::errors::NONE &&
            workspaceHead && workspaceHead->payload == "workspace baseline";
    });
    assert(layoutIs(5) && preferenceIs(false));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 14);
    observe([&]
    {
        std::uint64_t epoch = 0;
        return app.readApplicationWorkspace(workspaceHead, epoch) == fray::errors::NONE &&
            workspaceHead && workspaceHead->payload == "workspace edited";
    });

    /** @brief Routes a style workbench request through the application worker.
     * @param request Workbench operation.
     * @param sender Renderer instance sending the operation.
     */
    const auto routeWorkbench = [&](const fray::StyleWorkbench& request, F_ulong sender)
    {
        const auto payload = request.SerializeAsString();
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = sender;
        prefix.operationId = fray::COMMAND_STYLE_WORKBENCH_REQUEST;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_STYLE_WORKBENCH);
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                        payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
        std::promise<void> barrier;
        assert(app.postApplication([&] { barrier.set_value(); }));
        assert(barrier.get_future().wait_for(10s) == std::future_status::ready);
    };
    fray::StyleWorkbench workbench;
    workbench.set_save(true);
    workbench.set_before("one");
    workbench.set_columns("two");
    workbench.set_drafts("unfinished");
    workbench.set_epoch(workspaceEpoch);
    workbench.set_edit(1);
    routeWorkbench(workbench, fray::message::MAIN_WINDOW_ID + 1);
    std::optional<fray::history::Node> workbenchHead;
    std::string workbenchDrafts;
    std::uint64_t workbenchEpoch = 0;
    assert(app.readApplicationStyleWorkbench(workbenchHead, workbenchDrafts, workbenchEpoch) == fray::errors::NONE &&
           !workbenchHead && workbenchDrafts.empty());
    routeWorkbench(workbench, fray::message::MAIN_WINDOW_ID);
    assert(app.readApplicationStyleWorkbench(workbenchHead, workbenchDrafts, workbenchEpoch) == fray::errors::NONE &&
           workbenchHead && workbenchHead->payload == "two" && workbenchDrafts == "unfinished");
    fray::history::Selection workbenchSelection;
    assert(app.applicationHistory().snapshot("", false, workbenchSelection) == fray::errors::NONE &&
           workbenchSelection.step && workbenchSelection.step->action.domain == fray::applicationStyleWorkbenchDomain);
    fray::HistoryStep unsynchronized;
    unsynchronized.set_direction(fray::HISTORY_DIRECTION_UNDO);
    unsynchronized.set_project_id(combinedId);
    fray::applyCombinedApplicationHistory(app, *ipc, fray::message::MAIN_WINDOW_ID,
                                          unsynchronized, workbenchSelection, workbenchEpoch);
    assert(app.readApplicationStyleWorkbench(workbenchHead, workbenchDrafts, workbenchEpoch) == fray::errors::NONE &&
           workbenchHead && workbenchHead->payload == "two");
    combinedStep(fray::HISTORY_DIRECTION_UNDO, combinedId, 5, 1001, workbenchEpoch, "two");
    observe([&]
    {
        return app.readApplicationStyleWorkbench(workbenchHead, workbenchDrafts, workbenchEpoch) == fray::errors::NONE &&
            workbenchHead && workbenchHead->payload == "one" && workbenchDrafts == "unfinished";
    });
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 1002, workbenchEpoch, "one");
    observe([&]
    {
        return app.readApplicationStyleWorkbench(workbenchHead, workbenchDrafts, workbenchEpoch) == fray::errors::NONE &&
            workbenchHead && workbenchHead->payload == "two" && workbenchDrafts == "unfinished";
    });

    // Scoped undos in different stores are redone in undo order, not original action order.
    combinedLayout(6);
    preference.set_package_on_close(true);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    fray::HistoryStep scopedUndo;
    scopedUndo.set_direction(fray::HISTORY_DIRECTION_UNDO);
    scopedUndo.set_domain(fray::layoutDomain);
    scopedUndo.set_from_revision(6);
    fray::message::Prefix scopedPrefix;
    scopedPrefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    scopedPrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    scopedPrefix.senderId = fray::message::MAIN_WINDOW_ID;
    scopedPrefix.operationId = fray::COMMAND_HISTORY_STEP;
    fray::Header scopedHeader;
    scopedHeader.set_target_project("Latest");
    scopedHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
    scopedHeader.set_message_type(fray::MESSAGE_TYPE_HISTORY_STEP);
    const std::string scopedPayload = scopedUndo.SerializeAsString();
    auto scopedBytes = std::make_shared<std::vector<F_uchar>>();
    assert(fray::message::buildFrame(scopedPrefix, scopedHeader,
                                    reinterpret_cast<const F_uchar*>(scopedPayload.data()),
                                    scopedPayload.size(), *scopedBytes) == fray::errors::NONE);
    fray::message::InData scopedIncoming;
    assert(fray::message::parseFrame(scopedBytes, scopedIncoming) == fray::errors::NONE);
    app.handleApplicationMessage(scopedIncoming, *ipc);
    observe([&] { return layoutIs(5); });
    assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && changed && preferenceIs(false));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 15);
    observe([&] { return preferenceIs(true); });
    assert(layoutIs(5));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 16);
    observe([&] { return layoutIs(6); });

    // A project undo made under another application database keeps the existing unlinked fallback.
    app.handleApplicationMessage(scopedIncoming, *ipc);
    observe([&] { return layoutIs(5); });
    assert(app.switchApplicationState(fs::current_path() / "CombinedAlternate.sqlite") == fray::errors::NONE);
    assert(preferenceIs(true));
    preference.set_package_on_close(false);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);
    assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && changed && preferenceIs(true));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 5, 17);
    observe([&] { return layoutIs(6); });
    assert(preferenceIs(true));
    combinedStep(fray::HISTORY_DIRECTION_REDO, combinedId, 6, 18);
    observe([&] { return preferenceIs(false); });
    assert(app.switchApplicationState(originalDatabase) == fray::errors::NONE && layoutIs(6));
    preference.set_package_on_close(false);
    changePreference(preference, fray::message::MAIN_WINDOW_ID);

    /** @brief Sends one project preference change through the Engine's ordinary message path. */
    const auto changeProjectPreference = [&](const fray::ProjectPreferenceChange& change)
    {
        const auto payload = change.SerializeAsString();
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = fray::message::MAIN_WINDOW_ID;
        prefix.operationId = fray::COMMAND_PROJECT_PREFERENCE_CHANGE;
        fray::Header header;
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_PROJECT_PREFERENCE_CHANGE);
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                        payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        app.handleApplicationMessage(incoming, *ipc);
    };
    fray::ProjectPreferenceChange projectPreference;
    projectPreference.set_id(target.id());
    projectPreference.set_package_on_close(true);
    changeProjectPreference(projectPreference);
    bool package = true;
    assert(target.get("project.preferences.packageOnClose", package) == fray::errors::NONE && !package);
    projectPreference.set_id(app.project("Latest").id());
    changeProjectPreference(projectPreference);
    const auto preferenceDeadline = std::chrono::steady_clock::now() + 10s;
    do
    {
        assert(app.project("Latest").get("project.preferences.packageOnClose", package) == fray::errors::NONE);
        if (package) break;
        std::this_thread::sleep_for(5ms);
    } while (std::chrono::steady_clock::now() < preferenceDeadline);
    assert(package);
    projectPreference.set_package_on_close(false);
    changeProjectPreference(projectPreference);
    do
    {
        assert(app.project("Latest").get("project.preferences.packageOnClose", package) == fray::errors::NONE);
        if (!package) break;
        std::this_thread::sleep_for(5ms);
    } while (std::chrono::steady_clock::now() < preferenceDeadline);
    assert(!package);
    fray::ProjectCloseRequest closeRequest;
    closeRequest.set_package(true);
    fray::message::Prefix closePrefix;
    closePrefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    closePrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    closePrefix.operationId = fray::COMMAND_CLOSE_PROJECT;
    fray::Header closeHeader;
    closeHeader.set_message_id(41);
    closeHeader.set_target_project("Target");
    closeHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
    closeHeader.set_message_type(fray::MESSAGE_TYPE_PROJECT_CLOSE_REQUEST);
    const std::string closePayload = closeRequest.SerializeAsString();
    auto closeBytes = std::make_shared<std::vector<F_uchar>>();
    assert(fray::message::buildFrame(closePrefix, closeHeader,
                                    reinterpret_cast<const F_uchar*>(closePayload.data()),
                                    closePayload.size(), *closeBytes) == fray::errors::NONE);
    fray::message::InData closeIncoming;
    assert(fray::message::parseFrame(closeBytes, closeIncoming) == fray::errors::NONE);
    app.handleApplicationMessage(closeIncoming, *ipc);
    const auto deadline = std::chrono::steady_clock::now() + 10s;
    while (target.isOpen() && std::chrono::steady_clock::now() < deadline)
        std::this_thread::sleep_for(10ms);
    assert(!target.isOpen());
    assert(fs::is_regular_file("Target.fry") && !fs::exists("Target"));
    assert(app.project("Latest").isOpen());
    closeIncoming.header.set_target_project("Missing");
    app.handleApplicationMessage(closeIncoming, *ipc);
    assert(app.project("Latest").isOpen());
    closeIncoming.header.set_target_project("Latest");
    closeIncoming.header.set_message_type(fray::MESSAGE_TYPE_NONE);
    app.handleApplicationMessage(closeIncoming, *ipc);
    assert(app.project("Latest").isOpen());

    assert(openProjectForTest(app, "PreferencesRename") == fray::errors::NONE);
    projectPreference.set_id(app.project("PreferencesRename").id());
    projectPreference.set_name("PreferencesRenamed");
    changeProjectPreference(projectPreference);
    const auto renameDeadline = std::chrono::steady_clock::now() + 10s;
    while (!fs::is_regular_file("PreferencesRenamed/PreferencesRenamed.sqlite") &&
           std::chrono::steady_clock::now() < renameDeadline)
        std::this_thread::sleep_for(5ms);
    assert(fs::is_regular_file("PreferencesRenamed/PreferencesRenamed.sqlite"));

    // A layout change from the renderer is recorded in the target project's history.
    fray::LayoutChanged layoutChanged;
    layoutChanged.set_revision(7);
    layoutChanged.set_layout("{\"version\":1}");
    auto layoutPrefix = closePrefix;
    layoutPrefix.operationId = fray::COMMAND_LAYOUT_CHANGED;
    auto layoutHeader = closeHeader;
    layoutHeader.set_target_project("Latest");
    layoutHeader.set_message_type(fray::MESSAGE_TYPE_LAYOUT_CHANGED);
    const std::string layoutPayload = layoutChanged.SerializeAsString();
    auto layoutBytes = std::make_shared<std::vector<F_uchar>>();
    assert(fray::message::buildFrame(layoutPrefix, layoutHeader,
                                    reinterpret_cast<const F_uchar*>(layoutPayload.data()),
                                    layoutPayload.size(), *layoutBytes) == fray::errors::NONE);
    fray::message::InData layoutIncoming;
    assert(fray::message::parseFrame(layoutBytes, layoutIncoming) == fray::errors::NONE);
    app.handleApplicationMessage(layoutIncoming, *ipc);
    std::optional<fray::history::Node> layoutNode;
    const auto layoutDeadline = std::chrono::steady_clock::now() + 10s;
    while ((!layoutNode || layoutNode->revision != 7) && std::chrono::steady_clock::now() < layoutDeadline)
    {
        assert(app.project("Latest").history().head(fray::layoutDomain, layoutNode) == fray::errors::NONE);
        std::this_thread::sleep_for(10ms);
    }
    assert(layoutNode && layoutNode->revision == 7 && layoutNode->payload == "{\"version\":1}");
    std::optional<std::int64_t> projectOrder;
    assert(app.applicationHistory().orderFor(layoutNode->uid, projectOrder) == fray::errors::NONE && projectOrder);
    assert(app.applicationHistory().head(fray::applicationPreferencesDomain, preferenceHead) == fray::errors::NONE &&
           preferenceHead && *projectOrder > preferenceHead->sequence);

    fs::create_directories("one");
    fs::create_directories("two");
    const std::string first = fs::absolute("one/Shared").string();
    const std::string second = fs::absolute("two/Shared").string();
    assert(openProjectForTest(app, first) == fray::errors::NONE);
    assert(openProjectForTest(app, second) == fray::errors::NONE);

    auto unknown = closeIncoming;
    unknown.prefix.operationId = 987654;
    unknown.header.set_target_project("Shared");
    app.handleApplicationMessage(unknown, *ipc);
    unknown.header.set_target_project("Missing");
    app.handleApplicationMessage(unknown, *ipc);
    unknown.header.set_target_project("");
    app.handleApplicationMessage(unknown, *ipc);
    unknown.header.clear_target_project();
    app.handleApplicationMessage(unknown, *ipc);
    unknown.header.set_target_project(first);
    app.handleApplicationMessage(unknown, *ipc);

    std::promise<void> firstClosed;
    std::promise<void> secondClosed;
    auto firstDone = firstClosed.get_future();
    auto secondDone = secondClosed.get_future();
    app.requestCloseProject(first, false, [&](const std::string&, F_err result, bool)
    {
        assert(result == fray::errors::NONE);
        fray::logs::engineInfo("First project queue marker.");
        firstClosed.set_value();
    });
    assert(firstDone.wait_for(10s) == std::future_status::ready);
    unknown.header.set_target_project(second);
    unknown.prefix.senderKind = fray::PROCESS_KIND_ENGINE_PLUGIN;
    app.handleApplicationMessage(unknown, *ipc);
    auto invalidSender = closeIncoming;
    invalidSender.prefix.senderKind = fray::PROCESS_KIND_ENGINE;
    app.handleApplicationMessage(invalidSender, *ipc);
    app.requestCloseProject(second, false, [&](const std::string&, F_err result, bool)
    {
        assert(result == fray::errors::NONE);
        fray::logs::engineInfo("Second project queue marker.");
        secondClosed.set_value();
    });
    assert(secondDone.wait_for(10s) == std::future_status::ready);
    std::ifstream log("dispatch.log");
    const std::string output{std::istreambuf_iterator<char>(log), std::istreambuf_iterator<char>()};
    const auto threadFor = [&](size_t position)
    {
        const auto start = output.rfind("[T", position);
        assert(start != std::string::npos);
        const auto end = output.find(']', start);
        assert(end != std::string::npos && end < position);
        return output.substr(start, end - start + 1);
    };
    const std::string unsupported = "Cannot handle project message: unsupported command 987654.";
    const auto firstUnknown = output.find(unsupported);
    assert(firstUnknown != std::string::npos);
    const auto secondUnknown = output.find(unsupported, firstUnknown + unsupported.size());
    assert(secondUnknown != std::string::npos);
    assert(output.find(unsupported, secondUnknown + unsupported.size()) == std::string::npos);
    assert(output.find("Cannot handle project message: unsupported sender.") != std::string::npos);
    const auto firstMarker = output.find("First project queue marker.");
    const auto secondMarker = output.find("Second project queue marker.");
    assert(firstMarker != std::string::npos && secondMarker != std::string::npos);
    const auto firstThread = threadFor(firstMarker);
    const auto secondThread = threadFor(secondMarker);
    assert(firstThread != secondThread);
    assert(firstUnknown < firstMarker && firstMarker < secondUnknown && secondUnknown < secondMarker);
    assert(threadFor(firstUnknown) == firstThread && threadFor(secondUnknown) == secondThread);
    assert(app.project("Latest").isOpen());

    std::promise<void> blocked;
    std::promise<void> release;
    auto released = release.get_future().share();
    assert(app.postApplication([&] { blocked.set_value(); released.wait(); }));
    blocked.get_future().wait();

    fray::ProjectCreateRequest request;
    request.set_path(fs::absolute("Pending").string());
    request.set_choice(fray::PROJECT_CREATE_NEW);
    const std::string payload = request.SerializeAsString();
    fray::message::Prefix prefix;
    prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    prefix.operationId = fray::COMMAND_CREATE_PROJECT;
    fray::Header header;
    header.set_message_id(42);
    header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
    header.set_message_type(fray::MESSAGE_TYPE_PROJECT_CREATE_REQUEST);
    auto bytes = std::make_shared<std::vector<F_uchar>>();
    assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                     payload.size(), *bytes) == fray::errors::NONE);
    fray::message::InData incoming;
    assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
    incoming.prefix.operationId = fray::COMMAND_TEST;
    app.handleApplicationMessage(incoming, *ipc);
    incoming.prefix.operationId = fray::COMMAND_CREATE_PROJECT;
    dispatchFromOtherTranslationUnit(app, incoming, *ipc);

    logManager.setApplicationFolder(fs::absolute("ApplicationLogs"));
    for (int i = 0; i < 500; ++i)
    {
        const auto text = "shutdown-log-" + std::to_string(i);
        app.recordEngineLog("INF", 0, {}, text.c_str(), nullptr);
    }
    auto shuttingDown = std::async(std::launch::async, [&] { ipc.reset(); });
    assert(shuttingDown.wait_for(100ms) == std::future_status::timeout);
    release.set_value();
    assert(shuttingDown.wait_for(10s) == std::future_status::ready);
    shuttingDown.get();

    assert(!fs::exists("Pending.fry"));
    assert(fs::is_regular_file("Pending/Pending.sqlite"));
    assert(!fs::exists("Pending.lock"));
    assert(threads.runningNames().empty());
    fray::logs::Query logged;
    logged.contains = "shutdown-log-";
    logged.limit = 1000;
    fray::logs::LogStore persistedLogs;
    persistedLogs.setApplicationFolder(fs::absolute("ApplicationLogs"));
    assert(persistedLogs.page(logged).entries.size() == 500);
    assert(openProjectForTest(app, "AfterShutdown.fry") == fray::errors::FAILED_OPEN_PROJECT);
}
