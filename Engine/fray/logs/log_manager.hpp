#ifndef FRAY_LOGS_LOG_MANAGER_HPP
#define FRAY_LOGS_LOG_MANAGER_HPP

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <exception>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <system_error>
#include <unordered_set>
#include <utility>
#include <vector>

#include "../thread_manager.hpp"
#include "log_api.hpp"
#include "log_store.hpp"

namespace fray
{
    namespace logs
    {
        class LogManager
        {
            struct CapturedLog
            {
                std::string process;
                std::string level;
                F_long thread;
                LogSource source;
                std::string text;
                F_ulonglong arrivedUs;
                F_bool consoleVisible;
            };

            struct SourceState
            {
                std::shared_ptr<threads::TaskQueue> queue = std::make_shared<threads::TaskQueue>();
                threads::ThreadManager::Id thread = 0;
                F_bool started = false;
                F_bool closing = false;
                LogSource identity;
                std::atomic<F_bool> closeReady{false};
                F_bool opening = false;
                std::vector<Entry> duringOpening;
                F_bool relocating = false;
                std::vector<Entry> duringRelocation;
                std::function<F_void()> deferredClose;
            };

            std::mutex _outputMutex;
            std::mutex _captureMutex;
            std::vector<CapturedLog> _pendingStartupLogs;
            LogRecorder _recorder;
            F_bool _captureEnabled = false;
            F_bool _captureDetached = false;
            LogStore _store;
            threads::ThreadManager::Id _thread = 0;
            F_bool _started = false;
            F_bool _stopped = false;
            std::shared_ptr<threads::TaskQueue> _queue = std::make_shared<threads::TaskQueue>();
            std::mutex _sourceMutex;
            std::map<LogSource, std::shared_ptr<SourceState>> _sourceRoutes;

            std::shared_ptr<SourceState> requireSourceStateLocked(
                const LogSource& source)
            {
                const auto found = _sourceRoutes.find(source);
                if (found == _sourceRoutes.end())
                    throw std::logic_error("Source log state is not registered.");
                return found->second;
            }

            std::shared_ptr<SourceState> requireSourceState(
                const LogSource& source)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                return requireSourceStateLocked(source);
            }

        public:
            enum class Capture
            {
                enabled,
                disabled
            };

            explicit LogManager(
                Capture capture = Capture::enabled)
            {
                _captureEnabled = capture == Capture::enabled;
            }

            static LogManager &instance()
            {
                static LogManager manager(Capture::disabled);
                return manager;
            }

            F_void enableCapture()
            {
                std::lock_guard<std::mutex> lock(_captureMutex);
                if (_captureDetached || _started || _stopped)
                    throw std::logic_error(
                        "Cannot enable capture after logging has started or stopped.");
                _captureEnabled = true;
            }

            F_void setApplicationFolder(
                const std::filesystem::path& folder)
            {
                _store.setApplicationFolder(folder);
            }

            F_bool captureEnabled()
            {
                std::lock_guard<std::mutex> lock(_captureMutex);
                return _captureEnabled;
            }

            F_void beginSource(
                const LogSource& source)
            {
                _store.beginOpening(source);
                auto state = std::make_shared<SourceState>();
                state->identity = source;
                std::lock_guard<std::mutex> lock(_sourceMutex);
                if (!_sourceRoutes.emplace(source, std::move(state)).second)
                    throw std::logic_error("Source log state is already registered.");
            }

            F_void startSource(
                const LogSource& source,
                threads::ThreadManager& threads,
                const std::string& name)
            {
                const auto state = requireSourceState(source);
                if (state->started)
                    throw std::logic_error("Source log worker cannot be restarted.");
                state->thread = threads.spawn(name, [queue = state->queue](threads::StopToken)
                {
                    queue->run();
                });
                state->started = true;
            }

            F_void discardOpening(
                const LogSource& source)
            {
                _store.discardOpening(source);
            }

            F_err closeSource(
                const LogSource& source)
            {
                return _store.closeSource(source);
            }

            F_void clearSourceRoutes()
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                _sourceRoutes.clear();
            }

            F_void write(
                const F_char *PID,
                const F_char *PIDColor,
                const F_char *level,
                const F_char *levelColor,
                const F_char *message)
            {
                F_timeBuffer time;
                getTime(time);
                const F_long thread = getThreadId();

                std::string line = "[";
                line += time;
                line += "] [T";
                line += std::to_string(thread);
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

                {
                    std::lock_guard<std::mutex> lock(_outputMutex);
                    std::fwrite(line.data(), 1, line.size(), stdout);
                    std::fflush(stdout);
                }

                if (!captureSuppressed())
                    captureLog(PID, level, thread, currentLogSource(), message, !consoleSuppressed());
            }

            F_void attach(
                LogRecorder recorder)
            {
                if (!_captureEnabled)
                    return;
                if (!recorder)
                    throw std::invalid_argument("Engine log recorder must not be empty.");

                std::lock_guard<std::mutex> lock(_captureMutex);
                if (_recorder || _captureDetached)
                    throw std::logic_error("Log manager is already attached or detached.");
                CaptureSuppression suppression;
                for (const auto &entry : _pendingStartupLogs)
                    recorder(
                        entry.process.c_str(),
                        entry.level.c_str(),
                        entry.thread,
                        entry.source,
                        entry.text.c_str(),
                        entry.arrivedUs,
                        entry.consoleVisible);
                _pendingStartupLogs.clear();
                _recorder = std::move(recorder);
            }

            F_void detach()
            {
                F_size pendingStartupLogCount = 0;
                {
                    std::lock_guard<std::mutex> lock(_captureMutex);
                    if (_captureDetached)
                        return;
                    _captureDetached = true;
                    pendingStartupLogCount = _pendingStartupLogs.size();
                    _pendingStartupLogs.clear();
                    _recorder = nullptr;
                }
                if (pendingStartupLogCount > 0)
                    engineError(
                        "%s Pending startup logs: %zu.",
                        fray::errors::description(fray::errors::FAILED_STORE_STARTUP_LOGS),
                        pendingStartupLogCount);
            }

        private:
            F_void captureLog(
                const F_char *process,
                const F_char *level,
                F_long thread,
                const LogSource& source,
                const F_char *message,
                F_bool consoleVisible)
            {
                const auto now = std::chrono::system_clock::now().time_since_epoch();
                CapturedLog entry{
                    process,
                    level,
                    thread,
                    source,
                    message,
                    static_cast<F_ulonglong>(
                        std::chrono::duration_cast<std::chrono::microseconds>(now).count()),
                    consoleVisible};
                LogRecorder recorder;
                {
                    std::lock_guard<std::mutex> lock(_captureMutex);
                    if (!_captureEnabled || _captureDetached)
                        return;
                    if (!_recorder)
                    {
                        _pendingStartupLogs.push_back(std::move(entry));
                        return;
                    }
                    recorder = _recorder;
                }
                CaptureSuppression suppression;
                recorder(
                    entry.process.c_str(),
                    entry.level.c_str(),
                    entry.thread,
                    entry.source,
                    entry.text.c_str(),
                    entry.arrivedUs,
                    entry.consoleVisible);
            }

        public:
            F_void start(
                threads::ThreadManager& threads)
            {
                if (_started || _stopped)
                    throw std::logic_error("LogManager cannot be restarted.");
                _started = true;
                _thread = threads.spawn("application-logs", [queue = _queue](threads::StopToken)
                {
                    queue->run();
                });
            }

            F_void stop(
                threads::ThreadManager& threads)
            {
                _stopped = true;
                detach();
                _queue->shutdown();
                threads.join(_thread);
            }

            std::optional<Entry> prepare(
                Entry entry)
            {
                return _store.prepare(std::move(entry));
            }

            Page page(
                const Query& query)
            {
                return _store.page(query);
            }

        public:
            F_void queueHistory(
                std::function<F_void()> task)
            {
                auto remaining = std::make_shared<std::atomic<F_size>>(1);
                const auto completed = [queue = _queue, task = std::move(task), remaining]
                {
                    if (remaining->fetch_sub(1) == 1 && !queue->post(task))
                        std::fprintf(
                            stderr,
                            "Cannot queue log page request: "
                            "application log worker is shutting down.\n");
                };
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    std::unordered_set<SourceState*> seen;
                    for (const auto& route : _sourceRoutes)
                    {
                        if (!seen.insert(route.second.get()).second)
                            continue;
                        ++*remaining;
                        if (!route.second->queue->post(completed))
                        {
                            std::fprintf(
                                stderr,
                                "Cannot queue source log history barrier: "
                                "worker is shutting down.\n");
                            completed();
                        }
                    }
                }
                completed();
            }

            F_void registerSource(
                const LogSource& source,
                const LogSource& openingSource)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(openingSource);
                if (!state->queue->post([state] { state->opening = true; }))
                    throw std::runtime_error(
                        "Cannot queue source log opening: "
                        "source log worker is shutting down.");
                state->identity = source;
                _sourceRoutes[source] = state;
            }

            F_void openSource(
                const LogSource& source,
                const std::filesystem::path& folder,
                const LogSource& openingSource)
            {
                const auto state = requireSourceState(openingSource);
                try
                {
                    _store.openSource(source, folder, openingSource);
                }
                catch (const std::exception&)
                {
                    if (!state->queue->post([this, state, source, openingSource]
                    {
                        try
                        {
                            _store.discardOpening(openingSource);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(stderr, "Cannot discard opening logs: %s\n", error.what());
                        }
                        for (const auto& entry : state->duringOpening)
                        {
                            try
                            {
                                auto fallback = entry;
                                if (fallback.source == openingSource)
                                    fallback.source = source;
                                _store.persistApplication(fallback);
                            }
                            catch (const std::exception& error)
                            {
                                std::fprintf(
                                    stderr,
                                    "Cannot store buffered source log: %s\n",
                                    error.what());
                            }
                        }
                        state->duringOpening.clear();
                        state->opening = false;
                    }))
                        std::fprintf(
                            stderr,
                            "Cannot release buffered source logs: "
                            "source log worker is shutting down.\n");
                    throw;
                }
                if (!state->queue->post([this, state]
                {
                    for (const auto& entry : state->duringOpening)
                    {
                        try
                        {
                            _store.persist(entry);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(
                                stderr,
                                "Cannot store buffered source log: %s\n",
                                error.what());
                        }
                    }
                    state->duringOpening.clear();
                    state->opening = false;
                }))
                    std::fprintf(
                        stderr,
                        "Cannot release buffered source logs: "
                        "source log worker is shutting down.\n");
            }

            F_void retireSource(
                const LogSource& source,
                threads::ThreadManager& threads)
            {
                std::shared_ptr<SourceState> state;
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    state = requireSourceStateLocked(source);
                    for (auto it = _sourceRoutes.begin(); it != _sourceRoutes.end();)
                        if (it->second == state)
                            it = _sourceRoutes.erase(it);
                        else
                            ++it;
                    state->closing = true;
                    state->queue->shutdown();
                }
                if (state->started)
                    threads.join(state->thread);
            }

            F_void requestSourceStop(
                const LogSource& source)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                state->closing = true;
                state->queue->shutdown();
            }

            F_bool sourceRunning(
                const LogSource& source,
                threads::ThreadManager& threads)
            {
                const auto state = requireSourceState(source);
                return state->started && threads.running(state->thread);
            }

            F_void joinSource(
                const LogSource& source,
                threads::ThreadManager& threads)
            {
                const auto state = requireSourceState(source);
                if (state->started)
                    threads.join(state->thread);
            }

            F_bool sourceCloseReady(
                const LogSource& source)
            {
                return requireSourceState(source)->closeReady.load();
            }

            F_bool queueSourceClose(
                const LogSource& source,
                std::function<F_void()> continuation)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                state->closeReady = false;
                state->closing = true;
                auto close = [this, state, source, continuation = std::move(continuation)]
                {
                    F_err closeResult = errors::NONE;
                    try
                    {
                        closeResult = _store.closeSource(source);
                    }
                    catch (const std::exception& error)
                    {
                        std::fprintf(stderr, "Cannot close source log: %s\n", error.what());
                        closeResult = errors::FAILED_CLOSE_STORE;
                    }
                    if (closeResult != errors::NONE)
                    {
                        std::lock_guard<std::mutex> lock(_sourceMutex);
                        state->closing = false;
                    }
                    state->closeReady = closeResult == errors::NONE;
                    continuation();
                };
                const F_bool posted = state->queue->post([state, close = std::move(close)]
                {
                    if (state->relocating)
                        state->deferredClose = close;
                    else
                        close();
                });
                if (!posted)
                    state->closing = false;
                return posted;
            }

            F_bool queueSourceOperation(
                const LogSource& source,
                std::function<F_void()> task)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                return !state->closing && state->queue->post(std::move(task));
            }

            F_bool postSourceContinuation(
                const LogSource& source,
                std::function<F_void()> task)
            {
                return requireSourceState(source)->queue->post(std::move(task));
            }

            F_err suspendSource(
                const LogSource& source)
            {
                const auto state = requireSourceState(source);
                state->relocating = true;
                F_err result = errors::NONE;
                try
                {
                    result = _store.suspendSource(state->identity);
                }
                catch (const std::exception& error)
                {
                    std::fprintf(stderr, "Cannot suspend source log: %s\n", error.what());
                    result = errors::FAILED_CLOSE_STORE;
                }
                if (result != errors::NONE)
                    state->relocating = false;
                return result;
            }

            F_err resumeSource(
                const LogSource& source,
                const std::filesystem::path& folder)
            {
                const auto state = requireSourceState(source);
                F_err result = errors::NONE;
                try
                {
                    result = _store.moveSource(state->identity, folder);
                }
                catch (const std::exception& error)
                {
                    std::fprintf(
                        stderr,
                        "Cannot resume source log after relocation: %s\n",
                        error.what());
                    result = errors::FAILED_OPEN_STORE;
                }
                const F_bool resumed = result == errors::NONE;
                for (const auto& entry : state->duringRelocation)
                    try
                    {
                        if (resumed)
                            _store.persist(entry);
                        else
                            _store.persistApplication(entry);
                    }
                    catch (const std::exception& error)
                    {
                        std::fprintf(
                            stderr,
                            "Cannot store log entry after relocation: %s\n",
                            error.what());
                        result = errors::GENERAL;
                    }
                state->duringRelocation.clear();
                state->relocating = false;
                return result;
            }

            F_void releaseDeferredClose(
                const LogSource& source)
            {
                const auto state = requireSourceState(source);
                auto close = std::move(state->deferredClose);
                if (close)
                    close();
            }

        public:
            F_void persist(
                const Entry& entry)
            {
                if (entry.source.kind != LogSourceKind::application)
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    const auto found = _sourceRoutes.find(entry.source);
                    if (found != _sourceRoutes.end() && !found->second->closing)
                    {
                        const auto worker = found->second;
                        if (!worker->queue->post([this, entry, worker]
                        {
                            if (worker->opening)
                                worker->duringOpening.push_back(entry);
                            else if (worker->relocating)
                                worker->duringRelocation.push_back(entry);
                            else
                                _store.persist(entry);
                        }))
                            std::fprintf(
                                stderr,
                                "Cannot queue source log entry: "
                                "source log worker is shutting down.\n");
                        return;
                    }
                }
                if (!_queue->post([this, entry] { _store.persistApplication(entry); }))
                    std::fprintf(
                        stderr,
                        "Cannot queue log entry: application log worker is shutting down.\n");
            }
        };
    }
}

#include "log_functions.hpp"

#endif
