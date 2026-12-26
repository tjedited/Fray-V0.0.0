#ifndef FRAY_APPLICATION_STATE_LOCATION_HPP
#define FRAY_APPLICATION_STATE_LOCATION_HPP

#include <atomic>
#include <cerrno>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

#include "../../core/errors.hpp"
#include "../../logs/log_functions.hpp"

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
        inline constexpr const F_char* applicationLocationFile = "Fray.application-database";

        inline F_err readApplicationLocation(
            const std::filesystem::path& directory, std::filesystem::path& result)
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
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_LOCATION_FILE_INVALID));
                return errors::FAILED_OPEN_STORE;
            }
            const auto size = std::filesystem::file_size(location, error);
            if (error || size == 0 || size > 32768)
            {
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_LOCATION_SIZE_INVALID));
                return errors::FAILED_OPEN_STORE;
            }
            std::ifstream input(location, std::ios::binary);
            if (!input)
            {
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_LOCATION_OPEN_FAILED));
                return errors::FAILED_OPEN_STORE;
            }
            std::string value(static_cast<F_size>(size), '\0');
            input.read(value.data(), static_cast<std::streamsize>(value.size()));
            if (input.gcount() != static_cast<std::streamsize>(value.size()) ||
                input.peek() != std::char_traits<F_char>::eof() || input.bad() ||
                value.find('\0') != std::string::npos ||
                !std::filesystem::path(value).is_absolute())
            {
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_LOCATION_PATH_INVALID));
                return errors::FAILED_OPEN_STORE;
            }
            result = std::filesystem::path(value);
            return errors::NONE;
        }

        inline F_err writeApplicationFile(
            const std::filesystem::path& directory,
            const std::string& filename,
            const std::string& value,
            F_bool replaceExisting = true)
        {
            if (filename.empty() || std::filesystem::path(filename).filename() != filename ||
                filename == "." || filename == ".." || value.size() > 1024 * 1024 ||
                value.find('\0') != std::string::npos)
            {
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_FILE_INPUT_INVALID));
                return errors::FAILED_SAVE_STATE;
            }
            static std::atomic<F_ulong> sequence{0};
#ifdef _WIN32
            const auto process = GetCurrentProcessId();
#else
            const auto process = getpid();
#endif
            std::filesystem::path temporary;
#ifdef _WIN32
            HANDLE file = INVALID_HANDLE_VALUE;
            for (F_ulong attempt = 0; attempt < 64; ++attempt)
            {
                temporary = directory / (std::string(".fray-file.") + std::to_string(process) +
                                         "." + std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = CreateFileW(temporary.c_str(),
                                   GENERIC_WRITE,
                                   0,
                                   nullptr,
                                   CREATE_NEW,
                                   FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
                                   nullptr);
                if (file != INVALID_HANDLE_VALUE || GetLastError() != ERROR_FILE_EXISTS)
                    break;
            }
            if (file == INVALID_HANDLE_VALUE)
            {
                logs::engineError("%s",
                                  errors::description(errors::APPLICATION_TEMPORARY_CREATE_FAILED));
                return errors::FAILED_SAVE_STATE;
            }
            DWORD written = 0;
            const F_bool wrote =
                WriteFile(
                    file, value.data(), static_cast<DWORD>(value.size()), &written, nullptr) &&
                written == value.size() && FlushFileBuffers(file);
            const F_bool closed = CloseHandle(file);
            F_bool replaced = false;
            if (wrote && closed)
            {
                replaced = MoveFileExW(temporary.c_str(),
                                       (directory / filename).c_str(),
                                       (replaceExisting ? MOVEFILE_REPLACE_EXISTING : 0) |
                                           MOVEFILE_WRITE_THROUGH);
                if (!replaced && !replaceExisting &&
                    (GetLastError() == ERROR_FILE_EXISTS || GetLastError() == ERROR_ALREADY_EXISTS))
                    replaced = true;
            }
#else
            F_long file = -1;
            for (F_ulong attempt = 0; attempt < 64; ++attempt)
            {
                temporary = directory / (std::string(".fray-file.") + std::to_string(process) +
                                         "." + std::to_string(sequence.fetch_add(1)) + ".tmp");
                file = ::open(temporary.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                if (file >= 0 || errno != EEXIST)
                    break;
            }
            if (file < 0)
            {
                logs::engineError("%s %s",
                                  errors::description(errors::APPLICATION_TEMPORARY_CREATE_FAILED),
                                  std::strerror(errno));
                return errors::FAILED_SAVE_STATE;
            }
            F_size offset = 0;
            while (offset < value.size())
            {
                const ssize_t count = ::write(file, value.data() + offset, value.size() - offset);
                if (count < 0 && errno == EINTR)
                    continue;
                if (count <= 0)
                    break;
                offset += static_cast<F_size>(count);
            }
            const F_bool wrote = offset == value.size() && fsync(file) == 0;
            const F_bool closed = ::close(file) == 0;
            F_bool replaced = false;
            if (wrote && closed)
            {
                if (replaceExisting)
                    replaced = ::rename(temporary.c_str(), (directory / filename).c_str()) == 0;
                else
                    replaced = ::link(temporary.c_str(), (directory / filename).c_str()) == 0 ||
                               errno == EEXIST;
            }
#endif
            if (!replaceExisting)
            {
                std::error_code cleanup;
                std::filesystem::remove(temporary, cleanup);
                if (cleanup)
                {
                    logs::engineError(
                        "%s %s",
                        errors::description(errors::APPLICATION_TEMPORARY_REMOVE_FAILED),
                        cleanup.message().c_str());
                    return errors::FAILED_SAVE_STATE;
                }
            }
            if (!replaced)
            {
                logs::engineError("%s", errors::description(errors::APPLICATION_FILE_SAVE_FAILED));
                std::error_code cleanup;
                std::filesystem::remove(temporary, cleanup);
                if (cleanup)
                    logs::engineError(
                        "%s %s",
                        errors::description(errors::APPLICATION_TEMPORARY_REMOVE_FAILED),
                        cleanup.message().c_str());
                return errors::FAILED_SAVE_STATE;
            }
            return errors::NONE;
        }

        inline F_err writeApplicationLocation(
            const std::filesystem::path& directory, const std::filesystem::path& database)
        {
            const std::string value = database.string();
            if (!database.is_absolute() || value.empty() || value.size() > 32768 ||
                value.find('\0') != std::string::npos)
            {
                logs::engineError(
                    "%s", errors::description(errors::APPLICATION_LOCATION_SAVE_PATH_INVALID));
                return errors::FAILED_SAVE_STATE;
            }
            ERR(writeApplicationFile(directory, applicationLocationFile, value));
            return errors::NONE;
        }
    } // namespace state
} // namespace fray

#endif
