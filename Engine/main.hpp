/**
 * @file
 * @brief Supplies the Engine entry point with build identity and startup path constants.
 * Centralizing these values keeps startup configuration consistent. The header includes the Engine umbrella
 * header and defines the build identity and development Electron path, like a label and directions for a release.
 * See fray::FrayManager in fray_manager.hpp for the Engine coordinator used by the entry point.
 */

#ifndef _FRAY_MAIN_HPP_
#define _FRAY_MAIN_HPP_

#include <cstdio>
#include <filesystem>
#include <string>

#include "fray/fray.hpp"

/** @brief Electron directory for the current development checkout. */
inline constexpr const char *ELECTRON_DIRECTORY =
    "/Users/trentonwaller/Documents/GitHub/Fray-V0.0.0/Electron";

/** @brief Public name of the current application build. */
inline constexpr const char *BUILD_NAME = "Alpha Stage";
/** @brief Application major version number, shared by Engine and Electron. */
inline constexpr int APPLICATION_VERSION_MAJOR = 0;
/** @brief Application minor version number, shared by Engine and Electron. */
inline constexpr int APPLICATION_VERSION_MINOR = 0;
/** @brief Application bug-fix (patch) version number, shared by Engine and Electron. */
inline constexpr int APPLICATION_VERSION_BUG = 0;

/** @brief Application version assembled from its major, minor, and patch numbers. */
inline const std::string APPLICATION_VERSION =
    std::to_string(APPLICATION_VERSION_MAJOR) + "." +
    std::to_string(APPLICATION_VERSION_MINOR) + "." +
    std::to_string(APPLICATION_VERSION_BUG);

#endif