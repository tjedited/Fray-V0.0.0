#include "project_open_test_helper.hpp"
#include "manager_close_test_helper.hpp"
#include "fray/ipc_manager.hpp"

#include <array>
#include <cassert>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <thread>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

/** @brief Advances local shutdown until all managed workers finish. @param app Manager being shut down. */
static void finishForTest(
    fray::FrayManager& app)
{
    app.requestShutdown();
    const auto deadline = std::chrono::steady_clock::now() + 10s;
    while (app.advanceShutdown() != fray::FrayManager::ShutdownPhase::ready &&
           std::chrono::steady_clock::now() < deadline)
        std::this_thread::sleep_for(5ms);
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::ready);
}

/** @brief Sends a packaging preference change for one project identity. @param app Manager to dispatch through. @param ipc IPC manager. @param id Project identity. @param value Desired preference. */
static void changePackage(
    fray::FrayManager& app,
    fray::ipc::IPCManager& ipc,
    const std::string& id,
    bool value)
{
    fray::ProjectPreferenceChange change;
    change.set_id(id);
    change.set_package_on_close(value);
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
    app.handleApplicationMessage(incoming, ipc);
}

/** @brief Waits for a project preference on its local worker. @param project Open project. @param expected Expected value. */
static void waitForPackage(
    fray::ProjectManager& project,
    bool expected)
{
    const auto deadline = std::chrono::steady_clock::now() + 10s;
    bool value = !expected;
    do
    {
        assert(project.get("project.preferences.packageOnClose", value) == fray::errors::NONE);
        if (value == expected) return;
        std::this_thread::sleep_for(5ms);
    } while (std::chrono::steady_clock::now() < deadline);
    assert(value == expected);
}

/** @brief Verifies shutdown snapshots, restoration, ordering, and missing/conflicting paths. */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const auto root = fs::absolute(argv[1]);
    const auto first = (root / "First").string();
    const auto renamed = (root / "Renamed").string();
    const auto second = (root / "Second").string();
    std::string firstId;
    std::string secondId;
    {
        const auto failureRoot = root / "restore-failures";
        assert(fs::create_directory(failureRoot));
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "FailureApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(failureRoot);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(failureRoot / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        fray::ipc::TCPServerSP server;
        assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server) == fray::errors::NONE);
        const F_ushort port = server->port();
        ipc.start();

        assert(app.restoreProjects() == fray::errors::NONE);
        assert(app.set("application.preferences.reopenProjectsOnLaunch", true) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);
        assert(app.set("application.session.lastOpenProjects", fray::state::StateManager::Binary{0xff}) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::FAILED_LOAD_STATE);

        boost::asio::io_context io;
        boost::asio::ip::tcp::socket socket(io);
        socket.connect({boost::asio::ip::make_address("127.0.0.1"), port});
        fray::message::Prefix prefix;
        prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
        prefix.senderId = fray::message::MAIN_WINDOW_ID;
        prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
        prefix.operationId = fray::MSG_READY;
        prefix.category = fray::MESSAGE_CATEGORY_MESSAGE;
        fray::Header header;
        std::vector<F_uchar> ready;
        assert(fray::message::buildFrame(prefix, header, nullptr, 0, ready) == fray::errors::NONE);
        boost::asio::write(socket, boost::asio::buffer(ready));
        socket.non_blocking(true);

        fray::ProjectSession invalidSession;
        auto* invalidProject = invalidSession.add_projects();
        invalidProject->set_id("invalid");
        invalidProject->set_path("relative");
        invalidSession.set_active_id("invalid");
        const auto invalidBytes = invalidSession.SerializeAsString();
        assert(app.set("application.session.lastOpenProjects",
                       fray::state::StateManager::Binary(invalidBytes.begin(), invalidBytes.end())) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::FAILED_LOAD_STATE);

        const auto missing = (failureRoot / "Missing").string();
        fray::ProjectSession session;
        auto* project = session.add_projects();
        project->set_id("missing-id");
        project->set_path(missing);
        session.set_active_id("missing-id");
        const auto bytes = session.SerializeAsString();
        assert(app.set("application.session.lastOpenProjects",
                       fray::state::StateManager::Binary(bytes.begin(), bytes.end())) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);

        std::vector<F_uchar> pending;
        std::vector<std::string> paths;
        const auto deadline = std::chrono::steady_clock::now() + 10s;
        auto quietDeadline = deadline;
        while (std::chrono::steady_clock::now() < deadline &&
               (paths.size() < 3 || std::chrono::steady_clock::now() < quietDeadline))
        {
            std::array<F_uchar, 8192> buffer{};
            boost::system::error_code error;
            const auto count = socket.read_some(boost::asio::buffer(buffer), error);
            assert(!error || error == boost::asio::error::would_block || error == boost::asio::error::try_again);
            pending.insert(pending.end(), buffer.begin(), buffer.begin() + count);
            while (pending.size() >= fray::message::PREFIX_SIZE)
            {
                fray::message::Prefix received;
                assert(fray::message::decodePrefix(pending.data(), pending.size(), received) == fray::errors::NONE);
                const auto length = fray::message::PREFIX_SIZE + received.length;
                if (pending.size() < length) break;
                if (received.category == fray::MESSAGE_CATEGORY_COMMAND &&
                    received.operationId == fray::COMMAND_PROJECT_CREATE_RESULT)
                {
                    assert(received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER &&
                           received.destinationId == fray::message::MAIN_WINDOW_ID);
                    auto frame = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                    fray::message::InData incoming;
                    assert(fray::message::parseFrame(frame, incoming) == fray::errors::NONE);
                    fray::ProjectCreateResult response;
                    assert(response.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())));
                    assert(response.request_id() == 0 && !response.error().empty());
                    paths.push_back(response.path());
                    if (paths.size() == 3)
                        quietDeadline = std::chrono::steady_clock::now() + 250ms;
                }
                pending.erase(pending.begin(), pending.begin() + length);
            }
            std::this_thread::sleep_for(1ms);
        }
        assert(paths.size() == 3 && paths[0].empty() && paths[1].empty() && paths[2] == missing);
        ipc.shutdown();
        app.shutdown();
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "RestoreApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.set("application.preferences.reopenProjectsOnLaunch", true) == fray::errors::NONE);
        assert(openProjectForTest(app, first) == fray::errors::NONE);
        assert(openProjectForTest(app, second) == fray::errors::NONE);
        firstId = app.project(first).id();
        secondId = app.project(second).id();
        assert(app.project(second).set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(app.project(first).rename("Renamed") == fray::errors::NONE);
        finishForTest(app);
        fray::state::StateManager::Binary bytes;
        assert(app.get("application.session.lastOpenProjects", bytes) == fray::errors::NONE);
        fray::ProjectSession session;
        assert(session.ParseFromArray(bytes.data(), static_cast<int>(bytes.size())));
        assert(session.projects_size() == 2);
        assert(session.projects(0).id() == firstId && session.projects(0).path() == renamed);
        assert(session.projects(1).id() == secondId && session.active_id() == secondId);
        assert(fs::is_regular_file(root / "Second.fry"));
        assert(fs::is_regular_file(root / "Renamed" / "Renamed.sqlite"));
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "RestoreApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);
        assert(projectOpenResultForTest(app, renamed) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, second) == fray::errors::NONE);
        assert(app.project(renamed).id() == firstId && app.project(second).id() == secondId);
        changePackage(app, ipc, firstId, true);
        bool value = true;
        assert(app.project(renamed).get("project.preferences.packageOnClose", value) == fray::errors::NONE && !value);
        changePackage(app, ipc, secondId, false);
        waitForPackage(app.project(second), false);
        finishForTest(app);
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "RestoreApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.openProject(second, fray::files::ConflictChoice::Ask, true,
                               fray::files::OpenMode::OpenExisting, std::nullopt, 1) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, second) == fray::errors::NONE);
        assert(app.openProject(renamed, fray::files::ConflictChoice::Ask, true,
                               fray::files::OpenMode::OpenExisting, std::nullopt, 0) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, renamed) == fray::errors::NONE);
        changePackage(app, ipc, secondId, true);
        waitForPackage(app.project(second), true);
        const auto user = (root / "User").string();
        assert(openProjectForTest(app, user) == fray::errors::NONE);
        const auto userId = app.project(user).id();
        const auto late = (root / "Late").string();
        assert(app.openProject(late) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, late) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, late) == fray::errors::NONE);
        assert(app.openProject(late, fray::files::ConflictChoice::Ask, true,
                               fray::files::OpenMode::OpenExisting, std::nullopt, 2) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, late) == fray::errors::NONE);
        changePackage(app, ipc, userId, true);
        waitForPackage(app.project(user), true);
        finishForTest(app);
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "RestoreApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        fray::ProjectSession session;
        auto* entry = session.add_projects();
        entry->set_id("unexpected-id");
        entry->set_path(renamed);
        session.set_active_id("unexpected-id");
        const auto serialized = session.SerializeAsString();
        assert(app.set("application.session.lastOpenProjects",
                       fray::state::StateManager::Binary(serialized.begin(), serialized.end())) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);
        assert(projectOpenResultForTest(app, renamed) == fray::errors::FAILED_OPEN_PROJECT);
        assert(fs::is_regular_file(root / "Renamed" / "Renamed.sqlite"));
        bool rejected = false;
        try { app.project(renamed); } catch (const std::out_of_range&) { rejected = true; }
        assert(rejected);
        finishForTest(app);
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "RestoreApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        const auto missing = (root / "Missing").string();
        const auto conflict = (root / "Conflict").string();
        assert(fs::create_directory(conflict));
        std::ofstream(conflict + ".fry") << "archive";
        fray::ProjectSession session;
        auto* entry = session.add_projects();
        entry->set_id("missing-id");
        entry->set_path(missing);
        entry = session.add_projects();
        entry->set_id("conflict-id");
        entry->set_path(conflict);
        session.set_active_id("conflict-id");
        const auto serialized = session.SerializeAsString();
        assert(app.set("application.session.lastOpenProjects",
                       fray::state::StateManager::Binary(serialized.begin(), serialized.end())) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);
        assert(projectOpenResultForTest(app, missing) == fray::errors::PROJECT_NOT_FOUND);
        assert(projectOpenResultForTest(app, conflict) == fray::errors::PROJECT_CONFLICT);
        assert(!fs::exists(missing) && fs::is_directory(conflict) && fs::is_regular_file(conflict + ".fry"));
        finishForTest(app);
    }
    const auto duplicateRoot = root / "duplicates";
    assert(fs::create_directory(duplicateRoot));
    const auto original = (duplicateRoot / "Original").string();
    const auto copy = (duplicateRoot / "Copy").string();
    const auto concurrentCopy = (duplicateRoot / "Concurrent").string();
    const auto rejectedCopy = (duplicateRoot / "Rejected").string();
    std::string originalId;
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "DuplicateApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(duplicateRoot);
        assert(app.init() == fray::errors::NONE);
        logManager.setApplicationFolder(duplicateRoot / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(openProjectForTest(app, original) == fray::errors::NONE);
        originalId = app.project(original).id();
        finishForTest(app);
    }
    assert(fs::create_directory(copy));
    assert(fs::create_directory(concurrentCopy));
    assert(fs::create_directory(rejectedCopy));
    assert(fs::copy_file(fs::path(original) / "Original.sqlite", fs::path(copy) / "Copy.sqlite"));
    assert(fs::copy_file(fs::path(original) / "Original.sqlite", fs::path(concurrentCopy) / "Concurrent.sqlite"));
    assert(fs::copy_file(fs::path(original) / "Original.sqlite", fs::path(rejectedCopy) / "Rejected.sqlite"));
    {
        sqlite3* database = nullptr;
        assert(sqlite3_open((fs::path(rejectedCopy) / "Rejected.sqlite").string().c_str(), &database) == SQLITE_OK);
        assert(sqlite3_exec(database, "CREATE TRIGGER reject_identity BEFORE UPDATE ON fray_state_46726179 "
                                    "WHEN OLD.key = 'project.info.id' BEGIN SELECT RAISE(ABORT, 'blocked'); END",
                            nullptr, nullptr, nullptr) == SQLITE_OK);
        assert(sqlite3_close(database) == SQLITE_OK);
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "DuplicateApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(duplicateRoot);
        assert(app.init() == fray::errors::NONE);
        logManager.setApplicationFolder(duplicateRoot / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(openProjectForTest(app, original) == fray::errors::NONE);
        assert(app.openProject(rejectedCopy) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, rejectedCopy) == fray::errors::FAILED_SAVE_STATE);
        assert(fs::is_regular_file(fs::path(rejectedCopy) / "Rejected.sqlite"));
        assert(!fs::exists(rejectedCopy + ".fry"));
        assert(app.openProject(copy) == fray::errors::NONE);
        assert(app.openProject(concurrentCopy) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, copy) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, concurrentCopy) == fray::errors::NONE);
        const auto copyId = app.project(copy).id();
        const auto concurrentId = app.project(concurrentCopy).id();
        assert(app.project(original).id() == originalId);
        assert(copyId != originalId && concurrentId != originalId && copyId != concurrentId);
        std::string persisted;
        assert(app.project(copy).get("project.info.id", persisted) == fray::errors::NONE && persisted == copyId);
        assert(app.project(concurrentCopy).get("project.info.id", persisted) == fray::errors::NONE && persisted == concurrentId);
        finishForTest(app);
    }
    {
        sqlite3* database = nullptr;
        sqlite3_stmt* statement = nullptr;
        assert(sqlite3_open((fs::path(copy) / "Copy.sqlite").string().c_str(), &database) == SQLITE_OK);
        assert(sqlite3_prepare_v2(database, "UPDATE fray_state_46726179 SET value = ? WHERE key = 'project.info.id'",
                                  -1, &statement, nullptr) == SQLITE_OK);
        assert(sqlite3_bind_text(statement, 1, originalId.c_str(), -1, SQLITE_TRANSIENT) == SQLITE_OK);
        assert(sqlite3_step(statement) == SQLITE_DONE);
        assert(sqlite3_finalize(statement) == SQLITE_OK);
        assert(sqlite3_close(database) == SQLITE_OK);
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads, "DuplicateApplication");
        app.setTestLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        app.setIPCManager(ipc);
        app.setApplicationStateFolder(duplicateRoot);
        assert(app.init() == fray::errors::NONE);
        assert(ipc.init() == fray::errors::NONE);
        logManager.setApplicationFolder(duplicateRoot / "logs");
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.set("application.preferences.reopenProjectsOnLaunch", true) == fray::errors::NONE);
        fray::ProjectSession session;
        for (const auto& path : {original, copy})
        {
            auto* entry = session.add_projects();
            entry->set_id(originalId);
            entry->set_path(path);
        }
        session.set_active_id(originalId);
        const auto serialized = session.SerializeAsString();
        assert(app.set("application.session.lastOpenProjects",
                       fray::state::StateManager::Binary(serialized.begin(), serialized.end())) == fray::errors::NONE);
        assert(app.restoreProjects() == fray::errors::NONE);
        assert(projectOpenResultForTest(app, original) == fray::errors::NONE);
        assert(projectOpenResultForTest(app, copy) == fray::errors::NONE);
        assert(app.project(original).id() != app.project(copy).id());
        changePackage(app, ipc, app.project(copy).id(), true);
        waitForPackage(app.project(copy), true);
        finishForTest(app);
    }
}
