#ifndef FRAY_STARTUP_HPP
#define FRAY_STARTUP_HPP

#include "../fray_manager.hpp"
#include "../../ipc/ipc_manager.hpp"

namespace fray
{
    inline F_err FrayManager::startLoading(
        const std::string& name,
        const std::string& version,
        const std::string& styleRegistry,
        const std::string& windowSizes)
    {
        if (!_startup)
        {
            logs::engineError("%s", errors::description(errors::LOADING_BEFORE_START));
            return errors::FAILED_START;
        }
        try
        {
            auto& ipc = configuredIPC();
            ERR(_startup->start(
                [&ipc](const message::FrameOptions& options) { WRN(ipc.sendBuilt(options)); },
                [this] { return shutdownPhase() == ShutdownPhase::running; },
                name, version, styleRegistry, windowSizes));
            return errors::NONE;
        }
        catch (const std::logic_error& error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_BEGIN_LOADING),
                error.what());
            return errors::FAILED_START;
        }
        catch (const std::bad_alloc& error)
        {
            logs::engineError("%s %s", errors::description(errors::FAILED_BEGIN_LOADING),
                error.what());
            return errors::FAILED_START;
        }
    }
}

#endif
