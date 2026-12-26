#ifndef _FRAY_LOG_FUNCTIONS_HPP_
#define _FRAY_LOG_FUNCTIONS_HPP_

#include <cstdarg>
#include <cstdio>
#include <string>
#include <type_traits>
#include <utility>

#include "../errors.hpp"
#include "log_api.hpp"
#include "log_manager.hpp"

namespace fray
{
    namespace logs
    {
        inline F_void printf(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *message)
        {
            LogManager::instance().write(PID, PIDColor, level, levelColor, message);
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
