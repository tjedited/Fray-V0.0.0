#ifndef _FRAY_IPC_MANAGER_HPP_
#define _FRAY_IPC_MANAGER_HPP_

#include <condition_variable>
#include <mutex>
#include "message_router.hpp"
#include "peer_router.hpp"
#include "shutdown_coordinator.hpp"
#include "tcp_server.hpp"

namespace fray
{
    namespace ipc
    {
        class IPCManager
        {
            private:
            boost::asio::io_context _io;
            boost::asio::steady_timer _monitorTimer{_io};
            std::vector<TCPServerSP> _servers;
            threads::TaskQueue _messages;
            F_bool _started = false;
            F_bool _waited = false;
            F_bool _finished = false;
            threads::Id _networkThread = 0;
            threads::Id _messageThread = 0;
            std::mutex _networkMutex;
            std::condition_variable _networkWake;
            F_bool _networkStopped = false;
            FrayManager* _application = nullptr;

            PeerRouter _peers{_application,
                [this](const message::FrameOptions& options) { return sendBuilt(options); },
                [this](auto, const Frame& frame) { transmit(frame); }};
            ShutdownCoordinator _shutdown{_application,
                _io,
                _messages,
                [this] { return closeServers(); }};
            F_bool _initialized = false;

            public:
            IPCManager() = default;

            explicit IPCManager(
                FrayManager& application)
                : _application(&application)
            {
            }

            F_void setFrayManager(
                FrayManager& application)
            {
                if (_application || _initialized || _finished)
                    throw std::logic_error(errors::message(errors::IPC_CONFIGURED));
                _application = &application;
            }

            F_err init()
            {
                if (_initialized || _finished || !_application)
                {
                    fray::logs::engineError("%s", errors::description(errors::IPC_INIT));
                    return errors::FAILED_START;
                }
                _initialized = true;
                fray::logs::engineInfo("Constructed IPCManager.");
                return errors::NONE;
            }

            ~IPCManager()
            {
                shutdown();
                if (_application)
                    _application->shutdown();
            }

            F_void shutdown()
            {
                if (_finished)
                    return;
                _finished = true;
                if (!_initialized)
                    return;
                if (_started)
                {
                    if (!_waited)
                    {
                        stop();
                        wait();
                    }
                }
                else
                {
                    const auto servers = _servers;
                    for (const auto& s : servers)
                        if (s)
                            s->stop();
                }
                _application->stopStartup();
                _servers.clear();
                fray::logs::engineInfo("Shutting down IPCManager.");
                if (!_started && _application->isInitialized())
                    _application->stopConsoleDelivery();
                _messages.shutdown();
            }

            F_err createTCPServer(
                F_ushort port,
                TCPServerSP& server)
            {
                if (!_initialized || _finished)
                {
                    fray::logs::engineError("%s", errors::description(errors::IPC_SERVER_STATE));
                    return errors::FAILED_CREATE_TCP_SERVER;
                }
                try
                {
                    _servers.reserve(_servers.size() + 1);
                    TCPServerSP created = std::make_shared<TCPServer>(
                        _io,
                        port,
                        [this](Frame frame) { queueMessage(std::move(frame)); },
                        [this](F_ushort port) { removeTCPServer(port); });
                    created->start();
                    _servers.push_back(created);
                    server = std::move(created);
                    return errors::NONE;
                }
                catch (const boost::system::system_error& error)
                {
                    fray::logs::engineError(
                        "%s: %s", errors::message(errors::IPC_BIND), error.what());
                    return errors::FAILED_CREATE_TCP_SERVER;
                }
                catch (const std::bad_alloc& error)
                {
                    fray::logs::engineError(
                        "%s: %s", errors::description(errors::IPC_ALLOCATE), error.what());
                    return errors::FAILED_CREATE_TCP_SERVER;
                }
            }

            F_void start()
            {
                if (!_initialized || _finished)
                {
                    fray::logs::engineError("%s", errors::description(errors::IPC_START));
                    return;
                }
                if (_started)
                    return;
                _started = true;
                _messageThread = threads::spawn(
                    "engine-messages", [this](threads::StopToken) { _messages.run(); });
                if (!_messages.post([this] { _peers.start(); }))
                    logs::engineError("%s", errors::description(errors::IPC_QUEUE_STOPPED));
                scheduleMonitor();
                _networkThread = threads::spawn("network",
                    [this](threads::StopToken)
                    {
                        try
                        {
                            _io.run();
                        }
                        catch (...)
                        {
                            networkFinished();
                            throw;
                        }
                        networkFinished();
                    });
            }

            F_void pollShutdown()
            {
                _shutdown.pollShutdown();
            }

            F_void wait()
            {
                if (_waited)
                    return;
                if (!_initialized || !_started)
                {
                    fray::logs::engineError("%s", errors::description(errors::IPC_WAIT));
                    return;
                }
                {
                    std::unique_lock<std::mutex> lock(_networkMutex);
                    while (!_networkStopped)
                    {
                        if (!_messages.post([this] { _peers.beat(); }))
                            logs::engineError("%s", errors::description(errors::IPC_QUEUE_STOPPED));
                        _networkWake.wait_for(
                            lock, std::chrono::seconds(1), [this] { return _networkStopped; });
                    }
                }
                if (!threads::join(_networkThread))
                    logs::engineError("%s", errors::description(errors::IPC_NETWORK_JOIN));
                _application->stopStartup();
                _application->stopConsoleDelivery();
                _messages.shutdown();
                if (!threads::join(_messageThread))
                    logs::engineError("%s", errors::description(errors::IPC_MESSAGE_JOIN));
                _waited = true;
            }

            F_void stop()
            {
                boost::asio::post(_io,
                    [this]()
                    {
                        const auto servers = _servers;
                        for (const auto& s : servers)
                            if (s)
                                s->stop();
                    });
            }

            F_bool send(
                Frame frame)
            {
                return enqueue(std::move(frame)) == errors::NONE;
            }

            F_err sendBuilt(
                const message::FrameOptions& options)
            {
                Frame frame;
                ERR(message::FrameBuilder{}.build(options, frame), errors::IPC_BUILD);
                ERR(enqueue(std::move(frame)));
                return errors::NONE;
            }

            F_void queueMessage(
                Frame frame)
            {
                if (!_messages.post(
                        [this, frame = std::move(frame)] { WRN(processMessage(frame)); }))
                    logs::engineError("%s", errors::description(errors::IPC_QUEUE_INCOMING));
            }

            private:
            F_void removeTCPServer(
                F_ushort port)
            {
                auto it = std::find_if(_servers.begin(),
                    _servers.end(),
                    [port](const TCPServerSP& sp) { return sp && sp->port() == port; });
                if (it != _servers.end())
                    _servers.erase(it);
                // Stop io_context when no servers remain.
                if (_servers.empty())
                {
                    fray::logs::engineInfo("No servers remaining; stopping io_context.");
                    _monitorTimer.cancel();
                    _shutdown.cancel();
                    _io.stop();
                }
            }

            F_void networkFinished()
            {
                {
                    std::lock_guard<std::mutex> lock(_networkMutex);
                    _networkStopped = true;
                }
                _networkWake.notify_all();
            }

            F_void scheduleMonitor()
            {
                _monitorTimer.expires_after(std::chrono::seconds(1));
                _monitorTimer.async_wait(
                    [this](const boost::system::error_code& error)
                    {
                        if (error == boost::asio::error::operation_aborted)
                            return;
                        if (error)
                        {
                            fray::logs::engineError("%s: %s",
                                errors::description(errors::IPC_MONITOR),
                                error.message().c_str());
                            return;
                        }
                        if (!_messages.post(
                                [this]
                                {
                                    _peers.tick();
                                    _shutdown.advanceShutdown();
                                }))
                            logs::engineError("%s", errors::description(errors::IPC_QUEUE_STOPPED));
                        scheduleMonitor();
                    });
            }

            F_err closeServers()
            {
                Frame frame;
                // Silent, because the Engine is gone by the time Main could confirm it.
                message::FrameOptions quit{PROCESS_KIND_ELECTRON_MAIN, COMMAND_QUIT};
                quit.flags = message::SILENT_FLAGS;

                ERR(message::FrameBuilder{}.build(quit, frame), errors::IPC_CLOSE_BUILD);
                message::InData parsed;
                ERR(message::parseFrame(frame, parsed), errors::IPC_CLOSE_PARSE);
                const Frame identified = identify(frame, parsed.prefix);
                boost::asio::post(_io,
                    [this, identified]
                    {
                        const auto servers = _servers;
                        for (const auto& server : servers)
                            if (server)
                                server->broadcast(identified);
                        for (const auto& server : servers)
                            if (server)
                                server->drainAndStop();
                    });

                return errors::NONE;
            }

            F_err enqueue(
                Frame frame)
            {
                if (!_initialized)
                {
                    ERR(errors::IPC_NOT_INITIALIZED);
                }
                if (!frame)
                {
                    ERR(errors::IPC_EMPTY_FRAME);
                }
                if (!_messages.post([this, frame = std::move(frame)]() { WRN(route(frame)); }))
                {
                    ERR(errors::IPC_QUEUE_STOPPED);
                }
                return errors::NONE;
            }

            Frame identify(
                const Frame& frame,
                message::Prefix& prefix)
            {
                try
                {
                    return message::assignUid(frame, prefix);
                }
                catch (const std::runtime_error& error)
                {
                    fray::logs::engineError(
                        "%s: %s", errors::description(errors::IPC_IDENTITY), error.what());
                    return frame;
                }
                catch (const std::bad_alloc& error)
                {
                    fray::logs::engineError(
                        "%s: %s", errors::description(errors::IPC_IDENTITY), error.what());
                    return frame;
                }
            }

            F_err confirmMulticast(
                const message::FrameOptions& options)
            {
                Frame frame;
                message::InData confirmation;
                ERR(message::FrameBuilder{}.build(options, frame), errors::IPC_RECEIPT);
                ERR(message::parseFrame(frame, confirmation), errors::IPC_RECEIPT);
                confirmation.frame = identify(frame, confirmation.prefix);
                _application->handleReceipt(confirmation, *this);
                return errors::NONE;
            }

            F_err routeMulticast(
                const message::InData& incoming,
                F_bool record)
            {
                const auto& prefix = incoming.prefix;
                if (prefix.destinationId != 0 || message::isControl(prefix) ||
                    !message::validMulticastRecipients(incoming.header))
                {
                    ERR(errors::IPC_MULTICAST);
                }
                F_bool engine = false;
                F_bool remote = false;
                for (const auto& recipient : incoming.header.recipients())
                {
                    if (recipient.kind() == PROCESS_KIND_ENGINE && recipient.id() == 0)
                        engine = true;
                    else if ((recipient.kind() == PROCESS_KIND_ELECTRON_MAIN &&
                                 recipient.id() == 0) ||
                             recipient.kind() == PROCESS_KIND_ELECTRON_RENDERER)
                        remote = true;
                    else
                    {
                        fray::logs::engineError("%s %d:%u.",
                            errors::description(errors::IPC_RECIPIENT),
                            static_cast<F_long>(recipient.kind()),
                            recipient.id());
                        return errors::IPC_RECIPIENT;
                    }
                }
                _peers.recordProgress();
                const F_bool tracked = message::isTracked(prefix, incoming.header.flags());
                if (record && tracked)
                    _application->recordCommand(incoming, *this, false);
                if (engine)
                {
                    if (tracked)
                    {
                        Receipt receipt;
                        receipt.set_uid(identity::hex(prefix.uid));
                        receipt.set_flags(incoming.header.flags());
                        receipt.set_sender(static_cast<ProcessKind>(prefix.senderKind));
                        receipt.set_destination(PROCESS_KIND_MULTICAST);
                        receipt.set_operation(prefix.operationId);
                        message::FrameOptions options{PROCESS_KIND_ENGINE, MSG_RECEIPT};
                        options.category = MESSAGE_CATEGORY_MESSAGE;
                        options.payload = receipt.SerializeAsString();
                        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                        options.messageType = MESSAGE_TYPE_RECEIPT;
                        if (incoming.header.has_target_project())
                            options.targetProject = incoming.header.target_project();
                        WRN(confirmMulticast(options));
                    }
                    auto local = incoming;
                    local.prefix.destinationKind = PROCESS_KIND_ENGINE;
                    local.prefix.destinationId = 0;
                    if (prefix.category == MESSAGE_CATEGORY_COMMAND)
                        _application->handleApplicationMessage(local, *this);
                    else if (message::isNotice(prefix, MSG_RECEIPT))
                        _application->handleReceipt(local, *this);
                    else
                        fray::logs::engineWarn("%s%u.",
                            errors::description(errors::IPC_MULTICAST_ID),
                            prefix.operationId);
                }
                if (remote &&
                    !_peers.dispatch({PROCESS_KIND_ELECTRON_MAIN, 0},
                        incoming.frame,
                        incoming.header.ttl_ms()) &&
                    !message::isCommand(prefix, COMMAND_LOG_ENTRY))
                {
                    fray::logs::ConsoleSuppression suppressConsole;
                    fray::logs::engineInfo(
                        "Electron Main is not ready; the multicast message is waiting.");
                }
                return errors::NONE;
            }

            F_err route(
                const Frame& frame)
            {
                message::InData outgoing;
                ERR(message::parseFrame(frame, outgoing), errors::IPC_ROUTE);
                const Frame identified = identify(frame, outgoing.prefix);
                outgoing.frame = identified;
                const auto& prefix = outgoing.prefix;
                if (prefix.destinationKind == PROCESS_KIND_MULTICAST)
                {
                    ERR(routeMulticast(outgoing, prefix.senderKind == PROCESS_KIND_ENGINE));
                    return errors::NONE;
                }
                // The Engine's own commands for Main or the Renderer get the same log record and
                // Console entry as anyone's. Relayed frames were recorded when they arrived, so
                // only the Engine's own are recorded here.
                if (prefix.senderKind == PROCESS_KIND_ENGINE &&
                    (prefix.destinationKind == PROCESS_KIND_ELECTRON_MAIN ||
                        prefix.destinationKind == PROCESS_KIND_ELECTRON_RENDERER) &&
                    message::isTracked(prefix, outgoing.header.flags()))
                    _application->recordCommand(outgoing, *this, false);
                if (!message::isControl(prefix))
                {
                    _peers.recordProgress();
                }
                if (prefix.destinationKind == PROCESS_KIND_BROADCAST || message::isControl(prefix))
                    transmit(identified);
                else if (!_peers.dispatch({prefix.destinationKind, prefix.destinationId},
                             identified,
                             outgoing.header.ttl_ms()) &&
                         !message::isCommand(prefix,
                             COMMAND_LOG_ENTRY)) // a log line about a log line would never end
                {
                    fray::logs::ConsoleSuppression suppressConsole;
                    fray::logs::engineInfo("%s is not ready; the message is waiting.",
                        message::processInstanceName(prefix.destinationKind, prefix.destinationId)
                            .c_str());
                }
                return errors::NONE;
            }

            F_void transmit(
                Frame frame)
            {
                boost::asio::post(_io,
                    [this, frame = std::move(frame)]()
                    {
                        for (const auto& s : _servers)
                            if (s)
                                s->broadcast(frame);
                    });
            }

            F_err processMessage(
                const Frame& frame)
            {
                message::Prefix prefix;
                if (!frame)
                    ERR(errors::IPC_EMPTY_FRAME);
                ERR(message::decodePrefix(frame->data(), frame->size(), prefix),
                    errors::IPC_PROCESS);
                const F_bool multicast = prefix.destinationKind == PROCESS_KIND_MULTICAST;
                const routing::Destination destination =
                    multicast ? routing::Destination::relay : routing::routeMessage(prefix);
                if (!multicast &&
                    (destination == routing::Destination::unsupported ||
                        (destination == routing::Destination::relay && message::isControl(prefix))))
                    return errors::NONE;
                message::InData incoming;
                ERR(message::parseFrame(frame, incoming), errors::IPC_PROCESS);
                incoming.frame = identify(incoming.frame, incoming.prefix);
                if (multicast)
                {
                    ERR(routeMulticast(incoming, true));
                    return errors::NONE;
                }
                if (!message::isControl(prefix))
                {
                    _peers.recordProgress();
                }
                const F_bool tracked = message::isTracked(incoming.prefix, incoming.header.flags());
                if (destination == routing::Destination::relay)
                {
                    // The router only splits the stream: log it, tell the Console, then pass the
                    // stamped original on.
                    if (tracked)
                        _application->recordCommand(incoming, *this, false);
                    ERR(enqueue(incoming.frame));
                    return errors::NONE;
                }
                _peers.handleReadiness(incoming);
                // The Engine is the destination, so nothing else can confirm it; its entry is added
                // as already received.
                if (tracked)
                    _application->recordCommand(incoming, *this, true);
                if (prefix.category == MESSAGE_CATEGORY_COMMAND && !message::isControl(prefix))
                    _application->handleApplicationMessage(incoming, *this);
                else if (message::isNotice(prefix, MSG_RECEIPT))
                    _application->handleReceipt(incoming, *this);
                else if (prefix.category == MESSAGE_CATEGORY_MESSAGE &&
                         !message::isNotice(prefix, MSG_READY))
                    fray::logs::engineWarn(
                        "%s%u.", errors::description(errors::IPC_UNKNOWN_ID), prefix.operationId);

                return errors::NONE;
            }
        };
    } // namespace ipc
} // namespace fray

// Application adapters need the complete coordinator.
#include "../fray/fray_message_handler.hpp"

#endif
