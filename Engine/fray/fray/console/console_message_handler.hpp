#ifndef FRAY_CONSOLE_MESSAGE_HANDLER_HPP
#define FRAY_CONSOLE_MESSAGE_HANDLER_HPP

#include "console_manager.hpp"
#include "../../ipc/ipc_manager.hpp"
#include <chrono>

namespace fray
{
    inline ConsoleEntry ConsoleManager::describeCommand(
        const message::InData& incoming)
    {
        const auto& prefix = incoming.prefix;
        ConsoleEntry entry;
        entry.set_uid(identity::hex(prefix.uid));
        entry.set_timestamp_us(static_cast<F_ulonglong>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        entry.set_kind(CONSOLE_ENTRY_KIND_COMMAND);
        entry.set_sender(prefix.senderKind);
        entry.set_destination(prefix.destinationKind);
        if (prefix.destinationKind == PROCESS_KIND_MULTICAST)
            *entry.mutable_recipients() = incoming.header.recipients();
        if (incoming.header.has_target_project())
            toProtoSource(
                projects::ProjectRegistry::projectLogSource(_registry.logProjectIdentity(incoming.header.target_project())),
                *entry.mutable_source());
        const std::string& name = Command_Name(static_cast<F_long>(prefix.operationId));
        entry.set_title(name.empty() ? "COMMAND_" + std::to_string(prefix.operationId) : name);
        entry.set_detail(std::string("From ") + message::processName(prefix.senderKind) + " to " +
                         message::processName(prefix.destinationKind) + ".");
        entry.set_status(CONSOLE_COMMAND_STATUS_PENDING);
        return entry;
    }

    inline F_void ConsoleManager::sendConsoleEntry(
        Command operation,
        const ConsoleEntry& entry,
        ipc::IPCManager& ipc)
    {
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, static_cast<F_ulong>(operation), message::MAIN_WINDOW_ID};
        options.payload = entry.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_CONSOLE_ENTRY;
        options.ttlMs = 5000;
        WRN(ipc.sendBuilt(options));
    }

    inline F_void ConsoleManager::recordCommand(
        const message::InData& incoming,
        ipc::IPCManager& ipc,
        F_bool received)
    {
        ConsoleEntry entry = describeCommand(incoming);
        if (entry.uid().empty())
            return;
        const F_ulong flags = incoming.header.flags();
        if (message::wantsLog(flags))
        {
            logs::Entry stored;
            stored.uid = entry.uid();
            stored.process = static_cast<F_long>(incoming.prefix.senderKind);
            stored.level = "INF";
            stored.source = fromProtoSource(entry.source());
            stored.kind = LOG_ENTRY_KIND_COMMAND;
            stored.consoleVisible = message::wantsConsole(flags);
            stored.destination = static_cast<F_long>(incoming.prefix.destinationKind);
            stored.operation = incoming.prefix.operationId;
            stored.text = "Command " + entry.title() + " from " + message::processName(incoming.prefix.senderKind) + " to " +
                          message::processName(incoming.prefix.destinationKind) + ": message_id=" +
                          std::to_string(incoming.header.message_id()) + " payload_bytes=" +
                          std::to_string(incoming.payloadSize()) + ".";
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
            {
                // The entry shares its log row's arrival time, so it sorts exactly where the row was written.
                entry.set_timestamp_us(prepared->arrivedUs);
                _logFunctions->persist(*prepared);
            }
        }
        if (_consoleStopping.load())
            return;
        if (received)
            entry.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
        if (!_consoleQueue->post([this, entry = std::move(entry), flags, &ipc]
        {
            const auto added = _consoleEntries.add(entry);
            if (message::wantsConsole(flags))
                sendConsoleEntry(COMMAND_CONSOLE_ADD, added, ipc);
        }))
            std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_QUEUE_STOPPING));
    }

    inline F_void ConsoleManager::handleNotification(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        Notification notification;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
            incoming.header.message_type() != MESSAGE_TYPE_NOTIFICATION ||
            !notification.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
            notification.title().empty())
        {
            logs::engineError("%s %s", errors::description(errors::INVALID_NOTIFICATION),
                message::processName(incoming.prefix.senderKind));
            return;
        }
        addNotification(
            static_cast<ProcessKind>(incoming.prefix.senderKind),
            notification.severity(),
            notification.title(),
            notification.description(),
            incoming.header.has_target_project() ? _registry.logProjectIdentity(incoming.header.target_project()) : std::string(),
            incoming.header.flags(),
            ipc,
            identity::hex(incoming.prefix.uid),
            static_cast<ProcessKind>(incoming.prefix.destinationKind));
    }

    inline F_void ConsoleManager::addNotification(
        ProcessKind sender,
        NotificationSeverity severity,
        const std::string& title,
        const std::string& description,
        const std::string& project,
        F_ulong flags,
        ipc::IPCManager& ipc,
        const std::string& uid,
        ProcessKind destination)
    {
        ConsoleEntry entry;
        entry.set_uid(uid.empty() ? identity::hex(identity::generate()) : uid);
        entry.set_timestamp_us(static_cast<F_ulonglong>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        entry.set_kind(CONSOLE_ENTRY_KIND_NOTIFICATION);
        entry.set_sender(sender);
        entry.set_destination(destination);
        toProtoSource(
            project.empty() ? logs::LogSource{} : projects::ProjectRegistry::projectLogSource(project),
            *entry.mutable_source());
        entry.set_title(title);
        entry.set_detail(description);
        entry.set_severity(severity);
        if (message::wantsLog(flags))
        {
            logs::Entry stored;
            stored.uid = entry.uid();
            stored.process = static_cast<F_long>(sender);
            stored.level = severity == NOTIFICATION_SEVERITY_ERROR ? "ERR"
                         : severity == NOTIFICATION_SEVERITY_WARNING ? "WRN" : "INF";
            stored.source = fromProtoSource(entry.source());
            stored.kind = LOG_ENTRY_KIND_NOTIFICATION;
            stored.operation = static_cast<F_ulonglong>(severity);
            stored.text = title + (description.empty() ? "" : "\n" + description);
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
            {
                entry.set_timestamp_us(prepared->arrivedUs);
                _logFunctions->persist(*prepared);
            }
        }
        if (!message::wantsConsole(flags) || _consoleStopping.load())
            return;
        if (!_consoleQueue->post([this, entry = std::move(entry), &ipc]
        {
            sendConsoleEntry(COMMAND_CONSOLE_ADD, _consoleEntries.add(entry), ipc);
        }))
            std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_QUEUE_STOPPING));
    }

    inline F_void ConsoleManager::handleReceipt(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        Receipt receipt;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
            incoming.header.message_type() != MESSAGE_TYPE_RECEIPT ||
            !receipt.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())) ||
            receipt.uid().empty())
        {
            logs::engineError("%s %s", errors::description(errors::INVALID_RECEIPT),
                message::processName(incoming.prefix.senderKind));
            return;
        }
        const std::string project = incoming.header.has_target_project()
            ? _registry.logProjectIdentity(incoming.header.target_project()) : std::string();
        if (message::wantsLog(receipt.flags()))
        {
            logs::Entry stored;
            stored.uid = identity::hex(incoming.prefix.uid);
            stored.process = static_cast<F_long>(incoming.prefix.senderKind);
            stored.level = "INF";
            stored.source = project.empty() ? logs::LogSource{} : projects::ProjectRegistry::projectLogSource(project);
            stored.kind = LOG_ENTRY_KIND_RECEIPT;
            stored.consoleVisible = message::wantsConsole(receipt.flags());
            stored.destination = static_cast<F_long>(receipt.destination());
            stored.operation = receipt.operation();
            stored.refUid = receipt.uid();
            stored.text = std::string(message::processName(incoming.prefix.senderKind)) + " received message " +
                          receipt.uid() + ".";
            if (auto prepared = _logFunctions->prepare(std::move(stored)))
                _logFunctions->persist(*prepared);
        }
        if (_consoleStopping.load())
            return;
        // Used only when the Engine no longer holds an entry for this UID: the receipt carries enough to show it anyway.
        ConsoleEntry fallback;
        fallback.set_uid(receipt.uid());
        fallback.set_timestamp_us(static_cast<F_ulonglong>(std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()));
        fallback.set_kind(CONSOLE_ENTRY_KIND_COMMAND);
        fallback.set_sender(receipt.sender());
        fallback.set_destination(receipt.destination());
        toProtoSource(
            project.empty() ? logs::LogSource{} : projects::ProjectRegistry::projectLogSource(project),
            *fallback.mutable_source());
        const std::string& name = Command_Name(static_cast<F_long>(receipt.operation()));
        fallback.set_title(name.empty() ? "COMMAND_" + std::to_string(receipt.operation()) : name);
        fallback.set_detail(std::string("From ") + message::processName(receipt.sender()) + " to " +
                            message::processName(receipt.destination()) + ".");
        const auto sender = incoming.prefix.senderKind;
        const auto senderId = incoming.prefix.senderId;
        const auto flags = receipt.flags();
        if (!_consoleQueue->post([this, fallback = std::move(fallback), sender, senderId, flags, &ipc]
        {
            if (auto changed = _consoleEntries.confirm(fallback, sender, senderId))
                if (message::wantsConsole(flags))
                    sendConsoleEntry(changed->added ? COMMAND_CONSOLE_ADD : COMMAND_CONSOLE_UPDATE, changed->entry, ipc);
        }))
            std::fprintf(stderr, "%s\n", errors::description(errors::CONSOLE_UPDATE_REJECTED));
    }

    inline F_void ConsoleManager::forwardLogEntry(
        const logs::Entry& entry,
        ipc::IPCManager& ipc,
        F_bool includeLoading)
    {
        LogEntry payload;
        toProto(entry, payload);
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_ENTRY, message::MAIN_WINDOW_ID};
        if (includeLoading && _startup->loadingWindowActive())
        {
            options.destination = PROCESS_KIND_MULTICAST;
            options.destinationId = 0;
            options.recipients = {{PROCESS_KIND_ELECTRON_RENDERER, 0},
                                  {PROCESS_KIND_ELECTRON_RENDERER, message::MAIN_WINDOW_ID}};
        }
        options.payload = payload.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_ENTRY;
        options.ttlMs = includeLoading && _startup->loadingWindowActive() ? 0 : 5000;
        WRN(ipc.sendBuilt(options));
    }

    inline F_void ConsoleManager::handleLogMessage(
        const message::InData& incoming,
        ipc::IPCManager& ipc)
    {
        const auto& prefix = incoming.prefix;
        if (incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF)
            return;
        if (prefix.operationId == COMMAND_LOG_ENTRY)
        {
            LogEntry entry;
            if (prefix.senderKind == PROCESS_KIND_ENGINE ||
                !entry.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())))
                return;
            logs::Entry stored;
            stored.uid = identity::hex(prefix.uid);
            stored.process = static_cast<F_long>(prefix.senderKind);
            stored.level = entry.level();
            stored.thread = entry.thread();
            stored.source = fromProtoSource(entry.source());
            stored.text = entry.text();
            stored.consoleVisible = message::wantsConsole(incoming.header.flags());
            const F_bool includeLoading = prefix.senderKind == PROCESS_KIND_ELECTRON_MAIN ||
                (prefix.senderKind == PROCESS_KIND_ELECTRON_RENDERER && prefix.senderId == message::MAIN_WINDOW_ID);
            recordLogEntry(std::move(stored), &ipc, includeLoading);
            return;
        }
        LogPageRequest request;
        if (prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
            !request.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize())))
            return;
        logs::Query query;
        query.beforeUs = request.before_us();
        query.limit = std::min<F_ulong>(request.limit() ? request.limit() : 200, 1000);
        for (const F_long process : request.processes())
            query.processes.push_back(process);
        for (const auto& level : request.levels())
            query.levels.push_back(level);
        if (request.has_source())
            query.source = fromProtoSource(request.source());
        query.contains = request.contains();
        query.consoleOnly = true;
        const logs::Page page = _logFunctions->page(query);
        LogPage reply;
        reply.set_request_id(request.request_id());
        reply.set_exhausted(page.exhausted);
        for (const auto& found : page.entries)
            toProto(found, *reply.add_entries());
        message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOG_PAGE, incoming.prefix.senderId};
        options.payload = reply.SerializeAsString();
        options.payloadType = PAYLOAD_TYPE_PROTOBUF;
        options.messageType = MESSAGE_TYPE_LOG_PAGE;
        WRN(ipc.sendBuilt(options));
    }
}

#endif
