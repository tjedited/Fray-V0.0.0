#ifndef _FRAY_MAIN_HPP_
#define _FRAY_MAIN_HPP_

#include <cstdio>
#include <filesystem>
#include <string>

#include "fray/fray.hpp"

inline constexpr const char *ELECTRON_DIRECTORY =
    "/Users/trentonwaller/Documents/GitHub/Fray-V0.0.0/Electron";

inline constexpr const char *BUILD_NAME = "Alpha Stage";
inline constexpr int APPLICATION_VERSION_MAJOR = 0;
inline constexpr int APPLICATION_VERSION_MINOR = 0;
inline constexpr int APPLICATION_VERSION_BUG = 0;

inline const std::string APPLICATION_VERSION =
    std::to_string(APPLICATION_VERSION_MAJOR) + "." +
    std::to_string(APPLICATION_VERSION_MINOR) + "." +
    std::to_string(APPLICATION_VERSION_BUG);

#endif