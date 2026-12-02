#ifndef FRAY_APPLICATION_STATE_LOCATION_HPP
#define FRAY_APPLICATION_STATE_LOCATION_HPP

#include <atomic>
#include <cerrno>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

#include "errors.hpp"
#include "log_manager.hpp"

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
         * @brief Reads the selected application database path, if one has been recorded.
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
                log::engineError("Cannot read application database location: invalid file.");
                return errors::FAILED_OPEN_STORE;
            }
            const auto size = std::filesystem::file_size(location, error);
            if (error || size == 0 || size > 32768)
            {
                log::engineError("Cannot read application database location: invalid file size.");
                return errors::FAILED_OPEN_STORE;
            }
            std::ifstream input(location, std::ios::binary);
            if (!input)
            {
                log::engineError("Cannot open application database location.");
                return errors::FAILED_OPEN_STORE;
            }
            std::string value(static_cast<std::size_t>(size), '\0');
            input.read(value.data(), static_cast<std::streamsize>(value.size()));
            if (input.gcount() != static_cast<std::streamsize>(value.size()) || input.peek() != std::char_traits<char>::eof() ||
                input.bad() || value.find('\0') != std::string::npos ||
                !std::filesystem::path(value).is_absolute())
            {
                log::engineError("Cannot read application database location: invalid path.");
                return errors::FAILED_OPEN_STORE;
            }
            result = std::filesystem::path(value);
            return errors::NONE;
        }

        /**
         * @brief Atomically records the selected application database path.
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
                log::engineError("Cannot save application database location: invalid path.");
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
                temporary = directory / (std::string(".Fray.application-database.") + std::to_string(process) + "." +
                                         std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                                   FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
                if (file != INVALID_HANDLE_VALUE || GetLastError() != ERROR_FILE_EXISTS)
                    break;
            }
            if (file == INVALID_HANDLE_VALUE)
            {
                log::engineError("Cannot create temporary application database location.");
                return errors::FAILED_SAVE_STATE;
            }
            DWORD written = 0;
            const bool wrote = WriteFile(file, value.data(), static_cast<DWORD>(value.size()), &written, nullptr) &&
                               written == value.size() && FlushFileBuffers(file);
            const bool closed = CloseHandle(file);
            const bool replaced = wrote && closed &&
                MoveFileExW(temporary.c_str(), (directory / applicationLocationFile).c_str(),
                            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
#else
            int file = -1;
            for (unsigned attempt = 0; attempt < 64; ++attempt)
            {
                temporary = directory / (std::string(".Fray.application-database.") + std::to_string(process) + "." +
                                         std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = ::open(temporary.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                if (file >= 0 || errno != EEXIST)
                    break;
            }
            if (file < 0)
            {
                log::engineError("Cannot create temporary application database location: %s", std::strerror(errno));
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
            const bool replaced = wrote && closed &&
                ::rename(temporary.c_str(), (directory / applicationLocationFile).c_str()) == 0;
#endif
            if (!replaced)
            {
                log::engineError("Cannot save application database location.");
                std::error_code cleanup;
                std::filesystem::remove(temporary, cleanup);
                if (cleanup)
                    log::engineError("Cannot remove temporary database location: %s", cleanup.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            return errors::NONE;
        }
    }
}

#endif
