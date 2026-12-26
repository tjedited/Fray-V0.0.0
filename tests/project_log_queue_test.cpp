#include "manager_close_test_helper.hpp"
#include "project_close_test_helper.hpp"
#include "project_open_test_helper.hpp"
#include "project_rename_test_helper.hpp"
#include "fray/ipc_manager.hpp"

#include <sqlite3.h>
#include <zip.h>

#include <atomic>
#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <future>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace fs = std::filesystem;
using namespace std::chrono_literals;
using fray::logs::LogSource;
using fray::logs::LogSourceKind;

struct Stall
{
    std::atomic<bool> armed{false};
    std::promise<void> entered;
    std::shared_future<void> release;
};

static std::atomic<Stall*> stall{nullptr};

/** @brief Temporarily blocks an armed SQLite log operation for the concurrency test. */
static int pauseLog(
    void*)
{
    Stall* current = stall.load();
    if (current && current->armed.exchange(false))
    {
        current->entered.set_value();
        current->release.wait();
    }
    return 0;
}

/** @brief Installs the progress hook on log databases opened by the test. */
static int installProgress(
    sqlite3* database,
    char**,
    const sqlite3_api_routines*)
{
    const char* path = sqlite3_db_filename(database, "main");
    if (path && (std::strstr(path, "/logs/") || std::strstr(path, "/Choice/Choice.sqlite") ||
                 std::strstr(path, "/Opening/Opening.sqlite") ||
                 std::strstr(path, "/ShutdownOpening/ShutdownOpening.sqlite")))
        sqlite3_progress_handler(database, 1, pauseLog, nullptr);
    return SQLITE_OK;
}

/**
 * @brief Extracts a project's archived log database for inspection.
 * @param archivePath Project archive.
 * @param output Destination for the SQLite file.
 */
static void extractLog(
    const fs::path& archivePath,
    const fs::path& output)
{
    int error = 0;
    zip_t* archive = zip_open(archivePath.string().c_str(), ZIP_RDONLY, &error);
    assert(archive);
    zip_int64_t index = -1;
    const auto count = zip_get_num_entries(archive, 0);
    for (zip_int64_t i = 0; i < count; ++i)
    {
        const std::string name = zip_get_name(archive, i, 0);
        assert(name.find("-wal") == std::string::npos && name.find("-shm") == std::string::npos);
        if (name.find("logs/session-") != std::string::npos && fs::path(name).extension() == ".sqlite")
            index = i;
    }
    assert(index >= 0);
    zip_stat_t stat;
    assert(zip_stat_index(archive, index, 0, &stat) == 0);
    zip_file_t* file = zip_fopen_index(archive, index, 0);
    assert(file);
    std::vector<char> bytes(static_cast<std::size_t>(stat.size));
    std::size_t offset = 0;
    while (offset < bytes.size())
    {
        const auto read = zip_fread(file, bytes.data() + offset, bytes.size() - offset);
        assert(read > 0);
        offset += static_cast<std::size_t>(read);
    }
    assert(zip_fclose(file) == 0);
    assert(zip_close(archive) == 0);
    std::ofstream out(output, std::ios::binary);
    out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    assert(out.good());
}

/**
 * @brief Checks whether an extracted log database contains an exact message.
 * @param databasePath SQLite file to query.
 * @param text Expected log text.
 * @return True if the entry is present.
 */
static bool contains(
    const fs::path& databasePath,
    const std::string& text)
{
    sqlite3* database = nullptr;
    assert(sqlite3_open_v2(databasePath.string().c_str(), &database, SQLITE_OPEN_READONLY, nullptr) == SQLITE_OK);
    sqlite3_stmt* statement = nullptr;
    assert(sqlite3_prepare_v2(database, "SELECT 1 FROM log WHERE text = ?", -1, &statement, nullptr) == SQLITE_OK);
    assert(sqlite3_bind_text(statement, 1, text.c_str(), -1, SQLITE_TRANSIENT) == SQLITE_OK);
    const bool found = sqlite3_step(statement) == SQLITE_ROW;
    assert(sqlite3_finalize(statement) == SQLITE_OK);
    assert(sqlite3_close(database) == SQLITE_OK);
    return found;
}

/**
 * @brief Records a project-targeted layout command without sending a Console entry.
 * @param app Engine manager receiving the command.
 * @param ipc IPC manager passed to the command recorder.
 * @param target Project path in the message header.
 * @param messageId Sender-local ID used to distinguish the log row.
 */
static void recordLayoutCommand(
    fray::FrayManager& app,
    fray::ipc::IPCManager& ipc,
    const std::string& target,
    std::uint64_t messageId)
{
    fray::message::InData incoming;
    incoming.prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    incoming.prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    incoming.prefix.operationId = fray::COMMAND_LAYOUT_CHANGED;
    incoming.prefix.uid = fray::identity::generate();
    incoming.header.set_target_project(target);
    incoming.header.set_message_id(messageId);
    incoming.header.set_flags(fray::MESSAGE_FLAG_NO_CONSOLE);
    app.recordCommand(incoming, ipc, true);
}

/** @brief Tests independent project logging and the archive close barrier. */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const fs::path root = fs::absolute(argv[1]);
    std::promise<void> release;
    Stall state;
    state.release = release.get_future().share();
    stall = &state;
    if (sqlite3_auto_extension(reinterpret_cast<void (*)(void)>(installProgress)) != SQLITE_OK)
    {
        std::fprintf(stderr, "SQLite auto extensions are unavailable; project log stall test skipped.\n");
        return 0;
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        fray::ipc::IPCManager ipc(app);
        assert(ipc.init() == fray::errors::NONE);
        std::mutex statusMutex;
        fray::ProjectClosingStatuses currentStatus;
        app.setClosingNotifier([&](const fray::ProjectClosingStatuses& status)
        {
            std::lock_guard<std::mutex> lock(statusMutex);
            currentStatus = status;
        });
        logManager.setApplicationFolder(root / "app-logs");
        assert(openProjectForTest(app, (root / "Blocked").string()) == fray::errors::NONE);
        assert(openProjectForTest(app, (root / "Independent").string()) == fray::errors::NONE);
        const auto blockedId = app.project("Blocked").id();
        const auto independentId = app.project("Independent").id();
        state.armed = true;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, blockedId},
                            "queued before packaging", nullptr);
        assert(state.entered.get_future().wait_for(5s) == std::future_status::ready);

        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, independentId},
                            "independent project log", nullptr);
        auto& blocked = app.project("Blocked");
        auto& independent = app.project("Independent");
        assert(blocked.close(true) == fray::errors::NONE);
        assert(independent.close() == fray::errors::NONE);
        assert(projectCloseResultForTest(independent) == fray::errors::NONE);
        const auto blockedStatus = blocked.closeStatus();
        assert(blockedStatus && blockedStatus->closing && !blockedStatus->result);
        assert(fs::is_directory(root / "Blocked") && !fs::exists(root / "Blocked.fry"));
        {
            std::lock_guard<std::mutex> lock(statusMutex);
            assert(currentStatus.projects_size() == 1 && currentStatus.projects(0).id() == blockedId);
        }
        std::promise<F_err> stateWritten;
        auto stateResult = stateWritten.get_future();
        std::thread stateWriter([&]
        {
            stateWritten.set_value(app.project("Blocked").set("project.test.duringLogClose", true));
        });
        const auto writeStatus = stateResult.wait_for(5s);
        if (writeStatus != std::future_status::ready)
            release.set_value();
        stateWriter.join();
        assert(writeStatus == std::future_status::ready);
        assert(stateResult.get() == fray::errors::NONE);
        assert(app.project("Blocked").rename("CannotRenameWhileClosing") == fray::errors::FAILED_RENAME_PROJECT);
        release.set_value();
        assert(projectCloseResultForTest(blocked) == fray::errors::NONE);
        {
            std::lock_guard<std::mutex> lock(statusMutex);
            assert(currentStatus.projects_size() == 0);
        }
        extractLog(root / "Blocked.fry", root / "archived-log.sqlite");
        assert(contains(root / "archived-log.sqlite", "queued before packaging"));

        assert(openProjectForTest(app, (root / "BeforeRename").string()) == fray::errors::NONE);
        auto& renamed = app.project("BeforeRename");
        const auto renamedId = renamed.id();
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, renamedId},
                            "before project rename", nullptr);
        assert(renamed.set("project.info.name", "AfterRename") == fray::errors::NONE);
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, renamedId},
                            "after project rename", nullptr);
        assert(closeProjectForTest(renamed, true) == fray::errors::NONE);
        assert(projectRenameResultForTest(renamed) == fray::errors::NONE);
        extractLog(root / "AfterRename.fry", root / "renamed-log.sqlite");
        assert(contains(root / "renamed-log.sqlite", "before project rename"));
        assert(contains(root / "renamed-log.sqlite", "after project rename"));

        assert(openProjectForTest(app, (root / "CommandBefore").string()) == fray::errors::NONE);
        auto& commandProject = app.project("CommandBefore");
        recordLayoutCommand(app, ipc, (root / "CommandBefore").string(), 101);
        assert(commandProject.rename("CommandAfter") == fray::errors::NONE);
        assert(projectRenameResultForTest(commandProject) == fray::errors::NONE);
        recordLayoutCommand(app, ipc, (root / "CommandAfter").string(), 102);
        assert(closeProjectForTest(commandProject, true) == fray::errors::NONE);
        extractLog(root / "CommandAfter.fry", root / "command-rename-log.sqlite");
        assert(contains(root / "command-rename-log.sqlite",
            "Command COMMAND_LAYOUT_CHANGED from Electron Renderer to Engine: message_id=101 payload_bytes=0."));
        assert(contains(root / "command-rename-log.sqlite",
            "Command COMMAND_LAYOUT_CHANGED from Electron Renderer to Engine: message_id=102 payload_bytes=0."));

        fs::create_directories(root / "FirstParent");
        fs::create_directories(root / "SecondParent");
        const auto firstPath = root / "FirstParent" / "SameName";
        const auto secondPath = root / "SecondParent" / "SameName";
        assert(openProjectForTest(app, firstPath.string()) == fray::errors::NONE);
        assert(openProjectForTest(app, secondPath.string()) == fray::errors::NONE);
        recordLayoutCommand(app, ipc, firstPath.string(), 104);
        recordLayoutCommand(app, ipc, secondPath.string(), 105);
        assert(closeProjectForTest(app.project(firstPath.string()), true) == fray::errors::NONE);
        assert(closeProjectForTest(app.project(secondPath.string()), true) == fray::errors::NONE);
        extractLog(root / "FirstParent" / "SameName.fry", root / "first-command-log.sqlite");
        extractLog(root / "SecondParent" / "SameName.fry", root / "second-command-log.sqlite");
        const std::string firstCommand = "Command COMMAND_LAYOUT_CHANGED from Electron Renderer to Engine: message_id=104 payload_bytes=0.";
        const std::string secondCommand = "Command COMMAND_LAYOUT_CHANGED from Electron Renderer to Engine: message_id=105 payload_bytes=0.";
        assert(contains(root / "first-command-log.sqlite", firstCommand));
        assert(!contains(root / "first-command-log.sqlite", secondCommand));
        assert(contains(root / "second-command-log.sqlite", secondCommand));
        assert(!contains(root / "second-command-log.sqlite", firstCommand));

        assert(openProjectForTest(app, (root / "RenameStalled").string()) == fray::errors::NONE);
        assert(openProjectForTest(app, (root / "RenameIndependent").string()) == fray::errors::NONE);
        auto& stalledRename = app.project("RenameStalled");
        const auto stalledRenameId = stalledRename.id();
        std::promise<void> releaseRename;
        Stall renameState;
        renameState.release = releaseRename.get_future().share();
        renameState.armed = true;
        stall = &renameState;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, stalledRenameId},
                            "before stalled rename", nullptr);
        assert(renameState.entered.get_future().wait_for(5s) == std::future_status::ready);
        std::promise<F_err> queuedRename;
        auto renameDispatch = queuedRename.get_future();
        std::thread renameCaller([&] { queuedRename.set_value(stalledRename.rename("RenameFinished")); });
        const auto dispatchStatus = renameDispatch.wait_for(2s);
        if (dispatchStatus != std::future_status::ready)
            releaseRename.set_value();
        renameCaller.join();
        assert(dispatchStatus == std::future_status::ready);
        assert(renameDispatch.get() == fray::errors::NONE);
        const auto pendingRename = stalledRename.renameStatus();
        assert(pendingRename && pendingRename->renaming && !pendingRename->result);
        assert(stalledRename.rename("AnotherName") == fray::errors::FAILED_RENAME_PROJECT);
        assert(stalledRename.rename("RenameStalled") == fray::errors::FAILED_RENAME_PROJECT);
        assert(stalledRename.set("project.test.duringRename", true) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "RenameIndependent") == fray::errors::NONE);
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, stalledRenameId},
                            "during stalled rename", nullptr);
        fs::rename(root / "RenameStalled", root / "RenameMovedExternally");
        assert(stalledRename.close(true) == fray::errors::NONE);
        const auto pendingRenameClose = stalledRename.closeStatus();
        assert(pendingRenameClose && pendingRenameClose->closing && !pendingRenameClose->result);
        assert(fs::is_directory(root / "RenameMovedExternally") && !fs::exists(root / "RenameFinished.fry"));
        releaseRename.set_value();
        assert(projectRenameResultForTest(stalledRename) == fray::errors::NONE);
        assert(projectCloseResultForTest(stalledRename) == fray::errors::NONE);
        extractLog(root / "RenameFinished.fry", root / "stalled-rename-log.sqlite");
        assert(contains(root / "stalled-rename-log.sqlite", "before stalled rename"));
        assert(contains(root / "stalled-rename-log.sqlite", "during stalled rename"));

        assert(openProjectForTest(app, (root / "WatchedStart").string()) == fray::errors::NONE);
        auto& watchedRename = app.project("WatchedStart");
        const auto watchedId = watchedRename.id();
        std::promise<void> releaseWatchedRename;
        Stall watchedState;
        watchedState.release = releaseWatchedRename.get_future().share();
        watchedState.armed = true;
        stall = &watchedState;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, watchedId},
                            "before watched rename", nullptr);
        assert(watchedState.entered.get_future().wait_for(5s) == std::future_status::ready);
        fs::rename(root / "WatchedStart", root / "WatchedMiddle");
        assert(watchedRename.refreshFiles() == fray::errors::NONE);
        const auto watchedPending = watchedRename.renameStatus();
        assert(watchedPending && watchedPending->renaming && !watchedPending->result);
        fs::rename(root / "WatchedMiddle", root / "WatchedFinal");
        assert(watchedRename.close(true) == fray::errors::NONE);
        releaseWatchedRename.set_value();
        assert(projectRenameResultForTest(watchedRename) == fray::errors::NONE);
        assert(projectCloseResultForTest(watchedRename) == fray::errors::NONE);
        extractLog(root / "WatchedFinal.fry", root / "watched-rename-log.sqlite");
        assert(contains(root / "watched-rename-log.sqlite", "before watched rename"));

        assert(openProjectForTest(app, (root / "DatabaseStart").string()) == fray::errors::NONE);
        auto& watchedDatabase = app.project("DatabaseStart");
        const auto databaseId = watchedDatabase.id();
        std::promise<void> releaseDatabaseRename;
        Stall databaseState;
        databaseState.release = releaseDatabaseRename.get_future().share();
        databaseState.armed = true;
        stall = &databaseState;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, databaseId},
                            "before watched database rename", nullptr);
        assert(databaseState.entered.get_future().wait_for(5s) == std::future_status::ready);
        fs::rename(root / "DatabaseStart" / "DatabaseStart.sqlite", root / "DatabaseStart" / "DatabaseMiddle.sqlite");
        assert(watchedDatabase.refreshFiles() == fray::errors::NONE);
        const auto databasePending = watchedDatabase.renameStatus();
        assert(databasePending && databasePending->renaming && !databasePending->result);
        fs::rename(root / "DatabaseStart" / "DatabaseMiddle.sqlite", root / "DatabaseStart" / "DatabaseFinal.sqlite");
        assert(watchedDatabase.close(true) == fray::errors::NONE);
        releaseDatabaseRename.set_value();
        assert(projectRenameResultForTest(watchedDatabase) == fray::errors::NONE);
        assert(projectCloseResultForTest(watchedDatabase) == fray::errors::NONE);
        extractLog(root / "DatabaseFinal.fry", root / "database-rename-log.sqlite");
        assert(contains(root / "database-rename-log.sqlite", "before watched database rename"));

        assert(openProjectForTest(app, (root / "BothStart").string()) == fray::errors::NONE);
        auto& watchedBoth = app.project("BothStart");
        const auto bothId = watchedBoth.id();
        std::promise<void> releaseBothRename;
        Stall bothState;
        bothState.release = releaseBothRename.get_future().share();
        bothState.armed = true;
        stall = &bothState;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, bothId},
                            "before watched folder and database rename", nullptr);
        assert(bothState.entered.get_future().wait_for(5s) == std::future_status::ready);
        fs::rename(root / "BothStart" / "BothStart.sqlite", root / "BothStart" / "BothDatabase.sqlite");
        assert(watchedBoth.refreshFiles() == fray::errors::NONE);
        const auto bothPending = watchedBoth.renameStatus();
        assert(bothPending && bothPending->renaming && !bothPending->result);
        fs::rename(root / "BothStart", root / "BothFolder");
        assert(watchedBoth.close(true) == fray::errors::NONE);
        releaseBothRename.set_value();
        assert(projectRenameResultForTest(watchedBoth) == fray::errors::NONE);
        assert(projectCloseResultForTest(watchedBoth) == fray::errors::NONE);
        extractLog(root / "BothFolder.fry", root / "both-rename-log.sqlite");
        assert(contains(root / "both-rename-log.sqlite", "before watched folder and database rename"));

        assert(openProjectForTest(app, (root / "LogOpeningIndependent").string()) == fray::errors::NONE);
        std::promise<void> releaseLogOpening;
        Stall logOpeningState;
        logOpeningState.release = releaseLogOpening.get_future().share();
        logOpeningState.armed = true;
        stall = &logOpeningState;
        const auto logOpeningFolder = root / "LogOpening";
        assert(app.openProject(logOpeningFolder.string()) == fray::errors::NONE);
        assert(logOpeningState.entered.get_future().wait_for(5s) == std::future_status::ready);
        std::promise<F_err> independentClose;
        auto independentCloseResult = independentClose.get_future();
        std::thread independentCloser([&]
        {
            independentClose.set_value(closeManagedProjectForTest(app, "LogOpeningIndependent"));
        });
        const auto independentCloseState = independentCloseResult.wait_for(5s);
        if (independentCloseState == std::future_status::ready)
        {
            const auto pendingOpen = app.openingStatus(logOpeningFolder.string());
            assert(pendingOpen && !pendingOpen->result);
            const auto openingId = app.project("LogOpening").id();
            app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, openingId},
                                "during log opening", nullptr);
            recordLayoutCommand(app, ipc, logOpeningFolder.string(), 103);
            app.requestCloseProject("LogOpening", true, {});
            const auto pendingLogOpeningClose = app.closeStatus("LogOpening");
            assert(pendingLogOpeningClose && pendingLogOpeningClose->closing && !pendingLogOpeningClose->result);
        }
        releaseLogOpening.set_value();
        independentCloser.join();
        assert(independentCloseState == std::future_status::ready);
        assert(independentCloseResult.get() == fray::errors::NONE);
        assert(projectOpenResultForTest(app, logOpeningFolder.string()) == fray::errors::NONE);
        assert(managedCloseResultForTest(app, "LogOpening") == fray::errors::NONE);
        extractLog(root / "LogOpening.fry", root / "log-opening.sqlite");
        assert(contains(root / "log-opening.sqlite", "during log opening"));
        assert(contains(root / "log-opening.sqlite",
            "Command COMMAND_LAYOUT_CHANGED from Electron Renderer to Engine: message_id=103 payload_bytes=0."));

        const auto choiceFolder = root / "Choice";
        fs::create_directories(choiceFolder);
        for (const char* name : {"one.sqlite", "two.sqlite"})
        {
            sqlite3* database = nullptr;
            assert(sqlite3_open((choiceFolder / name).string().c_str(), &database) == SQLITE_OK);
            assert(sqlite3_exec(database, "CREATE TABLE fray_state_46726179 "
                "(key TEXT PRIMARY KEY NOT NULL, type INTEGER NOT NULL, value NOT NULL)",
                nullptr, nullptr, nullptr) == SQLITE_OK);
            assert(sqlite3_close(database) == SQLITE_OK);
        }
        assert(openProjectForTest(app, choiceFolder.string()) == fray::errors::DATABASE_CONFLICT);
        std::promise<void> releaseChoice;
        Stall choiceState;
        choiceState.release = releaseChoice.get_future().share();
        choiceState.armed = true;
        stall = &choiceState;
        std::promise<F_err> queuedChoice;
        auto queuedResult = queuedChoice.get_future();
        std::thread choiceCaller([&]
        {
            queuedChoice.set_value(app.resolveDatabase("Choice", fray::DatabaseChoice::create()));
        });
        const auto enteredChoice = choiceState.entered.get_future().wait_for(5s);
        const auto returnedChoice = queuedResult.wait_for(5s);
        if (enteredChoice != std::future_status::ready || returnedChoice != std::future_status::ready)
            releaseChoice.set_value();
        choiceCaller.join();
        assert(enteredChoice == std::future_status::ready);
        assert(returnedChoice == std::future_status::ready);
        assert(queuedResult.get() == fray::errors::NONE);
        auto decision = app.openingDecisionStatus(choiceFolder.string());
        assert(decision && decision->action == fray::FrayManager::OpeningDecision::resolve && !decision->result);
        assert(app.cancelProject("Choice") == fray::errors::FAILED_OPEN_PROJECT);
        assert(openProjectForTest(app, choiceFolder.string()) == fray::errors::PROJECT_ALREADY_OPEN);
        releaseChoice.set_value();
        const auto deadline = std::chrono::steady_clock::now() + 5s;
        do
        {
            decision = app.openingDecisionStatus(choiceFolder.string());
            if (decision && decision->result)
                break;
            std::this_thread::sleep_for(10ms);
        } while (std::chrono::steady_clock::now() < deadline);
        assert(decision && decision->result && *decision->result == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "Choice") == fray::errors::NONE);

        const auto openingFolder = root / "Opening";
        std::promise<void> releaseOpening;
        Stall openingState;
        openingState.release = releaseOpening.get_future().share();
        openingState.armed = true;
        stall = &openingState;
        std::promise<F_err> queuedOpening;
        auto openingResult = queuedOpening.get_future();
        std::thread openingCaller([&] { queuedOpening.set_value(app.openProject(openingFolder.string())); });
        const auto enteredOpening = openingState.entered.get_future().wait_for(5s);
        const auto returnedOpening = openingResult.wait_for(5s);
        if (enteredOpening != std::future_status::ready || returnedOpening != std::future_status::ready)
            releaseOpening.set_value();
        openingCaller.join();
        assert(enteredOpening == std::future_status::ready);
        assert(returnedOpening == std::future_status::ready);
        assert(openingResult.get() == fray::errors::NONE);
        const auto opening = app.openingStatus(openingFolder.string());
        assert(opening && !opening->result);
        assert(app.openProject(openingFolder.string()) == fray::errors::PROJECT_ALREADY_OPEN);
        releaseOpening.set_value();
        assert(projectOpenResultForTest(app, openingFolder.string()) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "Opening") == fray::errors::NONE);
        app.setClosingNotifier({});

        assert(openProjectForTest(app, (root / "ShutdownLog").string()) == fray::errors::NONE);
        auto& shutdownProject = app.project("ShutdownLog");
        assert(shutdownProject.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        const auto shutdownId = shutdownProject.id();
        std::promise<void> releaseShutdownLog;
        Stall shutdownLogState;
        shutdownLogState.release = releaseShutdownLog.get_future().share();
        shutdownLogState.armed = true;
        stall = &shutdownLogState;
        app.recordEngineLog("INF", 0, LogSource{LogSourceKind::project, shutdownId},
                            "log before shutdown packaging", nullptr);
        assert(shutdownLogState.entered.get_future().wait_for(5s) == std::future_status::ready);
        app.requestShutdown();
        const auto shutdownDeadline = std::chrono::steady_clock::now() + 5s;
        std::optional<fray::ProjectManager::CloseStatus> shutdownStatus;
        do
        {
            app.advanceShutdown();
            shutdownStatus = app.closeStatus("ShutdownLog");
            if (shutdownStatus && shutdownStatus->closing)
                break;
            std::this_thread::sleep_for(10ms);
        } while (std::chrono::steady_clock::now() < shutdownDeadline);
        releaseShutdownLog.set_value();
        assert(shutdownStatus && shutdownStatus->closing && !shutdownStatus->result);
        const auto readyDeadline = std::chrono::steady_clock::now() + 5s;
        while (app.advanceShutdown() != fray::FrayManager::ShutdownPhase::ready &&
               std::chrono::steady_clock::now() < readyDeadline)
            std::this_thread::sleep_for(10ms);
        assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::ready);
        app.shutdown();
        extractLog(root / "ShutdownLog.fry", root / "shutdown-log.sqlite");
        assert(contains(root / "shutdown-log.sqlite", "log before shutdown packaging"));
        stall = nullptr;
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        logManager.setApplicationFolder(root / "shutdown-opening-logs");
        assert(openProjectForTest(app, (root / "ShutdownIndependent").string()) == fray::errors::NONE);
        std::promise<void> releaseOpening;
        Stall openingState;
        openingState.release = releaseOpening.get_future().share();
        openingState.armed = true;
        stall = &openingState;
        assert(app.openProject((root / "ShutdownOpening").string()) == fray::errors::NONE);
        assert(openingState.entered.get_future().wait_for(5s) == std::future_status::ready);
        std::promise<void> requested;
        auto requestReturned = requested.get_future();
        std::thread caller([&] { app.requestShutdown(); requested.set_value(); });
        const auto requestStatus = requestReturned.wait_for(5s);
        if (requestStatus != std::future_status::ready)
            releaseOpening.set_value();
        caller.join();
        assert(requestStatus == std::future_status::ready);
        const auto deadline = std::chrono::steady_clock::now() + 5s;
        std::optional<fray::ProjectManager::CloseStatus> independent;
        do
        {
            app.advanceShutdown();
            independent = app.closeStatus("ShutdownIndependent");
            if (independent && independent->result)
                break;
            std::this_thread::sleep_for(10ms);
        } while (std::chrono::steady_clock::now() < deadline);
        releaseOpening.set_value();
        assert(independent && independent->result == fray::errors::NONE);
        assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
        const auto readyDeadline = std::chrono::steady_clock::now() + 5s;
        while (app.advanceShutdown() != fray::FrayManager::ShutdownPhase::ready &&
               std::chrono::steady_clock::now() < readyDeadline)
            std::this_thread::sleep_for(10ms);
        assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::ready);
        assert(app.closeStatus("ShutdownOpening")->result == fray::errors::NONE);
        app.shutdown();
        stall = nullptr;
    }
    sqlite3_reset_auto_extension();
    stall = nullptr;
}
