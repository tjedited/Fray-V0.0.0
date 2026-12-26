#ifndef _FRAY_LOG_FUNCTIONS_HPP_
#define _FRAY_LOG_FUNCTIONS_HPP_

#include <cstdarg>
#include <cstdio>
#include <filesystem>
#include <functional>
#include <optional>
#include <string>
#include <type_traits>
#include <utility>

#include "../errors.hpp"
#include "log.hpp"
#include "log_manager.hpp"

namespace fray
{
    namespace logs
    {
        class LogFunctions
        {
            private:
                LogManager& _manager;

            public:
                explicit LogFunctions(
                    LogManager& manager)
                    : _manager(manager)
                {
                }

                static LogFunctions& instance()
                {
                    static LogFunctions functions(LogManager::instance());
                    return functions;
                }

                F_void write(
                    const F_char *PID,
                    const F_char *PIDColor,
                    const F_char *level,
                    const F_char *levelColor,
                    const F_char *message)
                {
                    const F_long thread =
                        logToStdout(PID, PIDColor, level, levelColor, "%s", message);
                    _manager.captureLog(PID, level, thread, message);
                }

                F_void enableCapture()
                {
                    _manager.enableCapture();
                }

                F_bool captureEnabled()
                {
                    return _manager.captureEnabled();
                }

                F_void setApplicationFolder(
                    const std::filesystem::path& folder)
                {
                    _manager.setApplicationFolder(folder);
                }

                F_void beginSource(
                    const LogSource& source)
                {
                    _manager.beginSource(source);
                }

                F_void startSource(
                    const LogSource& source,
                    threads::ThreadManager& threads,
                    const std::string& name)
                {
                    _manager.startSource(source, threads, name);
                }

                F_void discardOpening(
                    const LogSource& source)
                {
                    _manager.discardOpening(source);
                }

                F_err closeSource(
                    const LogSource& source)
                {
                    return _manager.closeSource(source);
                }

                F_void clearSourceRoutes()
                {
                    _manager.clearSourceRoutes();
                }

                F_void attach(
                    LogRecorder recorder)
                {
                    _manager.attach(std::move(recorder));
                }

                F_void detach()
                {
                    _manager.detach();
                }

                F_void start(
                    threads::ThreadManager& threads)
                {
                    _manager.start(threads);
                }

                F_void stop(
                    threads::ThreadManager& threads)
                {
                    _manager.stop(threads);
                }

                std::optional<Entry> prepare(
                    Entry entry)
                {
                    return _manager.prepare(std::move(entry));
                }

                Page page(
                    const Query& query)
                {
                    return _manager.page(query);
                }

                F_void queueHistory(
                    std::function<F_void()> task)
                {
                    _manager.queueHistory(std::move(task));
                }

                F_void registerSource(
                    const LogSource& source,
                    const LogSource& openingSource)
                {
                    _manager.registerSource(source, openingSource);
                }

                F_void openSource(
                    const LogSource& source,
                    const std::filesystem::path& folder,
                    const LogSource& openingSource)
                {
                    _manager.openSource(source, folder, openingSource);
                }

                F_void retireSource(
                    const LogSource& source,
                    threads::ThreadManager& threads)
                {
                    _manager.retireSource(source, threads);
                }

                F_void requestSourceStop(
                    const LogSource& source)
                {
                    _manager.requestSourceStop(source);
                }

                F_bool sourceRunning(
                    const LogSource& source,
                    threads::ThreadManager& threads)
                {
                    return _manager.sourceRunning(source, threads);
                }

                F_void joinSource(
                    const LogSource& source,
                    threads::ThreadManager& threads)
                {
                    _manager.joinSource(source, threads);
                }

                F_bool sourceCloseReady(
                    const LogSource& source)
                {
                    return _manager.sourceCloseReady(source);
                }

                F_bool queueSourceClose(
                    const LogSource& source,
                    std::function<F_void()> continuation)
                {
                    return _manager.queueSourceClose(source, std::move(continuation));
                }

                F_bool queueSourceOperation(
                    const LogSource& source,
                    std::function<F_void()> task)
                {
                    return _manager.queueSourceOperation(source, std::move(task));
                }

                F_bool postSourceContinuation(
                    const LogSource& source,
                    std::function<F_void()> task)
                {
                    return _manager.postSourceContinuation(source, std::move(task));
                }

                F_err suspendSource(
                    const LogSource& source)
                {
                    return _manager.suspendSource(source);
                }

                F_err resumeSource(
                    const LogSource& source,
                    const std::filesystem::path& folder)
                {
                    return _manager.resumeSource(source, folder);
                }

                F_void releaseDeferredClose(
                    const LogSource& source)
                {
                    _manager.releaseDeferredClose(source);
                }

                F_void persist(
                    const Entry& entry)
                {
                    _manager.persist(entry);
                }
        };

        inline F_void enableCapture()
        {
            LogFunctions::instance().enableCapture();
        }

        inline F_void setApplicationFolder(
            const std::filesystem::path& folder)
        {
            LogFunctions::instance().setApplicationFolder(folder);
        }

        inline F_void printf(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *message)
        {
            LogFunctions::instance().write(PID, PIDColor, level, levelColor, message);
        }

        inline F_void vprintf_helper(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *fmt,
            va_list args)
        {
            F_char message[MESSAGE_SIZE];
            std::vsnprintf(message, sizeof(message), fmt, args);
            printf(PID, PIDColor, level, levelColor, message);
        }

        inline F_void electronInfo(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "INF", ANSI_BG_WHITE, fmt, args);
            va_end(args);
        }

        inline F_void electronWarn(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "WRN", ANSI_BG_ORANGE, fmt, args);
            va_end(args);
        }

        inline F_void electronError(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "ERR", ANSI_BG_RED, fmt, args);
            va_end(args);
        }

        inline F_void engineInfo(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, fmt, args);
            va_end(args);
        }

        inline F_void engineSession(
            const std::string &name)
        {
            printf("ENG", ANSI_FG_BLUE, "SES", ANSI_BG_WHITE, name.c_str());
        }

        inline F_void engineWarn(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "WRN", ANSI_BG_ORANGE, fmt, args);
            va_end(args);
        }

        inline F_void engineWarnWithContext(
            F_err err,
            F_err context)
        {
            const std::string contextDescription = fray::errors::description(context);
            engineWarn("%s Cause: %s", contextDescription.c_str(), fray::errors::description(err));
        }

        template <typename Detail>
        inline F_void engineWarnWithDetail(
            F_err err,
            Detail &&detail)
        {
            if constexpr (std::is_invocable_v<Detail &, F_err>)
            {
                engineWarn("%s", fray::errors::description(err));
                detail(err);
            }
            else
                engineWarnWithContext(err, detail);
        }

        inline F_void engineError(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "ERR", ANSI_BG_RED, fmt, args);
            va_end(args);
        }

        inline F_void engineErrorWithContext(
            F_err err,
            F_err context)
        {
            const std::string contextDescription = fray::errors::description(context);
            engineError("%s Cause: %s", contextDescription.c_str(), fray::errors::description(err));
        }

        template <typename Detail>
        inline F_void engineErrorWithDetail(
            F_err err,
            Detail &&detail)
        {
            if constexpr (std::is_invocable_v<Detail &, F_err>)
            {
                engineError("%s", fray::errors::description(err));
                detail(err);
            }
            else
                engineErrorWithContext(err, detail);
        }
    }
}

#define FRAY_ERR_ONE(func)                                                  \
    do                                                                      \
    {                                                                       \
        F_err _err = (func);                                                \
        if (_err != fray::errors::NONE)                                     \
        {                                                                   \
            fray::logs::engineError("%s", fray::errors::description(_err)); \
            return _err;                                                    \
        }                                                                   \
    } while (0)

#define FRAY_ERR_TWO(func, detail)                             \
    do                                                         \
    {                                                          \
        F_err _err = (func);                                   \
        if (_err != fray::errors::NONE)                        \
        {                                                      \
            fray::logs::engineErrorWithDetail(_err, (detail)); \
            return _err;                                       \
        }                                                      \
    } while (0)

#define FRAY_ERR_THREE(func, context, handler)                   \
    do                                                           \
    {                                                            \
        F_err _err = (func);                                     \
        if (_err != fray::errors::NONE)                          \
        {                                                        \
            fray::logs::engineErrorWithContext(_err, (context)); \
            (handler)(_err);                                     \
            return _err;                                         \
        }                                                        \
    } while (0)

#define FRAY_ERR_SELECT(_1, _2, _3, NAME, ...) NAME

#define ERR(...) FRAY_ERR_SELECT(__VA_ARGS__, FRAY_ERR_THREE, FRAY_ERR_TWO, FRAY_ERR_ONE, unused)(__VA_ARGS__)

#define FRAY_WRN_ONE(func)                                                 \
    do                                                                     \
    {                                                                      \
        F_err _err = (func);                                               \
        if (_err != fray::errors::NONE)                                    \
        {                                                                  \
            fray::logs::engineWarn("%s", fray::errors::description(_err)); \
        }                                                                  \
    } while (0)

#define FRAY_WRN_TWO(func, detail)                            \
    do                                                        \
    {                                                         \
        F_err _err = (func);                                  \
        if (_err != fray::errors::NONE)                       \
            fray::logs::engineWarnWithDetail(_err, (detail)); \
    } while (0)

#define FRAY_WRN_THREE(func, context, handler)                  \
    do                                                          \
    {                                                           \
        F_err _err = (func);                                    \
        if (_err != fray::errors::NONE)                         \
        {                                                       \
            fray::logs::engineWarnWithContext(_err, (context)); \
            (handler)(_err);                                    \
        }                                                       \
    } while (0)

#define FRAY_WRN_SELECT(_1, _2, _3, NAME, ...) NAME

#define WRN(...) FRAY_WRN_SELECT(__VA_ARGS__, FRAY_WRN_THREE, FRAY_WRN_TWO, FRAY_WRN_ONE, unused)(__VA_ARGS__)

#endif
