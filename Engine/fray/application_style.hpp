/**
 * @file
 * @brief Persists application component variants alongside the Engine.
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
 * @brief Handles persistent application style files.
 * A shared location and validation rules keep stylesheet loading and saving consistent.
 * The helpers read an existing file or write a checked replacement, like maintaining editable recipe copies.
 * See fray::style::loadStyleFile for how the initial copy is created.
 */
namespace fray::style
{
    /** @brief Relative directory of editable basic component styles. */
    inline const std::filesystem::path basicComponentsDirectory = std::filesystem::path("Fray Styles") / "01 Basic Components";
    /** @brief Application-wide native component variant registry. */
    inline constexpr const char* nativeComponentVariantsFile = "fray_native_component_variants.json";
    /** @brief Non-history normal dimensions for the native windows. */
    inline constexpr const char* windowSizesFile = "fray_window_sizes.json";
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
            logs::engineError("Cannot save application style file: invalid directory, filename, or contents.");
            return errors::FAILED_SAVE_STATE;
        }
        const auto directory = engineDirectory / basicComponentsDirectory;
        std::error_code error;
        std::filesystem::create_directories(directory, error);
        if (error || !std::filesystem::is_directory(directory, error) || error)
        {
            logs::engineError("Cannot create application styles directory: %s", error.message().c_str());
            return errors::FAILED_SAVE_STATE;
        }
        const auto status = std::filesystem::symlink_status(directory / filename, error);
        if ((error && error != std::errc::no_such_file_or_directory) ||
            (!error && status.type() != std::filesystem::file_type::not_found &&
             !std::filesystem::is_regular_file(status)))
        {
            logs::engineError("Cannot save application style file: destination is not a regular file.");
            return errors::FAILED_SAVE_STATE;
        }
        return state::writeApplicationFile(directory, filename, css);
    }

    /**
     * @brief Loads an application style file, creating a copy of the defaults when none exists.
     * Starting from packaged defaults provides a usable stylesheet while preserving later edits. The helper
     * checks the path and file contents, creates missing defaults, and reads the complete file, like opening
     * a personal recipe copy or making one from the original. See fray::style::saveStyleFile for edits.
     * @param engineDirectory Directory containing the Engine's application files.
     * @param filename Simple file name within the application styles directory.
     * @param defaults Packaged contents used only when no file exists.
     * @param css Receives the complete saved contents.
     * @param createIfMissing Whether to create defaults when the file is absent.
     * @return NONE on success, otherwise a read or save error.
     */
    inline F_err loadStyleFile(
        const std::filesystem::path& engineDirectory,
        const char* filename,
        const std::string& defaults,
        std::string& css,
        bool createIfMissing = true)
    {
        if (engineDirectory.empty() || !filename || !*filename || std::string(filename) == "." ||
            std::string(filename) == ".." || std::filesystem::path(filename).filename() != filename ||
            defaults.size() > maximumStyleSize || defaults.find('\0') != std::string::npos)
        {
            logs::engineError("Cannot load application style file: invalid directory, filename, or defaults.");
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
                logs::engineError("Cannot load application style file: file is missing.");
                return errors::FAILED_OPEN_STORE;
            }
            const auto directory = file.parent_path();
            error.clear();
            std::filesystem::create_directories(directory, error);
            if (error || !std::filesystem::is_directory(directory, error) || error)
            {
                logs::engineError("Cannot create application styles directory: %s", error.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            const auto result = state::writeApplicationFile(directory, filename, defaults, false);
            if (result != errors::NONE) return result;
            status = std::filesystem::symlink_status(file, error);
        }
        if (error || !std::filesystem::is_regular_file(status))
        {
            logs::engineError("Cannot load application style file: destination is not a regular file.");
            return errors::FAILED_OPEN_STORE;
        }
        const auto size = std::filesystem::file_size(file, error);
        if (error || size > maximumStyleSize)
        {
            logs::engineError("Cannot load application style file: invalid file size.");
            return errors::FAILED_OPEN_STORE;
        }
        std::ifstream input(file, std::ios::binary);
        if (!input)
        {
            logs::engineError("Cannot open application style file.");
            return errors::FAILED_OPEN_STORE;
        }
        std::string value(static_cast<std::size_t>(size), '\0');
        input.read(value.data(), static_cast<std::streamsize>(value.size()));
        if (input.gcount() != static_cast<std::streamsize>(value.size()) ||
            input.peek() != std::char_traits<char>::eof() || input.bad() || value.find('\0') != std::string::npos)
        {
            logs::engineError("Cannot read application style file.");
            return errors::FAILED_OPEN_STORE;
        }
        css = std::move(value);
        return errors::NONE;
    }

}

#endif
