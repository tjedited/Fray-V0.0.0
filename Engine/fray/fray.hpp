/**
 * @file
 * @brief Provides a common entry point to Engine support code and build identity.
 * Collecting the support headers lets Engine entry points include their shared facilities together.
 * It includes the managers and messaging interfaces and defines the Engine name and version constants.
 * Like a toolkit's index, it brings the common tools under one cover.
 * See fray::FrayManager in fray_manager.hpp for the Engine's application coordinator.
 */

#ifndef _FRAY_HPP_
#define _FRAY_HPP_

#include "types.hpp"
#include "errors.hpp"
#include "logs/log_functions.hpp"
#include "file_manager.hpp"
#include "thread_manager.hpp"
#include "system_fonts.hpp"
#include "file_watcher.hpp"
#include "state_manager.hpp"
#include "project_manager.hpp"
#include "fray_manager.hpp"
#include "ipc_manager.hpp"
#include "logs/log_manager.hpp"
#include "process_manager.hpp"
#include "message.hpp"

/** @brief Name the Engine uses to identify itself (for example as message sender name). */
#define PROCESS_ID "Fray Engine"
/** @brief Engine major version number. */
#define VERSION_MAJOR 0
/** @brief Engine minor version number. */
#define VERSION_MINOR 0
/** @brief Engine bug-fix (patch) version number. */
#define VERSION_BUG 0

#endif