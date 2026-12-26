#ifndef _FRAY_OUTGOING_ROUTER_HPP_
#define _FRAY_OUTGOING_ROUTER_HPP_

#include "../core/types.hpp"
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <optional>
#include <utility>
#include <vector>

namespace fray
{
    namespace routing
    {
        enum class NeighborState
        {
            unknown,
            probing,
            ready,
            suspect,
            degraded,
            down,
            unreachable
        };

        template <class Key, class Frame> class OutgoingRouter
        {
            public:
            using Clock = std::chrono::steady_clock;

            using Deliver = std::function<F_void(Key, const Frame&)>;

            using Now = std::function<Clock::time_point()>;

            struct QueueHealth
            {
                Key destination;
                F_size depth;
                F_ulonglong oldestAgeMs;
            };

            explicit OutgoingRouter(
                Deliver deliver,
                Now now = [] { return Clock::now(); })
                : _deliver(std::move(deliver)),
                  _now(std::move(now))
            {
            }

            NeighborState state(
                Key neighbor) const
            {
                const auto found = _states.find(neighbor);
                return found == _states.end() ? NeighborState::unknown : found->second;
            }

            F_bool isReady(
                Key neighbor) const
            {
                return state(neighbor) == NeighborState::ready;
            }

            F_bool setState(
                Key neighbor,
                NeighborState value)
            {
                if (value == NeighborState::ready)
                    return markReady(neighbor);
                if (state(neighbor) == value)
                    return false;
                _states[neighbor] = value;
                return true;
            }

            F_size queued(
                Key neighbor) const
            {
                const auto found = _queues.find(neighbor);
                return found == _queues.end() ? 0 : found->second.size();
            }

            std::vector<QueueHealth> queueHealth() const
            {
                std::vector<QueueHealth> result;
                const auto now = _now();
                for (const auto& [neighbor, queue] : _queues)
                {
                    if (queue.empty())
                        continue;
                    const auto age = std::chrono::duration_cast<std::chrono::milliseconds>(
                        now - queue.front().queuedAt);
                    result.push_back({neighbor,
                        queue.size(),
                        static_cast<F_ulonglong>(age.count() < 0 ? 0 : age.count())});
                }
                return result;
            }

            F_bool markReady(
                Key neighbor)
            {
                if (isReady(neighbor))
                    return false;
                _states[neighbor] = NeighborState::ready;
                const auto found = _queues.find(neighbor);
                if (found == _queues.end())
                    return true;
                auto waiting = std::move(found->second);
                _queues.erase(found);
                const auto now = _now();
                for (auto& entry : waiting)
                    if (!entry.expires || *entry.expires > now)
                        _deliver(neighbor, entry.frame);
                return true;
            }

            F_bool markNotReady(
                Key neighbor)
            {
                const F_bool wasReady = isReady(neighbor);
                _states.erase(neighbor);
                return wasReady;
            }

            F_size discardQueue(
                Key neighbor)
            {
                const auto found = _queues.find(neighbor);
                if (found == _queues.end())
                    return 0;
                const F_size discarded = found->second.size();
                _queues.erase(found);
                return discarded;
            }

            F_bool send(
                Key neighbor,
                Frame frame,
                F_ulong ttlMs)
            {
                if (isReady(neighbor))
                {
                    _deliver(neighbor, frame);
                    return true;
                }
                sweep();
                const auto now = _now();
                Entry entry{std::move(frame), now, std::nullopt};
                if (ttlMs > 0)
                    entry.expires = now + std::chrono::milliseconds(ttlMs);
                _queues[neighbor].push_back(std::move(entry));
                return false;
            }

            F_size sweep()
            {
                const auto now = _now();
                F_size dropped = 0;
                for (auto queue = _queues.begin(); queue != _queues.end();)
                {
                    auto& entries = queue->second;
                    for (auto entry = entries.begin(); entry != entries.end();)
                    {
                        if (entry->expires && *entry->expires <= now)
                        {
                            entry = entries.erase(entry);
                            ++dropped;
                        }
                        else
                            ++entry;
                    }
                    queue = entries.empty() ? _queues.erase(queue) : std::next(queue);
                }
                return dropped;
            }

            private:
            struct Entry
            {
                Frame frame;

                Clock::time_point queuedAt;
                std::optional<Clock::time_point> expires;
            };

            Deliver _deliver;

            Now _now;
            std::map<Key, NeighborState> _states;
            std::map<Key, std::deque<Entry>> _queues;
        };
    } // namespace routing
} // namespace fray

#endif
