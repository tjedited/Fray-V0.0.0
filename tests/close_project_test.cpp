#include "manager_close_test_helper.hpp"
#include "project_open_test_helper.hpp"
#include "project_close_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <cassert>
#include <chrono>
#include <filesystem>
#include <future>
#include <mutex>
#include <thread>
#include <tuple>
#include <vector>

namespace fs = std::filesystem;

int main(int argc, char** argv)
{
    assert(argc == 2);
    const fs::path root = argv[1];
    fray::threads::ThreadManager appThreads;
    fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
    fray::FrayManager app(appThreads);
    app.setTestLogManager(logManager);
    assert(app.init() == fray::errors::NONE);
    std::mutex statusMutex;
    std::vector<fray::ProjectClosingStatuses> snapshots;
    app.setClosingNotifier([&](const fray::ProjectClosingStatuses& status)
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        snapshots.push_back(status);
    });
    auto close = [&](const std::string& target, bool package)
    {
        std::promise<std::tuple<std::string, F_err, bool>> promise;
        auto future = promise.get_future();
        app.requestCloseProject(target, package, [&](const std::string& name, F_err result, bool packaged)
        {
            promise.set_value({name, result, packaged});
        });
        return future.get();
    };

    assert(openProjectForTest(app, (root / "Async").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "Independent").string()) == fray::errors::NONE);
    const std::string asyncId = app.project("Async").id();
    std::promise<void> entered;
    std::promise<void> release;
    auto released = release.get_future().share();
    auto& asynchronous = app.project("Async");
    asynchronous.setClosingCallback([&] { entered.set_value(); released.wait(); });
    assert(asynchronous.close() == fray::errors::NONE);
    assert(entered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    const auto pendingClose = asynchronous.closeStatus();
    assert(pendingClose && pendingClose->closing && !pendingClose->result);
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        assert(snapshots.back().projects_size() == 1);
        assert(snapshots.back().projects(0).id() == asyncId);
        assert(snapshots.back().projects(0).name() == "Async");
    }
    assert(std::get<1>(close("Independent", false)) == fray::errors::NONE);
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        assert(snapshots.back().projects_size() == 1 && snapshots.back().projects(0).id() == asyncId);
    }
    release.set_value();
    assert(projectCloseResultForTest(asynchronous) == fray::errors::NONE);
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        assert(snapshots.back().projects_size() == 0);
        for (std::size_t i = 1; i < snapshots.size(); ++i)
            assert(snapshots[i].revision() > snapshots[i - 1].revision());
    }
    assert(closeManagedProjectForTest(app, "Async") == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "ManagerBlocked").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "ManagerIndependent").string()) == fray::errors::NONE);
    const auto managerId = app.project("ManagerBlocked").id();
    std::promise<void> managerEntered;
    std::promise<void> managerRelease;
    const auto managerReleased = managerRelease.get_future().share();
    app.project("ManagerBlocked").setClosingCallback([&] { managerEntered.set_value(); managerReleased.wait(); });
    assert(app.closeProject("ManagerBlocked") == fray::errors::NONE);
    assert(managerEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    const auto managerClose = app.closeStatus("ManagerBlocked");
    assert(managerClose && managerClose->closing && !managerClose->result);
    assert(app.openProject((root / "ManagerBlocked").string()) == fray::errors::PROJECT_ALREADY_OPEN);
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        assert(snapshots.back().projects_size() == 1 && snapshots.back().projects(0).id() == managerId);
    }
    assert(closeManagedProjectForTest(app, "ManagerIndependent") == fray::errors::NONE);
    assert(closeManagedProjectForTest(app, "ManagerBlocked") == fray::errors::FAILED_CLOSE_PROJECT);
    managerRelease.set_value();
    assert(managedCloseResultForTest(app, "ManagerBlocked") == fray::errors::NONE);
    const auto removedClose = app.closeStatus((root / "ManagerBlocked").string());
    assert(removedClose && !removedClose->closing && removedClose->result == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "ManagerBlocked").string()) == fray::errors::NONE);
    assert(!app.closeStatus("ManagerBlocked"));
    assert(closeManagedProjectForTest(app, "ManagerBlocked") == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "AllBlocked").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "AllIndependent").string()) == fray::errors::NONE);
    std::promise<void> allEntered;
    std::promise<void> allRelease;
    std::promise<void> independentEntered;
    const auto allReleased = allRelease.get_future().share();
    app.project("AllBlocked").setClosingCallback([&] { allEntered.set_value(); allReleased.wait(); });
    app.project("AllIndependent").setClosingCallback([&] { independentEntered.set_value(); });
    assert(app.close() == fray::errors::NONE);
    assert(allEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(independentEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    auto all = app.closeAllStatus();
    assert(all && all->closing && !all->result);
    assert(openProjectForTest(app, (root / "AllAdded").string()) == fray::errors::NONE);
    std::promise<void> addedEntered;
    app.project("AllAdded").setClosingCallback([&] { addedEntered.set_value(); });
    assert(app.close() == fray::errors::NONE);
    assert(addedEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    all = app.closeAllStatus();
    assert(all && all->closing && !all->result);
    allRelease.set_value();
    assert(closeAllResultForTest(app) == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "DiscardedFuture").string()) == fray::errors::NONE);
    std::promise<void> discardedEntered;
    std::promise<void> discardedRelease;
    std::promise<void> returned;
    const auto discardedReleased = discardedRelease.get_future().share();
    app.project("DiscardedFuture").setClosingCallback([&] { discardedEntered.set_value(); discardedReleased.wait(); });
    std::thread caller([&] { (void)app.closeProject("DiscardedFuture"); returned.set_value(); });
    assert(returned.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(discardedEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(app.close() == fray::errors::NONE);
    const auto observed = app.closeAllStatus();
    assert(observed && observed->closing && !observed->result);
    discardedRelease.set_value();
    caller.join();
    assert(closeAllResultForTest(app) == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "DiscardedAll").string()) == fray::errors::NONE);
    std::promise<void> discardedAllEntered;
    std::promise<void> discardedAllRelease;
    std::promise<void> allReturned;
    const auto discardedAllReleased = discardedAllRelease.get_future().share();
    app.project("DiscardedAll").setClosingCallback([&] { discardedAllEntered.set_value(); discardedAllReleased.wait(); });
    std::thread allCaller([&] { (void)app.close(); allReturned.set_value(); });
    assert(allReturned.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(discardedAllEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(app.close() == fray::errors::NONE);
    const auto observedAll = app.closeAllStatus();
    assert(observedAll && observedAll->closing && !observedAll->result);
    discardedAllRelease.set_value();
    allCaller.join();
    assert(closeAllResultForTest(app) == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "AllFailure").string()) == fray::errors::NONE);
    assert(app.project("AllFailure").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
    assert(fs::create_directory(root / "AllFailure.fry"));
    std::promise<void> failingEntered;
    std::promise<void> failingRelease;
    const auto failingReleased = failingRelease.get_future().share();
    app.project("AllFailure").setClosingCallback([&] { failingEntered.set_value(); failingReleased.wait(); });
    assert(app.closeProject("AllFailure") == fray::errors::NONE);
    assert(failingEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(app.close() == fray::errors::NONE);
    failingRelease.set_value();
    assert(managedCloseResultForTest(app, "AllFailure") == fray::errors::FAILED_SAVE_PROJECT);
    const auto failedClose = app.closeStatus((root / "AllFailure").string());
    assert(failedClose && !failedClose->closing && failedClose->result == fray::errors::FAILED_SAVE_PROJECT);
    assert(closeAllResultForTest(app) == fray::errors::FAILED_CLOSE_PROJECT);
    assert(app.project("AllFailure").isOpen());
    app.project("AllFailure").setClosingCallback({});
    assert(fs::remove(root / "AllFailure.fry"));
    assert(closeManagedProjectForTest(app, "AllFailure") == fray::errors::NONE);
    assert(closeAllForTest(app) == fray::errors::NONE);

    assert(std::get<1>(close("", false)) == fray::errors::PROJECT_NOT_FOUND);
    assert(openProjectForTest(app, (root / "First").string()) == fray::errors::NONE);
    bool preference = true;
    assert(app.project("First").get("project.preferences.packageOnClose", preference) == fray::errors::NONE);
    assert(!preference);
    assert(openProjectForTest(app, (root / "Second").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "Missing").string(), fray::files::ConflictChoice::Ask, false,
                           fray::files::OpenMode::OpenExisting) == fray::errors::PROJECT_NOT_FOUND);
    auto second = close("", true);
    assert(std::get<0>(second) == "Second" && std::get<1>(second) == fray::errors::NONE && std::get<2>(second));
    assert(fs::is_regular_file(root / "Second.fry") && !fs::exists(root / "Second"));
    auto first = close("", false);
    assert(std::get<0>(first) == "First" && std::get<1>(first) == fray::errors::NONE && !std::get<2>(first));
    assert(fs::is_regular_file(root / "First" / "First.sqlite") && !fs::exists(root / "First.fry"));

    assert(openProjectForTest(app, (root / "Second.fry").string()) == fray::errors::NONE);
    assert(app.project("Second").get("project.preferences.packageOnClose", preference) == fray::errors::NONE);
    assert(!preference);
    assert(app.project("Second").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
    auto preferred = close("Second", false);
    assert(std::get<1>(preferred) == fray::errors::NONE && std::get<2>(preferred));
    assert(fs::is_regular_file(root / "Second.fry") && !fs::exists(root / "Second"));

    assert(openProjectForTest(app, (root / "First").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "Second.fry").string()) == fray::errors::NONE);
    auto targeted = close("First", false);
    assert(std::get<0>(targeted) == "First" && std::get<1>(targeted) == fray::errors::NONE);
    assert(app.project("Second").isOpen());
    assert(std::get<1>(close("First", false)) == fray::errors::PROJECT_NOT_FOUND);
    assert(std::get<0>(close("", false)) == "Second");

    assert(openProjectForTest(app, (root / "Retry").string()) == fray::errors::NONE);
    assert(fs::create_directory(root / "Retry.fry"));
    assert(std::get<1>(close("", true)) != fray::errors::NONE);
    assert(app.project("Retry").isOpen());
    {
        std::lock_guard<std::mutex> lock(statusMutex);
        assert(snapshots.back().projects_size() == 0);
    }
    assert(fs::is_regular_file(root / "Retry" / "Retry.sqlite"));
    assert(fs::remove(root / "Retry.fry"));
    auto retried = close("", false);
    assert(std::get<1>(retried) == fray::errors::NONE && std::get<2>(retried));
    assert(fs::is_regular_file(root / "Retry.fry") && !fs::exists(root / "Retry"));

    fs::create_directories(root / "one");
    fs::create_directories(root / "two");
    const auto firstShared = root / "one" / "Shared";
    const auto secondShared = root / "two" / "Shared";
    assert(openProjectForTest(app, firstShared.string()) == fray::errors::NONE);
    assert(openProjectForTest(app, secondShared.string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (firstShared.string() + ".fry")) == fray::errors::PROJECT_ALREADY_OPEN);
    bool ambiguous = false;
    try { (void)app.project("Shared"); }
    catch (const std::invalid_argument&) { ambiguous = true; }
    assert(ambiguous);
    assert(closeManagedProjectForTest(app, "Shared") == fray::errors::PROJECT_AMBIGUOUS);
    assert(std::get<1>(close("Shared", false)) == fray::errors::PROJECT_AMBIGUOUS);
    assert(std::get<1>(close(firstShared.string(), false)) == fray::errors::NONE);
    assert(&app.project("Shared") == &app.project(secondShared.string()));
    assert(closeManagedProjectForTest(app, secondShared.string()) == fray::errors::NONE);
    assert(!app.closeStatus("Shared"));
    const auto firstClose = app.closeStatus(firstShared.string());
    const auto secondClose = app.closeStatus(secondShared.string());
    assert(firstClose && firstClose->result == fray::errors::NONE);
    assert(secondClose && secondClose->result == fray::errors::NONE);

    assert(openProjectForTest(app, (root / "Shutdown").string()) == fray::errors::NONE);
    std::promise<F_err> completed;
    auto result = completed.get_future();
    app.requestCloseProject("", true, [&](const std::string&, F_err error, bool) { completed.set_value(error); });

    assert(openProjectForTest(app, (root / "ShutdownBlocked").string()) == fray::errors::NONE);
    std::promise<void> shutdownEntered;
    std::promise<void> shutdownRelease;
    const auto shutdownReleased = shutdownRelease.get_future().share();
    app.project("ShutdownBlocked").setClosingCallback([&] { shutdownEntered.set_value(); shutdownReleased.wait(); });
    assert(app.close() == fray::errors::NONE);
    assert(shutdownEntered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
    assert(openProjectForTest(app, (root / "ShutdownLater").string()) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "ShutdownFailure").string()) == fray::errors::NONE);
    assert(app.project("ShutdownFailure").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
    assert(fs::create_directory(root / "ShutdownFailure.fry"));
    app.requestShutdown();
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
    shutdownRelease.set_value();
    const auto failureDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    std::optional<fray::ProjectManager::CloseStatus> shutdownFailure;
    do
    {
        app.advanceShutdown();
        shutdownFailure = app.closeStatus("ShutdownFailure");
        if (shutdownFailure && shutdownFailure->result)
            break;
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    } while (std::chrono::steady_clock::now() < failureDeadline);
    assert(shutdownFailure && shutdownFailure->result == fray::errors::FAILED_SAVE_PROJECT);
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::stopping);
    assert(fs::remove(root / "ShutdownFailure.fry"));
    app.requestShutdown();
    const auto readyDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    while (app.advanceShutdown() != fray::FrayManager::ShutdownPhase::ready &&
           std::chrono::steady_clock::now() < readyDeadline)
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    assert(app.shutdownPhase() == fray::FrayManager::ShutdownPhase::ready);
    app.shutdown();
    assert(result.get() == fray::errors::NONE);
    assert(fs::is_regular_file(root / "Shutdown.fry") && !fs::exists(root / "Shutdown"));
    assert(!fs::exists(root / "ShutdownBlocked.lock") && !fs::exists(root / "ShutdownLater.lock"));
    assert(fs::is_regular_file(root / "ShutdownFailure.fry"));
}
