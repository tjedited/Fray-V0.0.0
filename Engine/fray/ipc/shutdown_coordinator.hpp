#ifndef _FRAY_SHUTDOWN_COORDINATOR_HPP_
#define _FRAY_SHUTDOWN_COORDINATOR_HPP_

#include <boost/asio.hpp>
#include "../fray/fray_manager.hpp"
#include "../threads/thread.hpp"

namespace fray
{
    namespace ipc
    {
        class ShutdownCoordinator
        {
            FrayManager* const& _application;
            boost::asio::io_context& _io;
            threads::TaskQueue& _messages;
            std::function<F_err()> _close;
            F_bool _shutdownCommandSent = false;
            boost::asio::steady_timer _shutdownTimer{_io};
            F_bool _shutdownPolling = false;
            F_bool _shutdownConsoleStarted = false;

            public:
            ShutdownCoordinator(
                FrayManager* const& application,
                boost::asio::io_context& io,
                threads::TaskQueue& messages,
                std::function<F_err()> close)
                : _application(application),
                  _io(io),
                  _messages(messages),
                  _close(std::move(close))
            {
            }

            F_void cancel()
            {
                _shutdownTimer.cancel();
            }

            F_void pollShutdown()
            {
                if (_shutdownPolling || _shutdownCommandSent)
                    return;
                _shutdownPolling = true;
                armShutdownPoll();
            }

            F_void armShutdownPoll()
            {
                advanceShutdown();
                if (_shutdownCommandSent)
                {
                    _shutdownPolling = false;
                    return;
                }
                boost::asio::post(_io,
                    [this]
                    {
                        _shutdownTimer.expires_after(std::chrono::milliseconds(20));
                        _shutdownTimer.async_wait(
                            [this](const boost::system::error_code& error)
                            {
                                if (error == boost::asio::error::operation_aborted)
                                    return;
                                if (error)
                                    logs::engineError("%s: %s",
                                        errors::description(errors::IPC_POLL),
                                        error.message().c_str());
                                if (!_messages.post([this] { armShutdownPoll(); }))
                                    logs::engineError(
                                        "%s", errors::description(errors::IPC_QUEUE_STOPPED));
                            });
                    });
            }

            F_void advanceShutdown()
            {
                if (_shutdownCommandSent ||
                    _application->advanceShutdown() != FrayManager::ShutdownPhase::ready)
                    return;
                if (!_shutdownConsoleStarted)
                {
                    _shutdownConsoleStarted = true;
                    _application->beginConsoleShutdown();
                }
                if (!_application->consoleStopped())
                    return;
                _shutdownCommandSent = true;
                if (!_messages.post(
                        [this] { WRN(_close(), [this](F_err) { _shutdownCommandSent = false; }); }))
                {
                    _shutdownCommandSent = false;
                    fray::logs::engineError("%s", errors::description(errors::IPC_CLOSE_QUEUE));
                }
            }
        };
    } // namespace ipc
} // namespace fray

#endif
