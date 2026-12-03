/**
 * @file
 * @brief Captures Engine logs during startup and forwards them to attached application and IPC managers.
 */

#ifndef _FRAY_ENGINE_LOG_SINK_HPP_
#define _FRAY_ENGINE_LOG_SINK_HPP_

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

#include "log_manager.hpp"
#include "fray_manager.hpp"
#include "ipc_manager.hpp"

namespace fray
{
    namespace log
    {
        /**
         * @brief Captures Engine logs before managers exist and forwards them once attached.
         * Construct before startup logging. The attachment must be destroyed before its managers.
         */
        class EngineLogSink
        {
            /** @brief An owned log line captured before the managers were attached. */
            struct Captured
            {
                std::string level;
                F_long thread;
                std::string project;
                std::string text;
                std::uint64_t arrivedUs;
                bool consoleVisible;
            };

            /** @brief Shared callback state, kept alive by in-flight sink snapshots. */
            struct State
            {
                std::mutex mutex;
                std::condition_variable idle;
                std::vector<Captured> pending;
                FrayManager* app = nullptr;
                ipc::IPCManager* ipc = nullptr;
                std::size_t active = 0;
                bool forwarding = true;
                bool detached = false;
            };

            /** @brief Releases an in-flight call even if recording throws. */
            struct ActiveCall
            {
                std::shared_ptr<State> state;
                /** @brief Marks the callback complete and wakes a detaching owner. */
                ~ActiveCall()
                {
                    std::lock_guard<std::mutex> lock(state->mutex);
                    if (--state->active == 0)
                        state->idle.notify_all();
                }
            };

            /** @brief Restores the thread-local recursion guard. */
            struct RecursionGuard
            {
                bool& busy;
                /** @brief Clears the guard on every exit path. */
                ~RecursionGuard() { busy = false; }
            };

            std::shared_ptr<State> _state = std::make_shared<State>();

            /**
             * @brief Stops accepting sink calls and waits for existing calls to release the manager references.
             * Call while both attached managers are still alive, and not from a sink callback.
             */
            void detach()
            {
                std::unique_lock<std::mutex> lock(_state->mutex);
                if (_state->detached)
                    return;
                _state->detached = true;
                lock.unlock();
                setSink(nullptr);
                lock.lock();
                _state->idle.wait(lock, [this] { return _state->active == 0; });
                if (!_state->pending.empty())
                {
                    std::fprintf(stderr, "Cannot store %zu startup log entries: log sink was never attached.\n",
                                 _state->pending.size());
                    _state->pending.clear();
                }
                _state->app = nullptr;
                _state->ipc = nullptr;
            }

        public:
            /**
             * @brief Installs the startup buffer before the managers are created.
             */
            EngineLogSink()
            {
                setSink([state = _state](const F_char*, const F_char* level, F_long thread,
                                         const std::string& project, const F_char* message, bool consoleVisible)
                {
                    thread_local bool busy = false;
                    if (busy)
                        return;
                    busy = true;
                    RecursionGuard guard{busy};
                    const auto now = std::chrono::system_clock::now().time_since_epoch();
                    Captured entry{level, thread, project, message, static_cast<std::uint64_t>(
                        std::chrono::duration_cast<std::chrono::microseconds>(now).count()), consoleVisible};
                    FrayManager* app;
                    ipc::IPCManager* ipc;
                    {
                        std::lock_guard<std::mutex> lock(state->mutex);
                        if (state->detached)
                            return;
                        if (!state->app)
                        {
                            state->pending.push_back(std::move(entry));
                            return;
                        }
                        app = state->app;
                        ipc = state->forwarding ? state->ipc : nullptr;
                        ++state->active;
                    }
                    ActiveCall active{state};
                    app->recordEngineLog(entry.level.c_str(), entry.thread, entry.project, entry.text.c_str(), ipc,
                                         entry.arrivedUs, entry.consoleVisible);
                });
            }

            EngineLogSink(const EngineLogSink&) = delete;
            EngineLogSink& operator=(const EngineLogSink&) = delete;

            /** @brief Removes the sink if it has not already been detached. */
            ~EngineLogSink() { detach(); }

            /**
             * @brief Keeps the sink attached to live managers and detaches it on destruction.
             * Declare after the managers so it is destroyed before them.
             */
            class Attachment
            {
                EngineLogSink& _sink;
            public:
                /**
                 * @brief Attaches the managers and submits buffered startup lines in capture order.
                 * @param sink Startup sink that must outlive this attachment.
                 * @param app Manager that owns entry preparation and persistence.
                 * @param ipc Manager used for Console delivery.
                 * @throws std::logic_error If the sink is already attached or detached.
                 */
                Attachment(
                    EngineLogSink& sink,
                    FrayManager& app,
                    ipc::IPCManager& ipc)
                    : _sink(sink)
                {
                    std::lock_guard<std::mutex> lock(sink._state->mutex);
                    if (sink._state->app || sink._state->detached)
                        throw std::logic_error("Engine log sink is already attached or detached.");
                    for (const auto& entry : sink._state->pending)
                        app.recordEngineLog(entry.level.c_str(), entry.thread, entry.project, entry.text.c_str(), &ipc,
                                            entry.arrivedUs, entry.consoleVisible);
                    sink._state->pending.clear();
                    sink._state->app = &app;
                    sink._state->ipc = &ipc;
                }
                Attachment(const Attachment&) = delete;
                Attachment& operator=(const Attachment&) = delete;
                /** @brief Detaches before the managers are destroyed. */
                ~Attachment() { _sink.detach(); }
            };

            /**
             * @brief Stops forwarding to the renderer while continuing to store Engine logs.
             */
            F_void stopForwarding()
            {
                std::lock_guard<std::mutex> lock(_state->mutex);
                _state->forwarding = false;
            }
        };
    }
}

#endif
