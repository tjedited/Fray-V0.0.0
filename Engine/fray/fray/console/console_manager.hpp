#ifndef FRAY_CONSOLE_MANAGER_HPP
#define FRAY_CONSOLE_MANAGER_HPP

#include "console_list.hpp"
#include "../projects/project_registry.hpp"
#include "../startup/startup_manager.hpp"

#include <atomic>
#include <cstdio>

namespace fray
{
    namespace ipc
    {
        class IPCManager;
    }

    class ConsoleManager
    {
        private:
            const F_bool& _initialized;
            const std::optional<StartupManager>& _startup;
            projects::ProjectRegistry& _registry;
            logs::LogFunctions* const& _logFunctions;
            threads::Id _consoleThread = 0;
            std::shared_ptr<threads::TaskQueue> _consoleQueue = std::make_shared<threads::TaskQueue>();
            console::EntryList _consoleEntries;
            std::atomic<F_bool> _consoleStopping{false};
            std::mutex _consoleLogMutex;
            std::atomic<F_bool> _engineLogForwarding{true};

            static logs::LogSource fromProtoSource(
                const LogSourceIdentity& source)
            {
                return {static_cast<logs::LogSourceKind>(source.type()), source.id()};
            }

            static F_void toProtoSource(
                const logs::LogSource& source,
                LogSourceIdentity& out)
            {
                out.set_type(static_cast<LogSourceType>(source.kind));
                out.set_id(source.id);
            }

            static F_void toProto(
                const logs::Entry& entry,
                LogEntry& out)
            {
                out.set_arrived_us(entry.arrivedUs);
                out.set_uid(entry.uid);
                out.set_process(static_cast<ProcessKind>(entry.process));
                out.set_level(entry.level);
                out.set_thread(entry.thread);
                toProtoSource(entry.source, *out.mutable_source());
                out.set_text(entry.text);
                out.set_kind(static_cast<LogEntryKind>(entry.kind));
                out.set_destination(static_cast<ProcessKind>(entry.destination));
                out.set_operation(entry.operation);
                out.set_ref_uid(entry.refUid);
            }

        public:
            ConsoleManager(
                const F_bool& initialized,
                const std::optional<StartupManager>& startup,
                projects::ProjectRegistry& registry,
                logs::LogFunctions* const& logFunctions)
                : _initialized(initialized), _startup(startup), _registry(registry),
                  _logFunctions(logFunctions)
            {
            }

            F_void start()
            {
                _consoleThread = threads::spawn(
                    "console", [queue = _consoleQueue](threads::StopToken) { queue->run(); });
            }

            F_void abortStartup()
            {
                _consoleQueue->shutdown();
                threads::join(_consoleThread);
            }

            F_bool forwarding() const
            {
                return _engineLogForwarding.load();
            }

            F_bool post(
                std::function<F_void()> task)
            {
                return _consoleQueue->post(std::move(task));
            }

            F_void forwardLogEntry(
                const logs::Entry& entry,
                ipc::IPCManager& ipc,
                F_bool includeLoading);

            F_void queueConsoleEntry(
                const logs::Entry& entry,
                ipc::IPCManager* ipc,
                F_bool includeLoading = true)
            {
                if (!ipc)
                {
                    std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_IPC_MISSING));
                    return;
                }
                std::lock_guard<std::mutex> lock(_consoleLogMutex);
                if (_consoleStopping.load())
                    return;
                if (!_consoleQueue->post([this, entry, ipc, includeLoading]
                                         { forwardLogEntry(entry, *ipc, includeLoading); }))
                    std::fprintf(stderr, "%s\n",
                        errors::description(errors::CONSOLE_QUEUE_STOPPING));
            }

            F_void recordCommand(
                const message::InData& incoming,
                ipc::IPCManager& ipc,
                F_bool received);

            F_void handleReceipt(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            F_void handleNotification(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            F_void addNotification(
                ProcessKind sender,
                NotificationSeverity severity,
                const std::string& title,
                const std::string& description,
                const std::string& project,
                F_ulong flags,
                ipc::IPCManager& ipc,
                const std::string& uid = "",
                ProcessKind destination = PROCESS_KIND_ENGINE);

            ConsoleEntry describeCommand(
                const message::InData& incoming);

            static F_void sendConsoleEntry(
                Command operation,
                const ConsoleEntry& entry,
                ipc::IPCManager& ipc);

            F_void stopConsoleDelivery()
            {
                if (!_initialized)
                {
                    std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_NOT_STARTED));
                    return;
                }
                beginConsoleShutdown();
                threads::join(_consoleThread);
            }

            F_void beginConsoleShutdown()
            {
                if (!_initialized)
                {
                    std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_NOT_STARTED));
                    return;
                }
                std::lock_guard<std::mutex> lock(_consoleLogMutex);
                _consoleStopping = true;
                stopEngineLogForwarding();
                _consoleQueue->shutdown();
            }

            F_bool consoleStopped() const
            {
                return !threads::running(_consoleThread);
            }

            F_void recordLogEntry(
                logs::Entry entry,
                ipc::IPCManager* ipc,
                F_bool includeLoading = true)
            {
                if (!_initialized)
                {
                    std::fprintf(stderr, "%s\n", errors::description(errors::LOG_BEFORE_START));
                    return;
                }
                const auto prepared = _logFunctions->prepare(std::move(entry));
                if (!prepared)
                    return;
                if (prepared->source.kind == logs::LogSourceKind::application)
                    _logFunctions->persist(*prepared);
                if (prepared->consoleVisible && ipc && !_consoleStopping.load())
                    queueConsoleEntry(*prepared, ipc, includeLoading);
                if (prepared->source.kind != logs::LogSourceKind::application)
                    _logFunctions->persist(*prepared);
            }

            F_void stopEngineLogForwarding()
            {
                _engineLogForwarding.store(false);
            }

            F_void handleLogMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

    };
}

#endif
