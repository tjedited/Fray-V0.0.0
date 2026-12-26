/**
 * @file
 * @brief Coordinates Engine worker threads and work posted to their local task queues.
 * Shared stop tokens and a thread registry make cooperative shutdown and thread ownership explicit.
 * This header starts and tracks threads, signals stop requests, and runs queued tasks on a designated thread.
 * Like a workshop coordinator, it assigns work and asks workers to finish before joining them.
 * See fray::threads::ThreadManager for thread ownership and fray::threads::TaskQueue for posted work.
 */
#ifndef FRAY_THREAD_MANAGER_HPP
#define FRAY_THREAD_MANAGER_HPP

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <exception>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include "logs/log_api.hpp"

namespace fray
{
    /**
     * @brief Groups the Engine's local worker-thread and task-queue utilities.
     * Keeping cancellation, work queues, and thread ownership together gives Engine managers a consistent
     * lifecycle model. The helpers share stop signals and queue tasks without making the posting thread wait
     * for their execution, like a coordinator leaving jobs for workshop workers.
     * See fray::threads::ThreadManager for the registry and fray::threads::StopToken for cooperative stops.
     */
    namespace threads
    {
        /**
         * @brief Shares a cooperative stop request with a worker and any other token holders.
         * A shared flag lets a manager request shutdown without forcibly terminating a thread.
         * Copies refer to the same mutex-protected state and wake condition, like several people watching
         * the same stop signal. See fray::threads::ThreadManager::requestStop for a registry-level request.
         *
         * Default construction creates a fresh, unset shared State. The implicit destructor releases this
         * token's ownership; it does not request a stop or wake waiters. The state remains alive while
         * another token copy owns it.
         *
         * Any thread may use any copy.
         */
        class StopToken
        {
            private:
                /**
                 * @brief Holds the stop flag shared by copies of a token.
                 * Shared ownership keeps the signal alive for each holder. The mutex and condition variable
                 * protect and announce changes, like a shared stop light and its bell.
                 * See fray::threads::StopToken::requestStop for setting the flag.
                 */
                struct State
                {
                    /** Guards the stop flag and wait predicate. */
                    std::mutex mutex;
                    /** Wakes token waiters when a stop is requested. */
                    std::condition_variable wake;
                    /** True once a stop has been requested. */
                    bool stop = false;
                };
                /** State shared by all copies of this token. */
                std::shared_ptr<State> _state = std::make_shared<State>();

            public:
                /**
                 * @brief Checks whether a cooperative stop has been requested.
                 * A worker can poll the shared flag and decide when to exit safely.
                 * It reads the flag under the token's mutex, like looking at a shared stop light.
                 * See fray::threads::StopToken::requestStop for setting the signal.
                 * @return True once a stop was requested through any copy.
                 */
                bool stopRequested() const
                {
                    std::lock_guard<std::mutex> lock(_state->mutex);
                    return _state->stop;
                }

                /**
                 * @brief Waits locally for a stop request or a time limit.
                 * A condition variable lets a sleeping worker wake promptly instead of polling continuously.
                 * It waits on the shared flag for at most the supplied duration, like resting beside a bell
                 * that rings when it is time to stop. See fray::threads::StopToken::requestStop for waking waiters.
                 * @param duration Maximum time to sleep. The token's mutex is released while sleeping.
                 * @return true if a stop was requested (immediately or during the wait); false if the time ran out.
                 */
                template<typename Rep, typename Period>
                bool waitFor(
                    const std::chrono::duration<Rep, Period>& duration) const
                {
                    std::unique_lock<std::mutex> lock(_state->mutex);
                    return _state->wake.wait_for(lock, duration, [this] { return _state->stop; });
                }

                /**
                 * @brief Requests a cooperative stop and wakes threads waiting on the token.
                 * Sharing the signal lets all token copies observe the same request without forcing a thread to exit.
                 * It sets the flag under the mutex and notifies waiters, like switching on a stop light and
                 * ringing its bell. See fray::threads::StopToken::waitFor for the waiting side.
                 *
                 * Safe from any thread; repeated requests leave the flag set.
                 */
                void requestStop() const
                {
                    {
                        std::lock_guard<std::mutex> lock(_state->mutex);
                        _state->stop = true;
                    }
                    _state->wake.notify_all();
                }
        };

        /**
         * @brief Runs posted tasks serially on one designated thread.
         * A queue lets other threads submit work without waiting for it to execute.
         * The runner drains tasks in posting order and wakes for new work or shutdown, like one worker
         * taking jobs from an inbox. See fray::threads::TaskQueue::post for submission.
         *
         * Default construction creates an empty queue that accepts tasks. The implicit destructor does
         * not shut down or join a runner; the owner must stop the runner and ensure it has exited before
         * destroying the queue.
         *
         * post() and shutdown() are safe from any thread; run() belongs to the one thread that drains it.
         */
        class TaskQueue
        {
            private:
                /** Guards _tasks and _shutdown. Tasks run with it released. */
                std::mutex _mutex;
                /** Wakes run() when a task is posted or shutdown is requested. */
                std::condition_variable _wake;
                /** Tasks waiting to run, oldest first. */
                std::deque<std::function<void()>> _tasks;
                /** True once shutdown() was called; no new tasks are accepted. */
                bool _shutdown = false;

            public:
                /**
                 * @brief Submits work to the queue's designated thread without waiting for it to run.
                 * A protected FIFO keeps callers independent of the worker's execution time.
                 * It appends the task and wakes the runner unless shutdown has started, like placing a job in
                 * an inbox. See fray::threads::TaskQueue::run for task execution.
                 * @param task Work to run later.
                 * @return false (and drops the task) once the queue has been shut down; true if queued.
                 */
                bool post(
                    std::function<void()> task)
                {
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        if (_shutdown)
                            return false;
                        _tasks.push_back(std::move(task));
                    }
                    _wake.notify_one();
                    return true;
                }

                /**
                 * @brief Stops the queue from accepting new tasks and wakes its runner.
                 * Draining already accepted work lets the owner shut down without abandoning the queue.
                 * It sets the shutdown flag under the mutex and notifies waiters, like closing an inbox while
                 * leaving its existing jobs for the worker. See fray::threads::TaskQueue::run for the exit rule.
                 *
                 * Safe from any thread; the runner exits after the queue is empty and keepAlive is false.
                 */
                void shutdown()
                {
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        _shutdown = true;
                    }
                    _wake.notify_all();
                }

                /**
                 * @brief Executes queued work on the calling thread until shutdown conditions are satisfied.
                 * A single runner preserves task order, while releasing the mutex around execution lets other
                 * threads post work. It waits for tasks, runs them one at a time, and logs task exceptions,
                 * like a worker processing an inbox until it is closed and empty.
                 * See fray::threads::TaskQueue::shutdown for closing the queue.
                 *
                 * Call on the thread that should execute the tasks. Task exceptions do not stop the loop.
                 * @param keepAlive Optional predicate; while it returns true the loop keeps running even after shutdown(). Evaluated under the queue's mutex.
                 */
                void run(
                    const std::function<bool()>& keepAlive = nullptr)
                {
                    for (;;)
                    {
                        std::function<void()> task;
                        {
                            std::unique_lock<std::mutex> lock(_mutex);
                            const auto finished = [&] { return _shutdown && !(keepAlive && keepAlive()); };
                            _wake.wait_for(lock, std::chrono::milliseconds(50),
                                           [&] { return !_tasks.empty() || finished(); });
                            if (_tasks.empty())
                            {
                                if (finished())
                                    return;
                                continue;
                            }
                            task = std::move(_tasks.front());
                            _tasks.pop_front();
                        }
                        try
                        {
                            task();
                        }
                        catch (const std::exception& error)
                        {
                            fray::logs::engineError("Thread task failed: %s", error.what());
                        }
                        catch (...)
                        {
                            fray::logs::engineError("Thread task failed with an unknown exception.");
                        }
                    }
                }
        };

        /**
         * @brief Owns and tracks Engine threads so their local lifecycle can be managed together.
         * A registry of named threads and cooperative stop tokens makes shutdown and diagnostics explicit.
         * It starts threads, records their status, requests stops, and joins them, like a coordinator keeping
         * a roster of workshop workers. See fray::threads::StopToken for the cooperative stop signal.
         *
         * Every method is safe from any thread; one internal mutex guards the registry and is never held while joining or running thread bodies.
         * The destructor logs the names of threads still running, requests stop on all, and joins them (blocking).
         * Not copyable.
         */
        class ThreadManager
        {
            public:
                /** @brief Handle for a spawned thread; ids start at 1 and are never reused. */
                using Id = std::uint64_t;

            private:
                /**
                 * @brief Holds the registry's ownership and status for one managed thread.
                 * Keeping the thread, stop token, name, and completion flag together lets the manager track
                 * and join it. It is like one worker's row on a roster.
                 * See fray::threads::ThreadManager::spawn for record creation.
                 */
                struct Entry
                {
                    /** Name shown in logs. */
                    std::string name;
                    /** The owned thread, joined by join(). */
                    std::thread thread;
                    /** Token passed to the thread body to signal stop. */
                    StopToken token;
                    /** Set to true when the thread body has returned. */
                    std::shared_ptr<std::atomic<bool>> finished;
                };
                /** Guards _entries and _next. */
                mutable std::mutex _mutex;
                /** All threads not yet joined. */
                std::map<Id, Entry> _entries;
                /** Next id to hand out. */
                Id _next = 1;

            public:
                /**
                 * @brief Creates a thread manager with an empty registry.
                 * An empty initial roster lets the Engine register only workers it starts.
                 * Default-initialized state starts the ID sequence and registry, like opening a blank roster.
                 * See fray::threads::ThreadManager::spawn for registering a worker.
                 */
                ThreadManager() = default;
                /**
                 * @brief Prevents copying a manager that owns thread handles.
                 * Unique ownership avoids two registries claiming responsibility for the same threads.
                 * This constructor is deleted, like a roster that cannot duplicate worker ownership.
                 * See fray::threads::ThreadManager::spawn for creating owned threads.
                 */
                ThreadManager(
                    const ThreadManager&) = delete;
                /**
                 * @brief Prevents copy assignment of the thread registry.
                 * Unique ownership keeps thread handles and shutdown responsibilities with one manager.
                 * This assignment operator is deleted, like refusing to overwrite one worker roster with another.
                 * See fray::threads::ThreadManager::joinAll for releasing owned threads.
                 */
                ThreadManager& operator=(
                    const ThreadManager&) = delete;

                /**
                 * @brief Requests all managed threads to stop and joins them during destruction.
                 * Joining prevents owned thread handles from outliving the manager.
                 * It logs still-running names, signals every token, and joins registered threads, like closing
                 * a workshop after asking the workers to leave. See fray::threads::ThreadManager::joinAll for joining.
                 *
                 * This blocks while joined threads finish; a worker that ignores its stop request can delay destruction.
                 */
                ~ThreadManager()
                {
                    const std::vector<std::string> remaining = runningNames();
                    if (!remaining.empty())
                    {
                        std::string names;
                        for (const std::string& name : remaining)
                            names += (names.empty() ? "" : ", ") + name;
                        fray::logs::engineWarn("Waiting on %zu thread(s) to finish: %s", remaining.size(), names.c_str());
                    }
                    stopAll();
                    joinAll();
                }

                /**
                 * @brief Starts and registers a named thread with a cooperative stop token.
                 * Tracking the handle and completion flag lets the manager inspect and stop the worker later.
                 * It starts the body, catches and logs escaping exceptions, and records the thread under a new ID,
                 * like assigning a worker a roster number. See fray::threads::ThreadManager::requestStop for signaling it.
                 * The registry entry is allocated before the thread starts so allocation failure cannot leave an unowned worker.
                 * @param name Label used in logs and runningNames().
                 * @param body Function run on the new thread; receives the token it should poll to know when to stop.
                 * @return Id to use with running(), requestStop() and join().
                 */
                Id spawn(
                    const std::string& name,
                    std::function<void(StopToken)> body)
                {
                    StopToken token;
                    auto finished = std::make_shared<std::atomic<bool>>(false);
                    std::lock_guard<std::mutex> lock(_mutex);
                    const Id id = _next++;
                    const auto entry = _entries.emplace(id, Entry{name, std::thread{}, token, finished}).first;
                    try
                    {
                        entry->second.thread = std::thread([name, body = std::move(body), token, finished]
                        {
                            try
                            {
                                body(token);
                            }
                            catch (const std::exception& error)
                            {
                                fray::logs::engineError("Thread %s failed: %s", name.c_str(), error.what());
                            }
                            catch (...)
                            {
                                fray::logs::engineError("Thread %s failed with an unknown exception.", name.c_str());
                            }
                            finished->store(true);
                        });
                    }
                    catch (const std::system_error&)
                    {
                        _entries.erase(entry);
                        throw;
                    }
                    catch (const std::bad_alloc&)
                    {
                        _entries.erase(entry);
                        throw;
                    }
                    return id;
                }

                /**
                 * @brief Checks whether a registered thread's body has not yet returned.
                 * The shared completion flag allows a status check without joining the thread.
                 * It looks up the ID under the registry mutex and reads the flag, like checking one worker's roster row.
                 * See fray::threads::ThreadManager::runningNames for a list of active names.
                 * @param id Id from spawn().
                 * @return true if it exists and its body has not returned; false if finished, joined or unknown.
                 */
                bool running(
                    Id id) const
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = _entries.find(id);
                    return found != _entries.end() && !found->second.finished->load();
                }

                /**
                 * @brief Counts registered threads whose bodies have not yet returned.
                 * A count provides a quick view of active local work without joining threads.
                 * It scans the completion flags under the registry mutex, like counting active workers on a roster.
                 * See fray::threads::ThreadManager::runningNames for the corresponding names.
                 * @return Number of registered threads still running.
                 */
                std::size_t running() const
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    std::size_t count = 0;
                    for (const auto& entry : _entries)
                        if (!entry.second.finished->load())
                            ++count;
                    return count;
                }

                /**
                 * @brief Lists the names of registered threads whose bodies have not yet returned.
                 * Names help identify local workers that may delay shutdown without joining them.
                 * It checks the registry's completion flags under the mutex, like reading active names from a roster.
                 * See fray::threads::ThreadManager::joinAll for joining registered threads.
                 * @return Names of the registered threads still running.
                 */
                std::vector<std::string> runningNames() const
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    std::vector<std::string> names;
                    for (const auto& entry : _entries)
                        if (!entry.second.finished->load())
                            names.push_back(entry.second.name);
                    return names;
                }

                /**
                 * @brief Requests one registered thread to stop without waiting for its body to finish.
                 * Cooperative signaling lets the worker choose a safe exit point. It finds the ID under the
                 * registry mutex and sets its token, like asking one worker to finish its shift.
                 * See fray::threads::StopToken::stopRequested for observing the request.
                 *
                 * The body must observe its token.
                 * @param id Id from spawn(); unknown ids are ignored.
                 */
                void requestStop(
                    Id id)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = _entries.find(id);
                    if (found != _entries.end())
                        found->second.token.requestStop();
                }

                /**
                 * @brief Joins one registered thread and removes its handle from the registry.
                 * Joining gives the owner a way to release a finished worker's thread handle.
                 * It removes the record under the mutex, then joins outside the lock, like removing a worker
                 * from the roster before waiting for its shift to end. See fray::threads::ThreadManager::requestStop
                 * for requesting a cooperative exit first.
                 *
                 * This can block until the thread ends; joining the calling thread is refused.
                 * @param id Id from spawn().
                 * @return false if id is the calling thread itself (nothing done); true otherwise, including when the id is unknown or already joined.
                 */
                bool join(
                    Id id)
                {
                    std::thread thread;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _entries.find(id);
                        if (found == _entries.end())
                            return true;
                        if (found->second.thread.get_id() == std::this_thread::get_id())
                            return false;
                        thread = std::move(found->second.thread);
                        _entries.erase(found);
                    }
                    if (thread.joinable())
                        thread.join();
                    return true;
                }

                /**
                 * @brief Requests a cooperative stop for every currently registered thread.
                 * Broadcasting the signal lets workers begin exiting before the owner joins them.
                 * It walks the registry and sets each token without waiting, like asking everyone on the roster
                 * to finish their shift. See fray::threads::ThreadManager::joinAll for joining them.
                 */
                void stopAll()
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto& entry : _entries)
                        entry.second.token.requestStop();
                }

                /**
                 * @brief Attempts to join each thread registered when the ID list is collected.
                 * Joining releases owned thread handles after workers finish.
                 * It snapshots IDs under the mutex and joins them individually, like checking workers off a roster.
                 * See fray::threads::ThreadManager::stopAll for requesting stops before joining.
                 *
                 * Joins can block, and a thread cannot join itself; call from outside the managed threads.
                 */
                void joinAll()
                {
                    std::vector<Id> ids;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        for (const auto& entry : _entries)
                            ids.push_back(entry.first);
                    }
                    for (const Id id : ids)
                        join(id);
                }
        };
    }
}

#ifndef FRAY_LOGS_LOG_MANAGER_HPP
// Complete the inline logging facade after ThreadManager is fully defined.
#include "logs/log_functions.hpp"
#endif

#endif
