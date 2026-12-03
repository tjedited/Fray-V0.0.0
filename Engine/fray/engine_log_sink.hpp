/**
 * @file
 * @brief Keeps Engine log lines available before the application and IPC managers are ready.
 * Buffering startup logs prevents early diagnostics from being lost before the normal recording path exists.
 * The sink captures owned log data, replays it on attachment, and routes later entries through the application manager.
 * Like a temporary inbox opened before an office is staffed, it holds early notes until they can be processed.
 * See fray::log::EngineLogSink::Attachment for connecting the managers.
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
         * @brief Captures startup log entries and submits later entries through the attached managers.
         * Startup can produce logs before storage and renderer forwarding are available, so a temporary buffer
         * preserves early entries. A shared callback state holds the buffer and protects manager references,
         * like an inbox that starts collecting notes before the office opens.
         * See fray::log::EngineLogSink::Attachment for replay and lifetime management.
         *
         * Construct before startup logging. The attachment must be destroyed before its managers.
         */
        class EngineLogSink
        {
            /**
             * @brief Owns the information needed to replay one captured Engine log entry.
             * Copying the fields keeps startup entries valid after the original logging call returns.
             * It stores the text, context, timestamp, and Console visibility, like a complete note in an inbox.
             * See fray::log::EngineLogSink::Attachment for replaying captured entries.
             */
            struct Captured
            {
                /** Log severity name. */
                std::string level;
                /** Thread identifier associated with the entry. */
                F_long thread;
                /** Project associated with the entry, if any. */
                std::string project;
                /** Captured message text. */
                std::string text;
                /** Capture time in microseconds since the system clock epoch. */
                std::uint64_t arrivedUs;
                /** Whether the entry should be shown in the Console. */
                bool consoleVisible;
            };

            /**
             * @brief Holds the sink's buffer, manager references, and callback-lifetime bookkeeping.
             * Shared ownership keeps callback state alive while a sink snapshot is in flight.
             * A mutex protects attachment, forwarding, and active-call state, like a guarded inbox and its ledger.
             * See fray::log::EngineLogSink::detach for releasing manager references safely.
             */
            struct State
            {
                /** Guards the fields in this state. */
                std::mutex mutex;
                /** Wakes a detaching owner when active callbacks finish. */
                std::condition_variable idle;
                /** Startup entries awaiting attachment. */
                std::vector<Captured> pending;
                /** Application manager used for recording, or null before attachment or after detachment. */
                FrayManager* app = nullptr;
                /** IPC manager used for forwarding, or null before attachment or after detachment. */
                ipc::IPCManager* ipc = nullptr;
                /** Number of callbacks currently using manager references. */
                std::size_t active = 0;
                /** Whether subsequent entries may be forwarded through IPC. */
                bool forwarding = true;
                /** Whether the sink has stopped accepting calls. */
                bool detached = false;
            };

            /**
             * @brief Accounts for an in-flight callback until its manager access is complete.
             * A scope guard releases the count even if recording exits through an exception.
             * Its destructor decrements the active count and wakes a detaching owner when it reaches zero,
             * like checking an active visitor out of a guarded office. See fray::log::EngineLogSink::detach.
             */
            struct ActiveCall
            {
                /** Shared state whose active count this guard releases. */
                std::shared_ptr<State> state;
                /**
                 * @brief Releases one callback's active-manager reference on scope exit.
                 * Decrementing under the mutex lets detachment know when the references are no longer in use.
                 * It signals the condition variable when the count reaches zero, like checking out the last
                 * visitor and notifying the office. See fray::log::EngineLogSink::detach for the wait.
                 */
                ~ActiveCall()
                {
                    std::lock_guard<std::mutex> lock(state->mutex);
                    if (--state->active == 0)
                        state->idle.notify_all();
                }
            };

            /**
             * @brief Clears a logging callback's thread-local recursion flag on scope exit.
             * Recursive logging from the recording path must not re-enter the same sink indefinitely.
             * The guard resets the flag even on an exceptional exit, like reopening an inbox after processing a note.
             * See fray::log::EngineLogSink for where the guard is used.
             */
            struct RecursionGuard
            {
                /** Thread-local flag owned by the active callback. */
                bool& busy;
                /**
                 * @brief Clears the active callback's recursion flag on scope exit.
                 * Resetting the flag allows future independent log calls on the thread to be captured.
                 * It sets the referenced flag to false, like reopening an inbox after a note is handled.
                 * See fray::log::EngineLogSink for the guarded callback.
                 */
                ~RecursionGuard() { busy = false; }
            };

            /** Callback state shared with in-flight sink snapshots. */
            std::shared_ptr<State> _state = std::make_shared<State>();

            /**
             * @brief Removes the sink and releases its references to the attached managers.
             * In-flight local callbacks must finish before those managers can be destroyed safely.
             * It marks the sink detached, unregisters it, waits for active callbacks, and clears references,
             * like closing an inbox after its current visitors leave. See fray::log::EngineLogSink::Attachment
             * for the owner that invokes detachment.
             *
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
             * @brief Installs the Engine log callback before the managers are created.
             * Capturing early lines preserves startup diagnostics until a recording path is available.
             * The callback copies each entry into the pending buffer or passes it to the attached application
             * manager, like opening an inbox before the office is staffed.
             * See fray::log::EngineLogSink::Attachment for replaying the buffer.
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

            /**
             * @brief Prevents copying the owner of the installed sink.
             * One owner keeps registration and detachment responsibilities unambiguous.
             * The copy constructor is deleted, like assigning an inbox a single custodian.
             * See fray::log::EngineLogSink::Attachment for the manager lifetime boundary.
             */
            EngineLogSink(const EngineLogSink&) = delete;
            /**
             * @brief Prevents copy assignment of the installed sink owner.
             * Unique ownership avoids replacing the object responsible for detachment.
             * The assignment operator is deleted, like keeping one custodian for an inbox.
             * See fray::log::EngineLogSink::Attachment for attachment ownership.
             */
            EngineLogSink& operator=(const EngineLogSink&) = delete;

            /**
             * @brief Detaches the sink when its owner is destroyed.
             * Removing the callback avoids leaving it registered after its owner goes away.
             * The destructor calls detach, like closing the inbox when its custodian leaves.
             * See fray::log::EngineLogSink::detach for the local callback wait and lifetime requirements.
             */
            ~EngineLogSink() { detach(); }

            /**
             * @brief Owns the period during which the sink may use the application and IPC managers.
             * A scoped attachment makes the managers' lifetime requirement explicit.
             * Construction attaches them and replays buffered entries; destruction detaches the sink,
             * like staffing an inbox for a defined shift. See fray::log::EngineLogSink for capture behavior.
             *
             * Declare after the managers so it is destroyed before them.
             */
            class Attachment
            {
                /** Sink detached when the attachment ends. */
                EngineLogSink& _sink;
            public:
                /**
                 * @brief Attaches live managers and submits buffered startup lines in capture order.
                 * Replaying the buffer preserves early diagnostics when normal recording becomes available.
                 * Under the sink mutex it checks attachment state, submits pending entries, and stores the
                 * manager references, like handing the inbox's accumulated notes to its new staff.
                 * See fray::log::EngineLogSink::stopForwarding for stopping later renderer forwarding.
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
                /**
                 * @brief Prevents copying the scoped attachment.
                 * A single attachment owns detachment so manager lifetimes remain clear.
                 * The copy constructor is deleted, like assigning one custodian to a staffed inbox.
                 * See fray::log::EngineLogSink::detach for cleanup.
                 */
                Attachment(const Attachment&) = delete;
                /**
                 * @brief Prevents copy assignment of the scoped attachment.
                 * Unique ownership keeps detachment tied to the original scope.
                 * The operator is deleted, like keeping one custodian for the inbox's shift.
                 * See fray::log::EngineLogSink::detach for cleanup.
                 */
                Attachment& operator=(const Attachment&) = delete;
                /**
                 * @brief Detaches the sink when the attachment scope ends.
                 * Detachment prevents callbacks from using managers after they are destroyed.
                 * It delegates to the sink's cleanup, like closing the inbox at the end of the staff's shift.
                 * See fray::log::EngineLogSink::detach for the callback wait.
                 */
                ~Attachment() { _sink.detach(); }
            };

            /**
             * @brief Stops passing the IPC manager to subsequent Engine log recordings.
             * Shutdown can continue recording logs after renderer forwarding is no longer appropriate.
             * It clears the forwarding flag under the mutex, like closing the delivery window while keeping the
             * inbox open. See fray::log::EngineLogSink::Attachment for the attached managers.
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
