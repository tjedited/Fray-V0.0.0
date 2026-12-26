#ifndef FRAY_LOGS_LOG_HPP
#define FRAY_LOGS_LOG_HPP

#include <atomic>
#include <chrono>
#include <cstdarg>
#include <cstdio>
#include <ctime>
#include <mutex>

#include "../core/types.hpp"

namespace fray
{
    namespace logs
    {
        constexpr const F_char *ANSI_RESET = "\033[0m";
        constexpr const F_char *ANSI_BOLD = "\033[1m";
        constexpr const F_char *ANSI_UNDERLINE = "\033[4m";
        constexpr const F_char *ANSI_BLINK = "\033[5m";
        constexpr const F_char *ANSI_INVERSE = "\033[7m";

        constexpr const F_char *ANSI_FG_BLACK = "\033[30m";
        constexpr const F_char *ANSI_FG_RED = "\033[31m";
        constexpr const F_char *ANSI_FG_GREEN = "\033[32m";
        constexpr const F_char *ANSI_FG_YELLOW = "\033[33m";
        constexpr const F_char *ANSI_FG_BLUE = "\033[34m";
        constexpr const F_char *ANSI_FG_MAGENTA = "\033[35m";
        constexpr const F_char *ANSI_FG_CYAN = "\033[36m";
        constexpr const F_char *ANSI_FG_WHITE = "\033[37m";
        constexpr const F_char *ANSI_FG_ORANGE = "\x1b[38;5;208m";

        constexpr const F_char *ANSI_BG_BLACK = "\033[40m";
        constexpr const F_char *ANSI_BG_RED = "\033[41m";
        constexpr const F_char *ANSI_BG_GREEN = "\033[42m";
        constexpr const F_char *ANSI_BG_YELLOW = "\033[43m";
        constexpr const F_char *ANSI_BG_BLUE = "\033[44m";
        constexpr const F_char *ANSI_BG_MAGENTA = "\033[45m";
        constexpr const F_char *ANSI_BG_CYAN = "\033[46m";
        constexpr const F_char *ANSI_BG_WHITE = "\033[47m";
        constexpr const F_char *ANSI_BG_ORANGE = "\033[48;5;208m";

        constexpr F_long DATE_SIZE = 32;
        using F_dateBuffer = F_char[DATE_SIZE];
        constexpr F_long TIME_SIZE = 32;
        using F_timeBuffer = F_char[TIME_SIZE];
        constexpr F_long MESSAGE_SIZE = 1024;

        inline F_void getDate(
            F_char *date)
        {
            using namespace std::chrono;
            const auto now = system_clock::now();
            const std::time_t timestamp = system_clock::to_time_t(now);
            std::tm localTime;
#if defined(_WIN32)
            localtime_s(&localTime, &timestamp);
#else
            localtime_r(&timestamp, &localTime);
#endif

            std::snprintf(
                date, DATE_SIZE, "%02d.%02d.%02d",
                localTime.tm_year % 100, localTime.tm_mon + 1, localTime.tm_mday);
        }

        inline F_void getTime(
            F_char *time,
            std::chrono::system_clock::time_point now = std::chrono::system_clock::now())
        {
            using namespace std::chrono;
            const auto millisecondsPart =
                duration_cast<milliseconds>(now.time_since_epoch()) % 1000;
            const std::time_t timestamp = system_clock::to_time_t(now);
            std::tm localTime;
#if defined(_WIN32)
            localtime_s(&localTime, &timestamp);
#else
            localtime_r(&timestamp, &localTime);
#endif

            std::snprintf(
                time, TIME_SIZE, "%02d:%02d:%02d.%03d",
                localTime.tm_hour, localTime.tm_min, localTime.tm_sec,
                static_cast<int>(millisecondsPart.count()));
        }

        inline F_long getThreadId()
        {
            static std::atomic<F_long> next{0};
            thread_local const F_long id = next++;
            return id;
        }

        inline F_long logToStdout(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *format,
            ...)
        {
            F_timeBuffer time;
            getTime(time);
            const F_long thread = getThreadId();

            static std::mutex outputMutex;
            std::lock_guard<std::mutex> lock(outputMutex);
            std::fprintf(stdout, "[%s] [T%d] [%s%s%s] [%s%s%s] ",
                         time, static_cast<int>(thread), PIDColor, PID, ANSI_RESET,
                         levelColor, level, ANSI_RESET);

            va_list args;
            va_start(args, format);
            std::vfprintf(stdout, format, args);
            va_end(args);
            std::fputc('\n', stdout);
            std::fflush(stdout);
            return thread;
        }

        template<typename... Args>
        inline F_void stdoutError(
            const F_char *format,
            Args... args)
        {
            logToStdout("ENG", ANSI_FG_BLUE, "ERR", ANSI_BG_RED, format, args...);
        }

        template<typename... Args>
        inline F_void stdoutWarn(
            const F_char *format,
            Args... args)
        {
            logToStdout("ENG", ANSI_FG_BLUE, "WRN", ANSI_BG_ORANGE, format, args...);
        }
    }
}

#endif
