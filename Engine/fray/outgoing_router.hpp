/**
 * @file
 * @brief Tracks neighbor readiness and queues outgoing frames until delivery or expiry.
 */

#ifndef _FRAY_OUTGOING_ROUTER_HPP_
#define _FRAY_OUTGOING_ROUTER_HPP_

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
        /**
         * @brief Readiness of a neighbor process as seen by the router.
         * unknown: nothing known yet; probing: readiness requested, no answer yet; ready: messages are delivered at once;
         * suspect: quiet for a while; degraded: heard from but its health looks bad (stalled heartbeat, stuck queue or no report);
         * down: silent too long, its queue is discarded; unreachable: never answered the initial probe.
         * Only ready delivers immediately; every other state queues messages.
         */
        enum class NeighborState { unknown, probing, ready, suspect, degraded, down, unreachable };
        /**
         * @brief The router thread's single source of truth about which neighbors are ready, plus the messages waiting for them.
         * Nothing here is thread safe: only the router thread may touch it. Nothing waits on a neighbor either.
         * A message for a neighbor that is not ready stays in its queue until the neighbor says it is ready,
         * its time to live runs out, or the neighbor is declared down and its queue is discarded.
         * @tparam Key Identifies a neighbor (ordered; for example ProcessKind).
         * @tparam Frame The message type held in queues and passed to the deliver callback.
         */
        template <class Key, class Frame>
        class OutgoingRouter
        {
        public:
            /** Monotonic clock used for message ages and expiry. */
            using Clock = std::chrono::steady_clock;
            /** Callback that actually sends a frame to a ready neighbor; receives the neighbor and the frame. */
            using Deliver = std::function<void(Key, const Frame &)>;
            /** Callback returning the current time; replaceable for tests. */
            using Now = std::function<Clock::time_point()>;
            /** Snapshot of one neighbor's waiting messages. */
            struct QueueHealth
            {
                /** Neighbor the messages wait for. */
                Key destination;
                /** Number of waiting messages. */
                size_t depth;
                /** Age in milliseconds of the oldest waiting message. */
                uint64_t oldestAgeMs;
            };

            /**
             * @brief Creates a router with no neighbors known.
             * @param deliver Called synchronously on the router thread to send a frame to a ready neighbor.
             * @param now Time source; defaults to the steady clock.
             */
            explicit OutgoingRouter(
                Deliver deliver,
                Now now = [] { return Clock::now(); })
                : _deliver(std::move(deliver)), _now(std::move(now)) {}

            /**
             * @brief Current state of a neighbor.
             * @param neighbor Neighbor to look up.
             * @return Its state, or NeighborState::unknown if none was recorded.
             */
            NeighborState state(
                Key neighbor) const
            {
                const auto found = _states.find(neighbor);
                return found == _states.end() ? NeighborState::unknown : found->second;
            }

            /** @brief True when the neighbor's state is NeighborState::ready. */
            bool isReady(
                Key neighbor) const { return state(neighbor) == NeighborState::ready; }

            /**
             * @brief Records a neighbor's state. Setting ready goes through markReady, which also delivers waiting messages.
             * @param neighbor Neighbor to update.
             * @param value New state.
             * @return true if the state changed (for ready: it was not ready before); false if unchanged.
             */
            bool setState(
                Key neighbor,
                NeighborState value)
            {
                if (value == NeighborState::ready) return markReady(neighbor);
                if (state(neighbor) == value) return false;
                _states[neighbor] = value;
                return true;
            }

            /**
             * @brief Number of messages still waiting for the neighbor.
             * @param neighbor Neighbor to look up.
             * @return The queue length, 0 if none.
             */
            size_t queued(
                Key neighbor) const
            {
                const auto found = _queues.find(neighbor);
                return found == _queues.end() ? 0 : found->second.size();
            }

            /**
             * @brief Describes every non-empty queue (neighbor, depth, age of the oldest message).
             * @return One QueueHealth per neighbor with waiting messages.
             */
            std::vector<QueueHealth> queueHealth() const
            {
                std::vector<QueueHealth> result;
                const auto now = _now();
                for (const auto &[neighbor, queue] : _queues)
                {
                    if (queue.empty()) continue;
                    const auto age = std::chrono::duration_cast<std::chrono::milliseconds>(now - queue.front().queuedAt);
                    result.push_back({neighbor, queue.size(), static_cast<uint64_t>(age.count() < 0 ? 0 : age.count())});
                }
                return result;
            }

            /**
             * @brief Marks the neighbor ready and delivers its waiting messages in order, skipping any that expired.
             * Calls the deliver callback synchronously for each message.
             * @param neighbor Neighbor that became ready.
             * @return true only when the neighbor was not ready before, so callers act once per transition.
             */
            bool markReady(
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
                for (auto &entry : waiting)
                    if (!entry.expires || *entry.expires > now)
                        _deliver(neighbor, entry.frame);
                return true;
            }

            /**
             * @brief The neighbor can no longer be reached for now. Messages sent to it wait in its queue again.
             * Forgets its state (it becomes unknown); the queue is kept.
             * @param neighbor Neighbor that is no longer ready.
             * @return true when it was ready before.
             */
            bool markNotReady(
                Key neighbor)
            {
                const bool wasReady = isReady(neighbor);
                _states.erase(neighbor);
                return wasReady;
            }

            /**
             * @brief For a neighbor declared down or unreachable: what was waiting for it may no longer make sense, so it is dropped.
             * @param neighbor Neighbor whose queue is cleared.
             * @return How many messages were dropped.
             */
            size_t discardQueue(
                Key neighbor)
            {
                const auto found = _queues.find(neighbor);
                if (found == _queues.end())
                    return 0;
                const size_t discarded = found->second.size();
                _queues.erase(found);
                return discarded;
            }

            /**
             * @brief Delivers now if the neighbor is ready, otherwise queues the frame. Never waits.
             * Expired queued messages are swept first when queueing.
             * @param neighbor Destination neighbor.
             * @param frame Message to send; moved into the queue when not delivered.
             * @param ttlMs Milliseconds the message may wait in the queue; 0 means the message never expires.
             * @return true when the message was delivered immediately; false when it was queued.
             */
            bool send(
                Key neighbor,
                Frame frame,
                uint32_t ttlMs)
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

            /**
             * @brief Drops every queued message whose time to live has run out; removes emptied queues.
             * @return How many were dropped.
             */
            size_t sweep()
            {
                const auto now = _now();
                size_t dropped = 0;
                for (auto queue = _queues.begin(); queue != _queues.end();)
                {
                    auto &entries = queue->second;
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
            /** One waiting message. */
            struct Entry
            {
                /** The message itself. */
                Frame frame;
                /** When it was queued (used for the queue age). */
                Clock::time_point queuedAt;
                /** When it expires; empty means never. */
                std::optional<Clock::time_point> expires;
            };

            /** Sends a frame to a ready neighbor. */
            Deliver _deliver;
            /** Time source. */
            Now _now;
            /** Known state per neighbor; a missing key means unknown. */
            std::map<Key, NeighborState> _states;
            /** Waiting messages per neighbor, oldest first. */
            std::map<Key, std::deque<Entry>> _queues;
        };
    }
}

#endif
