#ifndef FRAY_FILE_MANAGER_HPP
#define FRAY_FILE_MANAGER_HPP

#include <cstdlib>
#include <cerrno>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <memory>
#include <set>
#include <string>
#include <system_error>
#include <vector>

#include <zip.h>

#include "../core/errors.hpp"
#include "../logs/log_functions.hpp"

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <share.h>
#include <sys/stat.h>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/syscall.h>
#include <linux/fs.h>
#endif
#endif

namespace fray
{
    namespace state
    {
        class StateManager;
    }
} // namespace fray
namespace fray
{
    namespace projects
    {
        class ProjectManager;
    }
} // namespace fray

namespace fray
{
    namespace files
    {
        enum class ConflictChoice
        {
            Ask,
            Archive,
            Folder
        };
        enum class OpenMode
        {
            OpenOrCreate,
            CreateNew,
            OpenExisting,
            OpenSelected,
            CreateInFolder,
            CreateInFolderResolve
        };

        class FileManager
        {
            private:
            friend class fray::state::StateManager;
            friend class fray::projects::ProjectManager;
            std::filesystem::path _archive;
            std::filesystem::path _workspace;
            std::string _name;
            std::string _databaseFile;
            F_bool _existingDatabase = false;
            F_bool _archiveExists = false;
            F_bool _extracted = false;
            struct ProjectLock
            {
#ifdef _WIN32
                HANDLE handle = INVALID_HANDLE_VALUE;
#else
                int handle = -1;
#endif
                std::filesystem::path path;
            };
            ProjectLock _lock;
            ProjectLock _extraLock;
            std::filesystem::path _conflictSource;
            std::filesystem::path _conflictDestination;
            std::string _conflictName;
            F_bool _conflictFolder = false;
            unsigned _users = 0;
            std::shared_ptr<int> _lifetime = std::make_shared<int>(0);

            static F_bool safeRelative(
                const std::string& name)
            {
                if (name.empty() || name.find('\0') != std::string::npos ||
                    name.find('\\') != std::string::npos || name.find(':') != std::string::npos)
                    return false;
                const std::filesystem::path path(name);
                if (path.is_absolute() || path.has_root_name() || path.has_root_directory())
                    return false;
                for (const auto& part : path)
                    if (part == "." || part == "..")
                        return false;
                return true;
            }

            F_bool lockProject(
                const std::filesystem::path& archive, ProjectLock& lock)
            {
                auto lockPath = archive;
                lockPath.replace_extension(".lock");
#ifdef _WIN32
                lock.handle = CreateFileW(lockPath.c_str(),
                                          GENERIC_READ | GENERIC_WRITE | DELETE,
                                          0,
                                          nullptr,
                                          OPEN_ALWAYS,
                                          FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
                                          nullptr);
                if (lock.handle != INVALID_HANDLE_VALUE)
                {
                    BY_HANDLE_FILE_INFORMATION info;
                    if (!GetFileInformationByHandle(lock.handle, &info) ||
                        (info.dwFileAttributes &
                         (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) ||
                        info.nFileSizeHigh != 0 || info.nFileSizeLow != 0)
                    {
                        CloseHandle(lock.handle);
                        lock.handle = INVALID_HANDLE_VALUE;
                    }
                }
                if (lock.handle == INVALID_HANDLE_VALUE)
#else
                lock.handle = ::open(lockPath.c_str(), O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
                if (lock.handle >= 0 && flock(lock.handle, LOCK_EX | LOCK_NB) != 0)
                {
                    ::close(lock.handle);
                    lock.handle = -1;
                }
                if (lock.handle >= 0)
                {
                    // A previous owner may have unlinked this inode before we acquired it.
                    struct stat descriptor, pathStatus;
                    if (fstat(lock.handle, &descriptor) != 0 ||
                        lstat(lockPath.c_str(), &pathStatus) != 0 ||
                        descriptor.st_dev != pathStatus.st_dev ||
                        descriptor.st_ino != pathStatus.st_ino || !S_ISREG(pathStatus.st_mode) ||
                        descriptor.st_size != 0)
                    {
                        ::close(lock.handle);
                        lock.handle = -1;
                    }
                }
                if (lock.handle < 0)
#endif
                {
                    fray::logs::engineError("%s: %s",
                                            errors::description(errors::FILE_CANNOT_LOCK_PROJECT),
                                            lockPath.string().c_str());
                    return false;
                }
                lock.path = lockPath;
                return true;
            }

#ifndef _WIN32
            static F_bool lockIntact(
                const ProjectLock& lock)
            {
                struct stat descriptor, pathStatus;
                return lock.handle >= 0 && fstat(lock.handle, &descriptor) == 0 &&
                       lstat(lock.path.c_str(), &pathStatus) == 0 &&
                       descriptor.st_dev == pathStatus.st_dev &&
                       descriptor.st_ino == pathStatus.st_ino && S_ISREG(pathStatus.st_mode) &&
                       descriptor.st_size == 0;
            }
#endif

            F_void restoreLock()
            {
#ifndef _WIN32
                if (_lock.handle < 0 || _archive.empty() || lockIntact(_lock))
                    return;
                ::close(_lock.handle);
                _lock = ProjectLock();
                if (lockProject(_archive, _lock))
                    fray::logs::engineInfo("Project lock was missing and has been recreated.");
#endif
            }

            static F_bool unlockProject(
                ProjectLock& lock)
            {
#ifdef _WIN32
                if (lock.handle == INVALID_HANDLE_VALUE)
                    return true;
                FILE_DISPOSITION_INFO disposition = {TRUE};
                if (!SetFileInformationByHandle(
                        lock.handle, FileDispositionInfo, &disposition, sizeof(disposition)))
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_REMOVE_PROJECT_LOCK),
                        lock.path.string().c_str());
                    return false;
                }
                if (!CloseHandle(lock.handle))
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_RELEASE_PROJECT_LOCK),
                        lock.path.string().c_str());
                    return false;
                }
                lock.handle = INVALID_HANDLE_VALUE;
#else
                if (lock.handle < 0)
                    return true;
                // A lock that was renamed or deleted by the user is no longer ours to remove.
                if (lockIntact(lock) && ::unlink(lock.path.c_str()) != 0)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_REMOVE_PROJECT_LOCK),
                        lock.path.string().c_str());
                    return false;
                }
                ::close(lock.handle);
                lock.handle = -1;
#endif
                lock.path.clear();
                return true;
            }

            F_bool reset()
            {
                if (!unlockProject(_extraLock) || !unlockProject(_lock))
                    return false;
                _archive.clear();
                _workspace.clear();
                _name.clear();
                _databaseFile.clear();
                _existingDatabase = false;
                _archiveExists = false;
                _extracted = false;
                _conflictSource.clear();
                _conflictDestination.clear();
                _conflictName.clear();
                return true;
            }

            F_bool rollbackConflict()
            {
                if (_conflictSource.empty())
                    return true;
                const F_bool databaseRestored =
                    _conflictFolder
                        ? renameFolderDatabase(_conflictDestination, _conflictName, _name)
                        : renameArchiveDatabase(_conflictDestination, _conflictName, _name);
                if (!databaseRestored)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_RESTORE_THE_UNSELECTED_PROJECT_S));
                    return false;
                }
                if (!renameExclusive(_conflictDestination, _conflictSource))
                {
                    const F_bool reverted =
                        _conflictFolder
                            ? renameFolderDatabase(_conflictDestination, _name, _conflictName)
                            : renameArchiveDatabase(_conflictDestination, _name, _conflictName);
                    if (!reverted)
                        fray::logs::engineError(
                            "%s",
                            errors::description(errors::FILE_CANNOT_RESTORE_THE_RENAMED_PROJECT_S));
                    fray::logs::engineError(
                        "%s: %s.",
                        errors::description(errors::FILE_CANNOT_RESTORE_THE_UNSELECTED_PROJECT_TO),
                        _conflictSource.string().c_str());
                    return false;
                }
                _conflictSource.clear();
                _conflictDestination.clear();
                _conflictName.clear();
                return true;
            }

            F_bool commitConflict()
            {
                if (!unlockProject(_extraLock))
                    return false;
                _conflictSource.clear();
                _conflictDestination.clear();
                _conflictName.clear();
                return true;
            }

            F_bool snapshotDatabase(
                const std::string& stem)
            {
                const auto database = _workspace / (stem + ".sqlite");
                F_bool exists;
                if (!pathExists(database, exists))
                    return false;
                if (!exists)
                    return true;
                const std::time_t now = std::time(nullptr);
                std::tm local{};
#ifdef _WIN32
                localtime_s(&local, &now);
#else
                localtime_r(&now, &local);
#endif
                F_char stamp[16];
                std::strftime(stamp, sizeof(stamp), "%Y%m%d%H%M%S", &local);
                const auto folder = _workspace / "snapshots";
                std::error_code error;
                std::filesystem::create_directory(folder, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_CREATE_SNAPSHOTS_FOLDER),
                        error.message().c_str());
                    return false;
                }
                auto target = folder / (stem + "-" + stamp + ".sqlite");
                for (unsigned number = 1;; ++number)
                {
                    if (!pathExists(target, exists))
                        return false;
                    if (!exists)
                        break;
                    target =
                        folder / (stem + "-" + stamp + "-" + std::to_string(number) + ".sqlite");
                }
                std::filesystem::copy_file(
                    database, target, std::filesystem::copy_options::none, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_SNAPSHOT_PROJECT_DATABASE),
                        error.message().c_str());
                    return false;
                }
                return true;
            }

            F_void removeArchive()
            {
                if (!_archiveExists)
                    return;
                std::error_code error;
                std::filesystem::remove(_archive, error);
                if (error)
                    fray::logs::engineError("%s %s while the project is open: %s",
                                            errors::description(errors::FILE_CANNOT_REMOVE),
                                            _archive.string().c_str(),
                                            error.message().c_str());
                else
                    _archiveExists = false;
            }

            F_bool acquireRename(
                const std::string& newName, ProjectLock& lock)
            {
                restoreLock();
                const auto newArchive = _archive.parent_path() / (newName + ".fry");
                F_bool exists;
                if (!pathExists(newArchive, exists))
                    return false;
                if (exists)
                {
                    fray::logs::engineError("%s %s already exists.",
                                            errors::description(errors::FILE_CANNOT_RENAME_PROJECT),
                                            newArchive.string().c_str());
                    return false;
                }
                return lockProject(newArchive, lock);
            }

            F_void commitRename(
                const std::string& newName,
                const std::filesystem::path& workspace,
                ProjectLock& lock)
            {
                ProjectLock previous = _lock;
                _lock = lock;
                lock = ProjectLock();
                _name = newName;
                _workspace = workspace;
                _archive = _archive.parent_path() / (newName + ".fry");
                if (!unlockProject(previous))
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_THE_PREVIOUS_PROJECT_LOCK_COULD_NOT));
            }

            static F_bool pathExists(
                const std::filesystem::path& path, F_bool& exists)
            {
                std::error_code error;
                const auto status = std::filesystem::symlink_status(path, error);
                if (error && error != std::errc::no_such_file_or_directory)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_INSPECT_PROJECT_PATH),
                        error.message().c_str());
                    return false;
                }
                exists = status.type() != std::filesystem::file_type::not_found;
                return true;
            }

            static F_bool unusedPath(
                const std::filesystem::path& parent,
                const std::string& stem,
                std::filesystem::path& output)
            {
                for (unsigned i = 1; i < 100000; ++i)
                {
                    const auto candidate = parent / (stem + "-" + std::to_string(i));
                    F_bool folderExists, archiveExists;
                    if (!pathExists(candidate, folderExists) ||
                        !pathExists(candidate.string() + ".fry", archiveExists))
                        return false;
                    if (!folderExists && !archiveExists)
                    {
                        output = candidate;
                        return true;
                    }
                }
                fray::logs::engineError(
                    "%s", errors::description(errors::FILE_CANNOT_FIND_AN_UNUSED_PROJECT_PATH));
                return false;
            }

            static F_bool renameExclusive(
                const std::filesystem::path& from, const std::filesystem::path& to)
            {
#ifdef _WIN32
                if (MoveFileW(from.c_str(), to.c_str()) != 0)
                    return true;
                const std::error_code error(static_cast<int>(GetLastError()),
                                            std::system_category());
#elif defined(__APPLE__)
                if (::renamex_np(from.c_str(), to.c_str(), RENAME_EXCL) == 0)
                    return true;
                const std::error_code error(errno, std::generic_category());
#elif defined(__linux__)
                if (::syscall(SYS_renameat2,
                              AT_FDCWD,
                              from.c_str(),
                              AT_FDCWD,
                              to.c_str(),
                              RENAME_NOREPLACE) == 0)
                    return true;
                const std::error_code error(errno, std::generic_category());
#else
                const std::error_code error =
                    std::make_error_code(std::errc::operation_not_supported);
#endif
                fray::logs::engineError("%s %s to %s: %s",
                                        errors::description(errors::FILE_CANNOT_RENAME),
                                        from.string().c_str(),
                                        to.string().c_str(),
                                        error.message().c_str());
                return false;
            }

            static F_bool renameFolderDatabase(
                const std::filesystem::path& folder,
                const std::string& oldName,
                const std::string& newName)
            {
                std::vector<std::pair<std::filesystem::path, std::filesystem::path>> renamed;
                for (const F_char* suffix :
                     {".sqlite", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal"})
                {
                    const auto from = folder / (oldName + suffix);
                    const auto to = folder / (newName + suffix);
                    F_bool exists, destinationExists;
                    if (!pathExists(from, exists) || !pathExists(to, destinationExists))
                        return false;
                    if (exists && destinationExists)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_RENAME_PROJECT_DATABASE_DESTINATION_ALREADY),
                            to.string().c_str());
                        return false;
                    }
                    if (exists)
                        renamed.emplace_back(from, to);
                }
                F_size completed = 0;
                for (; completed < renamed.size(); ++completed)
                {
                    if (!renameExclusive(renamed[completed].first, renamed[completed].second))
                    {
                        while (completed > 0)
                        {
                            --completed;
                            if (!renameExclusive(renamed[completed].second,
                                                 renamed[completed].first))
                                fray::logs::engineError(
                                    "%s",
                                    errors::description(
                                        errors::FILE_COULD_NOT_RESTORE_A_RENAMED_PROJECT));
                        }
                        return false;
                    }
                }
                return true;
            }

            static F_bool renameArchiveDatabase(
                const std::filesystem::path& path,
                const std::string& oldName,
                const std::string& newName)
            {
                int error = 0;
                zip_t* archive = zip_open(path.string().c_str(), ZIP_CHECKCONS, &error);
                if (!archive)
                {
                    if (error == ZIP_ER_NOZIP || error == ZIP_ER_INCONS || error == ZIP_ER_EOF)
                    {
                        fray::logs::engineInfo("Unselected file is not a readable ZIP; leaving its "
                                               "contents unchanged: %s",
                                               path.string().c_str());
                        return true;
                    }
                    fray::logs::engineError(
                        "%s%d).",
                        errors::description(errors::FILE_CANNOT_OPEN_RENAMED_PROJECT_ARCHIVE_ZIP),
                        error);
                    return false;
                }
                F_bool changed = false;
                for (const F_char* suffix :
                     {".sqlite", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal"})
                {
                    const std::string from = oldName + suffix;
                    const std::string to = newName + suffix;
                    const zip_int64_t index = zip_name_locate(archive, from.c_str(), 0);
                    if (index < 0)
                    {
                        if (zip_error_code_zip(zip_get_error(archive)) == ZIP_ER_NOENT)
                            continue;
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_INSPECT_RENAMED_PROJECT_ARCHIVE),
                            zip_strerror(archive));
                        zip_discard(archive);
                        return false;
                    }
                    if (zip_name_locate(archive, to.c_str(), 0) >= 0)
                    {
                        fray::logs::engineError(
                            "%s destination already exists: %s",
                            errors::description(
                                errors::FILE_CANNOT_RENAME_ARCHIVED_PROJECT_DATABASE),
                            to.c_str());
                        zip_discard(archive);
                        return false;
                    }
                    if (zip_error_code_zip(zip_get_error(archive)) != ZIP_ER_NOENT)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_INSPECT_RENAMED_PROJECT_ARCHIVE),
                            zip_strerror(archive));
                        zip_discard(archive);
                        return false;
                    }
                    if (zip_file_rename(archive,
                                        static_cast<zip_uint64_t>(index),
                                        to.c_str(),
                                        ZIP_FL_ENC_UTF_8) != 0)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_RENAME_ARCHIVED_PROJECT_DATABASE),
                            zip_strerror(archive));
                        zip_discard(archive);
                        return false;
                    }
                    changed = true;
                }
                if (!changed)
                {
                    zip_discard(archive);
                    return true;
                }
                if (zip_close(archive) != 0)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_UPDATE_RENAMED_PROJECT_ARCHIVE),
                        zip_strerror(archive));
                    zip_discard(archive);
                    return false;
                }
                return true;
            }

            F_bool extract()
            {
                int error = 0;
                zip_t* archive =
                    zip_open(_archive.string().c_str(), ZIP_RDONLY | ZIP_CHECKCONS, &error);
                if (!archive)
                {
                    fray::logs::engineError(
                        "%s%d).",
                        errors::description(errors::FILE_CANNOT_OPEN_PROJECT_ARCHIVE_ZIP_ERROR),
                        error);
                    return false;
                }
                std::error_code fsError;
                if (!std::filesystem::create_directory(_workspace, fsError))
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_CREATE_PROJECT_FOLDER),
                        fsError.message().c_str());
                    zip_discard(archive);
                    return false;
                }
                F_bool ok = true;
                std::set<std::string> paths;
                const zip_int64_t entries = zip_get_num_entries(archive, 0);
                if (entries < 0)
                    ok = false;
                for (zip_uint64_t i = 0; ok && i < static_cast<zip_uint64_t>(entries); ++i)
                {
                    const F_char* raw = zip_get_name(archive, i, 0);
                    const std::string name = raw == nullptr ? "" : raw;
                    zip_uint8_t system = 0;
                    zip_uint32_t attributes = 0;
                    if (!safeRelative(name) || !paths.insert(name).second ||
                        zip_file_get_external_attributes(archive, i, 0, &system, &attributes) != 0)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_INVALID_PROJECT_ARCHIVE_ENTRY),
                            name.c_str());
                        ok = false;
                        break;
                    }
                    const unsigned type =
                        system == ZIP_OPSYS_UNIX ? (attributes >> 16) & 0170000 : 0;
                    const F_bool directory = name.back() == '/';
                    if ((type != 0 && type != 0100000 && type != 0040000) ||
                        (type == 0040000 && !directory) || (type == 0100000 && directory))
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_UNSUPPORTED_PROJECT_ARCHIVE_ENTRY),
                            name.c_str());
                        ok = false;
                        break;
                    }
                    const auto destination = _workspace / std::filesystem::path(name);
                    if (directory)
                    {
                        std::filesystem::create_directories(destination, fsError);
                        ok = !fsError;
                        continue;
                    }
                    std::filesystem::create_directories(destination.parent_path(), fsError);
                    if (fsError || std::filesystem::exists(destination, fsError) || fsError)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_CANNOT_EXTRACT_PROJECT_ENTRY),
                            name.c_str());
                        ok = false;
                        break;
                    }
                    zip_file_t* entry = zip_fopen_index(archive, i, 0);
                    if (!entry)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_CANNOT_READ_PROJECT_ENTRY),
                            name.c_str());
                        ok = false;
                        break;
                    }
                    std::ofstream output(destination, std::ios::binary | std::ios::trunc);
                    F_char buffer[65536];
                    zip_int64_t count = -1;
                    while (output && (count = zip_fread(entry, buffer, sizeof(buffer))) > 0)
                        output.write(buffer, count);
                    output.close();
                    const int closed = zip_fclose(entry);
                    if (count < 0 || !output || closed != 0)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_CANNOT_EXTRACT_PROJECT_ENTRY),
                            name.c_str());
                        ok = false;
                    }
                }
                if (!ok && fsError)
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_EXTRACT_PROJECT),
                        fsError.message().c_str());
                zip_discard(archive);
                if (!ok)
                {
                    std::filesystem::remove_all(_workspace, fsError);
                    if (fsError)
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_REMOVE_INCOMPLETE_PROJECT_FOLDER),
                            fsError.message().c_str());
                }
                return ok;
            }

            public:
            FileManager() = default;
            FileManager(
                const FileManager&) = delete;
            FileManager& operator=(
                const FileManager&) = delete;

            ~FileManager()
            {
                if (_users != 0)
                    fray::logs::engineError(
                        "%s",
                        errors::description(
                            errors::FILE_FILE_MANAGER_DESTROYED_WHILE_STATE_MANAGERS));
                _lifetime.reset();
                if (!reset())
                {
#ifdef _WIN32
                    if (_extraLock.handle != INVALID_HANDLE_VALUE)
                        CloseHandle(_extraLock.handle);
                    if (_lock.handle != INVALID_HANDLE_VALUE)
                        CloseHandle(_lock.handle);
#else
                    if (_extraLock.handle >= 0)
                        ::close(_extraLock.handle);
                    if (_lock.handle >= 0)
                        ::close(_lock.handle);
#endif
                }
            }

            F_bool isOpen() const
            {
                return !_workspace.empty();
            }
            const std::string& projectName() const
            {
                return _name;
            }
            std::string databaseFileName() const
            {
                return _databaseFile.empty() ? _name + ".sqlite" : _databaseFile;
            }
            F_bool requiresExistingDatabase() const
            {
                return _existingDatabase;
            }
            const std::filesystem::path& workingDirectory() const
            {
                return _workspace;
            }
            const std::filesystem::path& archivePath() const
            {
                return _archive;
            }

            F_err openDirectory(
                const std::filesystem::path& directory, const std::string& name)
            {
                if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() ||
                    directory.empty() || directory.string().find('\0') != std::string::npos ||
                    !safeRelative(name) || name.find('/') != std::string::npos)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(
                            errors::FILE_CANNOT_OPEN_STATE_DIRECTORY_INVALID_DIRECTORY));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                std::error_code error;
                const auto resolved = std::filesystem::canonical(directory, error);
                if (error || !std::filesystem::is_directory(resolved, error) || error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_OPEN_STATE_DIRECTORY),
                        directory.string().c_str());
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (!lockProject(resolved / (name + ".sqlite.lock"), _lock))
                    return fray::errors::FAILED_OPEN_PROJECT;
                _workspace = resolved;
                _name = name;
                _databaseFile = name + ".sqlite";
                return fray::errors::NONE;
            }

            F_err openDatabase(
                const std::filesystem::path& path)
            {
                if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() || path.empty() ||
                    path.string().find('\0') != std::string::npos ||
                    !safeRelative(path.filename().string()))
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_OPEN_DATABASE_FILE_INVALID_PATH));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                std::error_code error;
                const auto status = std::filesystem::symlink_status(path, error);
                if (error || !std::filesystem::is_regular_file(status))
                {
                    fray::logs::engineError(
                        "%s", errors::description(errors::FILE_CANNOT_OPEN_DATABASE_FILE_NOT_AN));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                const auto parent = std::filesystem::canonical(
                    path.parent_path().empty() ? std::filesystem::path(".") : path.parent_path(),
                    error);
                if (error || !std::filesystem::is_directory(parent, error) || error)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_OPEN_DATABASE_FILE_INVALID_PARENT));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                const auto filename = path.filename().string();
                if (!lockProject(parent / (filename + ".lock"), _lock))
                    return fray::errors::FAILED_OPEN_PROJECT;
                _workspace = parent;
                _name = path.stem().string();
                _databaseFile = filename;
                _existingDatabase = true;
                return fray::errors::NONE;
            }

            F_err filePath(
                const std::string& name, std::filesystem::path& result) const
            {
                if (!isOpen() || !safeRelative(name))
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_ACCESS_PROJECT_FILE_PROJECT_IS));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                std::filesystem::path current = _workspace;
                for (const auto& part : std::filesystem::path(name))
                {
                    current /= part;
                    std::error_code error;
                    const auto status = std::filesystem::symlink_status(current, error);
                    if ((error && error != std::errc::no_such_file_or_directory) ||
                        std::filesystem::is_symlink(status))
                    {
                        fray::logs::engineError(
                            "%s",
                            errors::description(
                                errors::FILE_CANNOT_ACCESS_PROJECT_FILE_INVALID_OR));
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                }
                result = current;
                return fray::errors::NONE;
            }

            F_err open(
                const std::string& path,
                ConflictChoice choice = ConflictChoice::Ask,
                OpenMode mode = OpenMode::OpenOrCreate,
                F_bool deferConflictCommit = false)
            {
                if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() || path.empty() ||
                    path.find('\0') != std::string::npos)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_OPEN_PROJECT_INVALID_PATH_OR));
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                std::error_code error;
                auto input = std::filesystem::weakly_canonical(path, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_RESOLVE_PROJECT_PATH),
                        error.message().c_str());
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (input.filename().empty() && input != input.root_path())
                    input = input.parent_path();
                const F_bool inputArchive = input.extension() == ".fry";
                _name = inputArchive ? input.stem().string() : input.filename().string();
                if (_name.empty() || _name == "." || _name == "..")
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_OPEN_PROJECT_INVALID_PROJECT_NAME));
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                const auto parent = input.parent_path();
                const auto originalArchive = inputArchive ? input : parent / (_name + ".fry");
                const auto originalFolder = inputArchive ? parent / _name : input;
                F_bool hasArchive = std::filesystem::exists(originalArchive, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_INSPECT_PROJECT_ARCHIVE),
                        error.message().c_str());
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                F_bool hasFolder = std::filesystem::exists(originalFolder, error);
                if (error || (hasFolder && !std::filesystem::is_directory(originalFolder, error)))
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_INSPECT_PROJECT_FOLDER),
                        error.message().c_str());
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (hasFolder && std::filesystem::is_symlink(
                                     std::filesystem::symlink_status(originalFolder, error)))
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_OPEN_A_SYMBOLIC_LINK_PROJECT));
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_INSPECT_PROJECT_FOLDER),
                        error.message().c_str());
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (hasArchive && hasFolder &&
                    ((choice == ConflictChoice::Ask && mode != OpenMode::CreateNew) ||
                     mode == OpenMode::OpenSelected || mode == OpenMode::CreateInFolder))
                {
                    reset();
                    return fray::errors::PROJECT_CONFLICT;
                }
                if (!lockProject(originalArchive, _lock))
                {
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                hasArchive = std::filesystem::exists(originalArchive, error);
                if (!error)
                    hasFolder = std::filesystem::exists(originalFolder, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_INSPECT_PROJECT_AFTER_LOCKING),
                        error.message().c_str());
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                if (mode == OpenMode::CreateNew && (hasArchive || hasFolder))
                {
                    const F_err result = hasArchive && hasFolder ? errors::PROJECT_BOTH_EXIST
                                         : hasArchive            ? errors::PROJECT_ARCHIVE_EXISTS
                                                                 : errors::PROJECT_FOLDER_EXISTS;
                    reset();
                    return result;
                }
                if ((mode == OpenMode::OpenExisting || mode == OpenMode::OpenSelected) &&
                    ((!hasFolder && !hasArchive) ||
                     (choice == ConflictChoice::Archive && !hasArchive) ||
                     (choice == ConflictChoice::Folder && !hasFolder)))
                {
                    reset();
                    return errors::PROJECT_NOT_FOUND;
                }
                if ((mode == OpenMode::CreateInFolder || mode == OpenMode::CreateInFolderResolve) &&
                    !hasFolder)
                {
                    reset();
                    return errors::PROJECT_NOT_FOUND;
                }
                if (hasArchive && hasFolder &&
                    (choice == ConflictChoice::Ask || mode == OpenMode::OpenSelected ||
                     mode == OpenMode::CreateInFolder))
                {
                    reset();
                    return fray::errors::PROJECT_CONFLICT;
                }
                const F_bool useArchive =
                    hasArchive && (!hasFolder || choice == ConflictChoice::Archive);
                _archive = originalArchive;
                _archiveExists = hasArchive;
                _workspace = originalFolder;
                if (hasArchive && hasFolder)
                {
                    std::filesystem::path extra;
                    if (!unusedPath(parent, _name + "-unselected", extra) ||
                        !lockProject(extra.string() + ".fry", _extraLock))
                    {
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    const std::string newName = extra.filename().string();
                    const auto source = useArchive ? originalFolder : originalArchive;
                    const std::filesystem::path destination =
                        useArchive ? extra : std::filesystem::path(extra.string() + ".fry");
                    F_bool folderExists, archiveExists;
                    if (!pathExists(extra, folderExists) ||
                        !pathExists(extra.string() + ".fry", archiveExists) || folderExists ||
                        archiveExists || !renameExclusive(source, destination))
                    {
                        fray::logs::engineError(
                            "%s",
                            errors::description(
                                errors::FILE_CANNOT_RESOLVE_PROJECT_NAMING_CONFLICT));
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    const F_bool renamedDatabase =
                        useArchive ? renameFolderDatabase(destination, _name, newName)
                                   : renameArchiveDatabase(destination, _name, newName);
                    if (!renamedDatabase)
                    {
                        if (!renameExclusive(destination, source))
                            fray::logs::engineError(
                                "%s",
                                errors::description(
                                    errors::FILE_COULD_NOT_RESTORE_THE_ORIGINAL_PROJECT));
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    fray::logs::engineInfo(
                        "Renamed %s to %s", source.string().c_str(), destination.string().c_str());
                    _conflictSource = source;
                    _conflictDestination = destination;
                    _conflictName = newName;
                    _conflictFolder = useArchive;
                    if (!deferConflictCommit && !commitConflict())
                    {
                        rollbackConflict();
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (useArchive)
                        hasFolder = false;
                    else
                        _archiveExists = false;
                }
                if (useArchive)
                {
                    if (!extract())
                    {
                        rollbackConflict();
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    _extracted = true;
                }
                else if (!hasFolder && !std::filesystem::create_directory(_workspace, error))
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_CREATE_PROJECT_FOLDER),
                        error.message().c_str());
                    reset();
                    return fray::errors::FAILED_OPEN_PROJECT;
                }
                return fray::errors::NONE;
            }

            F_err save()
            {
                if (!isOpen() || _archive.empty() || _users != 0)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_ARCHIVE_PROJECT_PROJECT_IS_CLOSED));
                    return fray::errors::FAILED_SAVE_PROJECT;
                }
                int error = 0;
                zip_t* archive = zip_open(_archive.string().c_str(),
                                          _archiveExists ? ZIP_TRUNCATE : ZIP_CREATE | ZIP_EXCL,
                                          &error);
                if (!archive)
                {
                    fray::logs::engineError(
                        "%s%d).",
                        errors::description(errors::FILE_CANNOT_CREATE_PROJECT_ARCHIVE_ZIP_ERROR),
                        error);
                    return fray::errors::FAILED_SAVE_PROJECT;
                }
                std::error_code fsError;
                std::filesystem::recursive_directory_iterator it(_workspace, fsError), end;
                F_bool ok = !fsError;
                for (; ok && it != end; it.increment(fsError))
                {
                    if (fsError)
                    {
                        ok = false;
                        break;
                    }
                    const auto status = it->symlink_status(fsError);
                    if (fsError || (!std::filesystem::is_regular_file(status) &&
                                    !std::filesystem::is_directory(status)))
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(
                                errors::FILE_CANNOT_ARCHIVE_UNSUPPORTED_PROJECT_FILE),
                            it->path().string().c_str());
                        ok = false;
                        break;
                    }
                    const std::string name =
                        it->path().lexically_relative(_workspace).generic_string();
                    if (!safeRelative(name))
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_CANNOT_ARCHIVE_INVALID_PROJECT_PATH),
                            name.c_str());
                        ok = false;
                        break;
                    }
                    if (std::filesystem::is_directory(status))
                        ok = zip_dir_add(archive, (name + "/").c_str(), ZIP_FL_ENC_UTF_8) >= 0;
                    else
                    {
                        const std::string path = it->path().string();
                        zip_source_t* source = zip_source_file(archive, path.c_str(), 0, -1);
                        if (!source)
                            ok = false;
                        else if (zip_file_add(archive, name.c_str(), source, ZIP_FL_ENC_UTF_8) < 0)
                        {
                            zip_source_free(source);
                            ok = false;
                        }
                    }
                }
                if (fsError)
                    ok = false;
                if (!ok)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_ARCHIVE_PROJECT),
                        fsError ? fsError.message().c_str() : zip_strerror(archive));
                    zip_discard(archive);
                    return fray::errors::FAILED_SAVE_PROJECT;
                }
                if (zip_close(archive) != 0)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_SAVE_PROJECT_ARCHIVE),
                        zip_strerror(archive));
                    zip_discard(archive);
                    return fray::errors::FAILED_SAVE_PROJECT;
                }
                _archiveExists = true;
                return fray::errors::NONE;
            }

            F_err close()
            {
                if (!isOpen() || _users != 0)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_CLOSE_PROJECT_PROJECT_IS_CLOSED));
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                return reset() ? fray::errors::NONE : fray::errors::FAILED_CLOSE_PROJECT;
            }

            private:
            F_err removeWorkingDirectory()
            {
                if (!isOpen() || _users != 0)
                {
                    fray::logs::engineError(
                        "%s",
                        errors::description(errors::FILE_CANNOT_REMOVE_PROJECT_FOLDER_PROJECT_IS));
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                std::error_code error;
                // Tests whether parent is a component-wise prefix of child.
                const auto contains =
                    [](const std::filesystem::path& parent, const std::filesystem::path& child)
                {
                    auto part = parent.begin();
                    auto other = child.begin();
                    for (; part != parent.end() && other != child.end(); ++part, ++other)
                        if (*part != *other)
                            return false;
                    return part == parent.end();
                };
                const auto cwd = std::filesystem::current_path(error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_CHECK_PROJECT_FOLDER_SAFETY),
                        error.message().c_str());
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                const auto current = std::filesystem::weakly_canonical(cwd, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: %s",
                        errors::description(errors::FILE_CANNOT_CHECK_PROJECT_FOLDER_SAFETY),
                        error.message().c_str());
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                F_bool protectedFolder =
                    _workspace == _workspace.root_path() || contains(_workspace, current);
                const F_char* home = std::getenv("HOME");
#ifdef _WIN32
                if (home == nullptr || *home == '\0')
                    home = std::getenv("USERPROFILE");
#endif
                if (home != nullptr && *home != '\0')
                {
                    const auto homePath = std::filesystem::weakly_canonical(home, error);
                    if (error)
                    {
                        fray::logs::engineError(
                            "%s: %s",
                            errors::description(errors::FILE_CANNOT_CHECK_HOME_DIRECTORY_SAFETY),
                            error.message().c_str());
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    protectedFolder = protectedFolder || contains(_workspace, homePath);
                }
                if (protectedFolder)
                {
                    fray::logs::engineError(
                        "%s: folder was not removed: %s",
                        errors::description(errors::FILE_PROJECT_WAS_ARCHIVED_BUT_THE_PROTECTED),
                        _workspace.string().c_str());
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                std::filesystem::remove_all(_workspace, error);
                if (error)
                {
                    fray::logs::engineError(
                        "%s: could not be removed: %s (%s)",
                        errors::description(errors::FILE_PROJECT_WAS_ARCHIVED_BUT_ITS_WORKING),
                        _workspace.string().c_str(),
                        error.message().c_str());
                    return fray::errors::FAILED_CLOSE_PROJECT;
                }
                return fray::errors::NONE;
            }

            F_void attach()
            {
                ++_users;
            }
            F_void detach()
            {
                --_users;
            }
            std::weak_ptr<int> lifetime() const
            {
                return _lifetime;
            }
        };
    } // namespace files
} // namespace fray

#endif
