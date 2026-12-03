/**
 * @file
 * @brief Monitors neighbor readiness and health using probes, reports, and local timing.
 */
#ifndef FRAY_NEIGHBOR_MONITOR_HPP
#define FRAY_NEIGHBOR_MONITOR_HPP

#include <chrono>
#include <functional>
#include <map>
#include <optional>
#include <utility>
#include <vector>

#include "outgoing_router.hpp"

namespace fray::routing
{
    /** @brief What the monitor asks its Send callback to transmit: probe = ask for readiness, ping = request a health report. */
    enum class MonitorCommand { probe, ping };

    /**
     * @brief Tracks neighbor liveness and health from what the router hears, and reports state transitions.
     * Not thread safe: all calls and callbacks run on the router (engine message) thread. Never blocks or waits on a neighbor;
     * the clock is injected so time-based rules (3s suspect/degraded, 10s down/unreachable) can be tested.
     * It holds no readiness table itself; the owning router is the source of truth, read through the State callback.
     * @tparam Key Identifies a neighbor (ordered; for example ProcessKind).
     */
    template <class Key>
    class NeighborMonitor
    {
    public:
        /** Monotonic clock. */
        using Clock = std::chrono::steady_clock;
        /** Callback returning the current time. */
        using Now = std::function<Clock::time_point()>;
        /** Callback that transmits a probe or ping to a neighbor. */
        using Send = std::function<void(Key, MonitorCommand)>;
        /** Callback returning the router's current state for a neighbor. */
        using State = std::function<NeighborState(Key)>;
        /** Callback invoked when the monitor decides a neighbor should be in a different state. */
        using Changed = std::function<void(Key, NeighborState)>;
        /** One neighbor-reported queue snapshot. */
        struct QueueHealth { Key destination; uint64_t depth; uint64_t oldestAgeMs; };
        /** Health data a neighbor reports in answer to a ping. */
        struct HealthReport
        {
            /** Messages the neighbor has processed in total. */
            uint64_t processedCount;
            /** Milliseconds since the neighbor last made progress. */
            uint64_t progressAgeMs;
            /** Counter the neighbor increments while alive; a stuck value means a stalled thread. */
            uint64_t heartbeat;
            /** The neighbor's own waiting queues. */
            std::vector<QueueHealth> queues;
        };

        /**
         * @brief Creates a monitor with no neighbors.
         * @param send Transmits a probe or ping to a neighbor.
         * @param state Reads the router's current state for a neighbor.
         * @param changed Called when the monitor wants a neighbor moved to a new state; the owner applies it.
         * @param now Time source; defaults to the steady clock.
         */
        NeighborMonitor(
            Send send,
            State state,
            Changed changed,
            Now now = [] { return Clock::now(); })
            : _send(std::move(send)), _state(std::move(state)), _changed(std::move(changed)), _now(std::move(now)) {}

        /**
         * @brief Begins monitoring a neighbor (restarting if already tracked) and requests the probing state.
         * @param neighbor Neighbor to watch; the next tick() sends probes until it answers or 10 seconds pass.
         */
        void start(
            Key neighbor)
        {
            const auto now = _now();
            _neighbors[neighbor] = {now, now, std::nullopt, std::nullopt, now, now, now};
            setState(neighbor, NeighborState::probing);
        }

        /**
         * @brief Records that a message was heard from the neighbor and may move it to ready or degraded.
         * Ignored for neighbors not started. A degraded neighbor stays degraded here; tick() recovers it.
         * @param neighbor Neighbor heard from.
         * @param ready True if the message announced readiness (a READY), which also starts the expectation of health reports.
         */
        void observe(
            Key neighbor,
            bool ready)
        {
            auto found = _neighbors.find(neighbor);
            if (found == _neighbors.end()) return;
            auto &entry = found->second;
            entry.lastHeard = _now();
            if (ready && !entry.healthExpectedSince) entry.healthExpectedSince = entry.lastHeard;
            const auto state = _state(neighbor);
            if (state != NeighborState::degraded &&
                (ready || state == NeighborState::suspect || state == NeighborState::down))
                setState(neighbor, isDegraded(entry, entry.lastHeard) ? NeighborState::degraded : NeighborState::ready);
        }

        /**
         * @brief Stores a health report received from a neighbor and updates heartbeat and queue-progress timestamps.
         * Ignored for neighbors not started.
         * @param neighbor Neighbor that reported.
         * @param health The report, moved into the monitor.
         */
        void report(
            Key neighbor,
            HealthReport health)
        {
            const auto found = _neighbors.find(neighbor);
            if (found == _neighbors.end()) return;
            auto &entry = found->second;
            const auto now = _now();
            if (!entry.health || entry.health->heartbeat != health.heartbeat) entry.heartbeatChanged = now;
            const bool queued = hasQueue(health);
            const bool wasQueued = entry.health && hasQueue(*entry.health);
            if (!queued || !wasQueued || entry.health->processedCount != health.processedCount)
                entry.queueProgress = now;
            entry.health = std::move(health);
            entry.healthReceived = now;
        }

        /**
         * @brief Periodic check (the owner calls it about once a second): applies the timing rules and sends probes/pings.
         * Probing neighbors get a probe, or become unreachable after 10 seconds. Ready, suspect, degraded and down neighbors
         * become down after 10 seconds of silence, suspect after 3, degraded if health looks bad, or ready again if a degraded
         * one recovered, and each gets a ping. State changes are requested through the Changed callback.
         */
        void tick()
        {
            using namespace std::chrono_literals;
            const auto now = _now();
            for (auto &[neighbor, entry] : _neighbors)
            {
                const auto state = _state(neighbor);
                if (state == NeighborState::probing)
                {
                    if (now - entry.since >= 10s) setState(neighbor, NeighborState::unreachable);
                    else _send(neighbor, MonitorCommand::probe);
                }
                else if (state == NeighborState::ready || state == NeighborState::suspect ||
                         state == NeighborState::degraded ||
                         state == NeighborState::down)
                {
                    const auto silence = now - entry.lastHeard;
                    if (silence >= 10s) setState(neighbor, NeighborState::down);
                    else if (silence >= 3s) setState(neighbor, NeighborState::suspect);
                    else if (isDegraded(entry, now)) setState(neighbor, NeighborState::degraded);
                    else if (state == NeighborState::degraded) setState(neighbor, NeighborState::ready);
                    _send(neighbor, MonitorCommand::ping);
                }
            }
        }

    private:
        /** Bookkeeping for one watched neighbor. */
        struct Neighbor
        {
            /** When monitoring (or probing) began. */
            Clock::time_point since;
            /** When a message was last heard from it. */
            Clock::time_point lastHeard;
            /** When it first announced readiness; after 3s without a report it counts as degraded. Empty until then. */
            std::optional<Clock::time_point> healthExpectedSince;
            /** Latest health report, if any. */
            std::optional<HealthReport> health;
            /** When the latest report arrived. */
            Clock::time_point healthReceived;
            /** When the reported heartbeat value last changed. */
            Clock::time_point heartbeatChanged;
            /** When the neighbor last made queue progress (or had nothing queued). */
            Clock::time_point queueProgress;
        };
        /** @brief True if any queue in the report has a nonzero depth. */
        static bool hasQueue(
            const HealthReport &health)
        {
            for (const auto &queue : health.queues) if (queue.depth != 0) return true;
            return false;
        }
        /**
         * @brief Decides whether a neighbor's health is bad at the given time.
         * @param entry Neighbor bookkeeping.
         * @param now Time to evaluate at.
         * @return true if no report arrived 3s after readiness, or the report is older than 3s, the heartbeat has not changed for 3s, or queued work made no progress for 3s.
         */
        static bool isDegraded(
            const Neighbor &entry,
            Clock::time_point now)
        {
            using namespace std::chrono_literals;
            if (!entry.health)
                return entry.healthExpectedSince && now - *entry.healthExpectedSince >= 3s;
            return now - entry.healthReceived >= 3s || now - entry.heartbeatChanged >= 3s ||
                (hasQueue(*entry.health) && now - entry.queueProgress >= 3s);
        }
        /**
         * @brief Calls the Changed callback only if the router's current state differs from the requested one.
         * @param neighbor Neighbor to update.
         * @param state Desired state.
         */
        void setState(
            Key neighbor,
            NeighborState state)
        {
            if (_state(neighbor) != state) _changed(neighbor, state);
        }
        /** Transmits probes and pings. */
        Send _send;
        /** Reads the router's state for a neighbor. */
        State _state;
        /** Requests state changes. */
        Changed _changed;
        /** Time source. */
        Now _now;
        /** Watched neighbors. */
        std::map<Key, Neighbor> _neighbors;
    };
}
#endif
