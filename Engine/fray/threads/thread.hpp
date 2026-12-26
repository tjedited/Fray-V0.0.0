#ifndef FRAY_THREADS_THREAD_HPP
#define FRAY_THREADS_THREAD_HPP

#include "thread_manager.hpp"

namespace fray
{
    namespace threads
    {
        using Id = ThreadManager::Id;

        inline ThreadManager& manager()
        {
            static ThreadManager instance;
            return instance;
        }

        inline Id spawn(
            const std::string& name,
            std::function<F_void(StopToken)> body)
        {
            return manager().spawn(name, std::move(body));
        }

        inline F_bool running(
            Id id)
        {
            return manager().running(id);
        }

        inline F_size running()
        {
            return manager().running();
        }

        inline std::vector<std::string> runningNames()
        {
            return manager().runningNames();
        }

        inline F_void requestStop(
            Id id)
        {
            manager().requestStop(id);
        }

        inline F_bool join(
            Id id)
        {
            return manager().join(id);
        }

        inline F_void stopAll()
        {
            manager().stopAll();
        }

        inline F_void joinAll()
        {
            manager().joinAll();
        }
    }
}

#endif
