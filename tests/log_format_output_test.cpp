#include "../Engine/fray/logs/log_functions.hpp"

#include <cassert>
#include <cstdio>
#include <stdexcept>
#include <string>
#include <vector>

int main()
{
    struct Entry
    {
        std::string process;
        std::string level;
        std::string message;
    };

    std::vector<Entry> entries;
    auto& logFunctions = fray::logs::LogFunctions::instance();
    logFunctions.enableCapture();
    logFunctions.attach([&entries](
        const F_char *process,
        const F_char *level,
        F_long,
        const fray::logs::LogSource&,
        const F_char *message,
        F_ulonglong,
        bool)
    {
        entries.push_back({process, level, message});
    });

    const F_err error = fray::errors::FAILED_OPEN_STORE;
    const F_err context = fray::errors::FAILED_OPEN_APPLICATION_STATE;
    const std::string errorDescription = fray::errors::description(error);
    const std::string contextDescription = fray::errors::description(context);
    const std::string contextualMessage = contextDescription + " Cause: " + errorDescription;
    int handlerCalls = 0;
    auto handler = [&](F_err received)
    {
        assert(received == error);
        ++handlerCalls;
        std::puts("  (detail handler called)");
    };

    std::puts("printf:");
    fray::logs::printf("DEMO", fray::logs::ANSI_FG_CYAN, "INF", fray::logs::ANSI_BG_WHITE, "Literal 100% message");
    std::puts("electronInfo:");
    fray::logs::electronInfo("Example %d", 42);
    std::puts("electronWarn:");
    fray::logs::electronWarn("Example %d", 42);
    std::puts("electronError:");
    fray::logs::electronError("Example %d", 42);
    std::puts("engineInfo:");
    fray::logs::engineInfo("Example %d", 42);
    std::puts("engineSession:");
    fray::logs::engineSession("Example session");
    std::puts("engineWarn:");
    fray::logs::engineWarn("Example %d", 42);
    std::puts("engineWarnWithContext:");
    fray::logs::engineWarnWithContext(error, context);
    std::puts("engineWarnWithDetail (context):");
    fray::logs::engineWarnWithDetail(error, context);
    std::puts("engineWarnWithDetail (handler):");
    fray::logs::engineWarnWithDetail(error, handler);
    std::puts("engineError:");
    fray::logs::engineError("Example %d", 42);
    std::puts("engineErrorWithContext:");
    fray::logs::engineErrorWithContext(error, context);
    std::puts("engineErrorWithDetail (context):");
    fray::logs::engineErrorWithDetail(error, context);
    std::puts("engineErrorWithDetail (handler):");
    fray::logs::engineErrorWithDetail(error, handler);

    std::puts("\nExpected stdout-only diagnostics:");
    std::puts("ThreadManager (worker exception):");
    fray::threads::ThreadManager threads;
    const auto worker = threads.spawn("preview", [](fray::threads::StopToken)
    {
        throw std::runtime_error("Example worker failure");
    });
    threads.join(worker);

    std::puts("LogStore (invalid entry):");
    fray::logs::Entry invalidEntry;
    invalidEntry.uid = "invalid";
    const auto prepared = logFunctions.prepare(invalidEntry);
    assert(!prepared);

    std::puts("LogManager (history request after shutdown):");
    logFunctions.start(threads);
    logFunctions.stop(threads);
    logFunctions.queueHistory([] { assert(false && "Stopped worker ran a history request"); });

    const std::vector<Entry> expected = {
        {"DEMO", "INF", "Literal 100% message"},
        {"ELC", "INF", "Example 42"},
        {"ELC", "WRN", "Example 42"},
        {"ELC", "ERR", "Example 42"},
        {"ENG", "INF", "Example 42"},
        {"ENG", "SES", "Example session"},
        {"ENG", "WRN", "Example 42"},
        {"ENG", "WRN", contextualMessage},
        {"ENG", "WRN", contextualMessage},
        {"ENG", "WRN", errorDescription},
        {"ENG", "ERR", "Example 42"},
        {"ENG", "ERR", contextualMessage},
        {"ENG", "ERR", contextualMessage},
        {"ENG", "ERR", errorDescription},
    };
    assert(entries.size() == expected.size());
    for (std::size_t i = 0; i < expected.size(); ++i)
    {
        assert(entries[i].process == expected[i].process);
        assert(entries[i].level == expected[i].level);
        assert(entries[i].message == expected[i].message);
    }
    assert(handlerCalls == 2);
}
