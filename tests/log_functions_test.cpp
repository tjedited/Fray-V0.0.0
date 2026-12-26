#include "../Engine/fray/logs/log_functions.hpp"

#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

int main()
{
    const F_long mainThreadId = fray::logs::getThreadId();
    assert(fray::logs::getThreadId() == mainThreadId);
    F_long firstThreadId = -1;
    F_long secondThreadId = -1;
    std::thread firstThread([&]
    {
        firstThreadId = fray::logs::getThreadId();
        assert(fray::logs::getThreadId() == firstThreadId);
    });
    std::thread secondThread([&]
    {
        secondThreadId = fray::logs::getThreadId();
        assert(fray::logs::getThreadId() == secondThreadId);
    });
    firstThread.join();
    secondThread.join();
    assert(mainThreadId != firstThreadId && mainThreadId != secondThreadId);
    assert(firstThreadId != secondThreadId);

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
        std::snprintf(expectedTime, sizeof(expectedTime), "%02d:%02d:%02d.%03d",
            local.tm_hour, local.tm_min, local.tm_sec, millisecondsPart);
        fray::logs::F_timeBuffer actualTime;
        fray::logs::getTime(actualTime, now);
        assert(std::strcmp(actualTime, expectedTime) == 0);
    }

    std::vector<std::string> messages;
    std::vector<std::string> events;
    auto& logFunctions = fray::logs::LogFunctions::instance();
    logFunctions.enableCapture();
    logFunctions.attach([&messages, &events](
        const F_char *,
        const F_char *level,
        F_long,
        const fray::logs::LogSource&,
        const F_char *message,
        F_ulonglong,
        F_bool)
    {
        messages.emplace_back(message);
        events.emplace_back(level);
    });
    const std::string exactMessage(fray::logs::MESSAGE_SIZE - 1, 'a');
    const std::string oversizedMessage(fray::logs::MESSAGE_SIZE + 10, 'b');
    fray::logs::engineInfo("%s", exactMessage.c_str());
    fray::logs::engineInfo("%s", oversizedMessage.c_str());
    assert(messages.size() == 2);
    assert(messages[0] == exactMessage);
    assert(messages[1] == oversizedMessage.substr(0, fray::logs::MESSAGE_SIZE - 1));
    messages.clear();
    events.clear();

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
    messages.clear();
    events.clear();
    calls = 0;
    contexts = 0;
    continued = 0;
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
    messages.clear();
    events.clear();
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
    logFunctions.detach();

    const char *description = fray::errors::description(fray::errors::FAILED_OPEN_STORE);
    const std::string expectedDescription = description;
    std::thread otherThread([]
    {
        fray::errors::description(fray::errors::FAILED_LOAD_STATE);
    });
    otherThread.join();
    assert(description == expectedDescription);
}
