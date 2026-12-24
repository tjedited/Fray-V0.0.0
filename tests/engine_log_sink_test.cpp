#include "fray/log_manager.hpp"
#include "fray/ipc_manager.hpp"

#include <cassert>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <filesystem>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

/** @brief Tests startup capture, recorder handoff, shutdown persistence, and detached callback safety. */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app;
        fray::ipc::IPCManager ipc;
        assert(app.init() == fray::errors::FAILED_START);
        assert(threads.runningNames().empty());
        assert(ipc.init() == fray::errors::FAILED_START);
        app.setThreadManager(threads);
        app.setLogManager(logManager);
        app.setIPCManager(ipc);
        ipc.setThreadManager(threads);
        ipc.setFrayManager(app);
        assert(ipc.init() == fray::errors::NONE);
        assert(threads.runningNames().empty());
        assert(app.init() == fray::errors::NONE);
        bool rejectedReconfiguration = false;
        try { app.setIPCManager(ipc); }
        catch (const std::logic_error&) { rejectedReconfiguration = true; }
        assert(rejectedReconfiguration);
        rejectedReconfiguration = false;
        try { ipc.setThreadManager(threads); }
        catch (const std::logic_error&) { rejectedReconfiguration = true; }
        assert(rejectedReconfiguration);
        assert(ipc.init() == fray::errors::FAILED_START);
        ipc.shutdown();
        app.shutdown();
        assert(threads.runningNames().empty());
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        {
            fray::FrayManager app(threads);
            app.setLogManager(logManager);
            assert(app.init() == fray::errors::NONE);
            app.shutdown();
        }
        {
            fray::FrayManager app(threads);
            app.setLogManager(logManager);
            assert(app.init() == fray::errors::FAILED_START);
            assert(threads.runningNames().empty());
        }
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(threads);
        app.setLogManager(logManager);
        {
            fray::ipc::IPCManager ipc(threads, app);
            app.setIPCManager(ipc);
            assert(app.init() == fray::errors::NONE);
        }
        assert(threads.runningNames().empty());
    }
    {
        fray::threads::ThreadManager threads;
        fray::logs::LogManager logManager;
        fray::FrayManager app(threads);
        fray::ipc::IPCManager ipc(threads, app);
        app.setLogManager(logManager);
        assert(app.init() == fray::errors::FAILED_START);
        assert(threads.runningNames().empty());
        app.setIPCManager(ipc);
        assert(ipc.init() == fray::errors::NONE);
        assert(app.init() == fray::errors::NONE);
        ipc.shutdown();
        app.shutdown();
    }
    {
        fray::log::EngineLogSink sink;
        std::shared_ptr<fray::log::Sink> initial;
        {
            std::lock_guard<std::mutex> lock(fray::log::sinkMutex());
            initial = fray::log::sinkSlot();
        }
        (*initial)("ENG", "WRN", 42, "project-id", "First buffered entry.", true);
        {
            fray::log::ConsoleSuppression suppressConsole;
            fray::log::engineInfo("Second buffered entry.");
        }
        bool rejectedEmpty = false;
        try
        {
            fray::log::EngineLogSink::Attachment invalid(sink, {});
        }
        catch (const std::invalid_argument&)
        {
            rejectedEmpty = true;
        }
        assert(rejectedEmpty);
        std::vector<std::string> messages;
        std::vector<bool> visibility;
        auto recorder = [&](const F_char* level, F_long thread, const std::string& project, const F_char* text,
                std::uint64_t arrivedUs, bool consoleVisible)
            {
                assert(arrivedUs != 0);
                if (messages.empty())
                {
                    assert(std::string(level) == "WRN");
                    assert(thread == 42 && project == "project-id");
                }
                messages.emplace_back(text);
                visibility.push_back(consoleVisible);
                if (messages.size() == 1)
                    fray::log::engineInfo("Recursive replay diagnostic.");
            };
        fray::log::EngineLogSink::Attachment attachment(sink, recorder);
        bool rejectedDuplicate = false;
        try
        {
            fray::log::EngineLogSink::Attachment duplicate(sink, recorder);
        }
        catch (const std::logic_error&)
        {
            rejectedDuplicate = true;
        }
        assert(rejectedDuplicate);
        fray::log::engineInfo("Attached entry.");
        fray::log::engineInfo("Shutdown entry.");
        assert((messages == std::vector<std::string>{"First buffered entry.", "Second buffered entry.",
                                                     "Attached entry.", "Shutdown entry."}));
        assert((visibility == std::vector<bool>{true, false, true, true}));
    }
    {
        fray::log::EngineLogSink sink;
        std::mutex mutex;
        std::condition_variable changed;
        bool entered = false;
        bool release = false;
        std::atomic<bool> detached{false};
        auto attachment = std::make_unique<fray::log::EngineLogSink::Attachment>(sink,
            [&](const F_char*, F_long, const std::string&, const F_char*, std::uint64_t, bool)
            {
                std::unique_lock<std::mutex> lock(mutex);
                entered = true;
                changed.notify_one();
                changed.wait(lock, [&] { return release; });
            });
        std::shared_ptr<fray::log::Sink> snapshot;
        {
            std::lock_guard<std::mutex> lock(fray::log::sinkMutex());
            snapshot = fray::log::sinkSlot();
        }
        std::thread producer([&] { (*snapshot)("ENG", "INF", 0, "", "In flight.", true); });
        {
            std::unique_lock<std::mutex> lock(mutex);
            assert(changed.wait_for(lock, 2s, [&] { return entered; }));
        }
        std::thread detacher([&]
        {
            attachment.reset();
            detached.store(true);
        });
        const auto deadline = std::chrono::steady_clock::now() + 2s;
        for (;;)
        {
            bool unregistered;
            {
                std::lock_guard<std::mutex> lock(fray::log::sinkMutex());
                unregistered = !fray::log::sinkSlot();
            }
            if (unregistered) break;
            assert(std::chrono::steady_clock::now() < deadline);
            std::this_thread::sleep_for(1ms);
        }
        assert(!detached.load());
        {
            std::lock_guard<std::mutex> lock(mutex);
            release = true;
        }
        changed.notify_one();
        producer.join();
        detacher.join();
        assert(detached.load());
        (*snapshot)("ENG", "INF", 0, "", "After detachment.", true);
    }
    const auto folder = fs::absolute(argv[1]) / "logs";
    fray::logs::LogManager logManager;
    fray::log::engineInfo("Startup buffer marker.");
    {
        fray::log::ConsoleSuppression suppressConsole;
        fray::log::engineInfo("Buffered log-only marker.");
    }
    const auto capturedBefore = std::chrono::duration_cast<std::chrono::microseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    std::this_thread::sleep_for(50ms);

    std::shared_ptr<fray::log::Sink> snapshot;
    {
        fray::threads::ThreadManager threads;
        fray::FrayManager app(threads);
        app.setLogManager(logManager);
        fray::ipc::IPCManager ipc(threads, app);
        logManager.setApplicationFolder(folder);
        app.setIPCManager(ipc);
        bool rejectedLogManagerReconfiguration = false;
        try { app.setLogManager(logManager); }
        catch (const std::logic_error&) { rejectedLogManagerReconfiguration = true; }
        assert(rejectedLogManagerReconfiguration);
        assert(ipc.init() == fray::errors::NONE);
        assert(app.init() == fray::errors::NONE);
        assert(app.init() == fray::errors::FAILED_START);
        {
            {
                std::lock_guard<std::mutex> lock(fray::log::sinkMutex());
                snapshot = fray::log::sinkSlot();
            }
            assert(snapshot);
            fray::ipc::TCPServerSP server;
            assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server) == fray::errors::NONE);
            {
                fray::log::ConsoleSuppression suppressConsole;
                fray::log::engineInfo("Attached log-only marker.");
            }
            app.stopEngineLogForwarding();
            fray::log::engineInfo("Shutdown buffer marker.");
            ipc.shutdown();
            ipc.shutdown();
            app.shutdown();
            assert(threads.runningNames().empty());
            fray::ipc::TCPServerSP rejected;
            assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, rejected) == fray::errors::FAILED_CREATE_TCP_SERVER);
            assert(!rejected);
        }
    }

    (*snapshot)("ENG", "INF", 0, "", "Detached callback marker.", true);
    {
        const auto failureRoot = fs::absolute(argv[1]) / "state-failure";
        assert(fs::create_directory(failureRoot));
        fray::logs::LogManager failureLogs;
        fray::threads::ThreadManager threads;
        fray::FrayManager app(threads);
        app.setLogManager(failureLogs);
        fray::ipc::IPCManager ipc(threads, app);
        failureLogs.setApplicationFolder(failureRoot / "logs");
        app.setApplicationStateFolder(failureRoot / "missing");
        app.setIPCManager(ipc);
        assert(ipc.init() == fray::errors::NONE);
        assert(app.init() == fray::errors::NONE);
        int cleanups = 0;
        const auto start = [&]() -> F_err
        {
            ERR(app.openApplicationState(),
                fray::errors::FAILED_OPEN_APPLICATION_STATE, [&](F_err error)
            {
                assert(error == fray::errors::FAILED_OPEN_STORE);
                ++cleanups;
                app.stopEngineLogForwarding();
                fray::log::engineInfo("Exiting Engine.");
                ipc.shutdown();
                app.shutdown();
            });
            return fray::errors::NONE;
        };
        assert(start() == fray::errors::FAILED_OPEN_STORE);
        assert(cleanups == 1 && app.applicationStatePath().empty() && threads.runningNames().empty());

        fray::logs::LogStore failureStore;
        failureStore.setApplicationFolder(failureRoot / "logs");
        fray::logs::Query failures;
        failures.limit = 100;
        bool startupFailure = false;
        bool exit = false;
        bool ipcShutdown = false;
        bool lateDelivery = false;
        for (const auto& entry : failureStore.page(failures).entries)
        {
            startupFailure |= entry.text.find("Cannot open the application database; Engine startup stopped.") != std::string::npos;
            exit |= entry.text == "Exiting Engine.";
            ipcShutdown |= entry.text == "Shutting down IPCManager.";
            lateDelivery |= entry.text == "Cannot send message: message thread is shutting down.";
        }
        assert(startupFailure && exit && ipcShutdown && !lateDelivery);
    }
    {
        const auto failureRoot = fs::absolute(argv[1]) / "server-failure";
        assert(fs::create_directory(failureRoot));
        boost::asio::io_context io;
        boost::asio::ip::tcp::acceptor reserved(io, {boost::asio::ip::tcp::v4(), 0});
        fray::logs::LogManager failureLogs;
        fray::threads::ThreadManager threads;
        fray::FrayManager app(threads);
        app.setLogManager(failureLogs);
        fray::ipc::IPCManager ipc(threads, app);
        failureLogs.setApplicationFolder(failureRoot / "logs");
        app.setApplicationStateFolder(failureRoot);
        app.setIPCManager(ipc);
        assert(ipc.init() == fray::errors::NONE);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(!app.applicationStatePath().empty());

        fray::ipc::TCPServerSP existing;
        assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, existing) == fray::errors::NONE);
        fray::ipc::TCPServerSP output = existing;
        int cleanups = 0;
        const auto start = [&]() -> F_err
        {
            ERR(ipc.createTCPServer(reserved.local_endpoint().port(), output), [&](F_err error)
            {
                assert(error == fray::errors::FAILED_CREATE_TCP_SERVER);
                ++cleanups;
                app.stopEngineLogForwarding();
                ipc.shutdown();
                assert(!app.applicationStatePath().empty());
                app.shutdown();
            });
            return fray::errors::NONE;
        };
        assert(start() == fray::errors::FAILED_CREATE_TCP_SERVER);
        assert(cleanups == 1 && output == existing);
        assert(app.applicationStatePath().empty() && threads.runningNames().empty());

        boost::asio::ip::tcp::acceptor rebound(io);
        rebound.open(boost::asio::ip::tcp::v4());
        boost::system::error_code error;
        rebound.bind({boost::asio::ip::tcp::v4(), existing->port()}, error);
        assert(!error);

        fray::logs::LogStore failureStore;
        failureStore.setApplicationFolder(failureRoot / "logs");
        fray::logs::Query failures;
        failures.limit = 100;
        bool bindFailure = false;
        bool returnedError = false;
        for (const auto& entry : failureStore.page(failures).entries)
        {
            bindFailure |= entry.text.find("Cannot create TCP server: ") == 0;
            returnedError |= entry.text.find("Could not create the Engine TCP server.") != std::string::npos;
        }
        assert(bindFailure && returnedError);
    }
    {
        const auto fallbackRoot = fs::absolute(argv[1]) / "shutdown-fallback";
        assert(fs::create_directory(fallbackRoot));
        fray::logs::LogManager fallbackLogs;
        fray::threads::ThreadManager threads;
        fray::FrayManager app(threads);
        app.setLogManager(fallbackLogs);
        {
            fray::ipc::IPCManager ipc(threads, app);
            fallbackLogs.setApplicationFolder(fallbackRoot / "logs");
            app.setApplicationStateFolder(fallbackRoot);
            app.setIPCManager(ipc);
            assert(ipc.init() == fray::errors::NONE);
            assert(app.init() == fray::errors::NONE);
            assert(app.openApplicationState() == fray::errors::NONE);
            ipc.shutdown();
            fray::log::engineInfo("After IPC shutdown.");
            assert(!app.applicationStatePath().empty());
        }
        assert(app.applicationStatePath().empty() && threads.runningNames().empty());
        fray::logs::LogStore fallbackStore;
        fallbackStore.setApplicationFolder(fallbackRoot / "logs");
        fray::logs::Query afterShutdown;
        afterShutdown.contains = "After IPC shutdown.";
        assert(fallbackStore.page(afterShutdown).entries.size() == 1);
    }

    fray::logs::LogStore store;
    store.setApplicationFolder(folder);
    fray::logs::Query query;
    query.limit = 100;
    const auto entries = store.page(query).entries;
    bool startup = false;
    bool shutdown = false;
    bool ipcShutdown = false;
    bool serverShutdown = false;
    bool bufferedLogOnly = false;
    bool attachedLogOnly = false;
    for (const auto& entry : entries)
    {
        if (entry.text == "Startup buffer marker.")
        {
            startup = true;
            assert(entry.arrivedUs <= static_cast<std::uint64_t>(capturedBefore));
        }
        shutdown |= entry.text == "Shutdown buffer marker.";
        ipcShutdown |= entry.text == "Shutting down IPCManager.";
        serverShutdown |= entry.text.find("Stopped TCPServer on port ") == 0;
        if (entry.text == "Buffered log-only marker.") bufferedLogOnly = !entry.consoleVisible;
        if (entry.text == "Attached log-only marker.") attachedLogOnly = !entry.consoleVisible;
        assert(entry.text != "Detached callback marker.");
    }
    assert(startup && shutdown && ipcShutdown && serverShutdown);
    assert(bufferedLogOnly && attachedLogOnly);
    query.consoleOnly = true;
    for (const auto& entry : store.page(query).entries)
        assert(entry.text != "Buffered log-only marker." && entry.text != "Attached log-only marker.");
}
