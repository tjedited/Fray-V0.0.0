/**
 * @file
 * @brief Selects whether the Engine handles, relays, or rejects an incoming frame.
 */

#ifndef _FRAY_MESSAGE_ROUTER_HPP_
#define _FRAY_MESSAGE_ROUTER_HPP_

#include <optional>

#include "log_manager.hpp"
#include "message.hpp"

namespace fray
{
    /** @brief Routing decisions and neighbor readiness for inter-process messages. */
    namespace routing
    {
        /**
         * @brief Where an incoming message should be handled.
         */
        enum class Destination
        {
            /** Handle in this Engine. */
            engine,
            /** Addressed to Electron Main or Renderer: the Engine stamps, logs and relays it, but does not handle it. */
            relay,
            /** The destination kind is not one the Engine serves; the message is not handled. */
            unsupported
        };

        /**
         * @brief Decides where an incoming message goes from its prefix destination.
         * Pure apart from logging; may run on any thread.
         * @param prefix Parsed message prefix whose destinationKind (and destinationId, for the log) is inspected.
         * @return Destination::engine for engine or broadcast destinations, Destination::relay for Electron Main or Renderer
         *         (the Engine is where a stamped message is logged before it reaches them); otherwise logs a warning and returns Destination::unsupported.
         */
        inline Destination routeMessage(
            const message::Prefix& prefix)
        {
            // The engine hears every broadcast. It never relays one: every process already received it from its sender.
            if (prefix.destinationKind == PROCESS_KIND_ENGINE || prefix.destinationKind == PROCESS_KIND_BROADCAST)
                return Destination::engine;
            if (prefix.destinationKind == PROCESS_KIND_ELECTRON_MAIN || prefix.destinationKind == PROCESS_KIND_ELECTRON_RENDERER)
                return Destination::relay;
            log::engineWarn("Cannot route message: unsupported destination kind=%u id=%u.",
                static_cast<unsigned>(prefix.destinationKind), prefix.destinationId);
            return Destination::unsupported;
        }
    }
}

#endif
