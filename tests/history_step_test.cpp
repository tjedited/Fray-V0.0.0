#include "project_open_test_helper.hpp"
#include "fray/fray_manager.hpp"
#include "fray/project_message_handler.hpp"

#include <cassert>
#include <cstdio>
#include <filesystem>
#include <memory>

namespace fs = std::filesystem;

namespace
{
    fray::message::InData build(
        F_ulong command,
        fray::MessageType type,
        const google::protobuf::MessageLite& message)
    {
        fray::message::Prefix prefix;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.operationId = command;
        fray::Header header;
        header.set_target_project("Steps");
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(type);
        const std::string payload = message.SerializeAsString();
        auto bytes = std::make_shared<std::vector<F_uchar>>();
        assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()),
                                         payload.size(), *bytes) == fray::errors::NONE);
        fray::message::InData incoming;
        assert(fray::message::parseFrame(bytes, incoming) == fray::errors::NONE);
        return incoming;
    }

    fray::message::InData layout(
        std::uint64_t revision,
        const std::string& json)
    {
        fray::LayoutChanged message;
        message.set_revision(revision);
        message.set_layout(json);
        return build(fray::COMMAND_LAYOUT_CHANGED, fray::MESSAGE_TYPE_LAYOUT_CHANGED, message);
    }

    fray::message::InData step(
        fray::HistoryDirection direction,
        std::uint64_t from,
        const std::string& domain = "")
    {
        fray::HistoryStep message;
        message.set_direction(direction);
        message.set_from_revision(from);
        message.set_domain(domain);
        return build(fray::COMMAND_HISTORY_STEP, fray::MESSAGE_TYPE_HISTORY_STEP, message);
    }

    fray::HistoryRestored restored(
        const fray::ProjectMessageResult& result)
    {
        assert(result.status == fray::errors::NONE && result.response);
        assert(result.response->operation == fray::COMMAND_HISTORY_RESTORED);
        fray::HistoryRestored message;
        assert(message.ParseFromString(result.response->payload));
        return message;
    }
}

int main(int argc, char** argv)
{
    assert(argc == 2);
    fs::current_path(argv[1]);
    assert(std::freopen("step.log", "w", stdout));
    fray::threads::ThreadManager appThreads;
    fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
    fray::FrayManager app(appThreads);
    app.setTestLogManager(logManager);
    assert(app.init() == fray::errors::NONE);
    assert(openProjectForTest(app, "Steps") == fray::errors::NONE);
    auto& project = app.project("Steps");
    for (std::uint64_t revision = 1; revision <= 3; ++revision)
        assert(project.handleProjectMessage(layout(revision, "L" + std::to_string(revision))).status ==
               fray::errors::NONE);

    // Undo and redo walk the chain, and stepping past either end changes nothing.
    auto undone = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 3)));
    assert(undone.changed() && undone.revision() == 2 && undone.payload() == "L2");
    undone = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 2)));
    assert(undone.revision() == 1);
    undone = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 1)));
    assert(!undone.changed() && undone.revision() == 1);
    auto redone = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_REDO, 1)));
    assert(redone.changed() && redone.revision() == 2 && redone.payload() == "L2");

    // Recording after an undo branches; redo then follows the newest branch.
    assert(project.handleProjectMessage(layout(4, "L4")).status == fray::errors::NONE);
    restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 4)));
    redone = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_REDO, 2)));
    assert(redone.revision() == 4);
    std::optional<fray::history::Node> old;
    assert(project.history().find(fray::layoutDomain, 3, old) == fray::errors::NONE && old);

    // The renderer's revision wins over the Engine's head, and a domain-scoped step ignores other domains.
    bool created = false;
    assert(project.history().record("plugin:a", 1, "A1", created) == fray::errors::NONE);
    assert(project.history().record("plugin:a", 2, "A2", created) == fray::errors::NONE);
    auto scoped = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 4, "plugin:a")));
    assert(scoped.domain() == "plugin:a" && scoped.revision() == 1);
    auto global = restored(project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 4)));
    assert(global.domain() == fray::layoutDomain && global.revision() == 2);

    // A revision the Engine never recorded is requested from the renderer, then the step finishes on arrival.
    auto pending = project.handleProjectMessage(step(fray::HISTORY_DIRECTION_UNDO, 7));
    assert(pending.status == fray::errors::NONE && pending.response);
    assert(pending.response->operation == fray::COMMAND_HISTORY_REQUESTED);
    fray::HistoryRequested request;
    assert(request.ParseFromString(pending.response->payload));
    assert(request.after_revision() == 4 && request.through_revision() == 7 && request.id() == project.id());
    assert(!project.handleProjectMessage(layout(5, "L5")).response);
    auto finished = restored(project.handleProjectMessage(layout(7, "L7")));
    assert(finished.changed() && finished.from_revision() == 7 && finished.revision() == 5);
    assert(!project.pendingStep);
    return 0;
}
