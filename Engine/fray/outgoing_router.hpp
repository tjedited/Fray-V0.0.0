/**
 * @file
 * @brief Holds outgoing frames until a neighbor is ready for the local router to dispatch them.
 * Per-neighbor queues let the router continue working instead of waiting for another process.
 * The router records readiness, dispatches through a supplied callback, and removes expired frames.
 * Like an outbox with a separate tray for each destination, it keeps pending frames in order.
 * See fray::routing::NeighborMonitor in neighbor_monitor.hpp for readiness and health observations.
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
         * @brief Describes the router's current local assessment of a neighbor's readiness.
         * Distinct states let the router distinguish initial probing, silence, and reported health problems.
         * They label the state recorded per neighbor, like status labels on an outbox.
         * See fray::routing::NeighborMonitor for the observations that can change these labels.
         *
         * unknown: nothing known yet; probing: readiness requested, no answer yet; ready: messages are delivered at once;
         * suspect: quiet for a while; degraded: heard from but its health looks bad (stalled heartbeat, stuck queue or no report);
         * down: silent too long; unreachable: never answered the initial probe. The owning router decides
         * when to discard a queue. Only ready dispatches immediately; every other state queues messages.
         */
        enum class NeighborState { unknown, probing, ready, suspect, degraded, down, unreachable };
        /**
         * @brief Stores local neighbor readiness and queues outgoing frames without waiting for another process.
         * Keeping state and queues on the router thread lets a later readiness update resume pending work.
         * Ready frames are passed to a local callback; others wait in per-neighbor FIFO queues with optional expiry.
         * Like a set of outbox trays, it holds items until the destination is marked ready.
         * See fray::routing::NeighborMonitor for the component that requests readiness transitions.
         *
         * Nothing here is thread safe: only the router thread may touch it. Nothing waits on a neighbor either.
         * A message for a neighbor that is not ready stays in its queue until a ready transition dispatches it,
         * its time to live runs out, or the owner explicitly discards that queue. Calling the dispatch callback
         * does not establish that the other process received or executed the frame.
         * @tparam Key Identifies a neighbor (ordered; for example ProcessKind).
         * @tparam Frame The message type held in queues and passed to the deliver callback.
         */
        template <class Key, class Frame>
        class OutgoingRouter
        {
        public:
            /** Monotonic clock used for message ages and expiry. */
            using Clock = std::chrono::steady_clock;
            /** Callback invoked to dispatch a frame to a ready neighbor; receives the neighbor and the frame. */
            using Deliver = std::function<void(Key, const Frame &)>;
            /** Callback returning the current time; replaceable for tests. */
            using Now = std::function<Clock::time_point()>;
            /**
             * @brief Summarizes one neighbor's pending queue for health reporting.
             * A compact snapshot lets callers inspect backlog without exposing the queued frames.
             * It carries the destination, depth, and oldest age, like a count and timestamp on an outbox tray.
             * See fray::routing::OutgoingRouter::queueHealth for snapshot collection.
             */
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
             * @brief Creates an empty readiness table and outgoing queue collection.
             * A caller-supplied dispatch callback separates local queue policy from the actual transport.
             * The optional clock supports controlled timing; the initial state is like an empty outbox with no trays.
             * See fray::routing::OutgoingRouter::send for dispatching or queueing frames.
             * @param deliver Called synchronously on the router thread to dispatch a frame for a ready neighbor.
             * @param now Time source; defaults to the steady clock.
             */
            explicit OutgoingRouter(
                Deliver deliver,
                Now now = [] { return Clock::now(); })
                : _deliver(std::move(deliver)), _now(std::move(now)) {}

            /**
             * @brief Looks up the router's current readiness assessment for a neighbor.
             * A missing entry is treated as unknown, so callers can inspect new neighbors without inserting them.
             * It reads the local state map, like checking the label on an outbox tray.
             * See fray::routing::OutgoingRouter::setState for state changes.
             * @param neighbor Neighbor to look up.
             * @return Its state, or NeighborState::unknown if none was recorded.
             */
            NeighborState state(
                Key neighbor) const
            {
                const auto found = _states.find(neighbor);
                return found == _states.end() ? NeighborState::unknown : found->second;
            }

            /**
             * @brief Checks whether the local readiness table permits immediate dispatch.
             * Restricting dispatch to the ready state keeps other frames queued. It compares the lookup result
             * with NeighborState::ready, like checking whether an outbox tray is marked open.
             * See fray::routing::OutgoingRouter::state for the full state.
             * @param neighbor Neighbor to inspect.
             * @return True when the recorded state is ready.
             */
            bool isReady(
                Key neighbor) const { return state(neighbor) == NeighborState::ready; }

            /**
             * @brief Records a neighbor's new local readiness state.
             * Routing ready transitions through markReady ensures queued frames are dispatched in order.
             * Other changes update the state map, like changing a tray's status label.
             * See fray::routing::OutgoingRouter::markReady for the queue-draining path.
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
             * @brief Counts frames currently waiting for a neighbor.
             * A queue count exposes backlog without removing its contents. It reads the neighbor's deque or returns
             * zero when absent, like counting items in one outbox tray.
             * See fray::routing::OutgoingRouter::queueHealth for counts and ages across all queues.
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
             * @brief Summarizes each non-empty outgoing queue for health reporting.
             * Queue depth and oldest age expose pending work without handing out the frames.
             * It snapshots each non-empty deque using the current clock, like checking the size and oldest item
             * in every outbox tray. See fray::routing::NeighborMonitor::report for consuming health reports.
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
             * @brief Marks a neighbor ready and dispatches its unexpired queued frames in order.
             * Draining on a ready transition resumes pending work without waiting for the other process.
             * It removes the queue and invokes the dispatch callback for each unexpired frame, like emptying
             * an open outbox tray in order. See fray::routing::OutgoingRouter::send for new frames.
             *
             * The callback runs synchronously; it does not confirm remote receipt or execution.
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
             * @brief Clears a neighbor's recorded readiness while retaining its waiting queue.
             * Keeping pending frames allows later readiness to resume them. The state entry is erased, so new
             * frames queue again, like closing an outbox tray without emptying it.
             * See fray::routing::OutgoingRouter::markReady for reopening the tray.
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
             * @brief Drops all frames waiting for one neighbor when the owner decides they are no longer useful.
             * Explicit discard keeps this policy with the owner rather than assuming every state change should
             * clear work. It removes the neighbor's deque and returns its size, like emptying one outbox tray.
             * See fray::routing::NeighborMonitor::tick for the health transitions an owner can react to.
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
             * @brief Dispatches a frame through the local callback when ready, or queues it without waiting.
             * Deferring unready destinations keeps the router free to handle other work. It invokes the callback
             * immediately for ready neighbors; otherwise it sweeps expired frames and appends the new frame with
             * an optional deadline, like placing an item in an outbox tray.
             * See fray::routing::OutgoingRouter::markReady for draining a waiting queue.
             *
             * @param neighbor Destination neighbor.
             * @param frame Message to send; moved into the queue when not delivered.
             * @param ttlMs Milliseconds the message may wait in the queue; 0 means the message never expires.
             * @return true when the local dispatch callback was invoked immediately; false when the frame was queued.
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
             * @brief Removes queued frames whose time to live has expired.
             * Sweeping prevents stale pending work from remaining indefinitely. It scans all queues, erases expired
             * entries and empty deques, and counts the removals, like clearing outdated items from outbox trays.
             * See fray::routing::OutgoingRouter::send for assigning a frame's time to live.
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
            /**
             * @brief Holds a pending frame and its queue timing.
             * Recording both arrival and optional expiry supports health snapshots and time-to-live checks.
             * It keeps the frame with its timestamps, like a dated item in an outbox.
             * See fray::routing::OutgoingRouter::sweep for expiry handling.
             */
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
