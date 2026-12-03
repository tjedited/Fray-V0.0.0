/**
 * @file
 * @brief Formats Engine diagnostics and forwards eligible log messages to a configured sink.
 */

#ifndef _FRAY_LOG_MANAGER_HPP_
#define _FRAY_LOG_MANAGER_HPP_

#include <cstdio>
#include <ctime>
#include <chrono>
#include <string>
#include <atomic>
#include <cstdarg>
#include <functional>
#include <memory>
#include <mutex>

#include "types.hpp"
#include "errors.hpp"

namespace fray
{
    namespace log
    {
        /**
         * @brief ANSI reset code.
         */
        constexpr const F_char *ANSI_RESET = "\033[0m";
        /**
         * @brief ANSI bold.
         */
        constexpr const F_char *ANSI_BOLD = "\033[1m";
        /**
         * @brief ANSI underline.
         */
        constexpr const F_char *ANSI_UNDERLINE = "\033[4m";
        /**
         * @brief ANSI blink.
         */
        constexpr const F_char *ANSI_BLINK = "\033[5m";
        /**
         * @brief ANSI inverse.
         */
        constexpr const F_char *ANSI_INVERSE = "\033[7m";

        /**
         * @brief ANSI FG black.
         */
        constexpr const F_char *ANSI_FG_BLACK = "\033[30m";
        /**
         * @brief ANSI FG red.
         */
        constexpr const F_char *ANSI_FG_RED = "\033[31m";
        /**
         * @brief ANSI FG green.
         */
        constexpr const F_char *ANSI_FG_GREEN = "\033[32m";
        /**
         * @brief ANSI FG yellow.
         */
        constexpr const F_char *ANSI_FG_YELLOW = "\033[33m";
        /**
         * @brief ANSI FG blue.
         */
        constexpr const F_char *ANSI_FG_BLUE = "\033[34m";
        /**
         * @brief ANSI FG magenta.
         */
        constexpr const F_char *ANSI_FG_MAGENTA = "\033[35m";
        /**
         * @brief ANSI FG cyan.
         */
        constexpr const F_char *ANSI_FG_CYAN = "\033[36m";
        /**
         * @brief ANSI FG white.
         */
        constexpr const F_char *ANSI_FG_WHITE = "\033[37m";
        /**
         * @brief ANSI FG orange (256-color).
         */
        constexpr const F_char *ANSI_FG_ORANGE = "\x1b[38;5;208m";

        /**
         * @brief ANSI BG black.
         */
        constexpr const F_char *ANSI_BG_BLACK = "\033[40m";
        /**
         * @brief ANSI BG red.
         */
        constexpr const F_char *ANSI_BG_RED = "\033[41m";
        /**
         * @brief ANSI BG green.
         */
        constexpr const F_char *ANSI_BG_GREEN = "\033[42m";
        /**
         * @brief ANSI BG yellow.
         */
        constexpr const F_char *ANSI_BG_YELLOW = "\033[43m";
        /**
         * @brief ANSI BG blue.
         */
        constexpr const F_char *ANSI_BG_BLUE = "\033[44m";
        /**
         * @brief ANSI BG magenta.
         */
        constexpr const F_char *ANSI_BG_MAGENTA = "\033[45m";
        /**
         * @brief ANSI BG cyan.
         */
        constexpr const F_char *ANSI_BG_CYAN = "\033[46m";
        /**
         * @brief ANSI BG white.
         */
        constexpr const F_char *ANSI_BG_WHITE = "\033[47m";
        /**
         * @brief ANSI BG orange (256-color).
         */
        constexpr const F_char *ANSI_BG_ORANGE = "\033[48;5;208m";

        /**
         * @brief Timestamp buffer size.
         */
        constexpr F_long TIMESTAMP_SIZE = 32;
        /**
         * @brief Timestamp buffer type.
         */
        using TimestampBuffer = F_char[TIMESTAMP_SIZE];
        /**
         * @brief Date buffer size.
         */
        constexpr F_long DATE_SIZE = 32;
        /**
         * @brief Date buffer type.
         */
        using dateBuffer = F_char[DATE_SIZE];
        /**
         * @brief Time buffer size.
         */
        constexpr F_long TIME_SIZE = 32;
        /**
         * @brief Time buffer type.
         */
        using timeBuffer = F_char[TIME_SIZE];

        /**
         * @brief Write "[HH:MM:SS:mmm] [YY.MM.DD]" into buffer.
         * @param timestamp Output buffer (>=32 bytes).
         * @param now Time point formatted in local time; defaults to the current time.
         */
        inline F_void generateTimestamp(
            F_char *timestamp,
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
                timestamp, 32, "[%02d:%02d:%02d:%03d] [%02d.%02d.%02d]",
                tm.tm_hour, tm.tm_min, tm.tm_sec,
                static_cast<F_long>(ms.count()),
                tm.tm_year % 100, tm.tm_mon + 1, tm.tm_mday);
        }

        /**
         * @brief Write "YY.MM.DD" into buffer.
         * @param date Output buffer (>=32 bytes).
         */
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

        /**
         * @brief Write "HH:MM:SS.mmm" into buffer.
         * @param time Output buffer (>=32 bytes).
         * @param now Time point formatted in local time; defaults to the current time.
         */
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

        /**
         * @brief Small sequential id for the calling thread, assigned on its first call (the first caller is 0).
         * @return This thread's stable id for the lifetime of the thread.
         */
        inline F_long threadId()
        {
            static std::atomic<F_long> next{0};
            thread_local const F_long id = next++;
            return id;
        }

        /**

         * @brief Receives each printed line synchronously on the logging thread; it must not log.
         * The sink runs without the output or sink mutex held; concurrent calls may overlap.
         * @param PID Borrowed process label.
         * @param level Borrowed severity label.
         * @param thread Calling thread's logging id.
         * @param project Calling thread's project tag; empty denotes the application.
         * @param message Borrowed formatted message, valid for the call.
         * @param consoleVisible Whether the line may be shown in the Console.

         */
        using Sink = std::function<void(const F_char *PID, const F_char *level, F_long thread, const std::string &project, const F_char *message, bool consoleVisible)>;

        /**
         * @brief Return the mutex protecting access to the shared sink slot.
         */
        inline std::mutex &sinkMutex()
        {
            static std::mutex mutex;
            return mutex;
        }

        /**
         * @brief Return the shared sink slot; callers must hold sinkMutex when accessing it.
         */
        inline std::shared_ptr<Sink> &sinkSlot()
        {
            static std::shared_ptr<Sink> slot;
            return slot;
        }

        /**

         * @brief Replace the sink; an empty function removes it.
         * Locks sinkMutex; an in-flight logging call may still invoke the previous sink.
         * @param sink Callback to own and invoke after printing, or an empty function to remove it.

         */
        inline F_void setSink(
            Sink sink)
        {
            std::lock_guard<std::mutex> lock(sinkMutex());
            sinkSlot() = sink ? std::make_shared<Sink>(std::move(sink)) : nullptr;
        }

        /**

         * @brief Return the calling thread's project tag; an empty tag denotes the application.
         * @return Mutable thread-local project identifier used for subsequent log lines.

         */
        inline std::string &threadProject()
        {
            thread_local std::string project;
            return project;
        }

        /**

         * @brief Temporarily tag log lines on the calling thread, then restore its previous tag.
         * Construct and destroy the scope on the same thread.

         */
        class ProjectScope
        {
            private:
                /**
                 * @brief Project tag to restore when this scope ends.
                 */
                std::string _previous;

            public:
                /**
                 * @brief Save the calling thread's tag and optionally replace it.
                 * @param project New project tag; empty leaves the current tag unchanged.
                 */
                explicit ProjectScope(
                    const std::string &project)
                    : _previous(threadProject())
                {
                    // An unknown project (still opening) leaves the thread's tag alone.
                    if (!project.empty())
                        threadProject() = project;
                }
                /**
                 * @brief Disallow copying a project tag scope.
                 */
                ProjectScope(
                    const ProjectScope &) = delete;
                /**
                 * @brief Disallow copy assignment of a project tag scope.
                 */
                ProjectScope &operator=(
                    const ProjectScope &) = delete;
                /**
                 * @brief Restore the saved tag on the calling thread.
                 */
                ~ProjectScope() { threadProject() = _previous; }
        };

        /**
         * @brief Whether the calling thread's printed lines skip the sink, so they reach stdout only.
         * @return Mutable thread-local flag.
         */
        inline bool &sinkSuppressed()
        {
            thread_local bool suppressed = false;
            return suppressed;
        }

        /**
         * @brief Keeps the calling thread's printed lines out of the sink while it lives, then restores the previous setting.
         * Used for lines that are recorded elsewhere under their own identity. Construct and destroy on the same thread.
         */
        class SinkSuppression
        {
            private:
                /** @brief Setting to restore when this scope ends. */
                bool _previous;

            public:
                /** @brief Suppresses the sink on the calling thread. */
                SinkSuppression()
                    : _previous(sinkSuppressed())
                {
                    sinkSuppressed() = true;
                }
                /** @brief Disallow copying a suppression scope. */
                SinkSuppression(
                    const SinkSuppression &) = delete;
                /** @brief Disallow copy assignment of a suppression scope. */
                SinkSuppression &operator=(
                    const SinkSuppression &) = delete;
                /** @brief Restores the previous setting on the calling thread. */
                ~SinkSuppression() { sinkSuppressed() = _previous; }
        };

        /** @brief Whether the calling thread's log entries may be shown in the Console. */
        inline bool &consoleVisible()
        {
            thread_local bool visible = true;
            return visible;
        }

        /** @brief Keeps lines in the persistent log but out of the Console for this thread's scope. */
        class ConsoleSuppression
        {
            bool _previous;
        public:
            /** @brief Suppresses Console delivery on the calling thread. */
            ConsoleSuppression() : _previous(consoleVisible()) { consoleVisible() = false; }
            /** @brief Restores the previous Console visibility. */
            ~ConsoleSuppression() { consoleVisible() = _previous; }
            ConsoleSuppression(const ConsoleSuppression &) = delete;
            ConsoleSuppression &operator=(const ConsoleSuppression &) = delete;
        };

        /**
         * @brief Print a formatted log line with PID, level and colors.
         * Serializes and flushes stdout, then invokes a snapshot of the sink on the calling thread
         * without holding either mutex. The sink must not log and may run concurrently.
         * @param PID PID label (e.g., "ENG", "ELC").
         * @param PIDColor ANSI color for PID.
         * @param level Level label (e.g., "INF").
         * @param levelColor ANSI color for level.
         * @param message Preformatted message text.
         */
        inline F_void printf(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *message)
        {
            timeBuffer tb;
            getTime(tb);

            // Build the whole line first and write it under a lock so threads cannot interleave.
            std::string line = "[";
            line += tb;
            line += "] [T";
            line += std::to_string(threadId());
            line += "] [";
            line += PIDColor;
            line += PID;
            line += ANSI_RESET;
            line += "] [";
            line += levelColor;
            line += level;
            line += ANSI_RESET;
            line += "] ";
            line += message;
            line += '\n';

            static std::mutex outputMutex;
            std::unique_lock<std::mutex> lock(outputMutex);
            std::fwrite(line.data(), 1, line.size(), stdout);
            std::fflush(stdout);
            lock.unlock();

            std::shared_ptr<Sink> sink;
            {
                std::lock_guard<std::mutex> sinkLock(sinkMutex());
                sink = sinkSlot();
            }
            if (sink && !sinkSuppressed())
                (*sink)(PID, level, threadId(), threadProject(), message, consoleVisible());
        }

        /**
         * @brief Format up to 1023 message bytes and delegate to printf().
         * @param PID PID label.
         * @param PIDColor ANSI color for PID.
         * @param level Level label.
         * @param levelColor ANSI color for level.
         * @param fmt Format string.
         * @param args va_list of arguments.
         */
        inline F_void vprintf_helper(
            const F_char *PID,
            const F_char *PIDColor,
            const F_char *level,
            const F_char *levelColor,
            const F_char *fmt,
            va_list args)
        {
            char message[1024];
            std::vsnprintf(message, sizeof(message), fmt, args);
            printf(PID, PIDColor, level, levelColor, message);
        }

        /**
         * @brief Log info for Electron.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void electronInfo(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "INF", ANSI_BG_WHITE, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log warning for Electron.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void electronWarn(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "WRN", ANSI_BG_ORANGE, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log error for Electron.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void electronError(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "ERR", ANSI_BG_RED, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log fatal for Electron.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void electronFatal(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ELC", ANSI_FG_YELLOW, "FTL", ANSI_BG_MAGENTA, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log info for Engine.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void engineInfo(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, fmt, args);
            va_end(args);
        }

        /**
         * @brief Marks the start of a log session under the calling thread's project tag.
         * The Engine records it as a session row, which the Console shows as a divider before the session's entries.
         * @param name "Fray" for the application, or the project's name.
         */
        inline F_void engineSession(
            const std::string& name)
        {
            printf("ENG", ANSI_FG_BLUE, "SES", ANSI_BG_WHITE, name.c_str());
        }

        /**
         * @brief Print an Engine info line without interpreting the message as a format string.
         * @param message Preformatted message text.
         */
        inline F_void engineInfo(
            const std::string& message)
        {
            printf("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, message.c_str());
        }

        /**
         * @brief Log warning for Engine.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void engineWarn(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "WRN", ANSI_BG_ORANGE, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log error for Engine.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void engineError(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "ERR", ANSI_BG_RED, fmt, args);
            va_end(args);
        }

        /**
         * @brief Log fatal for Engine.
         * @param fmt Format string.
         * @param ... Variadic args.
         */
        inline F_void engineFatal(
            const F_char *fmt,
            ...)
        {
            va_list args;
            va_start(args, fmt);
            vprintf_helper("ENG", ANSI_FG_BLUE, "FTL", ANSI_BG_MAGENTA, fmt, args);
            va_end(args);
        }
    }
}

/**
 * @brief Evaluate function and return on error.
 * @param func Expression yielding F_err.
 */
#define ERR(func)                                                    \
    do                                                               \
    {                                                                \
        F_err _err = (func);                                         \
        if (_err != fray::errors::NONE)                              \
        {                                                            \
            fray::log::engineError(fray::errors::description(_err)); \
            return _err;                                             \
        }                                                            \
    } while (0)

/**
 * @brief Evaluate function and log errors without returning.
 * @param func Expression yielding F_err.
 */
#define ERR2(func)                                                         \
    do                                                                     \
    {                                                                      \
        F_err _err = (func);                                               \
        if (_err != fray::errors::NONE)                                    \
        {                                                                  \
            fray::log::engineWarn("%s", fray::errors::description(_err)); \
        }                                                                  \
    } while (0)

#endif