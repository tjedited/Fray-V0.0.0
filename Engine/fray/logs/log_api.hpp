#ifndef FRAY_LOGS_LOG_API_HPP
#define FRAY_LOGS_LOG_API_HPP

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <functional>
#include <string>

#include "../errors.hpp"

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

        enum class LogSourceKind : F_uchar
        {
            application,
            project,
            plugin
        };

        struct LogSource
        {
            LogSourceKind kind = LogSourceKind::application;
            std::string id;

            F_bool operator==(
                const LogSource& other) const
            {
                return kind == other.kind && id == other.id;
            }

            F_bool operator<(
                const LogSource& other) const
            {
                return kind < other.kind || (kind == other.kind && id < other.id);
            }
        };

        using LogRecorder = std::function<F_void(
            const F_char *process,
            const F_char *level,
            F_long thread,
            const LogSource& source,
            const F_char *text,
            F_ulonglong arrivedUs,
            F_bool consoleVisible)>;

        inline F_void getDate(
            F_char *date)
        {
            using namespace std::chrono;
            auto now = system_clock::now();
            std::time_t t = system_clock::to_time_t(now);
            std::tm tm;
#if defined(_WIN32)
            localtime_s(&tm, &t);
#else
            localtime_r(&t, &tm);
#endif

            std::snprintf(
                date, 32, "%02d.%02d.%02d",
                tm.tm_year % 100, tm.tm_mon + 1, tm.tm_mday);
        }

        inline F_void getTime(
            F_char *time,
            std::chrono::system_clock::time_point now = std::chrono::system_clock::now())
        {
            using namespace std::chrono;
            auto ms = duration_cast<milliseconds>(now.time_since_epoch()) % 1000;

            std::time_t t = system_clock::to_time_t(now);
            std::tm tm;
#if defined(_WIN32)
            localtime_s(&tm, &t);
#else
            localtime_r(&t, &tm);
#endif

            std::snprintf(
                time, 32, "%02d:%02d:%02d.%03d",
                tm.tm_hour, tm.tm_min, tm.tm_sec,
                static_cast<int>(ms.count()));
        }

        inline F_long getThreadId()
        {
            static std::atomic<F_long> next{0};
            thread_local const F_long id = next++;
            return id;
        }

        inline LogSource& currentLogSource()
        {
            thread_local LogSource source;
            return source;
        }

        class LogScope
        {
        private:
            LogSource _previous;

        public:
            explicit LogScope(
                LogSource source)
                : _previous(currentLogSource())
            {
                currentLogSource() = std::move(source);
            }

            LogScope(
                const LogScope &) = delete;

            LogScope& operator=(
                const LogScope &) = delete;

            ~LogScope()
            {
                currentLogSource() = std::move(_previous);
            }
        };

        inline F_bool &captureSuppressed()
        {
            thread_local F_bool suppressed = false;
            return suppressed;
        }

        class CaptureSuppression
        {
        private:
            F_bool _previous;

        public:
            CaptureSuppression()
                : _previous(captureSuppressed())
            {
                captureSuppressed() = true;
            }

            CaptureSuppression(
                const CaptureSuppression &) = delete;

            CaptureSuppression &operator=(
                const CaptureSuppression &) = delete;

            ~CaptureSuppression()
            {
                captureSuppressed() = _previous;
            }
        };

        inline F_bool &consoleSuppressed()
        {
            thread_local F_bool suppressed = false;
            return suppressed;
        }

        class ConsoleSuppression
        {
        private:
            F_bool _previous;

        public:
            ConsoleSuppression()
                : _previous(consoleSuppressed())
            {
                consoleSuppressed() = true;
            }

            ConsoleSuppression(
                const ConsoleSuppression &) = delete;

            ConsoleSuppression &operator=(
                const ConsoleSuppression &) = delete;

            ~ConsoleSuppression()
            {
                consoleSuppressed() = _previous;
            }
        };

        inline F_void engineInfo(
            const F_char *fmt,
            ...);

        inline F_void engineSession(
            const std::string &name);

        inline F_void engineWarn(
            const F_char *fmt,
            ...);

        inline F_void engineError(
            const F_char *fmt,
            ...);
    }
}

#endif
