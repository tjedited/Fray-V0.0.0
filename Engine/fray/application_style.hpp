/**
 * @file
 * @brief Persists application button styles and native button variants alongside the Engine.
 * Keeping editable files separate from packaged defaults lets changes survive application restarts.
 * The helpers validate each file and its contents, create defaults when needed, and use the shared application-file
 * writer for saves. Like personal recipe cards, saved styles can change without altering packaged originals.
 * See fray::style::loadStyleFile and fray::style::saveStyleFile.
 */
#ifndef FRAY_APPLICATION_STYLE_HPP
#define FRAY_APPLICATION_STYLE_HPP

#include <filesystem>
#include <fstream>
#include <string>

#include "application_state_location.hpp"

/**
 * @brief Handles persistent application button style files.
 * A shared location and validation rules keep stylesheet loading and saving consistent.
 * The helpers read an existing file or write a checked replacement, like maintaining editable recipe copies.
 * See fray::style::loadStyleFile for how the initial copy is created.
 */
namespace fray::style
{
    /** @brief Relative directory of the editable application button stylesheet. */
    inline const std::filesystem::path buttonDirectory = std::filesystem::path("Fray Styles") / "01 Basic Components";
    /** @brief Editable application button stylesheet name. */
    inline constexpr const char* buttonFile = "fray_button.css";
    /** @brief Application-wide native button variant registry. */
    inline constexpr const char* nativeButtonVariantsFile = "fray_native_button_variants.json";
    /*    * @brief Maximum style file size in bytes. */
    inline constexpr std::size_t maximumStyleSize = 1024 * 1024;

    /**
     * @brief Saves an application style file without exposing a partially written replacement.
     * The shared atomic writer protects readers from incomplete replacements. This helper validates the directory,
     * file type, size, and text before writing, like checking a recipe before replacing the saved copy.
     * See fray::state::writeApplicationFile for the underlying file operation.
     * @param engineDirectory Directory containing the Engine's application files.
     * @param filename Simple file name within the application styles directory.
     * @param css Complete file contents.
     * @return NONE on success, otherwise FAILED_SAVE_STATE.
     */
    inline F_err saveStyleFile(
        const std::filesystem::path& engineDirectory,
        const char* filename,
        const std::string& css)
    {
        if (engineDirectory.empty() || !filename || !*filename || std::string(filename) == "." ||
            std::string(filename) == ".." || std::filesystem::path(filename).filename() != filename ||
            css.size() > maximumStyleSize || css.find('\0') != std::string::npos)
        {
            log::engineError("Cannot save application style file: invalid directory, filename, or contents.");
            return errors::FAILED_SAVE_STATE;
        }
        const auto directory = engineDirectory / buttonDirectory;
        std::error_code error;
        std::filesystem::create_directories(directory, error);
        if (error || !std::filesystem::is_directory(directory, error) || error)
        {
            log::engineError("Cannot create application styles directory: %s", error.message().c_str());
            return errors::FAILED_SAVE_STATE;
        }
        const auto status = std::filesystem::symlink_status(directory / filename, error);
        if ((error && error != std::errc::no_such_file_or_directory) ||
            (!error && status.type() != std::filesystem::file_type::not_found &&
             !std::filesystem::is_regular_file(status)))
        {
            log::engineError("Cannot save application style file: destination is not a regular file.");
            return errors::FAILED_SAVE_STATE;
        }
        return state::writeApplicationFile(directory, filename, css);
    }

    /**
     * @brief Loads an application style file, creating a copy of the defaults when none exists.
     * Starting from packaged defaults provides a usable stylesheet while preserving later edits. The helper
     * checks the path and file contents, creates missing defaults, and reads the complete file, like opening
     * a personal recipe copy or making one from the original. See fray::style::saveButtonStyle for edits.
     * @param engineDirectory Directory containing the Engine's application files.
     * @param filename Simple file name within the application styles directory.
     * @param defaults Packaged contents used only when no file exists.
     * @param css Receives the complete saved contents.
     * @return NONE on success, otherwise a read or save error.
     */
    inline F_err loadStyleFile(
        const std::filesystem::path& engineDirectory,
        const char* filename,
        const std::string& defaults,
        std::string& css)
    {
        if (engineDirectory.empty() || !filename || !*filename || std::string(filename) == "." ||
            std::string(filename) == ".." || std::filesystem::path(filename).filename() != filename ||
            defaults.size() > maximumStyleSize || defaults.find('\0') != std::string::npos)
        {
            log::engineError("Cannot load application style file: invalid directory, filename, or defaults.");
            return errors::FAILED_OPEN_STORE;
        }
        const auto file = engineDirectory / buttonDirectory / filename;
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
                log::engineError("Cannot create application styles directory: %s", error.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            const auto result = state::writeApplicationFile(directory, filename, defaults, false);
            if (result != errors::NONE) return result;
            status = std::filesystem::symlink_status(file, error);
        }
        if (error || !std::filesystem::is_regular_file(status))
        {
            log::engineError("Cannot load application style file: destination is not a regular file.");
            return errors::FAILED_OPEN_STORE;
        }
        const auto size = std::filesystem::file_size(file, error);
        if (error || size > maximumStyleSize)
        {
            log::engineError("Cannot load application style file: invalid file size.");
            return errors::FAILED_OPEN_STORE;
        }
        std::ifstream input(file, std::ios::binary);
        if (!input)
        {
            log::engineError("Cannot open application style file.");
            return errors::FAILED_OPEN_STORE;
        }
        std::string value(static_cast<std::size_t>(size), '\0');
        input.read(value.data(), static_cast<std::streamsize>(value.size()));
        if (input.gcount() != static_cast<std::streamsize>(value.size()) ||
            input.peek() != std::char_traits<char>::eof() || input.bad() || value.find('\0') != std::string::npos)
        {
            log::engineError("Cannot read application style file.");
            return errors::FAILED_OPEN_STORE;
        }
        css = std::move(value);
        return errors::NONE;
    }

    /**
     * @brief Saves the legacy button stylesheet.
     * The separate filename keeps the existing editable stylesheet independent of native variants.
     * This delegates to the atomic style-file writer, like filing one document in its own folder.
     * See fray::style::saveStyleFile for validation.
     * @param engineDirectory Directory containing application files.
     * @param css Complete stylesheet.
     * @return NONE on success, otherwise a file error.
     */
    inline F_err saveButtonStyle(
        const std::filesystem::path& engineDirectory,
        const std::string& css)
    {
        return saveStyleFile(engineDirectory, buttonFile, css);
    }

    /**
     * @brief Loads the legacy button stylesheet.
     * The separate filename preserves existing user styles while native variants are introduced.
     * It delegates to the style-file reader, like retrieving the original document unchanged.
     * See fray::style::loadStyleFile for validation.
     * @param engineDirectory Directory containing application files.
     * @param defaults Packaged stylesheet for first use.
     * @param css Receives the stylesheet.
     * @return NONE on success, otherwise a file error.
     */
    inline F_err loadButtonStyle(
        const std::filesystem::path& engineDirectory,
        const std::string& defaults,
        std::string& css)
    {
        return loadStyleFile(engineDirectory, buttonFile, defaults, css);
    }
}

#endif
