/**
 * @file
 * @brief Provides managed worker threads, cooperative stop tokens, and task queues.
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
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "log_manager.hpp"

namespace fray
{
    namespace threads
    {
        /**
         * @brief Cooperative cancellation shared by every copy of a token.
         * Copies share one state guarded by an internal mutex, so any thread may use any copy.
         */
        class StopToken
        {
            private:
                /** Shared stop flag with its mutex and wake-up condition. */
                struct State
                {
                    std::mutex mutex;
                    std::condition_variable wake;
                    bool stop = false;
                };
                /** State shared by all copies of this token. */
                std::shared_ptr<State> _state = std::make_shared<State>();

            public:
                /** @brief True once requestStop() was called on any copy. Briefly takes the token's mutex. */
                bool stopRequested() const
                {
                    std::lock_guard<std::mutex> lock(_state->mutex);
                    return _state->stop;
                }

                /**
                 * @brief Sleeps for up to `duration`; returns true as soon as a stop is requested.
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

                /** @brief Requests a stop on all copies and wakes any waitFor() callers. Safe from any thread; idempotent. */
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
         * @brief A task loop that runs on one thread. Other threads post work to it.
         * Tasks run one at a time in posting order. post() and shutdown() are safe from any thread; run() belongs to the one thread that drains it.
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
                 * @brief Queues a task to run on the queue's thread. Never waits for it to run.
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

                /** @brief Stops accepting new tasks; run() returns once the queue is empty (and keepAlive is false). Safe from any thread. */
                void shutdown()
                {
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        _shutdown = true;
                    }
                    _wake.notify_all();
                }

                /**
                 * @brief Runs queued tasks until shutdown() was called, the queue is empty and keepAlive() is false.
                 * Call on the thread that should execute the tasks. Exceptions thrown by a task are logged and do not stop the loop.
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
                            fray::log::engineError("Thread task failed: %s", error.what());
                        }
                        catch (...)
                        {
                            fray::log::engineError("Thread task failed with an unknown exception.");
                        }
                    }
                }
        };

        /**
         * @brief Registry of the engine's threads: starts them, names them, asks them to stop and joins them.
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
                /** Registry record for one thread. */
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
                /** @brief Creates an empty manager. */
                ThreadManager() = default;
                /** @brief Not copyable: it owns threads. */
                ThreadManager(
                    const ThreadManager&) = delete;
                /** @brief Not copy-assignable: it owns threads. */
                ThreadManager& operator=(
                    const ThreadManager&) = delete;

                /** @brief Warns about threads still running, requests stop on all of them, then joins them all (blocks until they end). */
                ~ThreadManager()
                {
                    const std::vector<std::string> remaining = runningNames();
                    if (!remaining.empty())
                    {
                        std::string names;
                        for (const std::string& name : remaining)
                            names += (names.empty() ? "" : ", ") + name;
                        fray::log::engineWarn("Waiting on %zu thread(s) to finish: %s", remaining.size(), names.c_str());
                    }
                    stopAll();
                    joinAll();
                }

                /**
                 * @brief Starts a new thread running body and registers it.
                 * Exceptions escaping the body are logged, not propagated.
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
                    std::thread thread([name, body = std::move(body), token, finished]
                    {
                        try
                        {
                            body(token);
                        }
                        catch (const std::exception& error)
                        {
                            fray::log::engineError("Thread %s failed: %s", name.c_str(), error.what());
                        }
                        catch (...)
                        {
                            fray::log::engineError("Thread %s failed with an unknown exception.", name.c_str());
                        }
                        finished->store(true);
                    });
                    std::lock_guard<std::mutex> lock(_mutex);
                    const Id id = _next++;
                    _entries.emplace(id, Entry{name, std::move(thread), token, finished});
                    return id;
                }

                /**
                 * @brief Whether a specific thread is still running.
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

                /** @brief Number of registered threads whose body has not yet returned. */
                std::size_t running() const
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    std::size_t count = 0;
                    for (const auto& entry : _entries)
                        if (!entry.second.finished->load())
                            ++count;
                    return count;
                }

                /** @brief Names of the threads that are still running, to show what is holding up a shutdown. */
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
                 * @brief Asks one thread to stop by triggering its StopToken. Does not wait; the body must poll the token.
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
                 * @brief Blocks until the thread ends, then forgets it. Joining the calling thread is refused.
                 * The registry mutex is released before blocking.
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

                /** @brief Requests stop on every registered thread's token. Does not wait. */
                void stopAll()
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    for (auto& entry : _entries)
                        entry.second.token.requestStop();
                }

                /** @brief Joins every registered thread (blocks until all have ended); a thread cannot join itself, so call from outside the managed threads. */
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

#endif
