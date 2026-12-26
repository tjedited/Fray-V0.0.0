/**
 * @file
 * @brief Determines how the Engine should handle a frame addressed to a process.
 * A routing decision based on the prefix avoids decoding the payload just to find its destination.
 * The helper classifies Engine and broadcast messages, Electron destinations, and unsupported kinds.
 * Like a mail sorter, it reads the address before choosing a delivery route.
 * See fray::message::Prefix in message.hpp for the routing fields.
 */

#ifndef _FRAY_MESSAGE_ROUTER_HPP_
#define _FRAY_MESSAGE_ROUTER_HPP_

#include <optional>

#include "logs/log_functions.hpp"
#include "message.hpp"

namespace fray
{
    /**
     * @brief Groups the Engine's decisions for routing incoming messages.
     * A shared classification separates local handling from relay and unsupported destinations. The router
     * inspects the message prefix, like a mail sorter reading an address label.
     * See fray::message::Prefix for the destination fields it uses.
     */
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
         * @brief Classifies an incoming frame so the Engine can handle it locally, relay it, or reject its destination.
         * Reading the prefix is enough to route without parsing the payload. Engine and broadcast destinations
         * are handled locally, Electron destinations are relayed, and other kinds produce a warning.
         * Like a mail sorter, it chooses a route from the address label. See fray::message::Prefix for that label.
         *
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
            logs::engineWarn("Cannot route message: unsupported destination kind=%u id=%u.",
                static_cast<unsigned>(prefix.destinationKind), prefix.destinationId);
            return Destination::unsupported;
        }
    }
}

#endif
