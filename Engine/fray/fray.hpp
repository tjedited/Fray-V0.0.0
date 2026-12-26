/**
 * @file
 * @brief Provides a common entry point to Engine support code and build identity.
 * Collecting the support headers lets Engine entry points include their shared facilities together.
 * It includes the managers and messaging interfaces and defines the Engine name and version constants.
 * Like a toolkit's index, it brings the common tools under one cover.
 * See fray::FrayManager in fray/fray_manager.hpp for the Engine's application coordinator.
 */

#ifndef _FRAY_HPP_
#define _FRAY_HPP_

#include "core/types.hpp"
#include "core/errors.hpp"
#include "logs/log_functions.hpp"
#include "utilities/file_manager.hpp"
#include "threads/thread.hpp"
#include "utilities/system_fonts.hpp"
#include "utilities/file_watcher.hpp"
#include "storage/state_manager.hpp"
#include "fray/projects/project_manager.hpp"
#include "fray/fray_manager.hpp"
#include "ipc/ipc_manager.hpp"

#include "process/process_manager.hpp"
#include "ipc/message.hpp"

/** @brief Name the Engine uses to identify itself (for example as message sender name). */
#define PROCESS_ID "Fray Engine"
/** @brief Engine major version number. */
#define VERSION_MAJOR 0
/** @brief Engine minor version number. */
#define VERSION_MINOR 0
/** @brief Engine bug-fix (patch) version number. */
#define VERSION_BUG 0

#endif