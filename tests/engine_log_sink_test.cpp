#include "fray/engine_log_sink.hpp"

#include <cassert>
#include <chrono>
#include <filesystem>
#include <memory>
#include <thread>

namespace fs = std::filesystem;
using namespace std::chrono_literals;

/** @brief Tests startup capture, shutdown persistence, and detached callback safety. */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const auto folder = fs::absolute(argv[1]) / "logs";
    fray::log::EngineLogSink sink;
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
        fray::ipc::IPCManager ipc(threads, app);
        app.logStore().setApplicationFolder(folder);
        {
            fray::log::EngineLogSink::Attachment attachment(sink, app, ipc);
            {
                std::lock_guard<std::mutex> lock(fray::log::sinkMutex());
                snapshot = fray::log::sinkSlot();
            }
            assert(snapshot);
            ipc.createTCPServer(0);
            {
                fray::log::ConsoleSuppression suppressConsole;
                fray::log::engineInfo("Attached log-only marker.");
            }
            sink.stopForwarding();
            fray::log::engineInfo("Shutdown buffer marker.");
            ipc.finish();
            ipc.finish();
            assert(threads.runningNames().empty());
            bool rejected = false;
            try
            {
                ipc.createTCPServer(0);
            }
            catch (const std::logic_error&)
            {
                rejected = true;
            }
            assert(rejected);
        }
    }

    (*snapshot)("ENG", "INF", 0, "", "Detached callback marker.", true);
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
