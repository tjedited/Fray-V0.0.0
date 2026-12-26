/**
 * @file
 * @brief Starts child processes without making the Engine wait for their work to finish.
 * A shared launcher keeps platform-specific spawning and setup in one place. It applies environment variables
 * and starts the command in the requested directory using the operating system's process API.
 * Like dispatching a courier, it starts the journey without waiting for delivery.
 * See fray::process::spawn for platform-specific behavior and limitations.
 */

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

#include "errors.hpp"
#include "logs/log_functions.hpp"
#include "types.hpp"

namespace fray
{
    /**
     * @brief Provides the Engine's child-process launcher.
     * Centralizing platform-specific setup gives callers a common interface for starting commands without waiting.
     * The launcher supplies the working directory and environment before starting the process, like dispatching
     * a courier with an address and instructions. See fray::process::spawn for the launch operation.
     */
    namespace process
    {
        /**
         * @brief Starts a child process without waiting for it (fire and forget).
         * This keeps process startup independent of the child's later work. It sets the requested environment and
         * uses CreateProcess on Windows or fork and execvp elsewhere, like dispatching a courier without waiting
         * for delivery. See fray::errors::code for the result codes.
         *
         * The child inherits this process's stdio and the given environment variables, and runs in workingDirectory.
         * Side effect: the variables are set in this process's own environment (not restored) before spawning, so call it
         * while the engine is still single-threaded. On Windows the command runs through `cmd /c`; elsewhere it uses
         * fork + execvp (a child that cannot chdir or exec exits with 126 / 127, which is not reported to the caller).
         * @param command Program followed by its arguments; must not be empty.
         * @param workingDirectory Directory the child runs in.
         * @param environment Name/value pairs added to the environment, overwriting existing values. Empty by default.
         * @return errors::NONE once the child was started; errors::FAILED_SPAWN_PROCESS if command is empty or fork / CreateProcess failed.
         */
        inline F_err spawn(
            const std::vector<std::string> &command,
            const std::filesystem::path &workingDirectory,
            const std::vector<std::pair<std::string, std::string>> &environment = {})
        {
            if (command.empty())
            {
                logs::engineError("Cannot spawn a process: empty command.");
                return errors::FAILED_SPAWN_PROCESS;
            }

            // The environment is changed before the spawn while the engine is still single-threaded.
            for (const auto &variable : environment)
#ifdef _WIN32
                _putenv_s(variable.first.c_str(), variable.second.c_str());

            std::string commandLine = "cmd /c";
            for (const auto &argument : command)
                commandLine += " " + argument;
            STARTUPINFOA startup{};
            startup.cb = sizeof(startup);
            PROCESS_INFORMATION info{};
            const std::string directory = workingDirectory.string();
            if (!CreateProcessA(nullptr, commandLine.data(), nullptr, nullptr, TRUE, 0, nullptr,
                                directory.c_str(), &startup, &info))
            {
                logs::engineError("Failed to spawn %s.", command.front().c_str());
                return errors::FAILED_SPAWN_PROCESS;
            }
            CloseHandle(info.hThread);
            CloseHandle(info.hProcess);
#else
                setenv(variable.first.c_str(), variable.second.c_str(), 1);

            const pid_t child = fork();
            if (child < 0)
            {
                logs::engineError("Failed to spawn %s.", command.front().c_str());
                return errors::FAILED_SPAWN_PROCESS;
            }
            if (child == 0)
            {
                if (chdir(workingDirectory.c_str()) != 0)
                    _exit(126);
                std::vector<char *> arguments;
                for (const auto &argument : command)
                    arguments.push_back(const_cast<char *>(argument.c_str()));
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
