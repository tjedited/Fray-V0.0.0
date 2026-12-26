#ifndef _FRAY_TCP_SERVER_HPP_
#define _FRAY_TCP_SERVER_HPP_

#include <boost/asio.hpp>
#include <array>
#include <deque>
#include <functional>
#include <map>
#include <set>
#include "message.hpp"

namespace fray
{
    namespace ipc
    {
        inline constexpr F_ushort OS_SELECTED_PORT = 0;

        using Socket = std::shared_ptr<boost::asio::ip::tcp::socket>;

        using ConnectionHandler = std::function<F_void(Socket)>;

        class TCPServer : public std::enable_shared_from_this<TCPServer>
        {
            private:
            boost::asio::ip::tcp::acceptor _acceptor;
            F_bool _accepting = true;
            F_bool _stopped = false;
            F_bool _draining = false;
            boost::asio::steady_timer _drainTimer;
            F_ushort _port = 0;
            std::set<Socket> _sessions;

            std::function<F_void(Frame)> _receive;
            std::function<F_void(F_ushort)> _remove;
            ConnectionHandler _connectionHandler = nullptr;

            std::map<Socket, std::deque<Frame>> _outgoing;

            F_void accept();

            F_void startRead(
                Socket session);

            F_err readBody(
                Socket session,
                const std::array<F_uchar,
                    message::PREFIX_SIZE>& bytes);

            F_void write(
                Socket session,
                Frame frame);

            F_void writeNext(
                Socket session);

            F_void closeSession(
                Socket session);

            F_void stopIfDrained();

            public:
            TCPServer(
                boost::asio::io_context& ctx,
                F_ushort port,
                std::function<F_void(Frame)> receive,
                std::function<F_void(F_ushort)> remove)
                : _acceptor(ctx,
                      {boost::asio::ip::tcp::v4(),
                          port}),
                  _drainTimer(ctx),
                  _port(port),
                  _receive(std::move(receive)),
                  _remove(std::move(remove))
            {
                // Port 0 asks the OS for a free port; read back the one it chose.
                _port = _acceptor.local_endpoint().port();
                fray::logs::engineInfo("Constructed server on port %d.", _port);
            }

            ~TCPServer()
            {
                fray::logs::engineInfo("Destroyed TCPServer on port %d.", _port);
            }

            F_void setConnectionHandler(
                ConnectionHandler handler)
            {
                _connectionHandler = std::move(handler);
            }

            F_void start()
            {
                accept();
            }

            F_void stop();

            F_void drainAndStop();

            F_void broadcast(
                Frame frame);

            F_void sendTo(
                Socket session,
                Frame frame)
            {
                if (!session || !frame)
                {
                    fray::logs::engineError("%s", errors::description(errors::IPC_SESSION));
                    return;
                }
                write(std::move(session), std::move(frame));
            }

            F_ushort port() const
            {
                return _port;
            }
        };

        using TCPServerSP = std::shared_ptr<TCPServer>;
        inline F_void TCPServer::accept()
        {
            if (!_accepting || _stopped)
                return;
            auto self = shared_from_this();

            _acceptor.async_accept(
                [this, self](boost::system::error_code ec, boost::asio::ip::tcp::socket sock)
                {
                    if (_stopped || !_accepting)
                        return;
                    if (ec)
                        logs::engineError("%s: %s",
                            errors::description(errors::IPC_ACCEPT),
                            ec.message().c_str());
                    else
                    {
                        fray::logs::engineInfo("Client connected.");
                        auto session =
                            std::make_shared<boost::asio::ip::tcp::socket>(std::move(sock));
                        _sessions.insert(session);
                        if (_connectionHandler)
                            _connectionHandler(session);
                        startRead(session);
                    }
                    if (_accepting && !_stopped)
                        accept();
                });
        }

        inline F_void TCPServer::startRead(
            Socket session)
        {
            auto self = shared_from_this();
            auto prefixBytes = std::make_shared<std::array<F_uchar, message::PREFIX_SIZE>>();
            boost::asio::async_read(*session,
                boost::asio::buffer(*prefixBytes),
                [this, self, session, prefixBytes](boost::system::error_code ec, F_size bytesRead)
                {
                    if (ec)
                    {
                        if ((ec != boost::asio::error::eof || bytesRead != 0) &&
                            ec != boost::asio::error::operation_aborted)
                            fray::logs::engineError("%s: %s",
                                errors::description(errors::IPC_READ_PREFIX),
                                ec.message().c_str());
                        closeSession(session);
                        return;
                    }

                    const auto close = [this, session](F_err)
                    {
                        closeSession(session);
                    };
                    WRN(readBody(session, *prefixBytes), close);
                });
        }

        inline F_err TCPServer::readBody(
            Socket session,
            const std::array<F_uchar,
                message::PREFIX_SIZE>& bytes)
        {
            message::Prefix prefix;
            ERR(message::decodePrefix(bytes.data(), bytes.size(), prefix), errors::IPC_PREFIX);
            if (prefix.headerLength > static_cast<F_ulong>(std::numeric_limits<F_long>::max()))
                ERR(errors::IPC_HEADER_SIZE);
            auto self = shared_from_this();
            auto frame = std::make_shared<std::vector<F_uchar>>(
                message::PREFIX_SIZE + static_cast<F_size>(prefix.length));
            std::copy(bytes.begin(), bytes.end(), frame->begin());

            boost::asio::async_read(*session,
                boost::asio::buffer(frame->data() + message::PREFIX_SIZE, prefix.length),
                [this, self, session, frame](boost::system::error_code ec2, F_size)
                {
                    if (ec2)
                    {
                        if (ec2 != boost::asio::error::operation_aborted)
                            fray::logs::engineError("%s: %s",
                                errors::description(errors::IPC_READ_BODY),
                                ec2.message().c_str());
                        closeSession(session);
                        return;
                    }

                    _receive(std::move(frame));
                    if (!_stopped)
                        startRead(session);
                });
            return errors::NONE;
        }

        inline F_void TCPServer::broadcast(
            Frame frame)
        {
            if (_stopped || _draining)
                return;
            const auto sessions = _sessions;
            for (const auto& session : sessions)
                write(session, frame);
        }

        inline F_void TCPServer::write(
            Socket session,
            Frame frame)
        {
            auto& queue = _outgoing[session];
            queue.push_back(std::move(frame));
            // Only one write may be in flight per socket.
            if (queue.size() == 1)
                writeNext(session);
        }

        inline F_void TCPServer::writeNext(
            Socket session)
        {
            const auto found = _outgoing.find(session);
            if (found == _outgoing.end() || found->second.empty())
                return;
            auto frame = found->second.front();
            auto self = shared_from_this();
            boost::asio::async_write(*session,
                boost::asio::buffer(*frame),
                [this, self, session, frame](boost::system::error_code ec, F_size)
                {
                    if (ec)
                    {
                        if (ec != boost::asio::error::operation_aborted)
                            fray::logs::engineError("%s: %s",
                                errors::description(errors::IPC_WRITE),
                                ec.message().c_str());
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
                fray::logs::engineWarn(
                    "%s %d.", errors::description(errors::IPC_NO_CLIENTS), _port);
            _accepting = false;
            boost::system::error_code ec;
            _acceptor.cancel(ec);
            _acceptor.close(ec);
            _drainTimer.expires_after(std::chrono::seconds(1));
            auto self = shared_from_this();
            _drainTimer.async_wait(
                [this, self](const boost::system::error_code& error)
                {
                    if (error == boost::asio::error::operation_aborted)
                        return;
                    if (error)
                        fray::logs::engineError("%s: %s",
                            errors::description(errors::IPC_DRAIN),
                            error.message().c_str());
                    else
                        fray::logs::engineWarn(
                            "%s", errors::description(errors::IPC_DRAIN_TIMEOUT));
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

            for (auto& s : _sessions)
            {
                if (!s)
                    continue;
                boost::system::error_code sec;
                s->shutdown(boost::asio::ip::tcp::socket::shutdown_both, sec);
                s->close(sec);
            }
            _sessions.clear();
            _outgoing.clear();

            fray::logs::engineInfo("Stopped TCPServer on port %d.", _port);

            _remove(_port);
        }

    } // namespace ipc
} // namespace fray

#endif
