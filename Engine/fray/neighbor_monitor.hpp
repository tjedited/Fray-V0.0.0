/**
 * @file
 * @brief Observes neighbor readiness and health without waiting for another process.
 * Local timing and incoming reports let the router react to silence or stalled work while continuing to process
 * messages. The monitor requests probes and pings, records observations, and asks its owner to change states.
 * Like a watchkeeper checking periodic signals, it reports what its local observations suggest.
 * See fray::routing::OutgoingRouter in outgoing_router.hpp for the readiness table and pending queues.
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
     * @brief Tracks local observations of neighbor readiness and health and requests state transitions.
     * Periodic probes and health reports distinguish initial silence, lost contact, and stalled work without
     * blocking the router. The monitor keeps timing and report snapshots, reads the owner's state, and requests
     * changes through local callbacks, like a watchkeeper updating a status board.
     * See fray::routing::OutgoingRouter for the owner-side readiness table and frame queues.
     *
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
        /**
         * @brief Holds a neighbor's reported queue depth and oldest pending age.
         * A compact snapshot lets the monitor detect stalled queued work without inspecting individual messages.
         * It pairs a destination with the reported count and age, like a backlog note on a watchkeeper's board.
         * See fray::routing::NeighborMonitor::HealthReport for the enclosing report.
         */
        struct QueueHealth
        {
            /** Destination whose queue is reported. */
            Key destination;
            /** Number of frames waiting in the reported queue. */
            uint64_t depth;
            /** Reported age in milliseconds of the oldest queued frame. */
            uint64_t oldestAgeMs;
        };
        /**
         * @brief Carries a neighbor's reported progress, heartbeat, and queue snapshots.
         * Separate counters and queue data help distinguish a silent or stalled worker from an idle one.
         * The monitor compares consecutive reports and their timing, like checking recurring watch reports.
         * See fray::routing::NeighborMonitor::report for how a report is recorded.
         */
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
         * @brief Creates a monitor that delegates sending and state ownership to its caller.
         * Local callbacks keep the router's readiness table authoritative without making the monitor wait for a
         * neighbor. It stores those callbacks and a clock before any neighbors are tracked, like assigning a
         * watchkeeper a radio, a status board, and a clock. See fray::routing::NeighborMonitor::start to begin tracking.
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
         * @brief Begins or restarts monitoring a neighbor and requests the probing state.
         * Resetting the timestamps starts a fresh readiness window without waiting for an answer.
         * It replaces the neighbor's local record and requests probing, like restarting a watch log.
         * See fray::routing::NeighborMonitor::tick for subsequent probes and timeout checks.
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
         * @brief Records an observed message and may request a readiness transition.
         * Fresh traffic updates local liveness without implying that the neighbor handled any particular request.
         * The monitor records the time and, when appropriate, requests ready or degraded, like noting a signal
         * in a watch log. See fray::routing::NeighborMonitor::tick for periodic recovery checks.
         *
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
         * @brief Records a neighbor's reported health for later evaluation.
         * Comparing reports over time reveals a stalled heartbeat or queued work without guessing from one snapshot.
         * It updates heartbeat and progress timestamps and stores the latest report, like keeping a watch log of
         * successive status reports. See fray::routing::NeighborMonitor::tick for the timing rules.
         *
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
         * @brief Applies local timing rules and requests probes or pings for tracked neighbors.
         * Periodic checks let the router detect silence and stale health reports without waiting on replies.
         * The monitor evaluates each tracked record and uses local callbacks for commands and state changes,
         * like a watchkeeper checking the clock and requesting another signal.
         * See fray::routing::NeighborMonitor::observe for recording incoming traffic.
         *
         * The owner calls this about once a second.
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
        /**
         * @brief Holds the local timing and latest report for one watched neighbor.
         * Separate timestamps make readiness, silence, heartbeat, and queue-progress checks possible.
         * The monitor updates this record as observations arrive, like a dated watch log for one station.
         * See fray::routing::NeighborMonitor::report for health updates.
         */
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
        /**
         * @brief Checks whether a report contains pending queue work.
         * A nonempty queue makes lack of processing progress relevant; an idle neighbor need not advance its
         * processed count. The helper scans the reported depths, like checking whether any outbox tray has items.
         * See fray::routing::NeighborMonitor::isDegraded for the progress rule.
         * @param health Neighbor's latest health report.
         * @return True when any reported queue has nonzero depth.
         */
        static bool hasQueue(
            const HealthReport &health)
        {
            for (const auto &queue : health.queues) if (queue.depth != 0) return true;
            return false;
        }
        /**
         * @brief Checks whether a neighbor's reported health indicates a stall or stale information.
         * Heartbeat, report age, and queued-work progress provide distinct signals beyond mere message traffic.
         * The helper evaluates those timestamps against the current time, like checking whether a watch log has
         * gone stale. See fray::routing::NeighborMonitor::report for the timestamps it updates.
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
         * @brief Requests a state change only when the owner's current state differs.
         * Suppressing duplicate transitions avoids repeated owner-side work. It reads the local state and calls
         * Changed when needed, like updating a status board only when its label changes.
         * See fray::routing::NeighborMonitor::tick for the transitions it requests.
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
