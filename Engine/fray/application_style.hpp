/**
 * @file
 * @brief Loads and saves the Engine-adjacent application button stylesheet.
 */
#ifndef FRAY_APPLICATION_STYLE_HPP
#define FRAY_APPLICATION_STYLE_HPP

#include <filesystem>
#include <fstream>
#include <string>

#include "application_state_location.hpp"

namespace fray::style
{
    /** @brief Relative directory of the editable application button stylesheet. */
    inline const std::filesystem::path buttonDirectory = std::filesystem::path("Fray Styles") / "01 Basic Components";
    /** @brief Editable application button stylesheet name. */
    inline constexpr const char* buttonFile = "fray_button.css";
    /** @brief Maximum stylesheet size in bytes. */
    inline constexpr std::size_t maximumStyleSize = 1024 * 1024;

    /**
     * @brief Writes the application button stylesheet atomically.
     * @param engineDirectory Directory containing the Engine's application files.
     * @param css Complete stylesheet text.
     * @return NONE on success, otherwise FAILED_SAVE_STATE.
     */
    inline F_err saveButtonStyle(
        const std::filesystem::path& engineDirectory,
        const std::string& css)
    {
        if (engineDirectory.empty() || css.size() > maximumStyleSize || css.find('\0') != std::string::npos)
        {
            log::engineError("Cannot save button stylesheet: invalid directory or contents.");
            return errors::FAILED_SAVE_STATE;
        }
        const auto directory = engineDirectory / buttonDirectory;
        std::error_code error;
        std::filesystem::create_directories(directory, error);
        if (error || !std::filesystem::is_directory(directory, error) || error)
        {
            log::engineError("Cannot create button stylesheet directory: %s", error.message().c_str());
            return errors::FAILED_SAVE_STATE;
        }
        const auto status = std::filesystem::symlink_status(directory / buttonFile, error);
        if ((error && error != std::errc::no_such_file_or_directory) ||
            (!error && status.type() != std::filesystem::file_type::not_found &&
             !std::filesystem::is_regular_file(status)))
        {
            log::engineError("Cannot save button stylesheet: destination is not a regular file.");
            return errors::FAILED_SAVE_STATE;
        }
        return state::writeApplicationFile(directory, buttonFile, css);
    }

    /**
     * @brief Reads the application button stylesheet, creating it from packaged defaults if absent.
     * @param engineDirectory Directory containing the Engine's application files.
     * @param defaults Packaged stylesheet used only when no file exists.
     * @param css Receives the complete saved stylesheet.
     * @return NONE on success, otherwise a read or save error.
     */
    inline F_err loadButtonStyle(
        const std::filesystem::path& engineDirectory,
        const std::string& defaults,
        std::string& css)
    {
        if (engineDirectory.empty() || defaults.size() > maximumStyleSize || defaults.find('\0') != std::string::npos)
        {
            log::engineError("Cannot load button stylesheet: invalid directory or defaults.");
            return errors::FAILED_OPEN_STORE;
        }
        const auto file = engineDirectory / buttonDirectory / buttonFile;
        std::error_code error;
        auto status = std::filesystem::symlink_status(file, error);
        if (error == std::errc::no_such_file_or_directory ||
            (!error && status.type() == std::filesystem::file_type::not_found))
        {
            const auto directory = file.parent_path();
            error.clear();
            std::filesystem::create_directories(directory, error);
            if (error || !std::filesystem::is_directory(directory, error) || error)
            {
                log::engineError("Cannot create button stylesheet directory: %s", error.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            const auto result = state::writeApplicationFile(directory, buttonFile, defaults, false);
            if (result != errors::NONE) return result;
            status = std::filesystem::symlink_status(file, error);
        }
        if (error || !std::filesystem::is_regular_file(status))
        {
            log::engineError("Cannot load button stylesheet: destination is not a regular file.");
            return errors::FAILED_OPEN_STORE;
        }
        const auto size = std::filesystem::file_size(file, error);
        if (error || size > maximumStyleSize)
        {
            log::engineError("Cannot load button stylesheet: invalid file size.");
            return errors::FAILED_OPEN_STORE;
        }
        std::ifstream input(file, std::ios::binary);
        if (!input)
        {
            log::engineError("Cannot open button stylesheet.");
            return errors::FAILED_OPEN_STORE;
        }
        std::string value(static_cast<std::size_t>(size), '\0');
        input.read(value.data(), static_cast<std::streamsize>(value.size()));
        if (input.gcount() != static_cast<std::streamsize>(value.size()) ||
            input.peek() != std::char_traits<char>::eof() || input.bad() || value.find('\0') != std::string::npos)
        {
            log::engineError("Cannot read button stylesheet.");
            return errors::FAILED_OPEN_STORE;
        }
        css = std::move(value);
        return errors::NONE;
    }
}

#endif
