#include "../Engine/fray/log_functions.hpp"

#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

int main()
{
    using namespace std::chrono;
    for (int millisecondsPart : {7, 456, 999})
    {
        const auto now = system_clock::time_point(seconds(1234567893) + milliseconds(millisecondsPart));
        const std::time_t secondsPart = system_clock::to_time_t(now);
        std::tm local;
#if defined(_WIN32)
        localtime_s(&local, &secondsPart);
#else
        localtime_r(&secondsPart, &local);
#endif
        char expectedTime[32];
        char expectedTimestamp[32];
        std::snprintf(expectedTime, sizeof(expectedTime), "%02d:%02d:%02d.%03d",
            local.tm_hour, local.tm_min, local.tm_sec, millisecondsPart);
        std::snprintf(expectedTimestamp, sizeof(expectedTimestamp), "[%02d:%02d:%02d:%03d] [%02d.%02d.%02d]",
            local.tm_hour, local.tm_min, local.tm_sec, millisecondsPart,
            local.tm_year % 100, local.tm_mon + 1, local.tm_mday);
        fray::log::timeBuffer actualTime;
        fray::log::TimestampBuffer actualTimestamp;
        fray::log::getTime(actualTime, now);
        fray::log::generateTimestamp(actualTimestamp, now);
        assert(std::strcmp(actualTime, expectedTime) == 0);
        assert(std::strcmp(actualTimestamp, expectedTimestamp) == 0);
    }

    std::vector<std::string> messages;
    fray::log::setSink([&messages](const F_char *, const F_char *level, F_long, const std::string &, const F_char *message, bool)
    {
        assert(std::strcmp(level, "ERR") == 0);
        messages.emplace_back(message);
    });

    int calls = 0;
    int contexts = 0;
    int continued = 0;
    auto operation = [&calls](F_err result) -> F_err
    {
        ++calls;
        return result;
    };
    auto context = [&contexts]() -> F_err
    {
        ++contexts;
        return fray::errors::FAILED_OPEN_APPLICATION_STATE;
    };
    auto single = [&](F_err result) -> F_err
    {
        ERR(operation(result));
        ++continued;
        return fray::errors::NONE;
    };
    auto contextual = [&](F_err result) -> F_err
    {
        ERR(operation(result), context());
        ++continued;
        return fray::errors::NONE;
    };

    assert(single(fray::errors::NONE) == fray::errors::NONE);
    assert(contextual(fray::errors::NONE) == fray::errors::NONE);
    assert(calls == 2 && contexts == 0 && continued == 2 && messages.empty());

    assert(single(fray::errors::FAILED_OPEN_STORE) == fray::errors::FAILED_OPEN_STORE);
    assert(calls == 3 && continued == 2 && messages.size() == 1);
    assert(messages[0] == fray::errors::description(fray::errors::FAILED_OPEN_STORE));

    assert(contextual(fray::errors::FAILED_LOAD_STATE) == fray::errors::FAILED_LOAD_STATE);
    assert(calls == 4 && contexts == 1 && continued == 2 && messages.size() == 2);
    const std::string contextDescription = fray::errors::description(fray::errors::FAILED_OPEN_APPLICATION_STATE);
    const std::string causeDescription = fray::errors::description(fray::errors::FAILED_LOAD_STATE);
    assert(messages[1] == contextDescription + " Cause: " + causeDescription);
    fray::log::setSink({});

    messages.clear();
    calls = 0;
    contexts = 0;
    continued = 0;
    fray::log::setSink([&messages](const F_char *, const F_char *level, F_long, const std::string &, const F_char *message, bool)
    {
        assert(std::strcmp(level, "WRN") == 0);
        messages.emplace_back(message);
    });
    auto warning = [&](F_err result)
    {
        WRN(operation(result));
        ++continued;
    };
    F_err lastError = fray::errors::NONE;
    auto contextualWarning = [&](F_err result)
    {
        WRN(lastError = operation(result), context());
        ++continued;
    };
    warning(fray::errors::NONE);
    contextualWarning(fray::errors::NONE);
    assert(calls == 2 && contexts == 0 && continued == 2 && messages.empty());

    warning(fray::errors::FAILED_OPEN_STORE);
    assert(calls == 3 && continued == 3 && messages.size() == 1);
    assert(messages[0] == fray::errors::description(fray::errors::FAILED_OPEN_STORE));

    contextualWarning(fray::errors::FAILED_LOAD_STATE);
    assert(calls == 4 && contexts == 1 && continued == 4 && messages.size() == 2 &&
           lastError == fray::errors::FAILED_LOAD_STATE);
    assert(messages[1] == contextDescription + " Cause: " + causeDescription);
    fray::log::setSink({});

    std::vector<std::string> events;
    fray::log::setSink([&events](const F_char *, const F_char *level, F_long, const std::string &, const F_char *, bool)
    {
        events.emplace_back(level);
    });
    calls = 0;
    contexts = 0;
    continued = 0;
    int handlerExpressions = 0;
    int handlersCalled = 0;
    F_err handledError = fray::errors::NONE;
    auto makeHandler = [&]()
    {
        ++handlerExpressions;
        return [&](F_err error)
        {
            ++handlersCalled;
            handledError = error;
            events.emplace_back("handler");
        };
    };
    auto errorWithHandler = [&](F_err result, bool withContext) -> F_err
    {
        if (withContext)
            ERR(operation(result), context(), makeHandler());
        else
            ERR(operation(result), makeHandler());
        ++continued;
        return fray::errors::NONE;
    };
    auto warningWithHandler = [&](F_err result, bool withContext)
    {
        if (withContext)
            WRN(operation(result), context(), makeHandler());
        else
            WRN(operation(result), makeHandler());
        ++continued;
    };

    assert(errorWithHandler(fray::errors::NONE, false) == fray::errors::NONE);
    assert(errorWithHandler(fray::errors::NONE, true) == fray::errors::NONE);
    warningWithHandler(fray::errors::NONE, false);
    warningWithHandler(fray::errors::NONE, true);
    assert(calls == 4 && contexts == 0 && handlerExpressions == 0 && handlersCalled == 0 &&
           continued == 4 && events.empty());

    assert(errorWithHandler(fray::errors::FAILED_OPEN_STORE, false) == fray::errors::FAILED_OPEN_STORE);
    assert(handledError == fray::errors::FAILED_OPEN_STORE);
    assert(errorWithHandler(fray::errors::FAILED_LOAD_STATE, true) == fray::errors::FAILED_LOAD_STATE);
    assert(handledError == fray::errors::FAILED_LOAD_STATE);
    warningWithHandler(fray::errors::FAILED_OPEN_STORE, false);
    assert(handledError == fray::errors::FAILED_OPEN_STORE);
    warningWithHandler(fray::errors::FAILED_LOAD_STATE, true);
    assert(handledError == fray::errors::FAILED_LOAD_STATE);
    assert(calls == 8 && contexts == 2 && handlerExpressions == 4 && handlersCalled == 4 && continued == 6);
    assert((events == std::vector<std::string>{"ERR", "handler", "ERR", "handler",
                                               "WRN", "handler", "WRN", "handler"}));
    fray::log::setSink({});

    const char *description = fray::errors::description(fray::errors::FAILED_OPEN_STORE);
    const std::string expectedDescription = description;
    std::thread otherThread([]
    {
        fray::errors::description(fray::errors::FAILED_LOAD_STATE);
    });
    otherThread.join();
    assert(description == expectedDescription);
}
