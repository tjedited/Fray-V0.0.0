/**
 * @file
 * @brief Manages project working folders, archives, database paths, and file locks.
 * Project data needs a safe working location and a way to package it without competing owners.
 * The manager coordinates locks, folder selection and ZIP archives, like a workbench with a locked storage case.
 * See fray::files::FileManager for its lifecycle.
 */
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

#include "errors.hpp"
#include "logs/log_functions.hpp"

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

namespace fray { namespace state { class StateManager; } }
namespace fray { class ProjectManager; }

namespace fray
{
    /**
     * @brief Groups project file ownership and archive management.
     * Project storage needs coordinated paths, locks and packaging without silently replacing another workspace.
     * These types manage the working folder and archive, like a guarded workbench and its storage case.
     * See fray::files::FileManager for the lifecycle.
     */
    namespace files
    {
        /**
         * @brief Selects how an archive/folder name conflict is resolved.
         * Ask reports a conflict; Archive selects the archive; Folder selects the folder.
         */
        enum class ConflictChoice { Ask, Archive, Folder };
        /**
         * @brief Selects existence and conflict requirements when opening a project.
         * OpenOrCreate opens or creates; CreateNew requires neither representation to exist.
         * OpenExisting requires a representation; OpenSelected and CreateInFolder reject unresolved conflicts.
         * CreateInFolderResolve requires a folder and permits explicit conflict resolution.
         */
        enum class OpenMode { OpenOrCreate, CreateNew, OpenExisting, OpenSelected, CreateInFolder,
                              CreateInFolderResolve };

        /**
         * @brief Owns one working directory, its database name and a nonblocking file lock.
         * A single owner coordinates project files and their archive while state users are attached.
         * It selects and locks paths, then opens, saves or closes the workspace like a guarded workbench.
         * See fray::files::FileManager::open for project selection.
         * Project workspaces additionally have archive paths and packaging operations.
         * Operations run on the calling thread; the class has no internal mutex and callers must serialize access.
         * State managers must detach before saving, closing or destroying this manager.
         */
        class FileManager
        {
            private:
                friend class fray::state::StateManager;
                friend class fray::ProjectManager;
                /**
                 * @brief Path of the project archive associated with the workspace.
                 */
                std::filesystem::path _archive;
                /**
                 * @brief Working folder path; empty when no project is open.
                 */
                std::filesystem::path _workspace;
                /**
                 * @brief Current project name and database stem.
                 */
                std::string _name;
                /**
                 * @brief Explicit database filename for a directory-backed store; empty for a project.
                 */
                std::string _databaseFile;
                /** @brief Whether opening state must not create a missing database file. */
                bool _existingDatabase = false;
                /**
                 * @brief Whether the archive is expected to exist.
                 */
                bool _archiveExists = false;
                /**
                 * @brief Whether the workspace was extracted from an archive.
                 */
                bool _extracted = false;
                /**
                 * @brief Owns the operating-system handle and path of a project lock file.
                 * Keeping both values allows the manager to release only its own lock.
                 * The handle and path form a claim ticket for a project. See fray::files::FileManager::lockProject to acquire one.
                 */
                struct ProjectLock
                {
#ifdef _WIN32
                    /**
                     * @brief Open exclusive lock-file handle, or INVALID_HANDLE_VALUE.
                     */
                    HANDLE handle = INVALID_HANDLE_VALUE;
#else
                    /**
                     * @brief Open locked file descriptor, or -1.
                     */
                    int handle = -1;
#endif
                    /**
                     * @brief Path of the locked file.
                     */
                    std::filesystem::path path;
                };
                /**
                 * @brief Lock for the selected project archive path.
                 */
                ProjectLock _lock;
                /**
                 * @brief Temporary lock for the renamed, unselected conflict representation.
                 */
                ProjectLock _extraLock;
                /**
                 * @brief Original path of an unselected representation awaiting conflict commit or rollback.
                 */
                std::filesystem::path _conflictSource;
                /**
                 * @brief Renamed path of the unselected representation awaiting resolution.
                 */
                std::filesystem::path _conflictDestination;
                /**
                 * @brief New database stem of the unselected representation.
                 */
                std::string _conflictName;
                /**
                 * @brief Whether the unselected representation is a folder rather than an archive.
                 */
                bool _conflictFolder = false;
                /**
                 * @brief Number of attached state managers; nonzero prevents save and close.
                 */
                unsigned _users = 0;
                /**
                 * @brief Lifetime sentinel observed weakly by attached state managers.
                 */
                std::shared_ptr<int> _lifetime = std::make_shared<int>(0);

                /**
                 * @brief Checks whether a project entry name is a safe relative path.
                 * Project and archive entries must not escape their intended working folder.
                 * This rejects rooted and unsafe components, like checking that a delivery address stays inside a building.
                 * See fray::files::FileManager::filePath for resolving a checked name.
                 * @param name Entry name to validate.
                 * @return True if nonempty, rootless and free of rejected components or characters.
                 */
                static bool safeRelative(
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

                /**
                 * @brief Acquires a nonblocking exclusive lock on the archive path’s .lock file.
                 * Exclusive ownership prevents competing managers from operating on the same project.
                 * It opens and validates a lock file without waiting, like claiming a workbench before use.
                 * See fray::files::FileManager::unlockProject for release.
                 * Creates the lock file if needed; rejects non-regular, nonempty or replaced lock files where checked.
                 * @param archive Archive path whose extension is replaced with .lock.
                 * @param lock Receives the owned handle and path on success.
                 * @return True if acquired; false on an open, validation or locking failure.
                 */
                bool lockProject(
                    const std::filesystem::path& archive,
                    ProjectLock& lock)
                {
                    auto lockPath = archive;
                    lockPath.replace_extension(".lock");
#ifdef _WIN32
                    lock.handle = CreateFileW(lockPath.c_str(), GENERIC_READ | GENERIC_WRITE | DELETE, 0,
                                              nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
                                              nullptr);
                    if (lock.handle != INVALID_HANDLE_VALUE)
                    {
                        BY_HANDLE_FILE_INFORMATION info;
                        if (!GetFileInformationByHandle(lock.handle, &info) ||
                            (info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) ||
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
                        if (fstat(lock.handle, &descriptor) != 0 || lstat(lockPath.c_str(), &pathStatus) != 0 ||
                            descriptor.st_dev != pathStatus.st_dev || descriptor.st_ino != pathStatus.st_ino ||
                            !S_ISREG(pathStatus.st_mode) || descriptor.st_size != 0)
                        {
                            ::close(lock.handle);
                            lock.handle = -1;
                        }
                    }
                    if (lock.handle < 0)
#endif
                    {
                        fray::logs::engineError("Cannot lock project: %s", lockPath.string().c_str());
                        return false;
                    }
                    lock.path = lockPath;
                    return true;
                }

#ifndef _WIN32
                /**
                 * @brief Checks that a POSIX lock descriptor still names the same empty regular file as its path.
                 * A replaced or removed lock path must not be mistaken for the file this manager owns.
                 * It compares descriptor and path metadata, like checking a claim ticket against its original marker.
                 * See fray::files::FileManager::restoreLock for recovery.
                 * @param lock Lock to inspect.
                 * @return True if the descriptor and path remain valid and match.
                 */
                static bool lockIntact(
                    const ProjectLock& lock)
                {
                    struct stat descriptor, pathStatus;
                    return lock.handle >= 0 && fstat(lock.handle, &descriptor) == 0 &&
                           lstat(lock.path.c_str(), &pathStatus) == 0 && descriptor.st_dev == pathStatus.st_dev &&
                           descriptor.st_ino == pathStatus.st_ino && S_ISREG(pathStatus.st_mode) &&
                           descriptor.st_size == 0;
                }
#endif

                /**
                 * @brief Attempts to recreate the primary lock if its file was renamed or removed.
                 * The manager tries to restore its ownership marker before a project rename.
                 * On POSIX it drops a stale handle and reacquires the path, like replacing a missing claim ticket.
                 * See fray::files::FileManager::lockProject for acquisition.
                 * On POSIX, closes the stale descriptor before attempting a nonblocking reacquisition; logs failure.
                 */
                void restoreLock()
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

                /**
                 * @brief Removes and releases an owned project lock.
                 * Closing or renaming a project must relinquish its ownership marker.
                 * It removes the owned file and closes its handle, like returning a claim ticket.
                 * See fray::files::FileManager::lockProject for acquisition.
                 * On POSIX, only unlinks the path if it still identifies the locked file.
                 * @param lock Lock to release; cleared after successful release.
                 * @return True if already unlocked or released; false if removal or release fails.
                 */
                static bool unlockProject(
                    ProjectLock& lock)
                {
#ifdef _WIN32
                    if (lock.handle == INVALID_HANDLE_VALUE)
                        return true;
                    FILE_DISPOSITION_INFO disposition = {TRUE};
                    if (!SetFileInformationByHandle(lock.handle, FileDispositionInfo, &disposition, sizeof(disposition)))
                    {
                        fray::logs::engineError("Cannot remove project lock: %s", lock.path.string().c_str());
                        return false;
                    }
                    if (!CloseHandle(lock.handle))
                    {
                        fray::logs::engineError("Cannot release project lock: %s", lock.path.string().c_str());
                        return false;
                    }
                    lock.handle = INVALID_HANDLE_VALUE;
#else
                    if (lock.handle < 0)
                        return true;
                    // A lock that was renamed or deleted by the user is no longer ours to remove.
                    if (lockIntact(lock) && ::unlink(lock.path.c_str()) != 0)
                    {
                        fray::logs::engineError("Cannot remove project lock: %s", lock.path.string().c_str());
                        return false;
                    }
                    ::close(lock.handle);
                    lock.handle = -1;
#endif
                    lock.path.clear();
                    return true;
                }

                /**
                 * @brief Releases both locks and clears the current project and conflict paths.
                 * Reset centralizes cleanup after a close or failed open.
                 * It releases the claims before clearing paths, like returning keys before emptying a workbench.
                 * See fray::files::FileManager::close for normal use.
                 * @return True on success; false if a lock cannot be released, leaving remaining state uncleared.
                 */
                bool reset()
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

                /**
                 * @brief Attempts to restore an unselected conflict representation and its database names.
                 * A failed open should not strand the other project under a temporary name.
                 * It reverses database and path renames, like putting an unselected case back on its shelf.
                 * See fray::files::FileManager::commitConflict for the successful alternative.
                 * @return True if nothing needed restoring or rollback succeeded; false on rename failure.
                 */
                bool rollbackConflict()
                {
                    if (_conflictSource.empty())
                        return true;
                    const bool databaseRestored = _conflictFolder
                        ? renameFolderDatabase(_conflictDestination, _conflictName, _name)
                        : renameArchiveDatabase(_conflictDestination, _conflictName, _name);
                    if (!databaseRestored)
                    {
                        fray::logs::engineError("Cannot restore the unselected project's database name.");
                        return false;
                    }
                    if (!renameExclusive(_conflictDestination, _conflictSource))
                    {
                        const bool reverted = _conflictFolder
                            ? renameFolderDatabase(_conflictDestination, _name, _conflictName)
                            : renameArchiveDatabase(_conflictDestination, _name, _conflictName);
                        if (!reverted)
                            fray::logs::engineError("Cannot restore the renamed project's database name.");
                        fray::logs::engineError("Cannot restore the unselected project to %s.",
                                               _conflictSource.string().c_str());
                        return false;
                    }
                    _conflictSource.clear();
                    _conflictDestination.clear();
                    _conflictName.clear();
                    return true;
                }

                /**
                 * @brief Finalizes a conflict rename by releasing its extra lock and clearing rollback state.
                 * Once a conflict resolution is accepted, the extra ownership claim is no longer needed.
                 * It releases the lock and forgets the rollback paths, like filing a completed rename.
                 * See fray::files::FileManager::rollbackConflict for reversal.
                 * @return True on success; false if the extra lock cannot be released.
                 */
                bool commitConflict()
                {
                    if (!unlockProject(_extraLock))
                        return false;
                    _conflictSource.clear();
                    _conflictDestination.clear();
                    _conflictName.clear();
                    return true;
                }

                /**
                 * @brief Copies an existing workspace database into snapshots with a timestamp and collision suffix.
                 * A backup provides a recovery point before existing project state is opened.
                 * It chooses an unused timestamped filename and copies the database, like filing a dated spare.
                 * See fray::files::FileManager::open for workspace selection.
                 * Call while the database is closed; a missing database is not an error.
                 * @param stem Database filename stem.
                 * @return True if absent or copied; false on inspection, directory creation or copy failure.
                 */
                bool snapshotDatabase(
                    const std::string& stem)
                {
                    const auto database = _workspace / (stem + ".sqlite");
                    bool exists;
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
                    char stamp[16];
                    std::strftime(stamp, sizeof(stamp), "%Y%m%d%H%M%S", &local);
                    const auto folder = _workspace / "snapshots";
                    std::error_code error;
                    std::filesystem::create_directory(folder, error);
                    if (error)
                    {
                        fray::logs::engineError("Cannot create snapshots folder: %s", error.message().c_str());
                        return false;
                    }
                    auto target = folder / (stem + "-" + stamp + ".sqlite");
                    for (unsigned number = 1; ; ++number)
                    {
                        if (!pathExists(target, exists))
                            return false;
                        if (!exists)
                            break;
                        target = folder / (stem + "-" + stamp + "-" + std::to_string(number) + ".sqlite");
                    }
                    std::filesystem::copy_file(database, target, std::filesystem::copy_options::none, error);
                    if (error)
                    {
                        fray::logs::engineError("Cannot snapshot project database: %s", error.message().c_str());
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Removes the existing archive while the project is open, logging any failure.
                 * Removing a stale archive avoids presenting it as the current working state.
                 * The manager deletes the old package and clears its flag on success, like retiring an outdated copy.
                 * See fray::files::FileManager::save to create a later package.
                 * A later save recreates the archive.
                 */
                void removeArchive()
                {
                    if (!_archiveExists)
                        return;
                    std::error_code error;
                    std::filesystem::remove(_archive, error);
                    if (error)
                        fray::logs::engineError("Cannot remove %s while the project is open: %s",
                                               _archive.string().c_str(), error.message().c_str());
                    else
                        _archiveExists = false;
                }

                /**
                 * @brief Locks the proposed archive path after checking that the archive does not exist.
                 * Rename needs an uncontested destination before switching project paths.
                 * It checks the destination and claims its lock, like reserving a new shelf before moving a case.
                 * See fray::files::FileManager::commitRename for the transfer.
                 * Attempts to restore the current lock first; locking does not wait for another owner.
                 * @param newName Proposed project name.
                 * @param lock Receives the new lock on success.
                 * @return True if acquired; false if the path exists, cannot be inspected or cannot be locked.
                 */
                bool acquireRename(
                    const std::string& newName,
                    ProjectLock& lock)
                {
                    restoreLock();
                    const auto newArchive = _archive.parent_path() / (newName + ".fry");
                    bool exists;
                    if (!pathExists(newArchive, exists))
                        return false;
                    if (exists)
                    {
                        fray::logs::engineError("Cannot rename project: %s already exists.", newArchive.string().c_str());
                        return false;
                    }
                    return lockProject(newArchive, lock);
                }

                /**
                 * @brief Transfers a new lock and updates the project name and paths, then releases the old lock.
                 * The new project identity must retain an ownership claim throughout a rename.
                 * It swaps the claim and updates paths before releasing the old one, like moving keys between labeled cases.
                 * See fray::files::FileManager::acquireRename for the new claim.
                 * @param newName New project name.
                 * @param workspace New working folder path.
                 * @param lock New lock, consumed and cleared by this call.
                 */
                void commitRename(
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
                        fray::logs::engineError("The previous project lock could not be removed.");
                }

                /**
                 * @brief Inspects a path without following its final symbolic link.
                 * Collision checks must notice an existing link rather than treating its target as the entry.
                 * It reads the path's own status, like checking a label without opening the box.
                 * See fray::files::FileManager::unusedPath for a caller.
                 * @param path Path to inspect.
                 * @param exists Receives whether an entry exists on success.
                 * @return True if inspected or absent; false on another filesystem error.
                 */
                static bool pathExists(
                    const std::filesystem::path& path,
                    bool& exists)
                {
                    std::error_code error;
                    const auto status = std::filesystem::symlink_status(path, error);
                    if (error && error != std::errc::no_such_file_or_directory)
                    {
                        fray::logs::engineError("Cannot inspect project path: %s", error.message().c_str());
                        return false;
                    }
                    exists = status.type() != std::filesystem::file_type::not_found;
                    return true;
                }

                /**
                 * @brief Finds an unused numbered folder name with no matching .fry archive.
                 * Conflict resolution needs a destination that does not overwrite another project representation.
                 * It checks numbered folder and archive pairs, like finding a vacant matched shelf and case.
                 * See fray::files::FileManager::open for conflict handling.
                 * @param parent Parent directory to search.
                 * @param stem Base name before the numeric suffix.
                 * @param output Receives the unused folder path on success.
                 * @return True if found; false on inspection error or exhaustion of the search range.
                 */
                static bool unusedPath(
                    const std::filesystem::path& parent,
                    const std::string& stem,
                    std::filesystem::path& output)
                {
                    for (unsigned i = 1; i < 100000; ++i)
                    {
                        const auto candidate = parent / (stem + "-" + std::to_string(i));
                        bool folderExists, archiveExists;
                        if (!pathExists(candidate, folderExists) ||
                            !pathExists(candidate.string() + ".fry", archiveExists))
                            return false;
                        if (!folderExists && !archiveExists)
                        {
                            output = candidate;
                            return true;
                        }
                    }
                    fray::logs::engineError("Cannot find an unused project path.");
                    return false;
                }

                /**
                 * @brief Renames a filesystem entry without replacing an existing destination.
                 * Project moves must not overwrite data that appears at the destination.
                 * Platform-specific exclusive rename operations enforce the boundary, like moving into an empty slot only.
                 * See fray::files::FileManager::renameFolderDatabase for a caller.
                 * @param from Existing source path.
                 * @param to Destination path, which must not exist.
                 * @return True on success; false on failure or an unsupported platform.
                 */
                static bool renameExclusive(
                    const std::filesystem::path& from,
                    const std::filesystem::path& to)
                {
#ifdef _WIN32
                    if (MoveFileW(from.c_str(), to.c_str()) != 0)
                        return true;
                    const std::error_code error(static_cast<int>(GetLastError()), std::system_category());
#elif defined(__APPLE__)
                    if (::renamex_np(from.c_str(), to.c_str(), RENAME_EXCL) == 0)
                        return true;
                    const std::error_code error(errno, std::generic_category());
#elif defined(__linux__)
                    if (::syscall(SYS_renameat2, AT_FDCWD, from.c_str(), AT_FDCWD, to.c_str(), RENAME_NOREPLACE) == 0)
                        return true;
                    const std::error_code error(errno, std::generic_category());
#else
                    const std::error_code error = std::make_error_code(std::errc::operation_not_supported);
#endif
                    fray::logs::engineError("Cannot rename %s to %s: %s",
                        from.string().c_str(), to.string().c_str(), error.message().c_str());
                    return false;
                }

                /**
                 * @brief Renames a folder’s database and SQLite sidecars without overwriting destinations.
                 * A project rename must keep its database and sidecars under the same stem.
                 * It checks and moves the related files with rollback on failure, like relabeling a set of folders.
                 * See fray::files::FileManager::renameExclusive for the individual moves.
                 * Attempts to reverse completed renames if a later rename fails.
                 * @param folder Folder containing the files.
                 * @param oldName Existing database stem.
                 * @param newName Destination database stem.
                 * @return True if all required renames succeed; false on inspection, collision or rename failure.
                 */
                static bool renameFolderDatabase(
                    const std::filesystem::path& folder,
                    const std::string& oldName,
                    const std::string& newName)
                {
                    std::vector<std::pair<std::filesystem::path, std::filesystem::path>> renamed;
                    for (const char* suffix : {".sqlite", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal"})
                    {
                        const auto from = folder / (oldName + suffix);
                        const auto to = folder / (newName + suffix);
                        bool exists, destinationExists;
                        if (!pathExists(from, exists) || !pathExists(to, destinationExists))
                            return false;
                        if (exists && destinationExists)
                        {
                            fray::logs::engineError("Cannot rename project database: destination already exists: %s",
                                                   to.string().c_str());
                            return false;
                        }
                        if (exists)
                            renamed.emplace_back(from, to);
                    }
                    std::size_t completed = 0;
                    for (; completed < renamed.size(); ++completed)
                    {
                        if (!renameExclusive(renamed[completed].first, renamed[completed].second))
                        {
                            while (completed > 0)
                            {
                                --completed;
                                if (!renameExclusive(renamed[completed].second, renamed[completed].first))
                                    fray::logs::engineError("Could not restore a renamed project database file.");
                            }
                            return false;
                        }
                    }
                    return true;
                }

                /**
                 * @brief Renames database and SQLite sidecar entries within an archive.
                 * An unselected archive must retain database names matching its new project name.
                 * It updates matching ZIP entries, like relabeling files inside a packed case.
                 * See fray::files::FileManager::renameFolderDatabase for the folder equivalent.
                 * Unreadable non-ZIP, inconsistent or truncated archives are left unchanged and treated as success.
                 * @param path Archive to update.
                 * @param oldName Existing entry stem.
                 * @param newName Destination entry stem.
                 * @return True if updated or no update is needed; false on other ZIP errors or collisions.
                 */
                static bool renameArchiveDatabase(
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
                            fray::logs::engineInfo("Unselected file is not a readable ZIP; leaving its contents unchanged: %s",
                                                  path.string().c_str());
                            return true;
                        }
                        fray::logs::engineError("Cannot open renamed project archive (zip error %d).", error);
                        return false;
                    }
                    bool changed = false;
                    for (const char* suffix : {".sqlite", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal"})
                    {
                        const std::string from = oldName + suffix;
                        const std::string to = newName + suffix;
                        const zip_int64_t index = zip_name_locate(archive, from.c_str(), 0);
                        if (index < 0)
                        {
                            if (zip_error_code_zip(zip_get_error(archive)) == ZIP_ER_NOENT)
                                continue;
                            fray::logs::engineError("Cannot inspect renamed project archive: %s", zip_strerror(archive));
                            zip_discard(archive);
                            return false;
                        }
                        if (zip_name_locate(archive, to.c_str(), 0) >= 0)
                        {
                            fray::logs::engineError("Cannot rename archived project database: destination already exists: %s",
                                                   to.c_str());
                            zip_discard(archive);
                            return false;
                        }
                        if (zip_error_code_zip(zip_get_error(archive)) != ZIP_ER_NOENT)
                        {
                            fray::logs::engineError("Cannot inspect renamed project archive: %s", zip_strerror(archive));
                            zip_discard(archive);
                            return false;
                        }
                        if (zip_file_rename(archive, static_cast<zip_uint64_t>(index),
                                            to.c_str(), ZIP_FL_ENC_UTF_8) != 0)
                        {
                            fray::logs::engineError("Cannot rename archived project database: %s", zip_strerror(archive));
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
                        fray::logs::engineError("Cannot update renamed project archive: %s", zip_strerror(archive));
                        zip_discard(archive);
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Extracts the archive into a newly created workspace, rejecting unsafe or unsupported entries.
                 * Opening an archive requires a working folder without allowing entries to escape or overwrite paths.
                 * It validates and copies ZIP entries, like unpacking a case into a fresh workbench.
                 * See fray::files::FileManager::save for packaging.
                 * Attempts to remove the incomplete workspace on failure.
                 * @return True on successful extraction; false on ZIP, validation or filesystem failure.
                 */
                bool extract()
                {
                    int error = 0;
                    zip_t* archive = zip_open(_archive.string().c_str(), ZIP_RDONLY | ZIP_CHECKCONS, &error);
                    if (!archive)
                    {
                        fray::logs::engineError("Cannot open project archive (zip error %d).", error);
                        return false;
                    }
                    std::error_code fsError;
                    if (!std::filesystem::create_directory(_workspace, fsError))
                    {
                        fray::logs::engineError("Cannot create project folder: %s", fsError.message().c_str());
                        zip_discard(archive);
                        return false;
                    }
                    bool ok = true;
                    std::set<std::string> paths;
                    const zip_int64_t entries = zip_get_num_entries(archive, 0);
                    if (entries < 0)
                        ok = false;
                    for (zip_uint64_t i = 0; ok && i < static_cast<zip_uint64_t>(entries); ++i)
                    {
                        const char* raw = zip_get_name(archive, i, 0);
                        const std::string name = raw == nullptr ? "" : raw;
                        zip_uint8_t system = 0;
                        zip_uint32_t attributes = 0;
                        if (!safeRelative(name) || !paths.insert(name).second ||
                            zip_file_get_external_attributes(archive, i, 0, &system, &attributes) != 0)
                        {
                            fray::logs::engineError("Invalid project archive entry: %s", name.c_str());
                            ok = false;
                            break;
                        }
                        const unsigned type = system == ZIP_OPSYS_UNIX ? (attributes >> 16) & 0170000 : 0;
                        const bool directory = name.back() == '/';
                        if ((type != 0 && type != 0100000 && type != 0040000) ||
                            (type == 0040000 && !directory) || (type == 0100000 && directory))
                        {
                            fray::logs::engineError("Unsupported project archive entry: %s", name.c_str());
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
                            fray::logs::engineError("Cannot extract project entry: %s", name.c_str());
                            ok = false;
                            break;
                        }
                        zip_file_t* entry = zip_fopen_index(archive, i, 0);
                        if (!entry)
                        {
                            fray::logs::engineError("Cannot read project entry: %s", name.c_str());
                            ok = false;
                            break;
                        }
                        std::ofstream output(destination, std::ios::binary | std::ios::trunc);
                        char buffer[65536];
                        zip_int64_t count = -1;
                        while (output && (count = zip_fread(entry, buffer, sizeof(buffer))) > 0)
                            output.write(buffer, count);
                        output.close();
                        const int closed = zip_fclose(entry);
                        if (count < 0 || !output || closed != 0)
                        {
                            fray::logs::engineError("Cannot extract project entry: %s", name.c_str());
                            ok = false;
                        }
                    }
                    if (!ok && fsError)
                        fray::logs::engineError("Cannot extract project: %s", fsError.message().c_str());
                    zip_discard(archive);
                    if (!ok)
                    {
                        std::filesystem::remove_all(_workspace, fsError);
                        if (fsError)
                            fray::logs::engineError("Cannot remove incomplete project folder: %s", fsError.message().c_str());
                    }
                    return ok;
                }

            public:
                /**
                 * @brief Constructs a closed file manager.
                 * A manager starts without ownership of a workspace or lock.
                 * The default state is an empty workbench. See fray::files::FileManager::open to select a project.
                 */
                FileManager() = default;
                /**
                 * @brief Copy construction is disabled; project locks have a single owner.
                 * Duplicating handles would make lock ownership ambiguous.
                 * The deleted constructor keeps one claim holder, like issuing only one key.
                 * See fray::files::FileManager for the owned state.
                 */
                FileManager(
                    const FileManager&) = delete;
                /**
                 * @brief Copy assignment is disabled; project locks have a single owner.
                 * A live manager cannot safely inherit another manager's lock by copying.
                 * The deleted assignment keeps each claim unique, like refusing to duplicate a key.
                 * See fray::files::FileManager for the owned state.
                 */
                FileManager& operator=(
                    const FileManager&) = delete;

                /**
                 * @brief Invalidates the lifetime sentinel and releases project locks.
                 * Attached state must be warned if its file owner disappears.
                 * Destruction expires the sentinel and attempts cleanup, like retiring a workbench and returning its keys.
                 * See fray::files::FileManager::lifetime for the sentinel.
                 * Logs if state managers remain attached; closes lock handles if normal reset fails.
                 */
                ~FileManager()
                {
                    if (_users != 0)
                        fray::logs::engineError("File manager destroyed while state managers are still using it.");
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

                /**
                 * @brief Returns whether a working directory is associated with this manager.
                 * Callers need to distinguish a selected workspace from a closed manager.
                 * The check tests the stored path, like checking whether a workbench has been assigned.
                 * See fray::files::FileManager::open for selection.
                 * @return True when the working directory path is nonempty.
                 */
                bool isOpen() const { return !_workspace.empty(); }
                /**
                 * @brief Returns a borrowed reference to the current project or database name.
                 * Consumers need the current name without taking ownership of it.
                 * The reference exposes the stored label, like reading the workbench label.
                 * See fray::files::FileManager::databaseFileName for the database filename.
                 * @return Stored name; valid while the manager and its string remain unchanged.
                 */
                const std::string& projectName() const { return _name; }
                /**
                 * @brief Returns the database filename within the open directory.
                 * State needs the selected filename rather than assuming every store is a project.
                 * It uses an explicit filename or derives one from the project stem, like choosing the right file label.
                 * See fray::files::FileManager::openDatabase for explicit filenames.
                 * @return Explicit directory-backed filename, or the project name with a SQLite extension.
                 */
                std::string databaseFileName() const
                {
                    return _databaseFile.empty() ? _name + ".sqlite" : _databaseFile;
                }
                /**
                 * @brief Reports whether state opens must require an existing database.
                 * Selecting an existing file must not silently create a replacement if it disappears.
                 * This returns the selection flag, like marking a file as required rather than optional.
                 * See fray::files::FileManager::openDatabase for that selection.
                 * @return True for a file selected with openDatabase.
                 */
                bool requiresExistingDatabase() const { return _existingDatabase; }
                /**
                 * @brief Returns a borrowed reference to the working folder path.
                 * Owners need the selected folder to access project data.
                 * It exposes the stored path, like reading a workbench address.
                 * See fray::files::FileManager::filePath for checked entry paths.
                 * @return Stored path; valid while the manager and its path remain unchanged.
                 */
                const std::filesystem::path& workingDirectory() const { return _workspace; }
                /**
                 * @brief Returns a borrowed reference to the archive path.
                 * Callers can identify the project's package separately from its working folder.
                 * It exposes the stored path, like reading the address of the storage case.
                 * See fray::files::FileManager::save for packaging.
                 * @return Stored path; valid while the manager and its path remain unchanged.
                 */
                const std::filesystem::path& archivePath() const { return _archive; }

                /**
                 * @brief Opens an existing directory for a named state database without project archive operations.
                 * Application state needs a directory-backed store without treating it as a project.
                 * It validates the directory and claims the database lock, like reserving a cabinet drawer.
                 * See fray::files::FileManager::openDatabase for selecting an existing file.
                 * @param directory Existing directory in which to store the database.
                 * @param name Database stem and lock name; must be a single safe path component.
                 * @return NONE on success, otherwise FAILED_OPEN_PROJECT.
                 */
                F_err openDirectory(
                    const std::filesystem::path& directory,
                    const std::string& name)
                {
                    if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() ||
                        directory.empty() || directory.string().find('\0') != std::string::npos ||
                        !safeRelative(name) || name.find('/') != std::string::npos)
                    {
                        fray::logs::engineError("Cannot open state directory: invalid directory or database name.");
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    std::error_code error;
                    const auto resolved = std::filesystem::canonical(directory, error);
                    if (error || !std::filesystem::is_directory(resolved, error) || error)
                    {
                        fray::logs::engineError("Cannot open state directory: %s", directory.string().c_str());
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (!lockProject(resolved / (name + ".sqlite.lock"), _lock))
                        return fray::errors::FAILED_OPEN_PROJECT;
                    _workspace = resolved;
                    _name = name;
                    _databaseFile = name + ".sqlite";
                    return fray::errors::NONE;
                }

                /**
                 * @brief Opens an existing named database file without treating its directory as a project.
                 * A user-selected database must exist and retain its exact filename.
                 * It checks the file and parent, claims a lock and marks the database as required.
                 * This is like reserving an existing cabinet drawer. See fray::files::FileManager::openDirectory for named stores.
                 * @param path Existing regular database file; symbolic links are rejected.
                 * @return NONE on success, otherwise FAILED_OPEN_PROJECT.
                 */
                F_err openDatabase(
                    const std::filesystem::path& path)
                {
                    if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() ||
                        path.empty() || path.string().find('\0') != std::string::npos ||
                        !safeRelative(path.filename().string()))
                    {
                        fray::logs::engineError("Cannot open database file: invalid path or files already open.");
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    std::error_code error;
                    const auto status = std::filesystem::symlink_status(path, error);
                    if (error || !std::filesystem::is_regular_file(status))
                    {
                        fray::logs::engineError("Cannot open database file: not an existing regular file.");
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    const auto parent = std::filesystem::canonical(
                        path.parent_path().empty() ? std::filesystem::path(".") : path.parent_path(), error);
                    if (error || !std::filesystem::is_directory(parent, error) || error)
                    {
                        fray::logs::engineError("Cannot open database file: invalid parent directory.");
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

                /**
                 * @brief Resolves a safe relative project path without accepting symbolic-link components.
                 * Project file access must remain inside the working folder.
                 * It checks each component before returning the path, like inspecting every door along a route.
                 * See fray::files::FileManager::safeRelative for name validation.
                 * @param name Relative project entry name.
                 * @param result Receives the resolved path on success; the entry need not exist.
                 * @return NONE on success; FAILED_OPEN_PROJECT if closed, invalid or inspection fails.
                 */
                F_err filePath(
                    const std::string& name,
                    std::filesystem::path& result) const
                {
                    if (!isOpen() || !safeRelative(name))
                    {
                        fray::logs::engineError("Cannot access project file: project is closed or path is invalid.");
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
                            fray::logs::engineError("Cannot access project file: invalid or symbolic-link path.");
                            return fray::errors::FAILED_OPEN_PROJECT;
                        }
                    }
                    result = current;
                    return fray::errors::NONE;
                }

                /**
                 * @brief Opens or creates a project workspace and acquires its nonblocking project lock.
                 * Project selection must preserve both representations when an archive and folder conflict.
                 * It locks, resolves the choice and prepares the folder, like selecting and unpacking a guarded case.
                 * See fray::files::FileManager::save for packaging the workspace.
                 * May extract an archive or rename the unselected representation and its database on conflict.
                 * A deferred conflict retains rollback state and an extra lock for the owner to resolve.
                 * @param path Archive or folder path identifying the project.
                 * @param choice Which representation to select when both exist, or Ask to report a conflict.
                 * @param mode Existence and conflict requirements for this open.
                 * @param deferConflictCommit Whether to retain conflict rollback state and its lock.
                 * @return NONE on success; PROJECT_CONFLICT for unresolved conflicts; PROJECT_NOT_FOUND when required
                 *   input is missing; PROJECT_BOTH_EXIST, PROJECT_ARCHIVE_EXISTS or PROJECT_FOLDER_EXISTS for
                 *   CreateNew collisions; FAILED_OPEN_PROJECT for invalid paths, lock or filesystem failures.
                 */
                F_err open(
                    const std::string& path,
                    ConflictChoice choice = ConflictChoice::Ask,
                    OpenMode mode = OpenMode::OpenOrCreate,
                    bool deferConflictCommit = false)
                {
                    if (isOpen() || !_lock.path.empty() || !_extraLock.path.empty() ||
                        path.empty() || path.find('\0') != std::string::npos)
                    {
                        fray::logs::engineError("Cannot open project: invalid path or project already open.");
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    std::error_code error;
                    auto input = std::filesystem::weakly_canonical(path, error);
                    if (error)
                    {
                        fray::logs::engineError("Cannot resolve project path: %s", error.message().c_str());
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (input.filename().empty() && input != input.root_path())
                        input = input.parent_path();
                    const bool inputArchive = input.extension() == ".fry";
                    _name = inputArchive ? input.stem().string() : input.filename().string();
                    if (_name.empty() || _name == "." || _name == "..")
                    {
                        fray::logs::engineError("Cannot open project: invalid project name.");
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    const auto parent = input.parent_path();
                    const auto originalArchive = inputArchive ? input : parent / (_name + ".fry");
                    const auto originalFolder = inputArchive ? parent / _name : input;
                    bool hasArchive = std::filesystem::exists(originalArchive, error);
                    if (error)
                    {
                        fray::logs::engineError("Cannot inspect project archive: %s", error.message().c_str());
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    bool hasFolder = std::filesystem::exists(originalFolder, error);
                    if (error || (hasFolder && !std::filesystem::is_directory(originalFolder, error)))
                    {
                        fray::logs::engineError("Cannot inspect project folder: %s", error.message().c_str());
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (hasFolder && std::filesystem::is_symlink(std::filesystem::symlink_status(originalFolder, error)))
                    {
                        fray::logs::engineError("Cannot open a symbolic-link project folder.");
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (error)
                    {
                        fray::logs::engineError("Cannot inspect project folder: %s", error.message().c_str());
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
                        fray::logs::engineError("Cannot inspect project after locking: %s", error.message().c_str());
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    if (mode == OpenMode::CreateNew && (hasArchive || hasFolder))
                    {
                        const F_err result = hasArchive && hasFolder ? errors::PROJECT_BOTH_EXIST :
                            hasArchive ? errors::PROJECT_ARCHIVE_EXISTS : errors::PROJECT_FOLDER_EXISTS;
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
                    if ((mode == OpenMode::CreateInFolder || mode == OpenMode::CreateInFolderResolve) && !hasFolder)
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
                    const bool useArchive = hasArchive && (!hasFolder || choice == ConflictChoice::Archive);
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
                        const std::filesystem::path destination = useArchive
                            ? extra : std::filesystem::path(extra.string() + ".fry");
                        bool folderExists, archiveExists;
                        if (!pathExists(extra, folderExists) ||
                            !pathExists(extra.string() + ".fry", archiveExists) ||
                            folderExists || archiveExists || !renameExclusive(source, destination))
                        {
                            fray::logs::engineError("Cannot resolve project naming conflict.");
                            reset();
                            return fray::errors::FAILED_OPEN_PROJECT;
                        }
                        const bool renamedDatabase = useArchive
                            ? renameFolderDatabase(destination, _name, newName)
                            : renameArchiveDatabase(destination, _name, newName);
                        if (!renamedDatabase)
                        {
                            if (!renameExclusive(destination, source))
                                fray::logs::engineError("Could not restore the original project path after rename failed.");
                            reset();
                            return fray::errors::FAILED_OPEN_PROJECT;
                        }
                        fray::logs::engineInfo("Renamed %s to %s", source.string().c_str(),
                                              destination.string().c_str());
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
                        fray::logs::engineError("Cannot create project folder: %s", error.message().c_str());
                        reset();
                        return fray::errors::FAILED_OPEN_PROJECT;
                    }
                    return fray::errors::NONE;
                }

                /**
                 * @brief Packages the workspace into its .fry archive without deleting the workspace.
                 * Packaging creates a portable project while retaining working data if an operation fails.
                 * It validates and adds folder entries to a ZIP archive, like packing a case from the workbench.
                 * See fray::files::FileManager::close for releasing the workspace.
                 * Requires an open project and no attached state managers.
                 * @return NONE on success; FAILED_SAVE_PROJECT if closed, in use or archiving fails.
                 */
                F_err save()
                {
                    if (!isOpen() || _archive.empty() || _users != 0)
                    {
                        fray::logs::engineError("Cannot archive project: project is closed or state is still open.");
                        return fray::errors::FAILED_SAVE_PROJECT;
                    }
                    int error = 0;
                    zip_t* archive = zip_open(_archive.string().c_str(),
                        _archiveExists ? ZIP_TRUNCATE : ZIP_CREATE | ZIP_EXCL, &error);
                    if (!archive)
                    {
                        fray::logs::engineError("Cannot create project archive (zip error %d).", error);
                        return fray::errors::FAILED_SAVE_PROJECT;
                    }
                    std::error_code fsError;
                    std::filesystem::recursive_directory_iterator it(_workspace, fsError), end;
                    bool ok = !fsError;
                    for (; ok && it != end; it.increment(fsError))
                    {
                        if (fsError)
                        {
                            ok = false;
                            break;
                        }
                        const auto status = it->symlink_status(fsError);
                        if (fsError || (!std::filesystem::is_regular_file(status) && !std::filesystem::is_directory(status)))
                        {
                            fray::logs::engineError("Cannot archive unsupported project file: %s", it->path().string().c_str());
                            ok = false;
                            break;
                        }
                        const std::string name = it->path().lexically_relative(_workspace).generic_string();
                        if (!safeRelative(name))
                        {
                            fray::logs::engineError("Cannot archive invalid project path: %s", name.c_str());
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
                        fray::logs::engineError("Cannot archive project: %s",
                            fsError ? fsError.message().c_str() : zip_strerror(archive));
                        zip_discard(archive);
                        return fray::errors::FAILED_SAVE_PROJECT;
                    }
                    if (zip_close(archive) != 0)
                    {
                        fray::logs::engineError("Cannot save project archive: %s", zip_strerror(archive));
                        zip_discard(archive);
                        return fray::errors::FAILED_SAVE_PROJECT;
                    }
                    _archiveExists = true;
                    return fray::errors::NONE;
                }

                /**
                 * @brief Releases locks and forgets the open project without saving or deleting its workspace.
                 * Closing separates ownership cleanup from the decision to package or delete working files.
                 * It resets the manager after state users detach, like returning keys while leaving the workbench intact.
                 * See fray::files::FileManager::save for explicit packaging.
                 * Requires no attached state managers.
                 * @return NONE on success; FAILED_CLOSE_PROJECT if closed, in use or lock release fails.
                 */
                F_err close()
                {
                    if (!isOpen() || _users != 0)
                    {
                        fray::logs::engineError("Cannot close project: project is closed or state is still open.");
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    return reset() ? fray::errors::NONE : fray::errors::FAILED_CLOSE_PROJECT;
                }

            private:
                /**
                 * @brief Deletes the workspace tree after checking it does not contain protected locations.
                 * Packaged projects may remove their working copy without risking critical directories.
                 * It checks protected paths before removal, like clearing a workbench only after checking its location.
                 * See fray::files::FileManager::save for packaging first.
                 * Requires an open project and no attached state managers; does not release project locks.
                 * @return NONE on success; FAILED_CLOSE_PROJECT if unsafe, in use, closed or removal fails.
                 */
                F_err removeWorkingDirectory()
                {
                    if (!isOpen() || _users != 0)
                    {
                        fray::logs::engineError("Cannot remove project folder: project is closed or state is still open.");
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    std::error_code error;
                    // Tests whether parent is a component-wise prefix of child.
                    const auto contains = [](const std::filesystem::path& parent, const std::filesystem::path& child)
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
                        fray::logs::engineError("Cannot check project folder safety: %s", error.message().c_str());
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    const auto current = std::filesystem::weakly_canonical(cwd, error);
                    if (error)
                    {
                        fray::logs::engineError("Cannot check project folder safety: %s", error.message().c_str());
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    bool protectedFolder = _workspace == _workspace.root_path() || contains(_workspace, current);
                    const char* home = std::getenv("HOME");
#ifdef _WIN32
                    if (home == nullptr || *home == '\0')
                        home = std::getenv("USERPROFILE");
#endif
                    if (home != nullptr && *home != '\0')
                    {
                        const auto homePath = std::filesystem::weakly_canonical(home, error);
                        if (error)
                        {
                            fray::logs::engineError("Cannot check home directory safety: %s", error.message().c_str());
                            return fray::errors::FAILED_CLOSE_PROJECT;
                        }
                        protectedFolder = protectedFolder || contains(_workspace, homePath);
                    }
                    if (protectedFolder)
                    {
                        fray::logs::engineError("Project was archived, but the protected working folder was not removed: %s",
                                               _workspace.string().c_str());
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    std::filesystem::remove_all(_workspace, error);
                    if (error)
                    {
                        fray::logs::engineError("Project was archived, but its working folder could not be removed: %s (%s)",
                                               _workspace.string().c_str(), error.message().c_str());
                        return fray::errors::FAILED_CLOSE_PROJECT;
                    }
                    return fray::errors::NONE;
                }

                /**
                 * @brief Registers an attached state manager; callers must balance this with detach().
                 * Attached state prevents packaging and closing while the database is in use.
                 * The counter tracks one more user, like recording a borrowed key.
                 * See fray::files::FileManager::detach for the matching release.
                 */
                void attach() { ++_users; }
                /**
                 * @brief Unregisters an attached state manager; requires a prior unmatched attach().
                 * Releasing state allows the owner to finish closing once all users detach.
                 * It decrements the attachment counter, like returning a borrowed key.
                 * See fray::files::FileManager::attach for registration.
                 */
                void detach() { --_users; }
                /**
                 * @brief Returns a weak lifetime sentinel that expires when this manager is destroyed.
                 * State managers can detect when their borrowed file owner no longer exists.
                 * The weak reference acts like an expiring ownership ticket.
                 * See fray::files::FileManager::attach for tracking active users.
                 * @return Weak reference to the manager's lifetime sentinel.
                 */
                std::weak_ptr<int> lifetime() const { return _lifetime; }
        };
    }
}

#endif
