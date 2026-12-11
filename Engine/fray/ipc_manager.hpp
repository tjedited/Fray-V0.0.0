/**
 * @file
 * @brief Provides Engine TCP transport and inter-process frame routing.
 * The Engine needs to exchange framed messages while keeping socket work separate from application dispatch.
 * A network worker and a message worker cooperate through local queues, like a mailroom and a sorting desk.
 * See fray::ipc::IPCManager for lifecycle and routing.
 */

#ifndef _FRAY_IPC_MANAGER_HPP_
#define _FRAY_IPC_MANAGER_HPP_

#include <boost/asio.hpp>
#include <array>
#include <set>
#include <vector>
#include <algorithm>
#include <atomic>
#include <deque>
#include <new>
#include <stdexcept>
#include <condition_variable>
#include <functional>
#include <map>
#include <mutex>
#include <limits>
#include <string>
#include "errors.hpp"
#include "log_manager.hpp"
#include "message.hpp"
#include "message_router.hpp"
#include "neighbor_monitor.hpp"
#include "outgoing_router.hpp"
#include "thread_manager.hpp"
#include "types.hpp"
#include "fray_manager.hpp"

namespace fray
{
    /**
     * @brief Groups Engine transport and inter-process messaging.
     * Socket I/O and message routing need distinct ownership so application work does not run inside socket handlers.
     * These types pass framed messages between a network worker and a router, like a mailroom feeding a sorting desk.
     * See fray::ipc::IPCManager for coordination.
     */
    namespace ipc
    {

        /**
         * @brief Shared, immutable, fully built frame (prefix + header + payload); shared between threads without copying.
         * Transport and routing can retain the same frame while asynchronous work is pending.
         * This shared pointer holds the bytes like a sealed envelope passed between desks.
         * See fray::ipc::IPCManager::send for router submission.
         */
        using Frame = std::shared_ptr<const std::vector<F_uchar>>;
        /**
         * @brief Shared TCP client socket; only the network thread may use it.
         * Asynchronous socket operations need the session to remain alive until their handlers complete.
         * This shared pointer holds the socket, like retaining a connection ticket during a transfer.
         * See fray::ipc::TCPServer for session ownership.
         */
        using Socket = std::shared_ptr<boost::asio::ip::tcp::socket>;
        /**
         * @brief Callback invoked on the network thread with each newly accepted client socket.
         * An owner can observe new sessions without moving socket operations to another thread.
         * The callback receives the shared socket, like a connection notice at the network desk.
         * See fray::ipc::TCPServer::setConnectionHandler for registration.
         */
        using ConnectionHandler = std::function<void(Socket)>;

        class IPCManager; // forward

        /**
         * @brief Listens on one TCP port and exchanges frames with the connected clients.
         * Socket operations need an owner that keeps each asynchronous session and write queue alive.
         * The server accepts clients and reads or writes their frames, like a mailroom handling several connections.
         * See fray::ipc::IPCManager for its owner.
         * All members and handlers run on the network thread (the thread running the io_context); the only
         * exceptions are the constructor/destructor and port(). Shared ownership keeps it alive while async operations are pending.
         */
        class TCPServer : public std::enable_shared_from_this<TCPServer>
        {
        private:
            /** Accepts new client connections. */
            boost::asio::ip::tcp::acceptor _acceptor;
            /** False once accepting must stop. */
            F_bool _accepting = true;
            /** True after stop(); all handlers then do nothing. */
            F_bool _stopped = false;
            /** True while existing local socket writes drain before stop. */
            F_bool _draining = false;
            /** Limits local socket draining if a write cannot complete. */
            boost::asio::steady_timer _drainTimer;
            /** The port actually bound (resolved by the OS when 0 was requested). */
            F_ushort _port = 0;
            /** Currently connected client sockets. */
            std::set<std::shared_ptr<boost::asio::ip::tcp::socket>> _sessions;
            /** Not owned; the IPCManager that owns this server and receives its frames. */
            IPCManager *_manager = nullptr;
            /** Optional callback run for each accepted client. */
            ConnectionHandler _connectionHandler = nullptr;
            /** Frames waiting to be written, per session. Only the network thread touches these. */
            std::map<std::shared_ptr<boost::asio::ip::tcp::socket>,
                     std::deque<Frame>> _outgoing;

            /**
             * @brief Starts (and re-arms) an asynchronous accept; each client gets a session and starts being read.
             * New clients need to be accepted without blocking the network worker.
             * Successful completions add a session; the loop re-arms, like keeping a reception desk open for arrivals.
             * Does nothing once stopped. See fray::ipc::TCPServer::startRead for receiving frames.
             */
            F_void accept();
            /**
             * @brief Reads one frame (prefix, then header + payload) from the client and hands it to IPCManager::queueMessage, then reads the next.
             * The message thread needs complete frames rather than arbitrary TCP chunks.
             * The server reads and validates the prefix before reading the body, like checking a parcel's length before unpacking it.
             * See fray::ipc::IPCManager::queueMessage for dispatch.
             * A read error or malformed prefix closes the session.
             * @param session Client to read from.
             */
            F_void startRead(
                std::shared_ptr<boost::asio::ip::tcp::socket> session);
            /**
             * @brief Appends a frame to the session's write queue and starts writing if none is in flight.
             * Writes to a socket must preserve frame order and avoid overlapping asynchronous writes.
             * A per-session queue holds frames until their turn, like an outgoing mail tray.
             * See fray::ipc::TCPServer::writeNext for the write operation.
             * @param session Client to write to.
             * @param frame Frame to send.
             */
            F_void write(
                Socket session,
                Frame frame);
            /**
             * @brief Writes the frame at the front of the session's queue; on completion pops it and writes the next. Only one write is in flight per socket.
             * Serial writes keep bytes from separate frames from interleaving on the same connection.
             * The completion handler advances the queue, like sending one envelope at a time from a tray.
             * See fray::ipc::TCPServer::write for enqueueing.
             * @param session Client to write to.
             */
            F_void writeNext(
                std::shared_ptr<boost::asio::ip::tcp::socket> session);
            /**
             * @brief Closes the client socket and forgets its session and pending writes (queued frames are lost).
             * A failed or closed connection can no longer carry its queued frames.
             * The server closes the socket and erases its queue, like discarding an undeliverable outgoing tray.
             * See fray::ipc::TCPServer::stopIfDrained for shutdown progress.
             * @param session Client to disconnect.
             */
            F_void closeSession(
                Socket session);
            /**
             * @brief Stops the server once all locally queued writes have completed.
             * A graceful local shutdown should finish early when no socket writes remain.
             * It checks the session queues before stopping, like closing a mailroom after its trays are empty.
             * This does not confirm peer receipt. See fray::ipc::TCPServer::drainAndStop for the deadline.
             */
            F_void stopIfDrained();

        public:
            /**
             * @brief Binds a listening IPv4 socket on the port. Throws (boost) if the port cannot be bound.
             * The Engine needs a bound endpoint before it can accept clients.
             * The constructor creates the acceptor and records its actual port, like assigning a reception address.
             * See fray::ipc::TCPServer::start for accepting.
             * @param ctx The io_context whose thread will run this server's handlers.
             * @param port TCP port to listen on; 0 lets the OS pick a free one (read it back with port()).
             * @param manager Owner that receives incoming frames; not owned and must outlive the server.
             */
            TCPServer(
                boost::asio::io_context &ctx,
                F_ushort port,
                IPCManager *manager)
                : _acceptor(ctx, {boost::asio::ip::tcp::v4(), port}), _drainTimer(ctx),
                  _port(port),
                  _manager(manager)
            {
                // Port 0 asks the OS for a free port; read back the one it chose.
                _port = _acceptor.local_endpoint().port();
                fray::log::engineInfo("Constructed server on port %d.", _port);
            }

            /**
             * @brief Logs that the server was destroyed.
             * A lifecycle log makes server ownership transitions visible during diagnosis.
             * Destruction records the bound port, like noting that a reception desk has closed.
             * See fray::ipc::TCPServer::stop for stopping sessions.
             */
            ~TCPServer()
            {
                fray::log::engineInfo("Destroyed TCPServer on port %d.", _port);
            }

            /**
             * @brief Sets the callback run on the network thread for each accepted client. Set before start().
             * An owner may need to observe accepted connections.
             * This stores the callback for the accept handler, like registering a reception notification.
             * See fray::ipc::TCPServer::accept for invocation.
             * @param handler Callback receiving the new client socket.
             */
            F_void setConnectionHandler(
                ConnectionHandler handler) { _connectionHandler = std::move(handler); }
            /**
             * @brief Begins accepting clients (called by IPCManager::createTCPServer). Network thread / before the io_context runs.
             * The bound server must start accepting before it can receive frames.
             * It arms the accept loop, like opening a reception desk.
             * See fray::ipc::TCPServer::accept for the loop.
             */
            F_void start() { accept(); }
            /**
             * @brief Stops accepting, closes every client, drops pending writes and asks the owning IPCManager to remove this server.
             * Immediate local shutdown must release the listening endpoint and all sessions.
             * It cancels operations and clears queues, like closing a mailroom and discarding unsent mail.
             * See fray::ipc::TCPServer::drainAndStop for the bounded drain alternative.
             * Network thread only. Idempotent.
             */
            F_void stop();
            /**
             * @brief Stops accepting and drains queued socket writes for at most one second. Network thread only.
             * The terminal Engine command gets a bounded chance to leave local socket queues during shutdown.
             * A timer stops the server if writes do not finish, like closing a mailroom after a short final collection.
             * Draining does not acknowledge peer receipt. See fray::ipc::TCPServer::stop for immediate shutdown.
             */
            F_void drainAndStop();
            /**
             * @brief Queues a message for every connected client. Network thread only; use IPCManager::send elsewhere.
             * The Engine transport forwards frames to connected sessions without choosing a socket for each destination.
             * It enqueues the same shared frame for each session, like placing copies in outgoing trays.
             * Broadcasts are ignored while stopped or draining. See fray::ipc::TCPServer::write for each queue.
             * @param frame Frame to write to all clients; ignored once stopped.
             */
            F_void broadcast(
                Frame frame);
            /**
             * @brief Queues a message for one client. Network thread only.
             * A caller may target one accepted socket rather than broadcasting.
             * It validates the pointers and delegates to the session queue, like placing an envelope in one tray.
             * See fray::ipc::TCPServer::write for queueing.
             * Logs an error and sends nothing if session or frame is null.
             * @param session Client to send to.
             * @param frame Frame to send.
             */
            F_void sendTo(
                Socket session,
                Frame frame)
            {
                if (!session || !frame)
                {
                    fray::log::engineError("Cannot send a message without a session and frame.");
                    return;
                }
                write(std::move(session), std::move(frame));
            }
            /**
             * @brief The port the server is listening on (the OS-chosen one if 0 was requested).
             * The owner needs the actual endpoint to pass it to other processes.
             * This returns the recorded bound port, like reading the assigned reception address.
             * See fray::ipc::IPCManager::createTCPServer for binding.
             * @return Bound TCP port.
             */
            F_ushort port() const { return _port; }
        };

        /**
         * @brief Shared pointer to a TCPServer.
         * Asynchronous handlers need the server to remain alive while operations are pending.
         * Shared ownership retains the server, like keeping a reception desk staffed until its tasks finish.
         * See fray::ipc::IPCManager::createTCPServer for creation.
         */
        using TCPServerSP = std::shared_ptr<TCPServer>;

        /**
         * @brief Owns the TCP servers and the threads around them.
         * Routing and socket access need separate local ownership without waiting for other processes.
         * The manager queues frames between its message and network workers, like a sorting desk feeding a mailroom.
         * See fray::ipc::IPCManager::send for message submission.
         *  - the network thread runs the io_context and is the only thread that touches sockets;
         *  - the engine message thread runs the message router, one message at a time, in arrival order.
         * Messages are one-way. Nothing is sent back unless the engine calls send().
         * The router state (_outgoing, _monitor, counters) belongs to the engine message thread alone.
         */
        class IPCManager
        {
        private:
            /** Boost io_context run by the network thread. */
            boost::asio::io_context _io;
            /** Fires once a second to queue a router sweep and a neighbor-monitor tick. */
            boost::asio::steady_timer _monitorTimer{_io};
            /** Reports startup that has taken longer than expected. */
            boost::asio::steady_timer _startupTimer{_io};
            /** Tracks the loading logo intro independently of startup milestones. */
            boost::asio::steady_timer _loadingIntroTimer{_io};
            /** Must be at least as long as the loading Renderer logo intro's total GSAP duration. */
            static constexpr auto loadingIntroDuration = std::chrono::milliseconds(4000);
            /** Whether startup logs still include the loading window. */
            std::atomic<bool> _loadingWindowActive{true};
            /** Startup milestone state, owned by the message thread. */
            bool _startupActive = false;
            /** Whether startup has failed. */
            bool _startupFailed = false;
            /** Whether the loading logo intro timer has elapsed. */
            bool _loadingIntroElapsed = false;
            /** Bit set of observed startup milestones. */
            unsigned _startupMilestones = 0;
            /** Last published startup percentage. */
            unsigned _startupPercent = 0;
            /** Distinguishes the current slow-start warning from cancelled older timers. */
            unsigned _startupWarningGeneration = 0;
            /** @brief Independent startup events recorded in the milestone bit set. */
            enum StartupMilestone : unsigned
            {
                engineStarted = 1,       /**< Engine startup has begun. */
                mainConnected = 2,       /**< Electron Main reported readiness. */
                loadingReady = 4,        /**< The loading window reported readiness. */
                rendererConnected = 8,   /**< The application Renderer reported readiness. */
                mainFrameReady = 16,     /**< Main reported the first application-window frame. */
                systemFontsReady = 32    /**< The installed font scan completed. */
            };
            /** Every milestone that must be recorded before the loading window gives way to the application window. */
            static constexpr unsigned allStartupMilestones =
                engineStarted | mainConnected | loadingReady | rendererConnected | mainFrameReady | systemFontsReady;
            /** Number of milestones used to calculate startup progress. */
            static constexpr unsigned startupMilestoneCount = 6;
            /** Reads the installed font families in the background during startup. */
            threads::ThreadManager::Id _fontsThread = 0;
            /** Lists the installed font families; replaced before startLoading(). Reports none by default so tests need no platform font libraries. */
            std::function<std::vector<std::string>()> _fontReader = [] { return std::vector<std::string>(); };
            /** The installed font families once read; message thread only. */
            std::vector<std::string> _systemFonts;
            /** Whether _systemFonts has been read, even if the computer has none; message thread only. */
            bool _systemFontsLoaded = false;
            /** @brief Keeps the initial startup queue until Main first announces readiness. */
            std::atomic<bool> _startupMainPending{false};
            /** Engine-owned style registry included with each initial window launch. */
            std::string _startupStyleRegistry;
            /** Normal native dimensions loaded separately from style history. */
            std::string _startupWindowSizes;
            /** Servers owned here; touched on the creating thread before start() and on the network thread afterwards. */
            std::vector<TCPServerSP> _servers;
            /** Queue drained in order by the engine message thread. */
            threads::TaskQueue _messages;
            /** True once start() has run. */
            bool _started = false;
            /** True once wait() has joined the IPC workers on the controlling thread. */
            bool _waited = false;
            /** True after the controlling thread has finished IPC and application shutdown. */
            bool _finished = false;
            /** True once the terminal Engine command has been scheduled; message thread only. */
            bool _shutdownCommandSent = false;
            /** Fires while shutdown is pending so progress is noticed within milliseconds. */
            boost::asio::steady_timer _shutdownTimer{_io};
            /** True while the fast shutdown poll is armed; message thread only. */
            bool _shutdownPolling = false;
            /** True after Console delivery has been asked to drain; message thread only. */
            bool _shutdownConsoleStarted = false;
            /** ThreadManager id of the network thread. */
            threads::ThreadManager::Id _networkThread = 0;
            /** ThreadManager id of the engine message thread. */
            threads::ThreadManager::Id _messageThread = 0;
            /** Guards _networkStopped; paired with _networkWake. */
            std::mutex _networkMutex;
            /** Notified when the network thread finishes so wait() can continue. */
            std::condition_variable _networkWake;
            /** True once the network thread has finished (guarded by _networkMutex). */
            bool _networkStopped = false;
            /** Counter bumped on the message thread by wait(); lets a health report show that thread is alive. */
            uint64_t _heartbeat = 0;
            /** Number of non-readiness messages processed (sent or received); message thread only. */
            uint64_t _processedCount = 0;
            /** When _processedCount last changed; message thread only. */
            std::chrono::steady_clock::time_point _lastProgress = std::chrono::steady_clock::now();
            /** The application that handles engine messages; must outlive this object. */
            FrayManager &_application;
            /**
             * @brief Identifies a neighbor by process kind and instance ID.
             * Readiness and queues must distinguish individual destination instances.
             * This pair acts like a department and desk number. See fray::ipc::IPCManager::handleReadiness.
             */
            using Neighbor = std::pair<ProcessKind, F_ulong>;
            // Owned by the engine message thread, which is the router: nothing else may touch it.
            /** Readiness table and waiting-message queues per neighbor instance; delivery writes to every client via transmit(). */
            routing::OutgoingRouter<Neighbor, Frame> _outgoing{
                [this](Neighbor, const Frame &frame) { transmit(frame); }};
            /**
             * Health monitor for neighbors: its callbacks send probes/pings, read the router's state, and apply state changes
             * (marking ready, discarding queues of down neighbors, cancelling prompts if Electron Main is lost). Message thread only.
             */
            routing::NeighborMonitor<Neighbor> _monitor{
                [this](Neighbor neighbor, routing::MonitorCommand command)
                {
                    const F_ulong id = command == routing::MonitorCommand::probe ? COMMAND_REQUEST_READY : COMMAND_PING;
                    if (command == routing::MonitorCommand::probe)
                        fray::log::engineInfo("Sending readiness probe to %s.", message::processInstanceName(neighbor.first, neighbor.second).c_str());
                    message::FrameOptions options{neighbor.first, id, neighbor.second};
                    options.flags = message::SILENT_FLAGS;
                    sendBuilt(options);
                },
                [this](Neighbor neighbor) { return _outgoing.state(neighbor); },
                [this](Neighbor neighbor, routing::NeighborState state)
                {
                    if (state == routing::NeighborState::ready)
                    {
                        const auto previous = _outgoing.state(neighbor);
                        if (_outgoing.markReady(neighbor) &&
                            (previous == routing::NeighborState::suspect || previous == routing::NeighborState::degraded ||
                             previous == routing::NeighborState::down))
                            fray::log::engineInfo("%s recovered and is ready.", message::processInstanceName(neighbor.first, neighbor.second).c_str());
                    }
                    else
                    {
                        _outgoing.setState(neighbor, state);
                        if (state == routing::NeighborState::down || state == routing::NeighborState::unreachable)
                        {
                            if (!(neighbor.first == PROCESS_KIND_ELECTRON_MAIN && neighbor.second == 0 &&
                                  _startupMainPending.load()))
                                _outgoing.discardQueue(neighbor);
                            if (neighbor.first == PROCESS_KIND_ELECTRON_MAIN && neighbor.second == 0)
                                _application.cancelPrompts("Electron Main is unavailable.");
                        }
                        if (state == routing::NeighborState::probing) return;
                        const char *name = state == routing::NeighborState::suspect ? "SUSPECT" :
                            state == routing::NeighborState::degraded ? "DEGRADED" :
                            state == routing::NeighborState::down ? "DOWN" : "UNREACHABLE";
                        fray::log::engineWarn("%s is %s.", message::processName(neighbor.first), name);
                    }
                }};
            // Declared last so any threads it owns are joined before anything they use is destroyed.
            /** ThreadManager created by the single-argument constructor; null when an external one is used. */
            std::unique_ptr<threads::ThreadManager> _ownedThreads;
            /** The ThreadManager that registers the network and message threads (owned or external). */
            threads::ThreadManager *_threads;

        public:
            /**
             * @brief Creates an IPCManager with its own ThreadManager, which is convenient for tests.
             * IPC workers need a thread registry with a lifetime long enough to join them.
             * This constructor creates one locally, like supplying a dedicated staff roster.
             * See fray::ipc::IPCManager::start for worker startup.
             * @param application Receives engine messages and is shut down by the destructor; must outlive this object.
             */
            explicit IPCManager(
                FrayManager &application)
                : _application(application), _ownedThreads(std::make_unique<threads::ThreadManager>()),
                  _threads(_ownedThreads.get())
            {
                fray::log::engineInfo("Constructed IPCManager.");
            }

            /**
             * @brief Creates an IPCManager whose threads register with a ThreadManager owned by someone else.
             * The application can share its existing registry with IPC workers.
             * This constructor borrows that registry, like adding workers to an existing staff roster.
             * See fray::ipc::IPCManager::start for worker startup.
             * @param threads Shared ThreadManager; must outlive this object.
             * @param application Receives engine messages and is shut down by the destructor; must outlive this object.
             */
            IPCManager(
                threads::ThreadManager &threads,
                FrayManager &application)
                : _application(application), _threads(&threads)
            {
                fray::log::engineInfo("Constructed IPCManager.");
            }

            /**
             * @brief Finishes IPC and application shutdown if not already finished.
             * Owned local work must be released before its dependencies disappear.
             * Destruction invokes the same finish path, like closing a desk before removing its equipment.
             * This may join local workers. See fray::ipc::IPCManager::finish for lifecycle details.
             */
            ~IPCManager() { finish(); }

            /**
             * @brief Stops IPC, releases servers, and shuts the application down exactly once.
             * The owner needs a single cleanup path whether workers were started or not.
             * It stops and joins started workers before releasing servers and application resources, like closing a mailroom after its staff leaves.
             * See fray::ipc::IPCManager::wait for the local blocking step.
             * Call on the controlling thread; waits for local workers to finish.
             */
            F_void finish()
            {
                if (_finished)
                    return;
                _finished = true;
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
                    for (const auto &s : servers)
                        if (s)
                            s->stop();
                }
                _servers.clear();
                fray::log::engineInfo("Shutting down IPCManager.");
                _application.finishShutdown();
                _messages.shutdown();
            }

            /**
             * @brief Creates a TCP server and starts it accepting. Must be called before start().
             * A listening endpoint must be registered before the network worker runs.
             * The manager binds, starts and retains the server, like setting up a reception desk before opening.
             * See fray::ipc::TCPServer for socket handling.
             * Not thread-safe; call from the thread that owns the IPCManager.
             * @param port TCP port to listen on; 0 lets the OS pick a free port (read it from the result's port()).
             * @return The new server, also kept by this manager. Throws if finished or if the port cannot be bound.
             */
            TCPServerSP createTCPServer(
                F_ushort port)
            {
                if (_finished)
                    throw std::logic_error("Cannot create a server after IPC shutdown.");
                auto s = std::make_shared<TCPServer>(_io, port, this);
                s->start();
                _servers.push_back(s);
                return s;
            }

            /**
             * @brief Forgets the server on the port (called by TCPServer::stop on the network thread).
             * The network worker should finish once no server needs its event loop.
             * Removing the last server cancels timers and stops the context, like closing the building after the last desk shuts.
             * See fray::ipc::IPCManager::networkFinished for completion notification.
             * When no servers remain, cancels the monitor timer and stops the io_context so the network thread ends.
             * @param port Port of the server to remove; nothing is removed if none matches.
             */
            F_void removeTCPServer(
                F_ushort port)
            {
                auto it = std::find_if(_servers.begin(), _servers.end(),
                                       [port](const TCPServerSP &sp)
                                       { return sp && sp->port() == port; });
                if (it != _servers.end())
                    _servers.erase(it);
                // Stop io_context when no servers remain.
                if (_servers.empty())
                {
                    fray::log::engineInfo("No servers remaining; stopping io_context.");
                    _monitorTimer.cancel();
                    _shutdownTimer.cancel();
                    _startupTimer.cancel();
                    _loadingIntroTimer.cancel();
                    _io.stop();
                }
            }

            /**
             * @brief Starts the network thread and the engine message thread, then returns. Does nothing if already started.
             * Socket work and application routing need separate local workers.
             * The manager starts both and schedules monitoring, like opening the mailroom and sorting desk together.
             * See fray::ipc::IPCManager::scheduleMonitor for periodic checks.
             * Also starts monitoring Electron Main and the once-a-second monitor timer.
             */
            F_void start()
            {
                if (_finished)
                {
                    fray::log::engineError("Cannot start IPC after shutdown.");
                    return;
                }
                if (_started)
                    return;
                _started = true;
                _messageThread = _threads->spawn("engine-messages", [this](threads::StopToken)
                                                { _messages.run(); });
                _messages.post([this] { _monitor.start({PROCESS_KIND_ELECTRON_MAIN, 0}); });
                scheduleMonitor();
                _networkThread = _threads->spawn("network", [this](threads::StopToken)
                {
                    try { _io.run(); }
                    catch (...) { networkFinished(); throw; }
                    networkFinished();
                });
            }

            /**
             * @brief Queues build information for the loading Renderer without waiting for it to start.
             * The loading window needs the application's identifying information.
             * A protobuf frame is routed to its window instance, like addressing a label to a particular desk.
             * See fray::ipc::IPCManager::sendBuilt for frame submission.
             * @param name Public build name.
             * @param version Application version string.
             */
            F_void sendLoadingBuildInfo(
                const std::string &name,
                const std::string &version)
            {
                BuildInfo info;
                info.set_name(name);
                info.set_version(version);
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOADING_BUILD_INFO,
                    message::LOADING_WINDOW_ID};
                options.payload = info.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_BUILD_INFO;
                sendBuilt(options);
            }

            /**
             * @brief Queues a window operation for Electron Main.
             * Window lifecycle actions are owned by Main rather than the Engine.
             * A target-window payload accompanies the command, like putting a desk number on a work order.
             * See fray::ipc::IPCManager::sendBuilt for frame submission.
             * @param operation Window command to send.
             * @param windowId Renderer window instance to operate on.
             */
            F_void sendWindowCommand(
                F_ulong operation,
                std::uint32_t windowId)
            {
                WindowTarget target;
                target.set_window_id(windowId);
                if (operation == COMMAND_WINDOW_LAUNCH)
                {
                    target.set_style_registry(_startupStyleRegistry);
                    target.set_window_sizes(_startupWindowSizes);
                }
                message::FrameOptions options{PROCESS_KIND_ELECTRON_MAIN, operation};
                options.payload = target.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_WINDOW_TARGET;
                sendBuilt(options);
            }

            /**
             * @brief Queues the initial hidden loading window and its application information.
             * Startup should advance from independent events rather than block for other processes.
             * The manager queues window and build messages, starts milestone tracking and begins a font scan, like opening a checklist for arriving reports.
             * See fray::ipc::IPCManager::recordStartupMilestone for progress.
             * @param name Public application build name.
             * @param version Application version string.
             * @param styleRegistry Engine-owned style registry for the initial windows.
             * @param windowSizes Current normal native dimensions.
             */
            F_void startLoading(
                const std::string &name,
                const std::string &version,
                const std::string &styleRegistry,
                const std::string &windowSizes)
            {
                _startupStyleRegistry = styleRegistry;
                _startupWindowSizes = windowSizes;
                _startupMainPending.store(true);
                sendWindowCommand(COMMAND_WINDOW_LAUNCH, message::LOADING_WINDOW_ID);
                sendLoadingBuildInfo(name, version);
                if (!_messages.post([this]
                {
                    _startupActive = true;
                    _startupFailed = false;
                    _loadingIntroElapsed = false;
                    _startupMilestones = engineStarted;
                    _startupPercent = 0;
                    if (_outgoing.isReady({PROCESS_KIND_ELECTRON_MAIN, 0}))
                    {
                        _startupMainPending.store(false);
                        _startupMilestones |= mainConnected;
                    }
                    sendStartupProgress();
                    scheduleStartupWarning();
                }))
                    fray::log::engineError("Cannot check startup Main readiness: message thread is stopped.");
                readSystemFonts();
            }

            /**
             * @brief Sets how installed font families are listed during startup. Call before startLoading().
             * The scan can use a platform reader or a test substitute.
             * The manager stores the supplied function for its worker, like choosing a catalog before an inventory.
             * See fray::ipc::IPCManager::readSystemFonts for execution.
             * @param reader Function returning the family names; it runs on a worker thread.
             */
            F_void setFontReader(
                std::function<std::vector<std::string>()> reader)
            {
                _fontReader = std::move(reader);
            }

            /**
             * @brief Reads the installed font families on a worker thread, then hands them to the message thread, which records the startup milestone and queues them for the application Renderer when ready. Nothing waits for the scan.
             * Font discovery can take time without holding up startup dispatch.
             * A worker posts the result back to the message queue, like returning an inventory to the sorting desk.
             * See fray::ipc::IPCManager::sendSystemFonts for publication.
             */
            F_void readSystemFonts()
            {
                _fontsThread = _threads->spawn("system-fonts", [this](threads::StopToken)
                {
                    auto families = std::make_shared<std::vector<std::string>>(_fontReader());
                    if (!_messages.post([this, families]
                    {
                        _systemFonts = std::move(*families);
                        _systemFontsLoaded = true;
                        fray::log::engineInfo("Read %zu installed font families.", _systemFonts.size());
                        if (_outgoing.isReady({PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID}))
                            sendSystemFonts();
                        recordStartupMilestone(systemFontsReady);
                    }))
                        fray::log::engineError("Cannot publish system fonts: message thread is stopped.");
                });
            }

            /**
             * @brief Message thread only. Sends the installed font families to the application Renderer, which keeps them for the session.
             * The Renderer needs the discovered families for its font controls.
             * The manager serializes the stored list and queues a frame, like mailing a finished inventory.
             * See fray::ipc::IPCManager::readSystemFonts for discovery.
             */
            F_void sendSystemFonts()
            {
                SystemFonts fontList;
                for (const auto &family : _systemFonts)
                    fontList.add_families(family);
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_SYSTEM_FONTS, message::MAIN_WINDOW_ID};
                options.payload = fontList.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_SYSTEM_FONTS;
                options.flags = MESSAGE_FLAG_NO_CONSOLE;
                sendBuilt(options);
            }

            /**
             * @brief Records loading readiness and independently commands both startup windows.
             * The loading window can be shown and the application window launched after loading reports ready.
             * The manager queues each command and starts the intro timer, like starting parallel items on a checklist.
             * See fray::ipc::IPCManager::scheduleLoadingIntro for the timer.
             */
            F_void loadingReadyToShow()
            {
                if (!_startupActive || _startupFailed || (_startupMilestones & loadingReady))
                    return;
                if (_application.shutdownPhase() != FrayManager::ShutdownPhase::running)
                    return;
                sendWindowCommand(COMMAND_WINDOW_SHOW, message::LOADING_WINDOW_ID);
                sendWindowCommand(COMMAND_WINDOW_LAUNCH, message::MAIN_WINDOW_ID);
                scheduleLoadingIntro();
                recordStartupMilestone(loadingReady);
                scheduleStartupWarning();
            }

            /**
             * @brief Starts the Engine-owned, nonblocking loading logo intro timer.
             * The window transition must allow the intro time to finish without blocking a process.
             * A network timer posts its result to the message thread, like setting an alarm for a checklist item.
             * See fray::ipc::IPCManager::finishStartupIfReady for the transition.
             */
            F_void scheduleLoadingIntro()
            {
                boost::asio::post(_io, [this]
                {
                    _loadingIntroTimer.expires_after(loadingIntroDuration);
                    _loadingIntroTimer.async_wait([this](const boost::system::error_code &error)
                    {
                        if (error == boost::asio::error::operation_aborted) return;
                        if (!_messages.post([this, error]
                        {
                            if (!_startupActive || _startupFailed ||
                                _application.shutdownPhase() != FrayManager::ShutdownPhase::running) return;
                            if (error)
                            {
                                startupFailed("Loading intro timer failed: " + error.message());
                                return;
                            }
                            _loadingIntroElapsed = true;
                            finishStartupIfReady();
                        }))
                            fray::log::engineError("Cannot finish loading intro: message thread is stopped.");
                    });
                });
            }

            /**
             * @brief Publishes the Engine's startup snapshot to the loading Renderer.
             * The loading window needs progress without owning startup state.
             * The manager counts milestone bits and queues a monotonic percentage, like updating a checklist display.
             * If all milestones are complete but Main or the application Renderer is not ready, the calculated value is 80%;
             * a higher value already published is preserved.
             * See fray::ipc::IPCManager::recordStartupMilestone for updates.
             * @param status Optional warning or error displayed separately from the latest log line.
             */
            F_void sendStartupProgress(
                const std::string &status = "")
            {
                unsigned completed = 0;
                for (unsigned bit = engineStarted; bit <= systemFontsReady; bit <<= 1)
                    if (_startupMilestones & bit) ++completed;
                StartupProgress progress;
                const bool ready = !_startupFailed &&
                    _outgoing.isReady({PROCESS_KIND_ELECTRON_MAIN, 0}) &&
                    _outgoing.isReady({PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID});
                // The last step is held back until both windows are ready, so a full bar means the transition is happening.
                _startupPercent = std::max(_startupPercent, completed == startupMilestoneCount && !ready ? 80u :
                    completed * 100 / startupMilestoneCount);
                progress.set_percent(_startupPercent);
                progress.set_status(status);
                message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_STARTUP_PROGRESS,
                    message::LOADING_WINDOW_ID};
                options.payload = progress.SerializeAsString();
                options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                options.messageType = MESSAGE_TYPE_STARTUP_PROGRESS;
                options.flags = message::SILENT_FLAGS;
                sendBuilt(options);
            }

            /**
             * @brief Records an independent startup event and advances the Engine-owned transition.
             * Events may arrive in different orders and must not require synchronous replies.
             * A bit set tracks observed milestones and triggers a readiness check, like ticking off a shared checklist.
             * See fray::ipc::IPCManager::finishStartupIfReady for the transition.
             * @param milestone Bit identifying the completed milestone.
             */
            F_void recordStartupMilestone(
                unsigned milestone)
            {
                if (!_startupActive || _startupFailed ||
                    _application.shutdownPhase() != FrayManager::ShutdownPhase::running)
                    return;
                const bool changed = !(_startupMilestones & milestone);
                _startupMilestones |= milestone;
                const bool complete = _startupMilestones == allStartupMilestones &&
                    _outgoing.isReady({PROCESS_KIND_ELECTRON_MAIN, 0}) &&
                    _outgoing.isReady({PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID});
                if (complete || (changed && _startupMilestones != allStartupMilestones))
                    sendStartupProgress();
                finishStartupIfReady();
            }

            /**
             * @brief Transitions only after startup milestones and the loading intro timer have both finished.
             * The application window should not replace loading until the required independent reports are ready.
             * It checks milestones, neighbor readiness and the timer before queueing window commands, like checking every item before opening.
             * See fray::ipc::IPCManager::recordStartupMilestone for event tracking.
             */
            F_void finishStartupIfReady()
            {
                if (!_startupActive || _startupFailed || !_loadingIntroElapsed ||
                    _application.shutdownPhase() != FrayManager::ShutdownPhase::running ||
                    _startupMilestones != allStartupMilestones ||
                    !_outgoing.isReady({PROCESS_KIND_ELECTRON_MAIN, 0}) ||
                    !_outgoing.isReady({PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID}))
                    return;
                _startupActive = false;
                boost::asio::post(_io, [this] { _startupTimer.cancel(); });
                _loadingWindowActive.store(false);
                sendWindowCommand(COMMAND_WINDOW_CLOSE, message::LOADING_WINDOW_ID);
                sendWindowCommand(COMMAND_WINDOW_SHOW, message::MAIN_WINDOW_ID);
            }

            /**
             * @brief Records Main's independent report that application-window startup failed.
             * A failed launch should remain visible instead of transitioning as if it succeeded.
             * The manager records failure, cancels timers and publishes an error, like marking a checklist blocked.
             * See fray::ipc::IPCManager::sendStartupProgress for the loading display.
             * @param error Human-readable failure shown on the loading window.
             */
            F_void startupFailed(
                const std::string &error)
            {
                if (!_startupActive || _startupFailed) return;
                _startupFailed = true;
                boost::asio::post(_io, [this] { _startupTimer.cancel(); _loadingIntroTimer.cancel(); });
                fray::log::engineError("Application startup failed: %s", error.c_str());
                sendStartupProgress("Startup failed: " + error);
            }

            /**
             * @brief Records Main's announcement that the application window has a first frame.
             * Startup needs a first-frame milestone before switching windows.
             * This records the reported event, like ticking off a checklist item.
             * See fray::ipc::IPCManager::recordStartupMilestone for processing.
             */
            F_void mainFrameIsReady()
            {
                recordStartupMilestone(mainFrameReady);
            }

            /**
             * @brief Warns about slow startup without completing it or blocking any process.
             * A stalled startup needs a visible warning without assuming a failure.
             * A fifteen-second timer posts a generation-checked warning, like an alarm attached to the current checklist.
             * See fray::ipc::IPCManager::sendStartupProgress for publication.
             */
            F_void scheduleStartupWarning()
            {
                const auto generation = ++_startupWarningGeneration;
                boost::asio::post(_io, [this, generation]
                {
                    _startupTimer.expires_after(std::chrono::seconds(15));
                    _startupTimer.async_wait([this, generation](const boost::system::error_code &error)
                    {
                        if (error == boost::asio::error::operation_aborted) return;
                        if (error)
                        {
                            fray::log::engineError("Startup warning timer failed: %s", error.message().c_str());
                            return;
                        }
                        if (!_messages.post([this, generation]
                        {
                            if (generation != _startupWarningGeneration || !_startupActive || _startupFailed ||
                                _application.shutdownPhase() != FrayManager::ShutdownPhase::running) return;
                            fray::log::engineWarn("Application startup is taking longer than expected.");
                            sendStartupProgress("Startup is taking longer than expected.");
                        }))
                            fray::log::engineError("Cannot report slow startup: message thread is stopped.");
                    });
                });
            }

            /**
             * @brief Whether startup logs should include the loading window.
             * Logging needs to know when to stop targeting the loading window.
             * This reads an atomic flag, like checking whether that desk is still listed as open.
             * See fray::ipc::IPCManager::finishStartupIfReady for the transition.
             * @return True until its close command is queued.
             */
            bool loadingWindowActive() const { return _loadingWindowActive.load(); }

            /**
             * @brief Marks the network thread as finished and wakes wait(). Takes _networkMutex briefly.
             * The controlling thread needs a local completion signal even if the network worker throws.
             * The worker sets a guarded flag and notifies the condition variable, like a staff member signing out.
             * See fray::ipc::IPCManager::wait for the local join.
             * Called by the network thread as its last act, including after an exception.
             */
            F_void networkFinished()
            {
                {
                    std::lock_guard<std::mutex> lock(_networkMutex);
                    _networkStopped = true;
                }
                _networkWake.notify_all();
            }

            /**
             * @brief Arms the one-second monitor timer; each firing queues a router sweep and neighbor-monitor tick on the message thread, then re-arms.
             * Queued messages and neighbor health need periodic maintenance without blocking routing.
             * A network timer posts maintenance to the owning message thread, like a recurring reminder sent to a desk.
             * See fray::ipc::IPCManager::handleReadiness for incoming health traffic.
             * Runs on the network thread (timer handler); stops re-arming if the timer is cancelled or errors.
             */
            F_void scheduleMonitor()
            {
                _monitorTimer.expires_after(std::chrono::seconds(1));
                _monitorTimer.async_wait([this](const boost::system::error_code &error)
                {
                    if (error == boost::asio::error::operation_aborted) return;
                    if (error)
                    {
                        fray::log::engineError("Monitor timer failed: %s", error.message().c_str());
                        return;
                    }
                    _messages.post([this] { _outgoing.sweep(); _monitor.tick(); advanceShutdown(); });
                    scheduleMonitor();
                });
            }

            /**
             * @brief Starts a short-interval local poll that advances shutdown until its terminal command is queued.
             * Local shutdown can progress asynchronously while project and console work winds down.
             * The manager arms one polling chain, like scheduling a recurring checklist review.
             * See fray::ipc::IPCManager::armShutdownPoll for each iteration.
             * Message thread only; repeated calls while polling do nothing.
             */
            F_void pollShutdown()
            {
                if (_shutdownPolling || _shutdownCommandSent)
                    return;
                _shutdownPolling = true;
                armShutdownPoll();
            }

            /**
             * @brief Advances shutdown now and re-arms the poll on the network thread while it is still pending.
             * Local shutdown needs timely progress without waiting for another process.
             * It checks the current state and schedules another short timer, like revisiting an unfinished checklist.
             * See fray::ipc::IPCManager::advanceShutdown for the state check.
             */
            F_void armShutdownPoll()
            {
                advanceShutdown();
                if (_shutdownCommandSent)
                {
                    _shutdownPolling = false;
                    return;
                }
                boost::asio::post(_io, [this]
                {
                    _shutdownTimer.expires_after(std::chrono::milliseconds(20));
                    _shutdownTimer.async_wait([this](const boost::system::error_code& error)
                    {
                        if (!error)
                            _messages.post([this] { armShutdownPoll(); });
                    });
                });
            }

            /**
             * @brief Advances Engine-local shutdown and sends Main an independent terminal command when ready.
             * Project and console work must finish locally before IPC closes.
             * Once ready, the manager queues a silent quit command and bounded socket drains, like mailing a final notice before closing.
             * This does not wait for Main to receive or execute it. See fray::ipc::TCPServer::drainAndStop for the local drain.
             */
            F_void advanceShutdown()
            {
                if (_shutdownCommandSent || _application.advanceShutdown() != FrayManager::ShutdownPhase::ready)
                    return;
                if (!_shutdownConsoleStarted)
                {
                    _shutdownConsoleStarted = true;
                    _application.beginConsoleShutdown();
                }
                if (!_application.consoleStopped())
                    return;
                _shutdownCommandSent = true;
                if (!_messages.post([this]
                {
                    Frame frame;
                    // Silent, because the Engine is gone by the time Main could confirm it.
                    message::FrameOptions quit{PROCESS_KIND_ELECTRON_MAIN, COMMAND_QUIT};
                    quit.flags = message::SILENT_FLAGS;
                    const F_err result = message::FrameBuilder{}.build(quit, frame);
                    if (result != errors::NONE)
                    {
                        _shutdownCommandSent = false;
                        fray::log::engineError("Cannot build Engine close command: %s", errors::description(result));
                        return;
                    }
                    message::InData parsed;
                    if (message::parseFrame(frame, parsed) != errors::NONE)
                    {
                        _shutdownCommandSent = false;
                        fray::log::engineError("Cannot parse Engine close command.");
                        return;
                    }
                    const Frame identified = identify(frame, parsed.prefix);
                    boost::asio::post(_io, [this, identified]
                    {
                        const auto servers = _servers;
                        for (const auto& server : servers)
                            if (server)
                                server->broadcast(identified);
                        for (const auto& server : servers)
                            if (server)
                                server->drainAndStop();
                    });
                }))
                {
                    _shutdownCommandSent = false;
                    fray::log::engineError("Cannot queue Engine close command: message thread is stopped.");
                }
            }

            /**
             * @brief Blocks until every server has stopped and the queued messages have been handled.
             * The controlling thread must join local workers before their resources are released.
             * A condition variable tracks network completion before local joins, like waiting for staff to leave a closed building.
             * This is a local wait, not an acknowledgment from another process. See fray::ipc::IPCManager::finish for cleanup.
             * While waiting it posts a heartbeat task to the message thread each second, then joins the network, font and message workers.
             * Subsequent calls on the controlling thread do nothing.
             * Takes _networkMutex only while checking/waiting (released during the wait). Call from the owning (main) thread, not from the managed threads.
             */
            F_void wait()
            {
                if (_waited)
                    return;
                {
                    std::unique_lock<std::mutex> lock(_networkMutex);
                    while (!_networkStopped)
                    {
                        _messages.post([this] { ++_heartbeat; });
                        _networkWake.wait_for(lock, std::chrono::seconds(1), [this] { return _networkStopped; });
                    }
                }
                _threads->join(_networkThread);
                _threads->join(_fontsThread);
                _application.stopConsoleDelivery();
                _messages.shutdown();
                _threads->join(_messageThread);
                _waited = true;
            }

            /**
             * @brief Asks every server to stop (run on the network thread). Safe from any thread; wait() returns once the last one is gone.
             * Shutdown must move socket operations onto their owning worker.
             * It posts a stop task for the servers, like sending a closure instruction to each reception desk.
             * See fray::ipc::IPCManager::wait for local completion.
             */
            F_void stop()
            {
                boost::asio::post(_io, [this]()
                                  {
                    const auto servers = _servers;
                    for (const auto &s : servers)
                        if (s)
                            s->stop(); });
            }

            /**
             * @brief Hands a message to the router and returns at once. Safe from any thread.
             * Callers need to submit work without waiting on a different process.
             * A local message-thread task routes the shared frame, like handing an envelope to a sorting desk.
             * The router dispatches it locally if its destination is ready, otherwise it waits in that destination's queue
             * for as long as the header's ttl_ms allows (0 = until the destination is ready).
             * Acceptance is not confirmation of receipt or execution. See fray::ipc::IPCManager::route for routing.
             * @param frame Complete frame to send; must not be null.
             * @return true if it was queued for the router; false (and an error is logged) if frame is null or the message thread is shutting down.
             */
            bool send(
                Frame frame)
            {
                if (!frame)
                {
                    fray::log::engineError("Cannot send an empty frame pointer.");
                    return false;
                }
                if (!_messages.post([this, frame = std::move(frame)]() { route(frame); }))
                {
                    fray::log::engineError("Cannot send message: message thread is shutting down.");
                    return false;
                }
                return true;
            }

            /**
             * @brief Builds an Engine frame from the options and sends it with send(). Safe from any thread.
             * Callers can submit typed message options without constructing frame bytes themselves.
             * The builder creates a frame and hands it to the local queue, like sealing an envelope before sorting.
             * See fray::ipc::IPCManager::send for queue semantics.
             * Failures are logged, not returned.
             * @param options Destination, command, payload and header fields for the message.
             */
            F_void sendBuilt(
                const message::FrameOptions &options)
            {
                Frame frame;
                const F_err err = message::FrameBuilder{}.build(options, frame);
                if (err != errors::NONE)
                {
                    fray::log::engineError("Cannot build message: %s", errors::description(err));
                    return;
                }
                send(std::move(frame));
            }

            /**
             * @brief Sends a readiness notification without waiting for the destination.
             * A neighbor needs an independent announcement that the Engine is ready.
             * This queues a silent control frame addressed to that instance, like sending a desk's open notice.
             * See fray::ipc::IPCManager::handleReadiness for received readiness traffic.
             * @param destination Process kind receiving the notification.
             * @param destinationId Recipient instance identifier.
             */
            F_void sendReady(
                ProcessKind destination,
                F_ulong destinationId)
            {
                message::FrameOptions options{destination, MSG_READY, destinationId};
                options.category = MESSAGE_CATEGORY_MESSAGE;
                options.flags = message::SILENT_FLAGS;
                sendBuilt(options);
            }

            /**
             * @brief Assigns a routing UID without preventing delivery if UID generation fails.
             * Tracked frames need a common identity for logging and routing.
             * The manager attempts to stamp the frame and logs allocation or generation failures, like adding a tracking label when available.
             * See fray::message::assignUid for the stamping operation.
             * @param frame Validated frame to identify.
             * @param prefix Decoded frame prefix, updated when an identity is assigned.
             * @return Identified frame, or the original frame if identity assignment fails.
             */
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
                    fray::log::engineError("Cannot assign message UID: %s", error.what());
                    return frame;
                }
                catch (const std::bad_alloc& error)
                {
                    fray::log::engineError("Cannot assign message UID: %s", error.what());
                    return frame;
                }
            }

            /**
             * @brief Records one multicast command, handles the Engine recipient, and queues one frame to Main.
             * A multicast can target both the Engine and supported remote processes without duplicating its command record.
             * The manager validates recipients, handles the local destination and routes one remote frame, like sorting a shared notice into local and outgoing copies.
             * Invalid recipients and control traffic are rejected. See fray::ipc::IPCManager::route for outgoing dispatch.
             * @param incoming Parsed, UID-stamped multicast frame.
             * @param record Whether this arrival needs its command record.
             */
            F_void routeMulticast(
                const message::InData& incoming,
                bool record)
            {
                const auto& prefix = incoming.prefix;
                if (prefix.destinationId != 0 || message::isControl(prefix) ||
                    !message::validMulticastRecipients(incoming.header))
                {
                    fray::log::engineError("Cannot route multicast: invalid recipient list or control operation.");
                    return;
                }
                bool engine = false;
                bool remote = false;
                for (const auto& recipient : incoming.header.recipients())
                {
                    if (recipient.kind() == PROCESS_KIND_ENGINE && recipient.id() == 0)
                        engine = true;
                    else if ((recipient.kind() == PROCESS_KIND_ELECTRON_MAIN && recipient.id() == 0) ||
                             recipient.kind() == PROCESS_KIND_ELECTRON_RENDERER)
                        remote = true;
                    else
                    {
                        fray::log::engineError("Cannot route multicast: unsupported recipient %d:%u.",
                            static_cast<int>(recipient.kind()), recipient.id());
                        return;
                    }
                }
                ++_processedCount;
                _lastProgress = std::chrono::steady_clock::now();
                const bool tracked = message::isTracked(prefix, incoming.header.flags());
                if (record && tracked)
                    _application.recordCommand(incoming, *this, false);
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
                        Frame frame;
                        message::InData confirmation;
                        if (message::FrameBuilder{}.build(options, frame) != errors::NONE ||
                            message::parseFrame(frame, confirmation) != errors::NONE)
                            fray::log::engineError("Cannot build Engine multicast receipt.");
                        else
                        {
                            confirmation.frame = identify(frame, confirmation.prefix);
                            _application.handleReceipt(confirmation, *this);
                        }
                    }
                    auto local = incoming;
                    local.prefix.destinationKind = PROCESS_KIND_ENGINE;
                    local.prefix.destinationId = 0;
                    if (prefix.category == MESSAGE_CATEGORY_COMMAND)
                        _application.handleApplicationMessage(local, *this);
                    else if (message::isNotice(prefix, MSG_RECEIPT))
                        _application.handleReceipt(local, *this);
                    else
                        fray::log::engineWarn("Cannot handle multicast protocol message: unknown id=%u.", prefix.operationId);
                }
                if (remote && !_outgoing.send({PROCESS_KIND_ELECTRON_MAIN, 0}, incoming.frame, incoming.header.ttl_ms()) &&
                    !message::isCommand(prefix, COMMAND_LOG_ENTRY))
                {
                    fray::log::ConsoleSuppression suppressConsole;
                    fray::log::engineInfo("Electron Main is not ready; the multicast message is waiting.");
                }
            }

            /**
             * @brief Router thread only. Dispatches an outgoing frame locally, or queues it if its destination is not ready.
             * Frames need identity and readiness handling before reaching network queues.
             * The router stamps and classifies each frame, like sorting addressed envelopes into outgoing or holding trays.
             * Dispatch does not confirm receipt or execution. See fray::ipc::IPCManager::transmit for network submission.
             * Readiness messages and broadcasts always go out at once, because they are how
             * readiness is learned and who is reachable is not known yet. Everything else goes through the outgoing queue.
             * Non-readiness messages also count toward the health progress counters.
             * Assigns a UID when needed before handing the frame to its destination.
             * @param frame Frame to route; an unparsable frame is logged and dropped.
             */
            F_void route(
                const Frame &frame)
            {
                message::InData outgoing;
                const F_err err = message::parseFrame(frame, outgoing);
                if (err != fray::errors::NONE)
                {
                    fray::log::engineError("Cannot send message: %s", fray::errors::description(err));
                    return;
                }
                const Frame identified = identify(frame, outgoing.prefix);
                outgoing.frame = identified;
                const auto &prefix = outgoing.prefix;
                if (prefix.destinationKind == PROCESS_KIND_MULTICAST)
                {
                    routeMulticast(outgoing, prefix.senderKind == PROCESS_KIND_ENGINE);
                    return;
                }
                // The Engine's own commands for Main or the Renderer get the same log record and Console entry as anyone's.
                // Relayed frames were recorded when they arrived, so only the Engine's own are recorded here.
                if (prefix.senderKind == PROCESS_KIND_ENGINE &&
                    (prefix.destinationKind == PROCESS_KIND_ELECTRON_MAIN || prefix.destinationKind == PROCESS_KIND_ELECTRON_RENDERER) &&
                    message::isTracked(prefix, outgoing.header.flags()))
                    _application.recordCommand(outgoing, *this, false);
                if (!message::isControl(prefix))
                {
                    ++_processedCount;
                    _lastProgress = std::chrono::steady_clock::now();
                }
                if (prefix.destinationKind == PROCESS_KIND_BROADCAST || message::isControl(prefix))
                    transmit(identified);
                else if (!_outgoing.send({prefix.destinationKind, prefix.destinationId}, identified, outgoing.header.ttl_ms()) &&
                         !message::isCommand(prefix, COMMAND_LOG_ENTRY)) // a log line about a log line would never end
                {
                    fray::log::ConsoleSuppression suppressConsole;
                    fray::log::engineInfo("%s is not ready; the message is waiting.",
                        message::processInstanceName(prefix.destinationKind, prefix.destinationId).c_str());
                }
            }

            /**
             * @brief Posts a frame for broadcast to connected clients. Safe from any thread (posts to the network thread).
             * Only the network worker may operate the socket sessions.
             * A posted task asks each server to broadcast, like forwarding a sorted envelope to the mailroom.
             * Posting does not confirm delivery. See fray::ipc::TCPServer::broadcast for session queueing.
             * @param frame Frame to broadcast.
             */
            F_void transmit(
                Frame frame)
            {
                boost::asio::post(_io, [this, frame = std::move(frame)]()
                                  {
                    for (const auto &s : _servers)
                        if (s)
                            s->broadcast(frame); });
            }

            /**
             * @brief Message thread only. Handles readiness and health traffic from a neighbor.
             * Routing and monitoring need to react to independently arriving control messages.
             * The manager updates local neighbor state and queues replies, like updating a desk directory from notices.
             * See fray::ipc::IPCManager::scheduleMonitor for periodic checks.
             * A READY marks the sender ready and locally dispatches whatever was waiting for it. A REQUEST_READY is answered with
             * a READY sent back to the sender only, so no peer ever has to announce to everyone because someone else asked.
             * A PING is answered with a PONG carrying a health report; a PONG's report is passed to the neighbor monitor.
             * Any message except READY also counts as the sender being heard. Messages from the Engine or broadcast senders are ignored.
             * @param incoming Parsed incoming message.
             */
            F_void handleReadiness(
                const message::InData &incoming)
            {
                const auto &prefix = incoming.prefix;
                if (prefix.senderKind == PROCESS_KIND_ENGINE || prefix.senderKind == PROCESS_KIND_BROADCAST)
                    return;
                const Neighbor sender{prefix.senderKind, prefix.senderId};
                if (message::isNotice(prefix, MSG_READY))
                {
                    const bool wasReady = _outgoing.isReady(sender);
                    _monitor.observe(sender, true);
                    // Answer a newly ready neighbor with our own READY so it need not ask. Only a change triggers it, so
                    // the exchange ends after one reply each way.
                    if (_outgoing.state(sender) != routing::NeighborState::degraded)
                        _outgoing.markReady(sender);
                    if (sender.first == PROCESS_KIND_ELECTRON_MAIN && sender.second == 0 && _outgoing.isReady(sender))
                    {
                        _startupMainPending.store(false);
                        recordStartupMilestone(mainConnected);
                    }
                    if (sender.first == PROCESS_KIND_ELECTRON_RENDERER &&
                        sender.second == message::MAIN_WINDOW_ID && _outgoing.isReady(sender))
                        recordStartupMilestone(rendererConnected);
                    if (!wasReady && _outgoing.isReady(sender) && _systemFontsLoaded &&
                        sender.first == PROCESS_KIND_ELECTRON_RENDERER && sender.second == message::MAIN_WINDOW_ID)
                        sendSystemFonts();
                    if (!wasReady && _outgoing.isReady(sender))
                    {
                        fray::log::engineInfo("%s is connected to the Engine.",
                            message::processInstanceName(prefix.senderKind, prefix.senderId).c_str());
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
                    report.set_progress_age_ms(std::chrono::duration_cast<std::chrono::milliseconds>(
                        std::chrono::steady_clock::now() - _lastProgress).count());
                    for (const auto &queue : _outgoing.queueHealth())
                    {
                        auto *item = report.add_queues();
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
                    sendBuilt(options);
                }
                else if (message::isCommand(prefix, COMMAND_PONG))
                {
                    HealthReport report;
                    if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
                        incoming.header.message_type() != MESSAGE_TYPE_HEALTH_REPORT ||
                        !report.ParseFromArray(incoming.payload(), static_cast<int>(incoming.payloadSize())))
                    {
                        fray::log::engineError("Invalid health report from %s.", message::processName(prefix.senderKind));
                    }
                    else
                    {
                        routing::NeighborMonitor<Neighbor>::HealthReport health{
                            report.processed_count(), report.progress_age_ms(), report.heartbeat(), {}};
                        for (const auto &queue : report.queues())
                            health.queues.push_back({{queue.destination(), queue.destination_id()}, queue.depth(), queue.oldest_age_ms()});
                        _monitor.report(sender, std::move(health));
                    }
                }
                if (!message::isNotice(prefix, MSG_READY))
                    _monitor.observe(sender, false);
            }

            /**
             * @brief Called by the network thread: queues a received message for the engine message thread.
             * Socket callbacks should not perform application work or mutate router state.
             * The manager posts the frame for validation and dispatch on the message thread, like handing incoming mail to a sorting desk.
             * See fray::ipc::IPCManager::handleReadiness for control traffic.
             * On the message thread the frame is validated and routed. Messages for the Engine are logged, readiness is handled,
             * commands go to FrayManager::handleApplicationMessage and receipts to FrayManager::handleReceipt. Messages for Electron Main
             * or Renderer are recorded (disk log and Console) unless their flags opt out, then relayed with their UID.
             * Assigns a UID when needed. Errors are logged.
             * @param frame Complete received frame.
             */
            F_void queueMessage(
                Frame frame)
            {
                if (!_messages.post([this, frame = std::move(frame)]()
                               {
                    message::Prefix prefix;
                    F_err err = message::decodePrefix(frame->data(), frame->size(), prefix);
                    if (err != fray::errors::NONE)
                    {
                        fray::log::engineError("Message processing failed: %s", fray::errors::description(err));
                        return;
                    }
                    const bool multicast = prefix.destinationKind == PROCESS_KIND_MULTICAST;
                    const routing::Destination destination = multicast ? routing::Destination::relay : routing::routeMessage(prefix);
                    if (!multicast && (destination == routing::Destination::unsupported ||
                        (destination == routing::Destination::relay && message::isControl(prefix)))
                    )
                        return;
                    message::InData incoming;
                    err = message::parseFrame(frame, incoming);
                    if (err != fray::errors::NONE)
                        fray::log::engineError("Message processing failed: %s", fray::errors::description(err));
                    else
                    {
                        incoming.frame = identify(incoming.frame, incoming.prefix);
                        if (multicast)
                        {
                            routeMulticast(incoming, true);
                            return;
                        }
                        if (!message::isControl(prefix))
                        {
                            ++_processedCount;
                            _lastProgress = std::chrono::steady_clock::now();
                        }
                        const bool tracked = message::isTracked(incoming.prefix, incoming.header.flags());
                        if (destination == routing::Destination::relay)
                        {
                            // The router only splits the stream: log it, tell the Console, then pass the stamped original on.
                            if (tracked)
                                _application.recordCommand(incoming, *this, false);
                            send(incoming.frame);
                            return;
                        }
                        handleReadiness(incoming);
                        // The Engine is the destination, so nothing else can confirm it; its entry is added as already received.
                        if (tracked)
                            _application.recordCommand(incoming, *this, true);
                        if (prefix.category == MESSAGE_CATEGORY_COMMAND && !message::isControl(prefix))
                            _application.handleApplicationMessage(incoming, *this);
                        else if (message::isNotice(prefix, MSG_RECEIPT))
                            _application.handleReceipt(incoming, *this);
                        else if (prefix.category == MESSAGE_CATEGORY_MESSAGE && !message::isNotice(prefix, MSG_READY))
                            fray::log::engineWarn("Cannot handle protocol message: unknown id=%u.", prefix.operationId);
                    } }))
                    fray::log::engineError("Cannot queue message: message thread is shutting down.");
            }
        };

        /* ---- TCPServer method definitions ---- */

        inline F_void TCPServer::accept()
        {
            if (!_accepting || _stopped)
                return;
            auto self = shared_from_this();

            _acceptor.async_accept(
                [this, self](
                    boost::system::error_code ec,
                    boost::asio::ip::tcp::socket sock)
                {
        if (_stopped || !_accepting) return;
        if (!ec)
        {
            fray::log::engineInfo("Client connected.");
            auto session = std::make_shared<boost::asio::ip::tcp::socket>(std::move(sock));
            _sessions.insert(session);
            if (_connectionHandler)
                _connectionHandler(session);
            startRead(session);
        }
        if (_accepting && !_stopped)
            accept(); });
        }

        inline F_void TCPServer::startRead(
            std::shared_ptr<boost::asio::ip::tcp::socket> session)
        {
            auto self = shared_from_this();
            auto prefixBytes = std::make_shared<std::array<F_uchar, message::PREFIX_SIZE>>();
            boost::asio::async_read(
                *session,
                boost::asio::buffer(*prefixBytes),
                [this, self, session, prefixBytes](
                    boost::system::error_code ec,
                    std::size_t bytesRead)
                {
                    if (ec)
                    {
                        if ((ec != boost::asio::error::eof || bytesRead != 0) && ec != boost::asio::error::operation_aborted)
                            fray::log::engineError("Failed to read message prefix: %s", ec.message().c_str());
                        closeSession(session);
                        return;
                    }

                    message::Prefix prefix;
                    const F_err err = message::decodePrefix(prefixBytes->data(), prefixBytes->size(), prefix);
                    if (err != errors::NONE)
                    {
                        fray::log::engineError("Invalid message prefix: %s", errors::description(err));
                        closeSession(session);
                        return;
                    }
                    if (prefix.headerLength > static_cast<F_ulong>(std::numeric_limits<int>::max()))
                    {
                        fray::log::engineError("Message header exceeds the protobuf size limit.");
                        closeSession(session);
                        return;
                    }
                    auto frame = std::make_shared<std::vector<F_uchar>>(message::PREFIX_SIZE + static_cast<size_t>(prefix.length));
                    std::copy(prefixBytes->begin(), prefixBytes->end(), frame->begin());

                    boost::asio::async_read(
                        *session, boost::asio::buffer(frame->data() + message::PREFIX_SIZE, prefix.length),
                        [this, self, session, frame](
                            boost::system::error_code ec2,
                            std::size_t)
                        {
                            if (ec2)
                            {
                                if (ec2 != boost::asio::error::operation_aborted)
                                    fray::log::engineError("Failed to read message body: %s", ec2.message().c_str());
                                closeSession(session);
                                return;
                            }

                            if (_manager)
                                _manager->queueMessage(std::move(frame));
                            if (!_stopped)
                                startRead(session);
                        });
                });
        }

        inline F_void TCPServer::broadcast(
            Frame frame)
        {
            if (_stopped || _draining)
                return;
            const auto sessions = _sessions;
            for (const auto &session : sessions)
                write(session, frame);
        }

        inline F_void TCPServer::write(
            std::shared_ptr<boost::asio::ip::tcp::socket> session,
            Frame frame)
        {
            auto &queue = _outgoing[session];
            queue.push_back(std::move(frame));
            // Only one write may be in flight per socket.
            if (queue.size() == 1)
                writeNext(session);
        }

        inline F_void TCPServer::writeNext(
            std::shared_ptr<boost::asio::ip::tcp::socket> session)
        {
            const auto found = _outgoing.find(session);
            if (found == _outgoing.end() || found->second.empty())
                return;
            auto frame = found->second.front();
            auto self = shared_from_this();
            boost::asio::async_write(
                *session,
                boost::asio::buffer(*frame),
                [this, self, session, frame](boost::system::error_code ec, std::size_t)
                {
                    if (ec)
                    {
                        if (ec != boost::asio::error::operation_aborted)
                            fray::log::engineError("Failed to write message: %s", ec.message().c_str());
                        closeSession(session);
                        return;
                    }
                    const auto pending = _outgoing.find(session);
                    if (pending == _outgoing.end())
                        return;
                    pending->second.pop_front();
                    if (!_stopped)
                        writeNext(session);
                    stopIfDrained();
                });
        }

        inline F_void TCPServer::closeSession(
            Socket session)
        {
            boost::system::error_code ec;
            session->close(ec);
            _sessions.erase(session);
            _outgoing.erase(session);
            stopIfDrained();
        }

        inline F_void TCPServer::stopIfDrained()
        {
            if (!_draining || _stopped)
                return;
            for (const auto& queue : _outgoing)
                if (!queue.second.empty())
                    return;
            stop();
        }

        inline F_void TCPServer::drainAndStop()
        {
            if (_stopped || _draining)
                return;
            _draining = true;
            if (_sessions.empty())
                fray::log::engineWarn("No clients are connected to receive the Engine close command on port %d.", _port);
            _accepting = false;
            boost::system::error_code ec;
            _acceptor.cancel(ec);
            _acceptor.close(ec);
            _drainTimer.expires_after(std::chrono::seconds(1));
            auto self = shared_from_this();
            _drainTimer.async_wait([this, self](const boost::system::error_code& error)
            {
                if (error == boost::asio::error::operation_aborted)
                    return;
                if (error)
                    fray::log::engineError("Cannot monitor socket drain: %s", error.message().c_str());
                else
                    fray::log::engineWarn("Socket writes did not drain before the shutdown deadline.");
                stop();
            });
            stopIfDrained();
        }

        inline F_void TCPServer::stop()
        {
            if (_stopped)
                return;
            _stopped = true;
            _accepting = false;

            boost::system::error_code ec;
            _drainTimer.cancel();
            _acceptor.cancel(ec);
            if (_acceptor.is_open())
                _acceptor.close(ec);

            for (auto &s : _sessions)
            {
                if (!s)
                    continue;
                boost::system::error_code sec;
                s->shutdown(boost::asio::ip::tcp::socket::shutdown_both, sec);
                s->close(sec);
            }
            _sessions.clear();
            _outgoing.clear();

            fray::log::engineInfo("Stopped TCPServer on port %d.", _port);

            if (_manager)
                _manager->removeTCPServer(_port);
        }

    } // namespace ipc
} // namespace fray

// The handler needs the complete IPCManager type to send its response.
#include "fray_message_handler.hpp"

#endif