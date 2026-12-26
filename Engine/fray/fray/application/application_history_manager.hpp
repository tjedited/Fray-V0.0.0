#ifndef FRAY_APPLICATION_HISTORY_MANAGER_HPP
#define FRAY_APPLICATION_HISTORY_MANAGER_HPP

#include "application_state_manager.hpp"
#include "../projects/project_registry.hpp"
#include "../../storage/history_manager.hpp"

namespace fray
{
    class ApplicationHistoryManager
    {
        private:
            std::mutex& _mutex;
            ApplicationStateManager& _state;
            const projects::ProjectRegistry& _registry;
            std::atomic<F_ulonglong> _projectHistoryDispatchRevision{0};

        public:
            ApplicationHistoryManager(
                std::mutex& mutex,
                ApplicationStateManager& state,
                const projects::ProjectRegistry& registry)
                : _mutex(mutex), _state(state), _registry(registry)
            {
            }

            F_ulonglong nextDispatch()
            {
                return ++_projectHistoryDispatchRevision;
            }

            F_bool currentDispatch(
                F_ulonglong revision) const
            {
                return _projectHistoryDispatchRevision.load() == revision;
            }

            F_err readApplicationWorkspace(
                std::optional<history::Node>& head,
                F_ulonglong& epoch)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                head.reset();
                epoch = _state.epochLocked();
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s", errors::description(errors::WORKSPACE_STORE_CLOSED));
                    return errors::FAILED_LOAD_STATE;
                }
                ERR(history::HistoryManager(*store).head(applicationWorkspaceDomain, head));
                return errors::NONE;
            }

            F_err recordApplicationWorkspace(
                const std::string& before,
                const std::string& after,
                F_ulonglong epoch)
            {
                if (before.empty() || after.empty() || before.size() > projects::maxLayoutBytes ||
                    after.size() > projects::maxLayoutBytes)
                {
                    logs::engineError("%s", errors::description(errors::INVALID_WORKSPACE_SIZE));
                    return errors::INVALID_MESSAGE;
                }
                return applicationHistoryTransaction(
                    [&](state::StateManager&, history::HistoryManager& history) -> F_err
                    {
                        if (epoch != _state.epochLocked())
                        {
                            logs::engineError("%s",
                                errors::description(errors::WORKSPACE_DATABASE_CHANGED));
                            return errors::FAILED_HISTORY;
                        }
                        std::optional<history::Node> head;
                        std::optional<history::Node> latest;
                        if (history.head(applicationWorkspaceDomain, head) != errors::NONE ||
                            history.latest(applicationWorkspaceDomain, latest) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if ((head && head->payload != before) || (!head && latest) ||
                            (latest && latest->revision >= static_cast<F_ulonglong>(INT64_MAX)))
                        {
                            logs::engineError("%s",
                                errors::description(errors::STALE_WORKSPACE_HISTORY));
                            return errors::FAILED_HISTORY;
                        }
                        if (before == after)
                            return errors::NONE;
                        F_bool created = false;
                        if (!head && (history.record(applicationWorkspaceDomain, 0, before, created) !=
                                          errors::NONE ||
                                      !created))
                            return errors::FAILED_HISTORY;
                        const F_ulonglong revision = latest ? latest->revision + 1 : 1;
                        if (history.record(applicationWorkspaceDomain, revision, after, created) !=
                                errors::NONE ||
                            !created)
                            return errors::FAILED_HISTORY;
                        return errors::NONE;
                    });
            }

            F_err stepApplicationWorkspace(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                std::optional<history::Node>& restored)
            {
                restored.reset();
                std::optional<history::Node> result;
                const F_err status = applicationHistoryTransaction(
                    [&](state::StateManager&, history::HistoryManager& history) -> F_err
                    {
                        if (!selected.step ||
                            selected.step->action.domain != applicationWorkspaceDomain ||
                            epoch != _state.epochLocked() || !_registry.matchesActiveProjectLocked(projectId))
                        {
                            logs::engineError("%s",
                                errors::description(errors::STALE_WORKSPACE_SELECTION));
                            return errors::FAILED_HISTORY;
                        }
                        if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                            history.head(applicationWorkspaceDomain, result) != errors::NONE || !result)
                            return errors::FAILED_HISTORY;
                        return errors::NONE;
                    });
                if (status == errors::NONE)
                    restored = std::move(result);
                return status;
            }

            F_err changeApplicationPreferences(
                const ApplicationPreferenceChange& change)
            {
                if (change.change_case() == ApplicationPreferenceChange::kDefaultSaveLocation)
                {
                    const auto& folder = change.default_save_location();
                    const std::filesystem::path path(folder);
                    std::error_code error;
                    if ((!folder.empty() &&
                         (!path.is_absolute() || folder.find('\0') != std::string::npos ||
                          !std::filesystem::is_directory(path, error))) ||
                        error)
                    {
                        logs::engineError("%s",
                            errors::description(errors::DEFAULT_LOCATION_UNAVAILABLE));
                        return errors::INVALID_MESSAGE;
                    }
                }
                return applicationHistoryTransaction(
                    [&](state::StateManager& state, history::HistoryManager& history) -> F_err
                    {
                        ApplicationPreferences before;
                        ERR(_state.readPreferenceValues(state, before));
                        ApplicationPreferences after = before;
                        switch (change.change_case())
                        {
                        case ApplicationPreferenceChange::kDefaultSaveLocation:
                            after.set_default_save_location(change.default_save_location());
                            break;
                        case ApplicationPreferenceChange::kReopenProjectsOnLaunch:
                            after.set_reopen_projects_on_launch(change.reopen_projects_on_launch());
                            break;
                        case ApplicationPreferenceChange::kPackageOnClose:
                            after.set_package_on_close(change.package_on_close());
                            break;
                        case ApplicationPreferenceChange::kReset:
                            if (!change.reset())
                            {
                                logs::engineError("%s",
                                    errors::description(errors::INVALID_PREFERENCE_RESET));
                                return errors::INVALID_MESSAGE;
                            }
                            after.Clear();
                            break;
                        default:
                            logs::engineError("%s",
                                errors::description(errors::INVALID_PREFERENCE_CHANGE));
                            return errors::INVALID_MESSAGE;
                        }

                        std::optional<history::Node> head;
                        if (history.head(applicationPreferencesDomain, head) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        const std::string original = before.SerializeAsString();
                        if (head && head->payload != original)
                        {
                            logs::engineError("%s",
                                errors::description(errors::PREFERENCE_HISTORY_MISMATCH));
                            return errors::FAILED_HISTORY;
                        }
                        const std::string updated = after.SerializeAsString();
                        if (original == updated)
                            return errors::NONE;

                        std::optional<history::Node> latest;
                        if (history.latest(applicationPreferencesDomain, latest) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if ((!head && latest) ||
                            (latest && latest->revision >= static_cast<F_ulonglong>(INT64_MAX)))
                        {
                            logs::engineError("%s",
                                errors::description(errors::INVALID_PREFERENCE_REVISION));
                            return errors::FAILED_HISTORY;
                        }
                        F_bool created = false;
                        if (!head &&
                            (history.record(applicationPreferencesDomain, 0, original, created) !=
                                 errors::NONE ||
                             !created))
                            return errors::FAILED_HISTORY;
                        const F_ulonglong revision = latest ? latest->revision + 1 : 1;
                        if (history.record(applicationPreferencesDomain, revision, updated, created) !=
                                errors::NONE ||
                            !created)
                            return errors::FAILED_HISTORY;
                        ERR(_state.writePreferenceValues(state, after));
                        return errors::NONE;
                    });
            }

            F_err stepApplicationPreferences(
                F_bool redo,
                F_bool& changed,
                const history::Step* selected = nullptr,
                F_ulonglong selectionEpoch = 0,
                const std::optional<F_longlong>& expectedChanges = std::nullopt,
                const std::optional<std::string>& expectedProjectId = std::nullopt)
            {
                changed = false;
                F_bool restored = false;
                const F_err result = applicationHistoryTransaction(
                    [&](state::StateManager& state, history::HistoryManager& history) -> F_err
                    {
                        if (expectedProjectId)
                        {
                            if (!_registry.matchesActiveProjectLocked(*expectedProjectId))
                            {
                                logs::engineError("%s",
                                    errors::description(errors::PREFERENCE_PROJECT_CHANGED));
                                return errors::FAILED_HISTORY;
                            }
                        }
                        if (selected && (selectionEpoch != _state.epochLocked() ||
                                         selected->action.domain != applicationPreferencesDomain))
                        {
                            logs::engineError("%s",
                                errors::description(errors::STALE_PREFERENCE_SELECTION));
                            return errors::FAILED_HISTORY;
                        }
                        ApplicationPreferences current;
                        ERR(_state.readPreferenceValues(state, current));
                        std::optional<history::Node> head;
                        if (history.head(applicationPreferencesDomain, head) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (head && head->payload != current.SerializeAsString())
                        {
                            logs::engineError("%s",
                                errors::description(errors::PREFERENCE_RESTORE_MISMATCH));
                            return errors::FAILED_HISTORY;
                        }
                        std::optional<history::Node> target;
                        if (selected)
                        {
                            if (history.apply(*selected, redo, expectedChanges) != errors::NONE)
                                return errors::FAILED_HISTORY;
                            if (history.head(applicationPreferencesDomain, target) != errors::NONE ||
                                !target)
                            {
                                logs::engineError("%s",
                                    errors::description(errors::MISSING_PREFERENCE_TARGET));
                                return errors::FAILED_HISTORY;
                            }
                        }
                        else if (history.step(applicationPreferencesDomain, redo, target) !=
                                 errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (!target)
                            return errors::NONE;
                        ApplicationPreferences values;
                        if (!values.ParseFromString(target->payload) ||
                            !values.database_path().empty() || !values.error().empty())
                        {
                            logs::engineError("%s",
                                errors::description(errors::INVALID_PREFERENCE_SNAPSHOT));
                            return errors::FAILED_HISTORY;
                        }
                        ERR(_state.writePreferenceValues(state, values));
                        restored = true;
                        return errors::NONE;
                    });
                changed = result == errors::NONE && restored;
                return result;
            }

            F_err resetApplicationPreferences()
            {
                ApplicationPreferenceChange change;
                change.set_reset(true);
                ERR(changeApplicationPreferences(change));
                return errors::NONE;
            }

            history::HistoryManager applicationHistory()
            {
                return history::HistoryManager(_state.state("Fray"));
            }

            template <typename Function>
            F_err applicationHistoryTransactionLocked(
                Function&& function)
            {
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s", errors::description(errors::HISTORY_STORE_CLOSED));
                    return errors::FAILED_SAVE_STATE;
                }
                auto& state = *store;
                history::HistoryManager history(state);
                return state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_BEGIN_HISTORY),
                                sqlite3_errmsg(db));
                            return errors::FAILED_SAVE_STATE;
                        }
                        F_err result = function(state, history);
                        if (result == errors::NONE)
                        {
                            if (sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_OK)
                                return errors::NONE;
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_COMMIT_HISTORY),
                                sqlite3_errmsg(db));
                            result = errors::FAILED_SAVE_STATE;
                        }
                        if (sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_ROLLBACK_HISTORY),
                                sqlite3_errmsg(db));
                        return result;
                    });
            }

            template <typename Function>
            F_err applicationHistoryTransaction(
                Function&& function)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                ERR(applicationHistoryTransactionLocked(std::forward<Function>(function)));
                return errors::NONE;
            }

    };
}

#endif
