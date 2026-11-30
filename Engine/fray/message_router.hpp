/* message_router.hpp */

#ifndef _FRAY_MESSAGE_ROUTER_HPP_
#define _FRAY_MESSAGE_ROUTER_HPP_

#include "log_manager.hpp"
#include "message.hpp"

namespace fray
{
    namespace routing
    {
        /**
         * @brief Where an incoming message should be handled.
         */
        enum class Destination
        {
            /** Handle in this Engine. */
            engine,
            /** The destination kind is not one the Engine serves; the message is not handled. */
            unsupported
        };

        /**
         * @brief Decides where an incoming message goes from its prefix destination.
         * Pure apart from logging; may run on any thread.
         * @param prefix Parsed message prefix whose destinationKind (and destinationId, for the log) is inspected.
         * @return Destination::engine for engine or broadcast destinations; otherwise logs a warning and returns Destination::unsupported.
         */
        inline Destination routeMessage(
            const message::Prefix& prefix)
        {
            // The engine hears every broadcast. It never relays one: the only peer it talks to is Electron Main.
            if (prefix.destinationKind == PROCESS_KIND_ENGINE || prefix.destinationKind == PROCESS_KIND_BROADCAST)
                return Destination::engine;
            log::engineWarn("Cannot route message: unsupported destination kind=%u id=%u.",
                static_cast<unsigned>(prefix.destinationKind), prefix.destinationId);
            return Destination::unsupported;
        }

        /**
         * @brief Logs the prefix and header fields of a message addressed to the Engine.
         * Ping, pong, log-entry and log-page-request frames are not logged, otherwise every log line would produce another.
         * No locks taken; does not modify the message.
         * @param incomingMessage Parsed incoming message (prefix, header and the raw frame, used for sizes).
         */
        inline void handleEngineMessage(
            const message::InData& incomingMessage)
        {
            const auto& prefix = incomingMessage.prefix;
            const auto& header = incomingMessage.header;
            // Log traffic is not logged, or every line would produce another.
            if (!message::isCommand(prefix, COMMAND_PING) && !message::isCommand(prefix, COMMAND_PONG) &&
                !message::isCommand(prefix, COMMAND_LOG_ENTRY) && !message::isCommand(prefix, COMMAND_LOG_PAGE_REQUEST))
                log::engineInfo("Received frame: operation=%u category=%u sender=%s destination=%s protocol=%u message_id=%llu timestamp=%llu flags=%u payload_type=%d message_type=%d payload_bytes=%zu frame_bytes=%zu.",
                    prefix.operationId, static_cast<unsigned>(prefix.category), header.sender_name().c_str(), header.destination_name().c_str(), header.protocol_version(),
                    static_cast<unsigned long long>(header.message_id()), static_cast<unsigned long long>(header.timestamp()),
                    header.flags(), static_cast<int>(header.payload_type()), static_cast<int>(header.message_type()),
                    incomingMessage.payloadSize(), incomingMessage.frame->size());
        }
    }
}

#endif
