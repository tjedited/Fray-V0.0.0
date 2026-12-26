#ifndef FRAY_APPLICATION_STATE_MANAGER_HPP
#define FRAY_APPLICATION_STATE_MANAGER_HPP

#include "application_state_location.hpp"
#include "application_style.hpp"
#include "application_style_history.hpp"
#include "../../utilities/file_manager.hpp"
#include "../../logs/log_functions.hpp"
#include "../../storage/state_manager.hpp"
#include "fray.pb.h"

#include <filesystem>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <unordered_map>

namespace fray
{
    inline constexpr const F_char* applicationPreferencesDomain = "application:preferences";
    inline constexpr const F_char* applicationWorkspaceDomain = "application:workspace";
    inline constexpr const F_char* applicationStyleDomain = "application:styles";
    inline constexpr const F_char* applicationStyleWorkbenchDomain = "application:style-workbench";

    enum class ShutdownPhase
    {
        running,
        stopping,
        ready
    };

    class ApplicationStateManager
    {
        private:
            std::mutex& _mutex;
            const std::string& _applicationId;
            const F_bool& _initialized;
            const ShutdownPhase& _shutdownPhase;
            std::filesystem::path _applicationStateFolder;
            std::filesystem::path _applicationDirectory;
            std::unique_ptr<files::FileManager> _files = std::make_unique<files::FileManager>();
            std::unordered_map<std::string, std::unique_ptr<state::StateManager>> _states;
            F_ulonglong _applicationHistoryEpoch = 0;

        public:
            ApplicationStateManager(
                std::mutex& mutex,
                const std::string& applicationId,
                const F_bool& initialized,
                const ShutdownPhase& phase)
                : _mutex(mutex), _applicationId(applicationId), _initialized(initialized),
                  _shutdownPhase(phase)
            {
            }

            F_void setFolder(
                const std::filesystem::path& folder)
            {
                _applicationStateFolder = folder;
            }

            // Locked accessors borrow the current store only while the coordinator lock is held.
            state::StateManager* storeLocked() const
            {
                const auto found = _states.find("Fray");
                return found != _states.end() && found->second->isOpen()
                    ? found->second.get() : nullptr;
            }

            F_bool filesOpenLocked() const
            {
                return _files->isOpen();
            }

            const std::filesystem::path& directoryLocked() const
            {
                return _applicationDirectory;
            }

            F_ulonglong epochLocked() const
            {
                return _applicationHistoryEpoch;
            }

            F_err openApplicationState()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_initialized || _shutdownPhase != ShutdownPhase::running || _files->isOpen())
                {
                    logs::engineError("%s",
                        errors::description(errors::APPLICATION_STATE_NOT_READY));
                    return errors::FAILED_OPEN_STORE;
                }
                if (_applicationStateFolder.empty())
                {
                    logs::engineError("%s", errors::description(errors::ENGINE_FOLDER_MISSING));
                    return errors::FAILED_OPEN_STORE;
                }
                std::error_code directoryError;
                const auto resolvedDirectory =
                    std::filesystem::canonical(_applicationStateFolder, directoryError);
                if (directoryError ||
                    !std::filesystem::is_directory(resolvedDirectory, directoryError) || directoryError)
                {
                    logs::engineError("%s", errors::description(errors::ENGINE_FOLDER_INVALID));
                    return errors::FAILED_OPEN_STORE;
                }
                _applicationDirectory = resolvedDirectory;
                std::filesystem::path selected;
                ERR(state::readApplicationLocation(_applicationDirectory, selected));
                if (!selected.empty())
                {
                    ERR(switchApplicationStateLocked(selected, false));
                    return errors::NONE;
                }
                ERR(_files->openDirectory(_applicationDirectory, _applicationId));
                const auto database = _files->workingDirectory() / _files->databaseFileName();
                std::error_code error;
                const F_bool existing = std::filesystem::exists(database, error);
                if (error)
                {
                    logs::engineError("%s %s",
                        errors::description(errors::FAILED_INSPECT_DATABASE),
                        error.message().c_str());
                    WRN(_files->close(), errors::FAILED_CLOSE_INSPECTED_FILES);
                    return errors::FAILED_OPEN_STORE;
                }
                auto manager = std::make_unique<state::StateManager>();
                const auto cleanup = [&](F_err)
                {
                    if (manager->isOpen())
                        WRN(manager->close(), errors::FAILED_CLOSE_INITIAL_STATE);
                    WRN(_files->close(), errors::FAILED_CLOSE_INITIAL_FILES);
                };
                ERR(manager->open(*_files, "Fray", _applicationId, existing), cleanup);
                if (existing)
                    ERR(validateApplicationState(*manager), cleanup);
                ERR(validateApplicationPreferences(*manager), cleanup);
                ERR(applyApplicationDefaults(*manager), cleanup);
                ERR(finishStyleRebaseLocked(*manager), cleanup);
                _states.emplace("Fray", std::move(manager));
                ++_applicationHistoryEpoch;
                return errors::NONE;
            }

            F_err switchApplicationState(
                const std::filesystem::path& path)
            {
                if (!path.is_absolute() || path.string().find('\0') != std::string::npos)
                {
                    logs::engineError("%s",
                        errors::description(errors::INVALID_APPLICATION_DATABASE_PATH));
                    return errors::FAILED_OPEN_STORE;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                ERR(switchApplicationStateLocked(path, true));
                return errors::NONE;
            }

            std::filesystem::path applicationStatePath()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _files->isOpen() ? _files->workingDirectory() / _files->databaseFileName()
                                        : std::filesystem::path();
            }

            F_ulonglong applicationHistoryEpoch()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _applicationHistoryEpoch;
            }

            F_err readApplicationPreferences(
                ApplicationPreferences& output)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (!_files->isOpen() || found == _states.end() || !found->second->isOpen())
                {
                    logs::engineError("%s", errors::description(errors::PREFERENCE_STORE_CLOSED));
                    return errors::FAILED_LOAD_STATE;
                }
                ERR(readPreferenceValues(*found->second, output));
                output.set_database_path(
                    (_files->workingDirectory() / _files->databaseFileName()).string());
                return errors::NONE;
            }

            F_err openState(
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (_shutdownPhase != ShutdownPhase::running || !_files->isOpen())
                {
                    logs::engineError("%s",
                        errors::description(errors::APPLICATION_FILES_UNAVAILABLE));
                    return errors::FAILED_OPEN_STORE;
                }
                const auto found = _states.find(name);
                if (found != _states.end() && found->second->isOpen())
                    return errors::NONE;
                auto manager = std::make_unique<state::StateManager>();
                ERR(manager->open(*_files, name, _applicationId));
                _states[name] = std::move(manager);
                return errors::NONE;
            }

            state::StateManager& state(
                const std::string& name)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find(name);
                if (found == _states.end() || !found->second->isOpen())
                    throw std::out_of_range(
                        std::string(errors::description(errors::APPLICATION_STORE_CLOSED)) + " " + name);
                return *found->second;
            }

            template <typename T>
            F_err set(
                const std::string& key,
                const T& value)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    logs::engineError("%s",
                        errors::description(errors::APPLICATION_SAVE_UNAVAILABLE));
                    return errors::FAILED_SAVE_STATE;
                }
                ERR(found->second->set(key, value));
                return errors::NONE;
            }

            template <typename T>
            F_err get(
                const std::string& key,
                T& value)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _states.find("Fray");
                if (found == _states.end() || !found->second->isOpen())
                {
                    logs::engineError("%s",
                        errors::description(errors::APPLICATION_LOAD_UNAVAILABLE));
                    return errors::FAILED_LOAD_STATE;
                }
                ERR(found->second->get(key, value));
                return errors::NONE;
            }

            F_void shutdown()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                for (auto& entry : _states)
                    if (entry.second->isOpen())
                        WRN(entry.second->close(), errors::FAILED_CLOSE_APPLICATION_STATE);
                _states.clear();
                if (_files->isOpen())
                    WRN(_files->close(), errors::FAILED_CLOSE_APPLICATION_FILES);
            }

            static F_err readPreferenceValues(
                state::StateManager& state,
                ApplicationPreferences& output)
            {
                std::string folder;
                F_bool reopen = false;
                F_bool package = false;
                ERR(state.get("application.preferences.defaultSaveLocation", folder));
                ERR(state.get("application.preferences.reopenProjectsOnLaunch", reopen));
                ERR(state.get("application.preferences.packageOnClose", package));
                output.Clear();
                output.set_default_save_location(folder);
                output.set_reopen_projects_on_launch(reopen);
                output.set_package_on_close(package);
                return errors::NONE;
            }

            static F_err writePreferenceValues(
                state::StateManager& state,
                const ApplicationPreferences& values)
            {
                ERR(state.set("application.preferences.defaultSaveLocation",
                              values.default_save_location()));
                ERR(state.set("application.preferences.reopenProjectsOnLaunch",
                              values.reopen_projects_on_launch()));
                ERR(state.set("application.preferences.packageOnClose", values.package_on_close()));
                return errors::NONE;
            }

            F_err recoverNativeStylesLocked(
                state::StateManager& state)
            {
                style::Recovery recovery;
                ERR(style::readRecovery(state, recovery));
                if (recovery.rebase)
                {
                    logs::engineError("%s", errors::description(errors::INCOMPLETE_STYLE_SWITCH));
                    return errors::FAILED_HISTORY;
                }
                if (!recovery.before)
                    return errors::NONE;
                std::string current;
                ERR(style::loadStyleFile(
                    _applicationDirectory, style::nativeComponentVariantsFile, "", current, false));
                if (current != *recovery.before && current != *recovery.after)
                {
                    logs::engineError("%s", errors::description(errors::EXTERNAL_STYLE_CHANGE));
                    return errors::FAILED_HISTORY;
                }
                if (current != *recovery.after)
                {
                    ERR(style::saveStyleFile(
                        _applicationDirectory, style::nativeComponentVariantsFile, *recovery.after));
                }
                ERR(style::updateRecovery(state, false, true));
                return errors::NONE;
            }

        private:
            F_err applyApplicationDefaults(
                state::StateManager& state)
            {
                const auto apply = [&](const std::string& key, const auto& value) -> F_err
                {
                    F_bool exists = false;
                    ERR(state.contains(key, exists));
                    if (!exists)
                        ERR(state.set(key, value));
                    return errors::NONE;
                };
                ERR(apply("application.preferences.defaultSaveLocation", std::string()));
                ERR(apply("application.preferences.reopenProjectsOnLaunch", false));
                ERR(apply("application.preferences.packageOnClose", false));
                ERR(apply("application.info.stateKind", "application"));
                return errors::NONE;
            }

            F_err validateApplicationState(
                state::StateManager& state)
            {
                std::string kind;
                const F_err result = state.get("application.info.stateKind", kind);
                if (result != errors::NONE || kind != "application")
                {
                    logs::engineError("%s", errors::description(errors::WRONG_DATABASE_KIND));
                    return errors::FAILED_OPEN_STORE;
                }
                return errors::NONE;
            }

            F_err validateApplicationPreferences(
                state::StateManager& state)
            {
                std::string folder;
                F_bool reopen = false;
                F_bool package = false;
                const auto check = [&](const std::string& key, auto& value) -> F_err
                {
                    F_bool exists = false;
                    ERR(state.contains(key, exists));
                    if (exists)
                        ERR(state.get(key, value));
                    return errors::NONE;
                };
                ERR(check("application.preferences.defaultSaveLocation", folder),
                    errors::INVALID_STORED_PREFERENCE);
                ERR(check("application.preferences.reopenProjectsOnLaunch", reopen),
                    errors::INVALID_STORED_PREFERENCE);
                ERR(check("application.preferences.packageOnClose", package),
                    errors::INVALID_STORED_PREFERENCE);
                return errors::NONE;
            }

            F_err rebaseNativeStylesLocked(
                state::StateManager& state)
            {
                return state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (sqlite3_exec(
                                db, "SAVEPOINT fray_style_rebase", nullptr, nullptr, nullptr) !=
                            SQLITE_OK)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_BEGIN_STYLE_RESET),
                                sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        F_err result =
                            history::HistoryManager(state).resetDomain(applicationStyleDomain);
                        if (result == errors::NONE)
                            result = style::updateRecovery(state, false, true);
                        if (result == errors::NONE &&
                            sqlite3_exec(db, "RELEASE fray_style_rebase", nullptr, nullptr, nullptr) ==
                                SQLITE_OK)
                            return errors::NONE;
                        logs::engineError("%s %s",
                            errors::description(errors::FAILED_STYLE_RESET), sqlite3_errmsg(db));
                        if (sqlite3_exec(
                                db, "ROLLBACK TO fray_style_rebase", nullptr, nullptr, nullptr) !=
                                SQLITE_OK ||
                            sqlite3_exec(db, "RELEASE fray_style_rebase", nullptr, nullptr, nullptr) !=
                                SQLITE_OK)
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_ROLLBACK_STYLE_RESET),
                                sqlite3_errmsg(db));
                        return errors::FAILED_HISTORY;
                    });
            }

            F_err finishStyleRebaseLocked(
                state::StateManager& state)
            {
                style::Recovery recovery;
                ERR(style::readRecovery(state, recovery));
                if (recovery.rebase)
                    ERR(rebaseNativeStylesLocked(state));
                return errors::NONE;
            }

            F_err switchApplicationStateLocked(
                const std::filesystem::path& path,
                F_bool persist)
            {
                if (_shutdownPhase != ShutdownPhase::running || _applicationDirectory.empty())
                {
                    logs::engineError("%s", errors::description(errors::SWITCH_UNAVAILABLE));
                    return errors::FAILED_OPEN_STORE;
                }
                std::error_code error;
                const auto status = std::filesystem::symlink_status(path, error);
                if (error || !std::filesystem::is_regular_file(status))
                {
                    logs::engineError("%s", errors::description(errors::INVALID_SWITCH_FILE));
                    return errors::FAILED_OPEN_STORE;
                }
                if (_files->isOpen())
                {
                    const auto current = _files->workingDirectory() / _files->databaseFileName();
                    if (std::filesystem::equivalent(current, path, error) && !error)
                        return persist ? state::writeApplicationLocation(_applicationDirectory, current)
                                       : errors::NONE;
                    if (error)
                    {
                        logs::engineError("%s %s",
                            errors::description(errors::FAILED_COMPARE_DATABASES),
                            error.message().c_str());
                        return errors::FAILED_OPEN_STORE;
                    }
                }
                auto files = std::make_unique<files::FileManager>();
                ERR(files->openDatabase(path));
                auto manager = std::make_unique<state::StateManager>();
                ERR(manager->open(*files, "Fray", _applicationId, true));
                ERR(validateApplicationState(*manager));
                ERR(validateApplicationPreferences(*manager));
                ERR(applyApplicationDefaults(*manager));
                std::unordered_map<std::string, std::unique_ptr<state::StateManager>> states;
                states.emplace("Fray", std::move(manager));
                for (const auto& entry : _states)
                {
                    if (entry.first == "Fray" || !entry.second->isOpen())
                        continue;
                    auto extra = std::make_unique<state::StateManager>();
                    ERR(extra->open(*files, entry.first, _applicationId));
                    states.emplace(entry.first, std::move(extra));
                }
                const auto selected = files->workingDirectory() / files->databaseFileName();
                if (persist)
                {
                    const auto current = _states.find("Fray");
                    if (!_files->isOpen() || current == _states.end() || !current->second->isOpen())
                    {
                        logs::engineError("%s",
                            errors::description(errors::CURRENT_DATABASE_UNAVAILABLE));
                        return errors::FAILED_OPEN_STORE;
                    }
                    ERR(recoverNativeStylesLocked(*current->second));
                    auto& target = *states.at("Fray");
                    ERR(style::updateRecovery(target, true, false));
                    const auto previous = _files->workingDirectory() / _files->databaseFileName();
                    ERR(target.withDatabase(
                        [&](sqlite3* db) -> F_err
                        {
                            if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) !=
                                SQLITE_OK)
                            {
                                logs::engineError("%s %s",
                                    errors::description(errors::FAILED_BEGIN_SWITCH),
                                    sqlite3_errmsg(db));
                                return errors::FAILED_HISTORY;
                            }
                            F_err status = rebaseNativeStylesLocked(target);
                            F_bool locationWritten = false;
                            if (status == errors::NONE)
                            {
                                status =
                                    state::writeApplicationLocation(_applicationDirectory, selected);
                                locationWritten = status == errors::NONE;
                            }
                            if (status == errors::NONE &&
                                sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_OK)
                                return errors::NONE;
                            if (status == errors::NONE)
                            {
                                logs::engineError("%s %s",
                                    errors::description(errors::FAILED_COMMIT_SWITCH),
                                    sqlite3_errmsg(db));
                                status = errors::FAILED_HISTORY;
                            }
                            if (sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                                logs::engineError("%s %s",
                                    errors::description(errors::FAILED_ROLLBACK_SWITCH),
                                    sqlite3_errmsg(db));
                            if (locationWritten && state::writeApplicationLocation(
                                                       _applicationDirectory, previous) != errors::NONE)
                                logs::engineError("%s",
                                    errors::description(errors::FAILED_RESTORE_DATABASE_LOCATION));
                            return status;
                        }));
                }
                else
                    ERR(finishStyleRebaseLocked(*states.at("Fray")));
                auto previousFiles = std::move(_files);
                auto previousStates = std::move(_states);
                _files = std::move(files);
                _states = std::move(states);
                ++_applicationHistoryEpoch;
                for (auto& entry : previousStates)
                    if (entry.second->isOpen() && entry.second->close() != errors::NONE)
                        logs::engineError("%s %s",
                            errors::description(errors::FAILED_CLOSE_PREVIOUS_STATE),
                            entry.first.c_str());
                previousStates.clear();
                if (previousFiles->isOpen() && previousFiles->close() != errors::NONE)
                    logs::engineError("%s",
                        errors::description(errors::FAILED_CLOSE_PREVIOUS_FILES));
                return errors::NONE;
            }

    };
}

#endif
