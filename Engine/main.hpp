/**
 * @file
 * @brief Supplies the Engine entry point with the application build name and version constants.
 * Centralizing these values gives startup code a consistent build identity. The header includes the Engine
 * umbrella header and defines the application name and version macros, like a label on a software release.
 * See fray::FrayManager in fray_manager.hpp for the Engine coordinator used by the entry point.
 */

#ifndef _FRAY_MAIN_HPP_
#define _FRAY_MAIN_HPP_

#include <cstdio>

#include "fray/fray.hpp"

/** @brief Public name of the current application build. */
#define BUILD_NAME "Alpha Stage"
/** @brief Application major version number, shared by Engine and Electron. */
#define APPLICATION_VERSION_MAJOR 0
/** @brief Application minor version number, shared by Engine and Electron. */
#define APPLICATION_VERSION_MINOR 0
/** @brief Application bug-fix (patch) version number, shared by Engine and Electron. */
#define APPLICATION_VERSION_BUG 0

#endif