#ifndef _FRAY_PROCESS_MANAGER_HPP_
#define _FRAY_PROCESS_MANAGER_HPP_

#include <cstdlib>
#include <filesystem>
#include <string>
#include <utility>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#else
#include <sys/types.h>
#include <unistd.h>
#endif

#include "../core/errors.hpp"
#include "../logs/log_functions.hpp"
#include "../core/types.hpp"

namespace fray
{
    namespace process
    {
        inline F_err spawn(
            const std::vector<std::string>& command,
            const std::filesystem::path& workingDirectory,
            const std::vector<std::pair<std::string, std::string>>& environment = {})
        {
            if (command.empty())
                ERR(errors::FAILED_SPAWN_PROCESS, errors::PROCESS_COMMAND_EMPTY);

            for (const auto& variable : environment)
#ifdef _WIN32
            {
                if (_putenv_s(variable.first.c_str(), variable.second.c_str()) != 0)
                    ERR(errors::FAILED_SPAWN_PROCESS, errors::PROCESS_ENVIRONMENT);
            }

            std::string commandLine = "cmd /c";
            for (const auto& argument : command)
                commandLine += " " + argument;
            STARTUPINFOA startup{};
            startup.cb = sizeof(startup);
            PROCESS_INFORMATION info{};
            const std::string directory = workingDirectory.string();
            if (!CreateProcessA(nullptr,
                                commandLine.data(),
                                nullptr,
                                nullptr,
                                TRUE,
                                0,
                                nullptr,
                                directory.c_str(),
                                &startup,
                                &info))
                ERR(errors::FAILED_SPAWN_PROCESS, errors::PROCESS_CREATE_FAILED);
            CloseHandle(info.hThread);
            CloseHandle(info.hProcess);
#else
            {
                if (setenv(variable.first.c_str(), variable.second.c_str(), 1) != 0)
                    ERR(errors::FAILED_SPAWN_PROCESS, errors::PROCESS_ENVIRONMENT);
            }

            const pid_t child = fork();
            if (child < 0)
                ERR(errors::FAILED_SPAWN_PROCESS, errors::PROCESS_CREATE_FAILED);
            if (child == 0)
            {
                if (chdir(workingDirectory.c_str()) != 0)
                    _exit(126);
                std::vector<F_char*> arguments;
                for (const auto& argument : command)
                    arguments.push_back(const_cast<F_char*>(argument.c_str()));
                arguments.push_back(nullptr);
                execvp(arguments[0], arguments.data());
                _exit(127);
            }
#endif
            logs::engineInfo("Spawned %s.", command.front().c_str());
            return errors::NONE;
        }
    } // namespace process
} // namespace fray

#endif
