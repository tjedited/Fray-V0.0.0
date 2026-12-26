#include "fray/logs/log_manager.hpp"
#include "fray/ipc_manager.hpp"

#include <cassert>
#include <chrono>
#include <filesystem>
#include <thread>
#include <vector>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

int main(
    int argc,
    char** argv)
{
    assert(argc == 2 || argc == 3);
    if (argc == 3)
    {
        const std::string scenario = argv[1];
        const auto failureRoot = fs::absolute(argv[2]);
        assert(fs::create_directory(failureRoot));
        auto& logManager = fray::logs::LogManager::instance();
        logManager.enableCapture();
        logManager.setApplicationFolder(failureRoot / "logs");

        if (scenario == "--state-failure")
        {
            fray::threads::ThreadManager threads;
            fray::FrayManager app(threads);
            app.setLogManager(logManager);
            fray::ipc::IPCManager ipc(threads, app);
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
                    fray::logs::engineInfo("Exiting Engine.");
                    ipc.shutdown();
                    app.shutdown();
                });
                return fray::errors::NONE;
            };
            assert(start() == fray::errors::FAILED_OPEN_STORE);
            assert(cleanups == 1 && app.applicationStatePath().empty() &&
                   threads.runningNames().empty());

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
                startupFailure |= entry.text.find(
                    "Cannot open the application database; Engine startup stopped.") !=
                    std::string::npos;
                exit |= entry.text == "Exiting Engine.";
                ipcShutdown |= entry.text == "Shutting down IPCManager.";
                lateDelivery |= entry.text ==
                    "Cannot send message: message thread is shutting down.";
            }
            assert(startupFailure && exit && ipcShutdown && !lateDelivery);
            return 0;
        }

        if (scenario == "--server-failure")
        {
            boost::asio::io_context io;
            boost::asio::ip::tcp::acceptor reserved(
                io, {boost::asio::ip::tcp::v4(), 0});
            fray::threads::ThreadManager threads;
            fray::FrayManager app(threads);
            app.setLogManager(logManager);
            fray::ipc::IPCManager ipc(threads, app);
            app.setApplicationStateFolder(failureRoot);
            app.setIPCManager(ipc);
            assert(ipc.init() == fray::errors::NONE);
            assert(app.init() == fray::errors::NONE);
            assert(app.openApplicationState() == fray::errors::NONE);
            assert(!app.applicationStatePath().empty());

            fray::ipc::TCPServerSP existing;
            assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, existing) ==
                   fray::errors::NONE);
            fray::ipc::TCPServerSP output = existing;
            int cleanups = 0;
            const auto start = [&]() -> F_err
            {
                ERR(ipc.createTCPServer(reserved.local_endpoint().port(), output),
                    [&](F_err error)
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
                returnedError |= entry.text.find(
                    "Could not create the Engine TCP server.") != std::string::npos;
            }
            assert(bindFailure && returnedError);
            return 0;
        }

        if (scenario == "--shutdown-fallback")
        {
            fray::threads::ThreadManager threads;
            fray::FrayManager app(threads);
            app.setLogManager(logManager);
            {
                fray::ipc::IPCManager ipc(threads, app);
                app.setApplicationStateFolder(failureRoot);
                app.setIPCManager(ipc);
                assert(ipc.init() == fray::errors::NONE);
                assert(app.init() == fray::errors::NONE);
                assert(app.openApplicationState() == fray::errors::NONE);
                ipc.shutdown();
                fray::logs::engineInfo("After IPC shutdown.");
                assert(!app.applicationStatePath().empty());
            }
            assert(app.applicationStatePath().empty() && threads.runningNames().empty());
            fray::logs::LogStore fallbackStore;
            fallbackStore.setApplicationFolder(failureRoot / "logs");
            fray::logs::Query afterShutdown;
            afterShutdown.contains = "After IPC shutdown.";
            assert(fallbackStore.page(afterShutdown).entries.size() == 1);
            return 0;
        }

        assert(false && "Unknown Engine log test scenario.");
        return 1;
    }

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
        fray::logs::LogManager logManager;
        const F_long expectedThreadId = fray::logs::getThreadId();
        const fray::logs::LogSource expectedSource{fray::logs::LogSourceKind::project, "project-id"};
        {
            fray::logs::LogScope project(expectedSource);
            assert(fray::logs::currentLogSource() == expectedSource);
            {
                fray::logs::LogScope plugin({fray::logs::LogSourceKind::plugin, "plugin-id"});
                assert(fray::logs::currentLogSource().kind == fray::logs::LogSourceKind::plugin);
            }
            assert(fray::logs::currentLogSource() == expectedSource);
            logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "WRN", fray::logs::ANSI_BG_ORANGE,
                             "First buffered entry.");
        }
        assert(fray::logs::currentLogSource().kind == fray::logs::LogSourceKind::application);
        {
            fray::logs::ConsoleSuppression suppressConsole;
            logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                             "Second buffered entry.");
        }
        bool rejectedEmpty = false;
        try
        {
            logManager.attach({});
        }
        catch (const std::invalid_argument&)
        {
            rejectedEmpty = true;
        }
        assert(rejectedEmpty);
        std::vector<std::string> messages;
        std::vector<bool> visibility;
        auto recorder = [&](const F_char *, const F_char* level, F_long thread,
                const fray::logs::LogSource& source, const F_char* text, std::uint64_t arrivedUs,
                bool consoleVisible)
            {
                assert(arrivedUs != 0);
                if (messages.empty())
                {
                    assert(std::string(level) == "WRN");
                    assert(thread == expectedThreadId && source == expectedSource);
                }
                messages.emplace_back(text);
                visibility.push_back(consoleVisible);
                if (messages.size() == 1 || messages.back() == "Attached entry.")
                    logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                                     "Recursive recorder diagnostic.");
            };
        logManager.attach(recorder);
        bool rejectedDuplicate = false;
        try
        {
            logManager.attach(recorder);
        }
        catch (const std::logic_error&)
        {
            rejectedDuplicate = true;
        }
        assert(rejectedDuplicate);
        logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                         "Attached entry.");
        logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                         "Shutdown entry.");
        assert((messages == std::vector<std::string>{"First buffered entry.", "Second buffered entry.",
                                                     "Attached entry.", "Shutdown entry."}));
        assert((visibility == std::vector<bool>{true, false, true, true}));
        logManager.detach();
    }
    {
        fray::logs::LogManager logManager;
        std::vector<std::string> messages;
        logManager.attach(
            [&](const F_char*, const F_char*, F_long, const fray::logs::LogSource&, const F_char* text,
                std::uint64_t, bool)
            {
                messages.emplace_back(text);
            });
        std::thread producer([&]
        {
            logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                             "Before detachment.");
        });
        producer.join();
        logManager.detach();
        logManager.write("ENG", fray::logs::ANSI_FG_BLUE, "INF", fray::logs::ANSI_BG_WHITE,
                         "After detachment.");
        assert((messages == std::vector<std::string>{"Before detachment."}));
    }
    const auto folder = fs::absolute(argv[1]) / "logs";
    auto& logManager = fray::logs::LogManager::instance();
    logManager.enableCapture();
    fray::logs::engineInfo("Startup buffer marker.");
    {
        fray::logs::ConsoleSuppression suppressConsole;
        fray::logs::engineInfo("Buffered log-only marker.");
    }
    const auto capturedBefore = std::chrono::duration_cast<std::chrono::microseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    std::this_thread::sleep_for(50ms);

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
            fray::ipc::TCPServerSP server;
            assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server) == fray::errors::NONE);
            {
                fray::logs::ConsoleSuppression suppressConsole;
                fray::logs::engineInfo("Attached log-only marker.");
            }
            app.stopEngineLogForwarding();
            fray::logs::engineInfo("Shutdown buffer marker.");
            ipc.shutdown();
            ipc.shutdown();
            app.shutdown();
            assert(threads.runningNames().empty());
            fray::logs::engineInfo("Post-detach marker.");
            fray::ipc::TCPServerSP rejected;
            assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, rejected) == fray::errors::FAILED_CREATE_TCP_SERVER);
            assert(!rejected);
        }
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
        assert(entry.text != "Post-detach marker.");
    }
    assert(startup && shutdown && ipcShutdown && serverShutdown);
    assert(bufferedLogOnly && attachedLogOnly);
    query.consoleOnly = true;
    for (const auto& entry : store.page(query).entries)
        assert(entry.text != "Buffered log-only marker." && entry.text != "Attached log-only marker.");
}
