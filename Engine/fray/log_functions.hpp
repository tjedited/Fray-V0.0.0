/**
 * @file
 * @brief Formats Engine and Electron diagnostics and passes eligible lines to a configured local sink.
 * Shared formatting keeps process labels, severity, and thread context consistent, while the sink lets the
 * Engine capture lines for persistence and display. The helpers print synchronized terminal output and invoke
 * a sink snapshot when enabled. Like a mailroom labeling notes before forwarding copies, they keep output
 * readable and route eligible entries onward. See fray::log::EngineLogSink for startup capture.
 */

#ifndef _FRAY_LOG_FUNCTIONS_HPP_
#define _FRAY_LOG_FUNCTIONS_HPP_

#include <cstdio>
#include <ctime>
#include <chrono>
#include <cstdint>
#include <string>
#include <atomic>
#include <cstdarg>
#include <functional>
#include <memory>
#include <mutex>
#include <type_traits>

#include "types.hpp"
#include "errors.hpp"

namespace fray
{
    /**
     * @brief Groups diagnostic formatting, thread-local log context, and sink control.
     * A common path gives Engine and Electron diagnostics consistent labels and preserves project context.
     * The helpers format lines, print them, and call an optional local sink, like a mailroom labeling and
     * forwarding notes. See fray::log::printf for the shared output path.
     */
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
         * @brief Formats a local time and date for a diagnostic timestamp.
         * A consistent timestamp makes lines easier to correlate across output.
         * It converts the supplied time point to local time and writes the formatted fields, like adding
         * a date stamp to a note. See fray::log::getTime for the time-only format.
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
         * @brief Formats the current local date for diagnostic output.
         * A compact date helps label records consistently. It reads the system clock and writes year, month,
         * and day into the buffer, like adding a date to a journal page.
         * See fray::log::generateTimestamp for the combined date and time.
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
         * @brief Formats a local time with milliseconds for a diagnostic line.
         * A precise, consistent time helps correlate nearby log messages.
         * It converts the supplied time point and writes the time fields, like stamping the time on a note.
         * See fray::log::printf for the line formatter that uses it.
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
         * @brief Supplies a stable logging identifier for the calling thread.
         * Small sequential IDs make thread origins readable without exposing platform thread handles.
         * An atomic counter assigns an ID on the thread's first call and thread-local storage keeps it,
         * like giving each worker a numbered badge. See fray::log::printf for its use in output.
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
         * @brief Submits a captured Engine log entry to a local recording path.
         * Startup capture needs a destination without depending on application or transport managers.
         * The function receives level, thread, project, text, arrival time, and Console visibility,
         * like handing a completed report to a recording desk.
         * It must consume or copy borrowed arguments before returning and support concurrent calls.
         * See fray::log::EngineLogSink for buffered capture.
         */
        using EngineLogRecorder = std::function<void(
            const F_char* level,
            F_long thread,
            const std::string& project,
            const F_char* text,
            std::uint64_t arrivedUs,
            bool consoleVisible)>;

        /**
         * @brief Provides the mutex used to protect the shared sink slot.
         * Synchronizing access lets callers replace or snapshot the sink safely.
         * A function-local static supplies the common mutex, like a lock on the mailroom's forwarding slot.
         * See fray::log::setSink for replacement.
         * @return Mutex guarding sink-slot access.
         */
        inline std::mutex &sinkMutex()
        {
            static std::mutex mutex;
            return mutex;
        }

        /**
         * @brief Provides the shared slot containing the current sink callback.
         * A shared owner lets an in-flight logging call retain its snapshot after replacement.
         * The helper returns the function-local slot, like the mailroom's current forwarding address.
         * See fray::log::setSink for updates.
         *
         * Callers must hold sinkMutex when accessing the slot.
         * @return Shared sink slot.
         */
        inline std::shared_ptr<Sink> &sinkSlot()
        {
            static std::shared_ptr<Sink> slot;
            return slot;
        }

        /**

         * @brief Replaces or removes the callback used for eligible diagnostic lines.
         * A replaceable sink lets startup and shutdown attach the recording path at the right time.
         * It updates the shared slot under its mutex, like changing a mailroom's forwarding address.
         * See fray::log::EngineLogSink for an installed sink.
         *
         * An in-flight logging call may still invoke the previous sink.
         * @param sink Callback to own and invoke after printing, or an empty function to remove it.

         */
        inline F_void setSink(
            Sink sink)
        {
            std::lock_guard<std::mutex> lock(sinkMutex());
            sinkSlot() = sink ? std::make_shared<Sink>(std::move(sink)) : nullptr;
        }

        /**

         * @brief Provides the calling thread's current project tag for diagnostic entries.
         * Thread-local context associates lines with a project without passing a tag to every log call.
         * The helper returns the thread's mutable tag, like a project label carried by each worker.
         * See fray::log::ProjectScope for temporary tagging.
         * @return Mutable thread-local project identifier used for subsequent log lines.

         */
        inline std::string &threadProject()
        {
            thread_local std::string project;
            return project;
        }

        /**

         * @brief Temporarily applies a project tag to log lines on the calling thread.
         * Scoped restoration keeps nested operations from leaking their project context into later logs.
         * The object saves the previous thread-local tag, optionally replaces it, and restores it on destruction,
         * like wearing a project badge for one task. See fray::log::threadProject for the underlying tag.
         *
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
                 * @brief Saves the current log project tag and optionally sets a new one.
                 * Keeping the previous tag permits nested scopes to restore their caller's context.
                 * It records the current value and replaces it only for a nonempty project, like changing
                 * a worker's badge for a task. See fray::log::threadProject for the thread-local tag.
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
                 * @brief Prevents copying a scope responsible for restoring a project tag.
                 * A single owner avoids conflicting restorations. The copy constructor is deleted,
                 * like assigning one custodian to a temporary badge. See fray::log::ProjectScope.
                 */
                ProjectScope(
                    const ProjectScope &) = delete;
                /**
                 * @brief Prevents copy assignment of a project tag scope.
                 * Unique restoration ownership keeps the saved thread-local context unambiguous.
                 * The operator is deleted, like refusing to duplicate a badge custodian.
                 * See fray::log::ProjectScope for scoped tagging.
                 */
                ProjectScope &operator=(
                    const ProjectScope &) = delete;
                /**
                 * @brief Restores the project tag saved when the scope began.
                 * Restoration prevents the temporary tag from leaking into later work.
                 * The destructor writes the saved thread-local value, like returning a worker's previous badge.
                 * See fray::log::threadProject for the underlying tag.
                 */
                ~ProjectScope() { threadProject() = _previous; }
        };

        /**
         * @brief Provides the calling thread's sink-suppression flag.
         * Thread-local suppression keeps selected lines out of the sink without changing other threads.
         * The helper returns the flag used by the output path, like a per-worker "do not forward" stamp.
         * See fray::log::SinkSuppression for scoped use.
         * @return Mutable thread-local flag.
         */
        inline bool &sinkSuppressed()
        {
            thread_local bool suppressed = false;
            return suppressed;
        }

        /**
         * @brief Temporarily keeps the calling thread's printed lines out of the sink.
         * Scoped suppression avoids recording lines again when they already have their own stored identity.
         * It saves and restores the thread-local flag, like applying a temporary "do not forward" stamp.
         * See fray::log::sinkSuppressed for the underlying flag.
         *
         * Used for lines that are recorded elsewhere under their own identity. Construct and destroy on the same thread.
         */
        class SinkSuppression
        {
            private:
                /** @brief Setting to restore when this scope ends. */
                bool _previous;

            public:
                /**
                 * @brief Enables sink suppression for the calling thread.
                 * Saving the previous flag supports nested scopes. It records the old value and sets suppression,
                 * like applying a temporary "do not forward" stamp. See fray::log::sinkSuppressed.
                 */
                SinkSuppression()
                    : _previous(sinkSuppressed())
                {
                    sinkSuppressed() = true;
                }
                /**
                 * @brief Prevents copying a scope that restores sink suppression.
                 * One owner avoids conflicting flag restoration. The constructor is deleted,
                 * like assigning one custodian to a temporary stamp. See fray::log::SinkSuppression.
                 */
                SinkSuppression(
                    const SinkSuppression &) = delete;
                /**
                 * @brief Prevents copy assignment of the sink-suppression scope.
                 * One owner preserves the restoration boundary. The operator is deleted,
                 * like refusing to duplicate a stamp custodian. See fray::log::SinkSuppression.
                 */
                SinkSuppression &operator=(
                    const SinkSuppression &) = delete;
                /**
                 * @brief Restores the previous sink-suppression flag on scope exit.
                 * Restoration keeps temporary suppression from affecting later work.
                 * The destructor resets the saved thread-local value, like removing the temporary stamp.
                 * See fray::log::sinkSuppressed.
                 */
                ~SinkSuppression() { sinkSuppressed() = _previous; }
        };

        /**
         * @brief Provides the calling thread's Console visibility flag.
         * Thread-local visibility lets selected entries remain log-only without changing other threads.
         * The output path reads this flag when invoking the sink, like a per-worker visibility stamp.
         * See fray::log::ConsoleSuppression for scoped use.
         * @return Mutable thread-local visibility flag.
         */
        inline bool &consoleVisible()
        {
            thread_local bool visible = true;
            return visible;
        }

        /**
         * @brief Temporarily marks the calling thread's entries as not Console-visible.
         * Visibility can be suppressed independently of sink delivery, allowing eligible lines to remain
         * available for persistence. The scope saves and restores the thread-local flag, like temporarily
         * marking a note for the archive only. See fray::log::consoleVisible for the flag.
         *
         * Construct and destroy the scope on the same thread.
         */
        class ConsoleSuppression
        {
            /** Visibility setting restored when the scope ends. */
            bool _previous;
        public:
            /**
             * @brief Marks subsequent lines on this thread as not Console-visible for this scope.
             * Saving the old flag supports nested visibility scopes. It stores the previous value and clears
             * the flag, like marking notes for the archive only. See fray::log::consoleVisible.
             */
            ConsoleSuppression() : _previous(consoleVisible()) { consoleVisible() = false; }
            /**
             * @brief Restores the calling thread's previous Console visibility on scope exit.
             * Restoration confines the visibility change to the intended operation.
             * The destructor resets the saved flag, like removing an archive-only stamp.
             * See fray::log::consoleVisible.
             */
            ~ConsoleSuppression() { consoleVisible() = _previous; }
            /**
             * @brief Prevents copying a scope responsible for restoring Console visibility.
             * One owner avoids conflicting restoration. The constructor is deleted, like assigning one
             * custodian to a temporary stamp. See fray::log::ConsoleSuppression.
             */
            ConsoleSuppression(const ConsoleSuppression &) = delete;
            /**
             * @brief Prevents copy assignment of the Console-visibility scope.
             * One owner preserves the restoration boundary. The operator is deleted, like refusing to
             * duplicate a stamp custodian. See fray::log::ConsoleSuppression.
             */
            ConsoleSuppression &operator=(const ConsoleSuppression &) = delete;
        };

        /**
         * @brief Prints a diagnostic line and passes it to the current sink when enabled.
         * Shared formatting prevents concurrent terminal output from interleaving and preserves log context.
         * It builds and flushes the labeled line under an output mutex, then invokes a sink snapshot without
         * holding the output or sink mutex, like labeling a note before forwarding a copy.
         * See fray::log::setSink for configuring the callback.
         *
         * The sink must not log and may run concurrently on multiple logging threads.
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
         * @brief Formats a variadic diagnostic message for the shared output path.
         * A bounded buffer keeps the formatting operation within fixed storage.
         * It uses vsnprintf and delegates the resulting text to printf, like preparing a note before labeling it.
         * See fray::log::printf for printing and sink delivery.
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
         * @brief Emits an Electron-labeled informational diagnostic.
         * A dedicated severity helper gives informational lines consistent process and level labels.
         * It formats the arguments through the shared output path, like stamping an ordinary Electron note.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Emits an Electron-labeled warning diagnostic.
         * A warning label distinguishes potentially actionable conditions from informational lines.
         * It formats the arguments through the shared output path, like stamping an Electron note as a warning.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Emits an Electron-labeled error diagnostic.
         * An error label makes failures distinguishable in output and the sink.
         * It formats the arguments through the shared output path, like stamping an Electron note as an error.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Emits an Electron-labeled fatal diagnostic.
         * A fatal label distinguishes severe failures from ordinary errors; this helper does not terminate a process.
         * It formats the arguments through the shared output path, like marking a note urgent.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Emits a formatted Engine informational diagnostic.
         * A dedicated helper supplies consistent Engine and informational labels.
         * It formats the arguments through the shared output path, like stamping an ordinary Engine note.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Emits an Engine session-start line under the calling thread's project tag.
         * A session label lets the recording path distinguish a session boundary from ordinary diagnostics.
         * It sends the supplied name through the shared output path with the session level, like placing a
         * divider at the start of a journal. See fray::log::printf for printing and sink delivery.
         * @param name "Fray" for the application, or the project's name.
         */
        inline F_void engineSession(
            const std::string& name)
        {
            printf("ENG", ANSI_FG_BLUE, "SES", ANSI_BG_WHITE, name.c_str());
        }

        /**
         * @brief Emits a preformatted Engine informational line without treating its text as a format string.
         * A string overload safely passes already formatted messages through the shared output path.
         * It supplies the Engine and informational labels, like stamping a completed note.
         * See fray::log::printf for printing and sink delivery.
         * @param message Preformatted message text.
         */
        inline F_void engineInfo(
            const std::string& message)
        {
            printf("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, message.c_str());
        }

        /**
         * @brief Emits an Engine warning diagnostic.
         * A warning label distinguishes potentially actionable conditions from informational lines.
         * It formats the arguments through the shared output path, like stamping an Engine note as a warning.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Logs a warning together with the operation that failed.
         * Context explains a recoverable failure without hiding its original cause.
         * It copies the context before formatting the cause, like attaching a cover note to a warning.
         * See fray::errors::description for the shared error catalog.
         * @param err Original error returned by the operation.
         * @param context Error code describing the operation.
         */
        inline F_void engineWarnWithContext(
            F_err err,
            F_err context)
        {
            const std::string contextDescription = fray::errors::description(context);
            engineWarn("%s Cause: %s", contextDescription.c_str(), fray::errors::description(err));
        }

        /**
         * @brief Emits an Engine error diagnostic.
         * An error label makes failures distinguishable in output and the sink.
         * It formats the arguments through the shared output path, like stamping an Engine note as an error.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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
         * @brief Logs an error together with the operation that failed.
         * A separate context explains the operation without hiding its original cause.
         * It copies the context before formatting the cause, like attaching a cover note to an error report.
         * See fray::errors::description for the shared error catalog.
         * @param err Original error returned by the operation.
         * @param context Error code describing the operation.
         */
        inline F_void engineErrorWithContext(
            F_err err,
            F_err context)
        {
            const std::string contextDescription = fray::errors::description(context);
            engineError("%s Cause: %s", contextDescription.c_str(), fray::errors::description(err));
        }

        /**
         * @brief Logs an error and either adds context or runs a failure handler.
         * Accepting either detail keeps context and failure actions optional at call sites.
         * It selects the behavior from the argument type, like choosing between a note and a follow-up action.
         * See fray::log::engineErrorWithContext and ERR for the calling convention.
         * @param err Original error returned by the operation.
         * @param detail Context error code or callable accepting the original error.
         */
        template <typename Detail>
        inline F_void engineErrorWithDetail(
            F_err err,
            Detail&& detail)
        {
            if constexpr (std::is_invocable_v<Detail&, F_err>)
            {
                engineError("%s", fray::errors::description(err));
                detail(err);
            }
            else
                engineErrorWithContext(err, detail);
        }

        /**
         * @brief Logs a warning and either adds context or runs a failure handler.
         * Accepting either detail keeps context and failure actions optional at call sites.
         * It selects the behavior from the argument type, like choosing between a note and a follow-up action.
         * See fray::log::engineWarnWithContext and WRN for the calling convention.
         * @param err Original error returned by the operation.
         * @param detail Context error code or callable accepting the original error.
         */
        template <typename Detail>
        inline F_void engineWarnWithDetail(
            F_err err,
            Detail&& detail)
        {
            if constexpr (std::is_invocable_v<Detail&, F_err>)
            {
                engineWarn("%s", fray::errors::description(err));
                detail(err);
            }
            else
                engineWarnWithContext(err, detail);
        }

        /**
         * @brief Emits an Engine fatal diagnostic.
         * A fatal label distinguishes severe failures from ordinary errors; this helper does not terminate a process.
         * It formats the arguments through the shared output path, like marking a note urgent.
         * See fray::log::vprintf_helper for the shared formatter.
         * @param fmt Format string used to interpret the remaining arguments.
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

#define FRAY_ERR_ONE(func)                                                  \
    do                                                                      \
    {                                                                       \
        F_err _err = (func);                                                \
        if (_err != fray::errors::NONE)                                     \
        {                                                                   \
            fray::log::engineError("%s", fray::errors::description(_err)); \
            return _err;                                                    \
        }                                                                   \
    } while (0)

#define FRAY_ERR_TWO(func, detail)                             \
    do                                                         \
    {                                                          \
        F_err _err = (func);                                   \
        if (_err != fray::errors::NONE)                        \
        {                                                      \
            fray::log::engineErrorWithDetail(_err, (detail));   \
            return _err;                                       \
        }                                                      \
    } while (0)

#define FRAY_ERR_THREE(func, context, handler)                  \
    do                                                          \
    {                                                           \
        F_err _err = (func);                                    \
        if (_err != fray::errors::NONE)                         \
        {                                                       \
            fray::log::engineErrorWithContext(_err, (context));  \
            (handler)(_err);                                    \
            return _err;                                        \
        }                                                       \
    } while (0)

#define FRAY_ERR_SELECT(_1, _2, _3, NAME, ...) NAME

/**
 * @brief Evaluate an expression and return its error, with optional context and failure handler.
 * @param func Expression yielding F_err.
 * @param context Optional error code describing the failed operation, evaluated only on failure.
 * @param handler Optional callable accepting the original error, run synchronously after logging on failure.
 */
#define ERR(...) FRAY_ERR_SELECT(__VA_ARGS__, FRAY_ERR_THREE, FRAY_ERR_TWO, FRAY_ERR_ONE, unused)(__VA_ARGS__)

#define FRAY_WRN_ONE(func)                                                 \
    do                                                                     \
    {                                                                      \
        F_err _err = (func);                                               \
        if (_err != fray::errors::NONE)                                    \
        {                                                                  \
            fray::log::engineWarn("%s", fray::errors::description(_err)); \
        }                                                                  \
    } while (0)

#define FRAY_WRN_TWO(func, detail)                            \
    do                                                        \
    {                                                         \
        F_err _err = (func);                                  \
        if (_err != fray::errors::NONE)                       \
            fray::log::engineWarnWithDetail(_err, (detail));   \
    } while (0)

#define FRAY_WRN_THREE(func, context, handler)                 \
    do                                                         \
    {                                                          \
        F_err _err = (func);                                   \
        if (_err != fray::errors::NONE)                        \
        {                                                      \
            fray::log::engineWarnWithContext(_err, (context));  \
            (handler)(_err);                                   \
        }                                                      \
    } while (0)

#define FRAY_WRN_SELECT(_1, _2, _3, NAME, ...) NAME

/**
 * @brief Evaluate an expression and log failures as warnings, with optional context and failure handler.
 * @param func Expression yielding F_err.
 * @param context Optional error code describing the failed operation, evaluated only on failure.
 * @param handler Optional callable accepting the original error, run synchronously after logging on failure.
 */
#define WRN(...) FRAY_WRN_SELECT(__VA_ARGS__, FRAY_WRN_THREE, FRAY_WRN_TWO, FRAY_WRN_ONE, unused)(__VA_ARGS__)

#endif