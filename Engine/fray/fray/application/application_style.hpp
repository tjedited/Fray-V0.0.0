#ifndef FRAY_APPLICATION_STYLE_HPP
#define FRAY_APPLICATION_STYLE_HPP

#include <filesystem>
#include <fstream>
#include <string>

#include "application_state_location.hpp"

namespace fray::style
{
    inline const std::filesystem::path basicComponentsDirectory =
        std::filesystem::path("Fray Styles") / "01 Basic Components";
    inline constexpr const F_char* nativeComponentVariantsFile =
        "fray_native_component_variants.json";
    inline constexpr const F_char* windowSizesFile = "fray_window_sizes.json";
    inline constexpr F_size maximumStyleSize = 1024 * 1024;

    inline F_err saveStyleFile(
        const std::filesystem::path& engineDirectory,
        const F_char* filename,
        const std::string& css)
    {
        if (engineDirectory.empty() || !filename || !*filename || std::string(filename) == "." ||
            std::string(filename) == ".." ||
            std::filesystem::path(filename).filename() != filename ||
            css.size() > maximumStyleSize || css.find('\0') != std::string::npos)
        {
            logs::engineError("%s", errors::description(errors::STYLE_SAVE_INPUT_INVALID));
            return errors::FAILED_SAVE_STATE;
        }
        const auto directory = engineDirectory / basicComponentsDirectory;
        std::error_code error;
        std::filesystem::create_directories(directory, error);
        if (error || !std::filesystem::is_directory(directory, error) || error)
        {
            logs::engineError("%s %s",
                              errors::description(errors::APPLICATION_STYLES_DIRECTORY_FAILED),
                              error.message().c_str());
            return errors::FAILED_SAVE_STATE;
        }
        const auto status = std::filesystem::symlink_status(directory / filename, error);
        if ((error && error != std::errc::no_such_file_or_directory) ||
            (!error && status.type() != std::filesystem::file_type::not_found &&
             !std::filesystem::is_regular_file(status)))
        {
            logs::engineError("%s", errors::description(errors::STYLE_SAVE_DESTINATION_INVALID));
            return errors::FAILED_SAVE_STATE;
        }
        ERR(state::writeApplicationFile(directory, filename, css));
        return errors::NONE;
    }

    inline F_err loadStyleFile(
        const std::filesystem::path& engineDirectory,
        const F_char* filename,
        const std::string& defaults,
        std::string& css,
        F_bool createIfMissing = true)
    {
        if (engineDirectory.empty() || !filename || !*filename || std::string(filename) == "." ||
            std::string(filename) == ".." ||
            std::filesystem::path(filename).filename() != filename ||
            defaults.size() > maximumStyleSize || defaults.find('\0') != std::string::npos)
        {
            logs::engineError("%s", errors::description(errors::STYLE_LOAD_INPUT_INVALID));
            return errors::FAILED_OPEN_STORE;
        }
        const auto file = engineDirectory / basicComponentsDirectory / filename;
        std::error_code error;
        auto status = std::filesystem::symlink_status(file, error);
        if (error == std::errc::no_such_file_or_directory ||
            (!error && status.type() == std::filesystem::file_type::not_found))
        {
            if (!createIfMissing)
            {
                logs::engineError("%s", errors::description(errors::STYLE_FILE_MISSING));
                return errors::FAILED_OPEN_STORE;
            }
            const auto directory = file.parent_path();
            error.clear();
            std::filesystem::create_directories(directory, error);
            if (error || !std::filesystem::is_directory(directory, error) || error)
            {
                logs::engineError("%s %s",
                                  errors::description(errors::APPLICATION_STYLES_DIRECTORY_FAILED),
                                  error.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            ERR(state::writeApplicationFile(directory, filename, defaults, false));
            status = std::filesystem::symlink_status(file, error);
        }
        if (error || !std::filesystem::is_regular_file(status))
        {
            logs::engineError("%s", errors::description(errors::STYLE_LOAD_DESTINATION_INVALID));
            return errors::FAILED_OPEN_STORE;
        }
        const auto size = std::filesystem::file_size(file, error);
        if (error || size > maximumStyleSize)
        {
            logs::engineError("%s", errors::description(errors::STYLE_FILE_SIZE_INVALID));
            return errors::FAILED_OPEN_STORE;
        }
        std::ifstream input(file, std::ios::binary);
        if (!input)
        {
            logs::engineError("%s", errors::description(errors::STYLE_FILE_OPEN_FAILED));
            return errors::FAILED_OPEN_STORE;
        }
        std::string value(static_cast<F_size>(size), '\0');
        input.read(value.data(), static_cast<std::streamsize>(value.size()));
        if (input.gcount() != static_cast<std::streamsize>(value.size()) ||
            input.peek() != std::char_traits<F_char>::eof() || input.bad() ||
            value.find('\0') != std::string::npos)
        {
            logs::engineError("%s", errors::description(errors::STYLE_FILE_READ_FAILED));
            return errors::FAILED_OPEN_STORE;
        }
        css = std::move(value);
        return errors::NONE;
    }

} // namespace fray::style

#endif
