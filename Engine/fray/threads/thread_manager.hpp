#ifndef FRAY_THREADS_THREAD_MANAGER_HPP
#define FRAY_THREADS_THREAD_MANAGER_HPP

#include <atomic>
#include <chrono>
#include <condition_variable>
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

#include "../logs/log.hpp"
#include "../core/types.hpp"

namespace fray
{
    namespace threads
    {
        class StopToken
        {
            struct State
            {
                std::mutex mutex;
                std::condition_variable wake;
                F_bool stop = false;
            };

            std::shared_ptr<State> _state = std::make_shared<State>();

        public:
            F_bool stopRequested() const
            {
                std::lock_guard<std::mutex> lock(_state->mutex);
                return _state->stop;
            }

            template<typename Rep, typename Period>
            F_bool waitFor(
                const std::chrono::duration<Rep, Period>& duration) const
            {
                std::unique_lock<std::mutex> lock(_state->mutex);
                return _state->wake.wait_for(lock, duration, [this] { return _state->stop; });
            }

            F_void requestStop() const
            {
                {
                    std::lock_guard<std::mutex> lock(_state->mutex);
                    _state->stop = true;
                }
                _state->wake.notify_all();
            }
        };

        class TaskQueue
        {
            std::mutex _mutex;
            std::condition_variable _wake;
            std::deque<std::function<F_void()>> _tasks;
            F_bool _shutdown = false;

        public:
            F_bool post(
                std::function<F_void()> task)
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

            F_void shutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _shutdown = true;
                }
                _wake.notify_all();
            }

            F_void run(
                const std::function<F_bool()>& keepAlive = nullptr)
            {
                for (;;)
                {
                    std::function<F_void()> task;
                    {
                        std::unique_lock<std::mutex> lock(_mutex);
                        const auto finished = [&]
                        {
                            return _shutdown && !(keepAlive && keepAlive());
                        };
                        _wake.wait_for(
                            lock, std::chrono::milliseconds(50),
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
                        fray::logs::stdoutError("Thread task failed: %s", error.what());
                    }
                    catch (...)
                    {
                        fray::logs::stdoutError("Thread task failed with an unknown exception.");
                    }
                }
            }
        };

        class ThreadManager
        {
        public:
            using Id = F_ulonglong;

        private:
            struct Entry
            {
                std::string name;
                std::thread thread;
                StopToken token;
                std::shared_ptr<std::atomic<F_bool>> finished;
            };

            mutable std::mutex _mutex;
            std::map<Id, Entry> _entries;
            Id _next = 1;

        public:
            ThreadManager() = default;

            ThreadManager(
                const ThreadManager&) = delete;

            ThreadManager& operator=(
                const ThreadManager&) = delete;

            ~ThreadManager()
            {
                const std::vector<std::string> remaining = runningNames();
                if (!remaining.empty())
                {
                    std::string names;
                    for (const std::string& name : remaining)
                        names += (names.empty() ? "" : ", ") + name;
                    fray::logs::stdoutWarn(
                        "Waiting on %zu thread(s) to finish: %s", remaining.size(), names.c_str());
                }
                stopAll();
                joinAll();
            }

            Id spawn(
                const std::string& name,
                std::function<F_void(StopToken)> body)
            {
                StopToken token;
                auto finished = std::make_shared<std::atomic<F_bool>>(false);
                std::lock_guard<std::mutex> lock(_mutex);
                const Id id = _next++;
                const auto entry =
                    _entries.emplace(id, Entry{name, std::thread{}, token, finished}).first;

                try
                {
                    entry->second.thread = std::thread(
                        [name, body = std::move(body), token, finished]
                    {
                        try
                        {
                            body(token);
                        }
                        catch (const std::exception& error)
                        {
                            fray::logs::stdoutError(
                                "Thread %s failed: %s", name.c_str(), error.what());
                        }
                        catch (...)
                        {
                            fray::logs::stdoutError(
                                "Thread %s failed with an unknown exception.", name.c_str());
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

            F_bool running(
                Id id) const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(id);
                return found != _entries.end() && !found->second.finished->load();
            }

            F_size running() const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                F_size count = 0;
                for (const auto& entry : _entries)
                    if (!entry.second.finished->load())
                        ++count;
                return count;
            }

            std::vector<std::string> runningNames() const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                std::vector<std::string> names;
                for (const auto& entry : _entries)
                    if (!entry.second.finished->load())
                        names.push_back(entry.second.name);
                return names;
            }

            F_void requestStop(
                Id id)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(id);
                if (found != _entries.end())
                    found->second.token.requestStop();
            }

            F_bool join(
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

            F_void stopAll()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                for (auto& entry : _entries)
                    entry.second.token.requestStop();
            }

            F_void joinAll()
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
