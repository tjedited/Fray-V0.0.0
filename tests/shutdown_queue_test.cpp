#include "manager_close_test_helper.hpp"
#include "project_open_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <sqlite3.h>

#include <cassert>
#include <chrono>
#include <filesystem>
#include <future>
#include <mutex>
#include <thread>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

/** @brief Advances local shutdown until a test predicate is satisfied or the deadline expires. */
template<typename Predicate>
bool advanceUntil(
    fray::FrayManager& app,
    Predicate predicate)
{
    const auto deadline = std::chrono::steady_clock::now() + 10s;
    do
    {
        app.advanceShutdown();
        if (predicate())
            return true;
        std::this_thread::sleep_for(5ms);
    } while (std::chrono::steady_clock::now() < deadline);
    return false;
}

/** @brief Exercises independent shutdown progress, failure retry, and accepted work. */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const fs::path root = fs::absolute(argv[1]);
    fray::threads::ThreadManager appThreads;
    fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
    fray::FrayManager app(appThreads);
    app.setTestLogManager(logManager);
    assert(app.init() == fray::errors::NONE);
    logManager.setApplicationFolder(root / "app-logs");
    std::mutex snapshotMutex;
    fray::ProjectClosingStatuses snapshot;
    app.setClosingNotifier([&](const fray::ProjectClosingStatuses& statuses)
    {
        std::lock_guard<std::mutex> lock(snapshotMutex);
        snapshot = statuses;
    });

    for (const char* name : {"Blocked", "Independent", "Threaded", "Failure", "Accepted"})
        assert(openProjectForTest(app, (root / name).string()) == fray::errors::NONE);
    const auto threadedId = app.project("Threaded").id();
    assert(app.project("Failure").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
    assert(fs::create_directory(root / "Failure.fry"));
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

    std::promise<void> blockedEntered;
    std::promise<void> releaseBlocked;
    const auto blockedRelease = releaseBlocked.get_future().share();
    app.project("Blocked").setClosingCallback([&] { blockedEntered.set_value(); blockedRelease.wait(); });

    std::promise<void> threadEntered;
    std::promise<void> threadStop;
    std::promise<void> releaseThread;
    const auto threadRelease = releaseThread.get_future().share();
    app.project("Threaded").registerThread("shutdown-test", [&](fray::threads::StopToken token)
    {
        threadEntered.set_value();
        if (token.waitFor(10s))
            threadStop.set_value();
        threadRelease.wait();
    });
    assert(threadEntered.get_future().wait_for(5s) == std::future_status::ready);
    auto stopSignal = threadStop.get_future();

    std::promise<void> applicationEntered;
    std::promise<void> releaseApplication;
    const auto applicationRelease = releaseApplication.get_future().share();
    std::promise<F_err> lateDispatch;
    auto lateResult = lateDispatch.get_future();
    std::promise<F_err> acceptedClose;
    auto acceptedCloseResult = acceptedClose.get_future();
    assert(app.postApplication([&]
    {
        applicationEntered.set_value();
        applicationRelease.wait();
        app.requestCloseProject("Accepted", false, [&](const std::string&, F_err result, bool)
        {
            acceptedClose.set_value(result);
        });
        lateDispatch.set_value(app.openProject((root / "Late").string()));
    }));
    assert(applicationEntered.get_future().wait_for(5s) == std::future_status::ready);

    app.requestShutdown();
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
    assert(!app.postApplication([] {}));
    assert(app.openProject((root / "Rejected").string()) == fray::errors::FAILED_OPEN_PROJECT);
    releaseApplication.set_value();
    assert(lateResult.wait_for(5s) == std::future_status::ready);
    assert(lateResult.get() == fray::errors::NONE);
    assert(acceptedCloseResult.wait_for(5s) == std::future_status::ready);
    assert(acceptedCloseResult.get() == fray::errors::NONE);
    assert(advanceUntil(app, [&] { return app.closeStatus("Blocked").has_value(); }));
    assert(blockedEntered.get_future().wait_for(5s) == std::future_status::ready);
    assert(advanceUntil(app, [&]
    {
        const auto independent = app.closeStatus("Independent");
        const auto failed = app.closeStatus("Failure");
        const auto choice = app.openingDecisionStatus(choiceFolder.string());
        return independent && independent->result == fray::errors::NONE &&
               failed && failed->result == fray::errors::FAILED_SAVE_PROJECT &&
               choice && choice->action == fray::FrayManager::OpeningDecision::cancel &&
               choice->result == fray::errors::NONE &&
               stopSignal.wait_for(0ms) == std::future_status::ready;
    }));
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
    {
        std::lock_guard<std::mutex> lock(snapshotMutex);
        bool threadedVisible = false;
        for (const auto& project : snapshot.projects())
            threadedVisible |= project.id() == threadedId;
        assert(threadedVisible);
    }

    assert(fs::remove(root / "Failure.fry"));
    app.requestShutdown();
    assert(advanceUntil(app, [&]
    {
        const auto status = app.closeStatus("Failure");
        return status && status->result == fray::errors::NONE;
    }));
    assert(advanceUntil(app, [&]
    {
        const auto status = app.closeStatus("Late");
        return status && status->result == fray::errors::NONE;
    }));
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
    releaseBlocked.set_value();
    releaseThread.set_value();
    assert(advanceUntil(app, [&] { return app.shutdownPhase() == fray::FrayManager::ShutdownPhase::ready; }));
    {
        std::lock_guard<std::mutex> lock(snapshotMutex);
        assert(snapshot.projects_size() == 0);
    }
    app.shutdown();
}
