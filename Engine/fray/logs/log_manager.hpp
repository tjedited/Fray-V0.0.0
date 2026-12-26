#ifndef FRAY_LOGS_LOG_MANAGER_HPP
#define FRAY_LOGS_LOG_MANAGER_HPP

#include <algorithm>
#include <atomic>
#include <chrono>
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
#include <utility>
#include <vector>

#include "../threads/thread.hpp"
#include "log.hpp"
#include "log_store.hpp"

namespace fray
{
    namespace logs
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

        using LogRecorder = std::function<F_void(const CapturedLog&)>;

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

        inline F_bool &consoleSuppressed()
        {
            thread_local F_bool suppressed = false;
            return suppressed;
        }

        template<F_bool& (*Flag)()>
        class Suppressor
        {
            private:
                F_bool _previous;

            public:
                Suppressor()
                    : _previous(std::exchange(Flag(), true))
                {
                }

                Suppressor(
                    const Suppressor &) = delete;

                Suppressor &operator=(
                    const Suppressor &) = delete;

                ~Suppressor()
                {
                    Flag() = _previous;
                }
        };

        using CaptureSuppression = Suppressor<captureSuppressed>;
        using ConsoleSuppression = Suppressor<consoleSuppressed>;

        class LogManager
        {
            enum class CaptureState
            {
                disabled,
                buffering,
                attached,
                detached
            };

            enum class OpeningState
            {
                pending,
                resolved,
                failed
            };

            struct SourceState
            {
                std::shared_ptr<threads::TaskQueue> queue = std::make_shared<threads::TaskQueue>();
                threads::Id thread = 0;
                F_bool started = false;
                F_bool closing = false;
                LogSource openingSource;
                LogSource identity;
                std::atomic<F_bool> closeReady{false};
                OpeningState opening = OpeningState::pending;
                std::vector<Entry> duringOpening;
                F_bool relocating = false;
                std::vector<Entry> duringRelocation;
                std::function<F_void()> deferredClose;
            };

            std::mutex _captureMutex;
            CaptureState _captureState = CaptureState::disabled;
            std::vector<CapturedLog> _pendingStartupLogs;
            LogRecorder _recorder;

            LogStore _store;
            threads::Id _thread = 0;
            F_bool _started = false;
            F_bool _stopped = false;
            std::shared_ptr<threads::TaskQueue> _queue = std::make_shared<threads::TaskQueue>();

            std::mutex _sourceMutex;
            std::map<LogSource, std::shared_ptr<SourceState>> _sources;
            std::map<LogSource, LogSource> _aliases;

            LogSource resolveSourceLocked(
                const LogSource& source)
            {
                const auto alias = _aliases.find(source);
                return alias == _aliases.end() ? source : alias->second;
            }

            std::shared_ptr<SourceState> requireSourceStateLocked(
                const LogSource& source)
            {
                const auto found = _sources.find(resolveSourceLocked(source));
                if (found == _sources.end())
                    throw std::logic_error("Source log state is not registered.");
                return found->second;
            }

            std::shared_ptr<SourceState> requireSourceState(
                const LogSource& source)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                return requireSourceStateLocked(source);
            }

            F_void flushOpeningLogsLocked(
                SourceState& state,
                OpeningState result)
            {
                if (state.opening != OpeningState::pending)
                    return;
                state.opening = result;
                if (state.duringOpening.empty())
                    return;

                // Post before releasing the registry lock so later writes cannot pass this batch.
                const auto& queue = result == OpeningState::resolved ? state.queue : _queue;
                if (!queue->post([this, result, source = state.identity,
                                  entries = std::move(state.duringOpening)]() mutable
                {
                    for (auto& entry : entries)
                    {
                        try
                        {
                            entry.source = source;
                            if (result == OpeningState::failed)
                                _store.persistApplication(entry);
                            else
                                _store.persist(entry);
                        }
                        catch (const std::exception& error)
                        {
                            stdoutError("Cannot store buffered source log: %s", error.what());
                        }
                    }
                }))
                    stdoutError("Cannot release buffered logs: log worker is shutting down.");
            }

        public:
            F_void setApplicationFolder(
                const std::filesystem::path& folder)
            {
                _store.setApplicationFolder(folder);
            }

            F_void enableCapture()
            {
                std::lock_guard<std::mutex> lock(_captureMutex);
                if (_captureState == CaptureState::detached || _started || _stopped)
                    throw std::logic_error(
                        "Cannot enable capture after logging has started or stopped.");
                if (_captureState == CaptureState::disabled)
                    _captureState = CaptureState::buffering;
            }

            F_bool captureEnabled()
            {
                std::lock_guard<std::mutex> lock(_captureMutex);
                return _captureState == CaptureState::buffering ||
                       _captureState == CaptureState::attached;
            }

            F_void attach(
                LogRecorder recorder)
            {
                std::lock_guard<std::mutex> lock(_captureMutex);
                if (_captureState == CaptureState::disabled)
                    return;
                if (!recorder)
                    throw std::invalid_argument("Engine log recorder must not be empty.");

                if (_captureState != CaptureState::buffering)
                    throw std::logic_error("Log manager is already attached or detached.");
                CaptureSuppression suppression;
                for (const auto &entry : _pendingStartupLogs)
                    recorder(entry);
                _pendingStartupLogs.clear();
                _recorder = std::move(recorder);
                _captureState = CaptureState::attached;
            }

            F_void captureLog(
                const F_char *process,
                const F_char *level,
                F_long thread,
                const F_char *message)
            {
                if (captureSuppressed())
                    return;

                const auto now = std::chrono::system_clock::now().time_since_epoch();
                CapturedLog entry{
                    process,
                    level,
                    thread,
                    currentLogSource(),
                    message,
                    static_cast<F_ulonglong>(
                        std::chrono::duration_cast<std::chrono::microseconds>(now).count()),
                    !consoleSuppressed()};
                LogRecorder recorder;
                {
                    std::lock_guard<std::mutex> lock(_captureMutex);
                    if (_captureState == CaptureState::disabled ||
                        _captureState == CaptureState::detached)
                        return;
                    if (_captureState == CaptureState::buffering)
                    {
                        _pendingStartupLogs.push_back(std::move(entry));
                        return;
                    }
                    recorder = _recorder;
                }
                CaptureSuppression suppression;
                recorder(entry);
            }

            F_void detach()
            {
                F_size pendingStartupLogCount = 0;
                {
                    std::lock_guard<std::mutex> lock(_captureMutex);
                    if (_captureState == CaptureState::detached)
                        return;
                    _captureState = CaptureState::detached;
                    pendingStartupLogCount = _pendingStartupLogs.size();
                    _pendingStartupLogs.clear();
                    _recorder = nullptr;
                }
                if (pendingStartupLogCount > 0)
                {
                    stdoutError(
                        "%s Pending startup logs: %zu.",
                        fray::errors::description(fray::errors::FAILED_STORE_STARTUP_LOGS),
                        pendingStartupLogCount);
                }
            }

            F_void start()
            {
                if (_started || _stopped)
                    throw std::logic_error("LogManager cannot be restarted.");
                _started = true;
                _thread = threads::spawn("application-logs", [queue = _queue](threads::StopToken)
                {
                    queue->run();
                });
            }

            F_void stop()
            {
                _stopped = true;
                detach();
                _queue->shutdown();
                threads::join(_thread);
            }

            F_void beginSource(
                const LogSource& source)
            {
                auto state = std::make_shared<SourceState>();
                state->openingSource = source;
                std::lock_guard<std::mutex> lock(_sourceMutex);
                if (_aliases.count(source) || !_sources.emplace(source, std::move(state)).second)
                    throw std::logic_error("Source log state is already registered.");
            }

            F_void startSource(
                const LogSource& source,
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                if (state->started)
                    throw std::logic_error("Source log worker cannot be restarted.");
                state->thread = threads::spawn(name, [queue = state->queue](threads::StopToken)
                {
                    queue->run();
                });
                state->started = true;
            }

            F_void registerSource(
                const LogSource& source,
                const LogSource& openingSource)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(openingSource);
                if (!(state->openingSource == openingSource) ||
                    state->opening != OpeningState::pending || state->closing ||
                    _aliases.count(openingSource) || _aliases.count(source) ||
                    source.kind == LogSourceKind::application || source == openingSource)
                    throw std::logic_error("Invalid source log registration.");

                const auto previous = _sources.find(source);
                if (previous != _sources.end())
                {
                    const auto& old = previous->second;
                    if (!old->closing || !old->closeReady)
                        throw std::logic_error("Source log identity is already registered.");
                    // A reopened project may still have a closed worker awaiting retirement.
                    _sources.emplace(old->openingSource, old);
                    _aliases.erase(old->openingSource);
                    _sources.erase(previous);
                }

                LogSource key = source;
                state->identity = source;
                _aliases.emplace(openingSource, source);
                auto node = _sources.extract(openingSource);
                node.key() = std::move(key);
                _sources.insert(std::move(node));
            }

            F_void openSource(
                const LogSource& source,
                const std::filesystem::path& folder)
            {
                std::shared_ptr<SourceState> state;
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    state = requireSourceStateLocked(source);
                    if (!state->started || state->closing || state->opening != OpeningState::pending ||
                        state->identity.kind == LogSourceKind::application)
                        throw std::logic_error("Source log is not ready to open.");
                }
                try
                {
                    _store.openSource(state->identity, folder);
                }
                catch (const std::exception&)
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    flushOpeningLogsLocked(*state, OpeningState::failed);
                    throw;
                }
                std::lock_guard<std::mutex> lock(_sourceMutex);
                flushOpeningLogsLocked(*state, OpeningState::resolved);
            }

            F_void discardOpening(
                const LogSource& source)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                flushOpeningLogsLocked(*requireSourceStateLocked(source), OpeningState::failed);
            }

            F_void requestSourceStop(
                const LogSource& source)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                flushOpeningLogsLocked(*state, OpeningState::failed);
                state->closing = true;
                state->queue->shutdown();
            }

            F_bool sourceRunning(
                const LogSource& source)
            {
                const auto state = requireSourceState(source);
                return state->started && threads::running(state->thread);
            }

            F_void joinSource(
                const LogSource& source)
            {
                const auto state = requireSourceState(source);
                if (state->started)
                    threads::join(state->thread);
            }

            F_void retireSource(
                const LogSource& source)
            {
                std::shared_ptr<SourceState> state;
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    state = requireSourceStateLocked(source);
                    flushOpeningLogsLocked(*state, OpeningState::failed);
                    state->closing = true;
                    state->queue->shutdown();
                }
                if (state->started)
                    threads::join(state->thread);
                std::lock_guard<std::mutex> lock(_sourceMutex);
                _sources.erase(resolveSourceLocked(state->openingSource));
                _aliases.erase(state->openingSource);
            }

            F_void clearSourceRoutes()
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                _aliases.clear();
                _sources.clear();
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
                    stdoutError("Cannot suspend source log: %s", error.what());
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
                    stdoutError(
                        "Cannot resume source log after relocation: %s",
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
                        stdoutError(
                            "Cannot store log entry after relocation: %s",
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

            F_bool queueSourceClose(
                const LogSource& source,
                std::function<F_void()> continuation)
            {
                std::lock_guard<std::mutex> lock(_sourceMutex);
                const auto state = requireSourceStateLocked(source);
                state->closeReady = false;
                state->closing = true;
                auto close = [this, state, continuation = std::move(continuation)]
                {
                    F_err closeResult = errors::NONE;
                    try
                    {
                        closeResult = _store.closeSource(state->identity);
                    }
                    catch (const std::exception& error)
                    {
                        stdoutError("Cannot close source log: %s", error.what());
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

            F_bool sourceCloseReady(
                const LogSource& source)
            {
                return requireSourceState(source)->closeReady.load();
            }

            F_err closeSource(
                const LogSource& source)
            {
                LogSource resolved;
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    resolved = resolveSourceLocked(source);
                    const auto found = _sources.find(resolved);
                    if (found != _sources.end() && found->second->opening != OpeningState::resolved)
                        return errors::NONE;
                }
                return _store.closeSource(resolved);
            }

            std::optional<Entry> prepare(
                Entry entry)
            {
                return _store.prepare(std::move(entry));
            }

            F_void persist(
                Entry entry)
            {
                if (entry.source.kind != LogSourceKind::application)
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    const auto found = _sources.find(resolveSourceLocked(entry.source));
                    if (found != _sources.end())
                    {
                        const auto worker = found->second;
                        if (worker->opening == OpeningState::pending)
                        {
                            worker->duringOpening.push_back(std::move(entry));
                            return;
                        }
                        entry.source = worker->identity;
                        if (!worker->closing && worker->opening == OpeningState::resolved)
                        {
                            if (!worker->queue->post([this, entry = std::move(entry), worker]
                            {
                                if (worker->relocating)
                                    worker->duringRelocation.push_back(entry);
                                else
                                    _store.persist(entry);
                            }))
                                stdoutError("Cannot queue source log entry: worker is shutting down.");
                            return;
                        }
                    }
                }
                if (!_queue->post([this, entry = std::move(entry)] { _store.persistApplication(entry); }))
                    stdoutError(
                        "Cannot queue log entry: application log worker is shutting down.");
            }

            Page page(
                Query query)
            {
                if (query.source)
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    query.source = resolveSourceLocked(*query.source);
                }
                return _store.page(query);
            }

            F_void queueHistory(
                std::function<F_void()> task)
            {
                auto remaining = std::make_shared<std::atomic<F_size>>(1);
                const auto completed = [queue = _queue, task = std::move(task), remaining]
                {
                    if (remaining->fetch_sub(1) == 1 && !queue->post(task))
                        stdoutError(
                            "Cannot queue log page request: "
                            "application log worker is shutting down.");
                };
                {
                    std::lock_guard<std::mutex> lock(_sourceMutex);
                    for (const auto& route : _sources)
                    {
                        if (!route.second->started)
                            continue;
                        ++*remaining;
                        if (!route.second->queue->post(completed))
                        {
                            stdoutError(
                                "Cannot queue source log history barrier: "
                                "worker is shutting down.");
                            completed();
                        }
                    }
                }
                completed();
            }
        };
    }
}

#endif
