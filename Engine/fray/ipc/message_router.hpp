#ifndef _FRAY_MESSAGE_ROUTER_HPP_
#define _FRAY_MESSAGE_ROUTER_HPP_

#include "../logs/log_functions.hpp"
#include "message.hpp"

namespace fray
{
    namespace routing
    {
        enum class Destination
        {
            engine,
            relay,
            unsupported
        };

        inline Destination routeMessage(
            const message::Prefix& prefix)
        {
            // The engine hears every broadcast. It never relays one: every process already received
            // it from its sender.
            if (prefix.destinationKind == PROCESS_KIND_ENGINE ||
                prefix.destinationKind == PROCESS_KIND_BROADCAST)
                return Destination::engine;
            if (prefix.destinationKind == PROCESS_KIND_ELECTRON_MAIN ||
                prefix.destinationKind == PROCESS_KIND_ELECTRON_RENDERER)
                return Destination::relay;
            logs::engineWarn("%s kind=%u id=%u.",
                errors::description(errors::IPC_DESTINATION),
                static_cast<F_ulong>(prefix.destinationKind),
                prefix.destinationId);
            return Destination::unsupported;
        }
    } // namespace routing
} // namespace fray

#endif
