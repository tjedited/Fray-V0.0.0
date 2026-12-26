#ifndef _FRAY_PEER_ROUTER_HPP_
#define _FRAY_PEER_ROUTER_HPP_

#include "../fray/fray_manager.hpp"
#include "neighbor_monitor.hpp"
#include "message.hpp"

namespace fray
{
    namespace ipc
    {
        class PeerRouter
        {
            FrayManager* const& _application;
            std::function<F_err(const message::FrameOptions&)> _send;
            F_ulonglong _heartbeat = 0;
            F_ulonglong _processedCount = 0;

            std::chrono::steady_clock::time_point _lastProgress = std::chrono::steady_clock::now();

            using Neighbor = std::pair<ProcessKind, F_ulong>;
            // Owned by the engine message thread, which is the router: nothing else may touch it.
            routing::OutgoingRouter<Neighbor, Frame> _outgoing;
            routing::NeighborMonitor<Neighbor> _monitor{
                [this](Neighbor neighbor, routing::MonitorCommand command)
                { sendProbe(neighbor, command); },
                [this](Neighbor neighbor) { return _outgoing.state(neighbor); },
                [this](Neighbor neighbor, routing::NeighborState state)
                { changeState(neighbor, state); }};

            F_void sendProbe(
                Neighbor neighbor,
                routing::MonitorCommand command)
            {
                const F_ulong id = command == routing::MonitorCommand::probe ? COMMAND_REQUEST_READY
                                                                             : COMMAND_PING;
                if (command == routing::MonitorCommand::probe)
                    fray::logs::engineInfo("Sending readiness probe to %s.",
                        message::processInstanceName(neighbor.first, neighbor.second).c_str());
                message::FrameOptions options{neighbor.first, id, neighbor.second};
                options.flags = message::SILENT_FLAGS;
                WRN(_send(options));
            }

            F_void changeState(
                Neighbor neighbor,
                routing::NeighborState state)
            {
                if (state == routing::NeighborState::ready)
                {
                    const auto previous = _outgoing.state(neighbor);
                    if (_outgoing.markReady(neighbor) &&
                        (previous == routing::NeighborState::suspect ||
                            previous == routing::NeighborState::degraded ||
                            previous == routing::NeighborState::down))
                        fray::logs::engineInfo("%s recovered and is ready.",
                            message::processInstanceName(neighbor.first, neighbor.second).c_str());
                }
                else
                {
                    _outgoing.setState(neighbor, state);
                    if (state == routing::NeighborState::down ||
                        state == routing::NeighborState::unreachable)
                    {
                        if (!(neighbor.first == PROCESS_KIND_ELECTRON_MAIN &&
                                neighbor.second == 0 && _application->startupMainPending()))
                            _outgoing.discardQueue(neighbor);
                        if (neighbor.first == PROCESS_KIND_ELECTRON_MAIN && neighbor.second == 0)
                            _application->cancelPrompts(errors::electronMainUnavailable);
                    }
                    _application->observeStartupReadiness(neighbor.first, neighbor.second, false);
                    if (state == routing::NeighborState::probing)
                        return;
                    const F_char* name = state == routing::NeighborState::suspect    ? "SUSPECT"
                                         : state == routing::NeighborState::degraded ? "DEGRADED"
                                         : state == routing::NeighborState::down ? "DOWN"
                                                                                 : "UNREACHABLE";
                    fray::logs::engineWarn("%s is %s.", message::processName(neighbor.first), name);
                }
                if (state == routing::NeighborState::ready)
                    _application->observeStartupReadiness(neighbor.first, neighbor.second, true);
            }

            public:
            PeerRouter(
                FrayManager* const& application,
                std::function<F_err(const message::FrameOptions&)> send,
                std::function<F_void(Neighbor,
                    const Frame&)> transmit)
                : _application(application),
                  _send(std::move(send)),
                  _outgoing(std::move(transmit))
            {
            }

            F_void start()
            {
                _monitor.start({PROCESS_KIND_ELECTRON_MAIN, 0});
            }

            F_void tick()
            {
                _outgoing.sweep();
                _monitor.tick();
            }

            F_void beat()
            {
                ++_heartbeat;
            }

            F_void recordProgress()
            {
                ++_processedCount;
                _lastProgress = std::chrono::steady_clock::now();
            }

            F_bool dispatch(
                Neighbor destination,
                const Frame& frame,
                F_ulong ttlMs)
            {
                return _outgoing.send(destination, frame, ttlMs);
            }

            F_void sendReady(
                ProcessKind destination,
                F_ulong destinationId)
            {
                message::FrameOptions options{destination, MSG_READY, destinationId};
                options.category = MESSAGE_CATEGORY_MESSAGE;
                options.flags = message::SILENT_FLAGS;
                WRN(_send(options));
            }

            F_void handleReadiness(
                const message::InData& incoming)
            {
                const auto& prefix = incoming.prefix;
                if (prefix.senderKind == PROCESS_KIND_ENGINE ||
                    prefix.senderKind == PROCESS_KIND_BROADCAST)
                    return;
                const Neighbor sender{prefix.senderKind, prefix.senderId};
                if (message::isNotice(prefix, MSG_READY))
                {
                    const F_bool wasReady = _outgoing.isReady(sender);
                    _monitor.observe(sender, true);
                    // Answer a newly ready neighbor with our own READY so it need not ask. Only a
                    // change triggers it, so the exchange ends after one reply each way.
                    if (_outgoing.state(sender) != routing::NeighborState::degraded)
                        _outgoing.markReady(sender);
                    _application->observeStartupReadiness(
                        sender.first, sender.second, _outgoing.isReady(sender));
                    if (!wasReady && _outgoing.isReady(sender))
                    {
                        fray::logs::engineInfo("%s is connected to the Engine.",
                            message::processInstanceName(prefix.senderKind, prefix.senderId)
                                .c_str());
                        sendReady(prefix.senderKind, prefix.senderId);
                    }
                }
                else if (message::isCommand(prefix, COMMAND_REQUEST_READY))
                {
                    sendReady(prefix.senderKind, prefix.senderId);
                }
                else if (message::isCommand(prefix, COMMAND_PING))
                {
                    HealthReport report;
                    report.set_processed_count(_processedCount);
                    report.set_heartbeat(_heartbeat);
                    report.set_progress_age_ms(
                        std::chrono::duration_cast<std::chrono::milliseconds>(
                            std::chrono::steady_clock::now() - _lastProgress)
                            .count());
                    for (const auto& queue : _outgoing.queueHealth())
                    {
                        auto* item = report.add_queues();
                        item->set_destination(queue.destination.first);
                        item->set_destination_id(queue.destination.second);
                        item->set_depth(queue.depth);
                        item->set_oldest_age_ms(queue.oldestAgeMs);
                    }
                    message::FrameOptions options{prefix.senderKind, COMMAND_PONG, prefix.senderId};
                    options.payload = report.SerializeAsString();
                    options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                    options.messageType = MESSAGE_TYPE_HEALTH_REPORT;
                    options.flags = message::SILENT_FLAGS;
                    WRN(_send(options));
                }
                else if (message::isCommand(prefix, COMMAND_PONG))
                {
                    HealthReport report;
                    if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                        incoming.header.message_type() != MESSAGE_TYPE_HEALTH_REPORT ||
                        !report.ParseFromArray(
                            incoming.payload(), static_cast<F_long>(incoming.payloadSize())))
                    {
                        fray::logs::engineError("%s %s.",
                            errors::description(errors::IPC_HEALTH),
                            message::processName(prefix.senderKind));
                    }
                    else
                    {
                        routing::NeighborMonitor<Neighbor>::HealthReport health{
                            report.processed_count(),
                            report.progress_age_ms(),
                            report.heartbeat(),
                            {}};
                        for (const auto& queue : report.queues())
                            health.queues.push_back({{queue.destination(), queue.destination_id()},
                                queue.depth(),
                                queue.oldest_age_ms()});
                        _monitor.report(sender, std::move(health));
                    }
                }
                if (!message::isNotice(prefix, MSG_READY))
                    _monitor.observe(sender, false);
            }
        };
    } // namespace ipc
} // namespace fray

#endif
