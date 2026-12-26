/**
 * @file
 * @brief Keeps the selected application database location and other application-owned files on disk.
 * A small location file lets the Engine find the chosen database again, while atomic replacement avoids exposing
 * partially written application files. The helpers validate paths and content, read the selection, and write through
 * a temporary file. Like a labeled address card and its protective sleeve, they preserve the application's choice.
 * See fray::state::readApplicationLocation and fray::state::writeApplicationFile for the two operations.
 */
#ifndef FRAY_APPLICATION_STATE_LOCATION_HPP
#define FRAY_APPLICATION_STATE_LOCATION_HPP

#include <atomic>
#include <cerrno>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

#include "errors.hpp"
#include "logs/log_functions.hpp"

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

namespace fray
{
    namespace state
    {
        /** @brief Name of the Engine-adjacent file identifying the selected application database. */
        inline constexpr const char* applicationLocationFile = "Fray.application-database";

        /**
         * @brief Reads the application's previously selected database path.
         * A separate location file lets the Engine find a database outside its own directory. The helper checks
         * the file and reads a bounded, absolute path, like reading an address from a validated card.
         * See fray::state::writeApplicationLocation for recording the selection.
         * @param directory Engine directory containing the location file.
         * @param result Receives an absolute path, or an empty path when no choice is saved.
         * @return NONE on success, otherwise FAILED_OPEN_STORE.
         */
        inline F_err readApplicationLocation(
            const std::filesystem::path& directory,
            std::filesystem::path& result)
        {
            const auto location = directory / applicationLocationFile;
            std::error_code error;
            const auto status = std::filesystem::symlink_status(location, error);
            if (error == std::errc::no_such_file_or_directory ||
                (!error && status.type() == std::filesystem::file_type::not_found))
            {
                result.clear();
                return errors::NONE;
            }
            if (error || !std::filesystem::is_regular_file(status))
            {
                logs::engineError("Cannot read application database location: invalid file.");
                return errors::FAILED_OPEN_STORE;
            }
            const auto size = std::filesystem::file_size(location, error);
            if (error || size == 0 || size > 32768)
            {
                logs::engineError("Cannot read application database location: invalid file size.");
                return errors::FAILED_OPEN_STORE;
            }
            std::ifstream input(location, std::ios::binary);
            if (!input)
            {
                logs::engineError("Cannot open application database location.");
                return errors::FAILED_OPEN_STORE;
            }
            std::string value(static_cast<std::size_t>(size), '\0');
            input.read(value.data(), static_cast<std::streamsize>(value.size()));
            if (input.gcount() != static_cast<std::streamsize>(value.size()) || input.peek() != std::char_traits<char>::eof() ||
                input.bad() || value.find('\0') != std::string::npos ||
                !std::filesystem::path(value).is_absolute())
            {
                logs::engineError("Cannot read application database location: invalid path.");
                return errors::FAILED_OPEN_STORE;
            }
            result = std::filesystem::path(value);
            return errors::NONE;
        }

        /**
         * @brief Writes an application-owned file without exposing a partially written replacement.
         * A uniquely created temporary file and an atomic filesystem operation protect readers from incomplete
         * contents. The helper validates the name and value, writes and flushes the temporary file, and then
         * replaces or creates the destination, like preparing a new card before swapping it into its sleeve.
         * See fray::state::writeApplicationLocation for one caller.
         *
         * With replaceExisting false, an already existing destination is left untouched and counts as success.
         * @param directory Existing directory containing the file.
         * @param filename Simple file name within the directory.
         * @param value Complete file contents.
         * @param replaceExisting Replace an existing file; otherwise leave it untouched.
         * @return NONE on success, otherwise FAILED_SAVE_STATE.
         */
        inline F_err writeApplicationFile(
            const std::filesystem::path& directory,
            const std::string& filename,
            const std::string& value,
            bool replaceExisting = true)
        {
            if (filename.empty() || std::filesystem::path(filename).filename() != filename ||
                filename == "." || filename == ".." || value.size() > 1024 * 1024 ||
                value.find('\0') != std::string::npos)
            {
                logs::engineError("Cannot save application file: invalid name or contents.");
                return errors::FAILED_SAVE_STATE;
            }
            static std::atomic<unsigned long> sequence{0};
#ifdef _WIN32
            const auto process = GetCurrentProcessId();
#else
            const auto process = getpid();
#endif
            std::filesystem::path temporary;
#ifdef _WIN32
            HANDLE file = INVALID_HANDLE_VALUE;
            for (unsigned attempt = 0; attempt < 64; ++attempt)
            {
                temporary = directory / (std::string(".fray-file.") + std::to_string(process) + "." +
                                         std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                   FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
                if (file != INVALID_HANDLE_VALUE || GetLastError() != ERROR_FILE_EXISTS)
                    break;
            }
            if (file == INVALID_HANDLE_VALUE)
            {
                logs::engineError("Cannot create temporary application file.");
                return errors::FAILED_SAVE_STATE;
            }
            DWORD written = 0;
            const bool wrote = WriteFile(file, value.data(), static_cast<DWORD>(value.size()), &written, nullptr) &&
                               written == value.size() && FlushFileBuffers(file);
            const bool closed = CloseHandle(file);
            bool replaced = false;
            if (wrote && closed)
            {
                replaced = MoveFileExW(temporary.c_str(), (directory / filename).c_str(),
                                       (replaceExisting ? MOVEFILE_REPLACE_EXISTING : 0) | MOVEFILE_WRITE_THROUGH);
                if (!replaced && !replaceExisting &&
                    (GetLastError() == ERROR_FILE_EXISTS || GetLastError() == ERROR_ALREADY_EXISTS))
                    replaced = true;
            }
#else
            int file = -1;
            for (unsigned attempt = 0; attempt < 64; ++attempt)
            {
                temporary = directory / (std::string(".fray-file.") + std::to_string(process) + "." +
                                         std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = ::open(temporary.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                if (file >= 0 || errno != EEXIST)
                    break;
            }
            if (file < 0)
            {
                logs::engineError("Cannot create temporary application file: %s", std::strerror(errno));
                return errors::FAILED_SAVE_STATE;
            }
            std::size_t offset = 0;
            while (offset < value.size())
            {
                const ssize_t count = ::write(file, value.data() + offset, value.size() - offset);
                if (count < 0 && errno == EINTR)
                    continue;
                if (count <= 0)
                    break;
                offset += static_cast<std::size_t>(count);
            }
            const bool wrote = offset == value.size() && fsync(file) == 0;
            const bool closed = ::close(file) == 0;
            bool replaced = false;
            if (wrote && closed)
            {
                if (replaceExisting)
                    replaced = ::rename(temporary.c_str(), (directory / filename).c_str()) == 0;
                else
                    replaced = ::link(temporary.c_str(), (directory / filename).c_str()) == 0 || errno == EEXIST;
            }
#endif
            if (!replaceExisting)
            {
                std::error_code cleanup;
                std::filesystem::remove(temporary, cleanup);
                if (cleanup)
                {
                    logs::engineError("Cannot remove temporary application file: %s", cleanup.message().c_str());
                    return errors::FAILED_SAVE_STATE;
                }
            }
            if (!replaced)
            {
                logs::engineError("Cannot save application file.");
                std::error_code cleanup;
                std::filesystem::remove(temporary, cleanup);
                if (cleanup)
                    logs::engineError("Cannot remove temporary application file: %s", cleanup.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            return errors::NONE;
        }

        /**
         * @brief Records the chosen application database path for future Engine starts.
         * Storing an absolute path prevents later working-directory changes from changing its meaning.
         * The helper validates the path and delegates to the atomic application-file writer, like saving a
         * full address on a replaceable card. See fray::state::readApplicationLocation for loading it.
         * @param directory Engine directory containing the location file.
         * @param database Absolute application database path.
         * @return NONE on success, otherwise FAILED_SAVE_STATE.
         */
        inline F_err writeApplicationLocation(
            const std::filesystem::path& directory,
            const std::filesystem::path& database)
        {
            const std::string value = database.string();
            if (!database.is_absolute() || value.empty() || value.size() > 32768 ||
                value.find('\0') != std::string::npos)
            {
                logs::engineError("Cannot save application database location: invalid path.");
                return errors::FAILED_SAVE_STATE;
            }
            return writeApplicationFile(directory, applicationLocationFile, value);
        }
    }
}

#endif
