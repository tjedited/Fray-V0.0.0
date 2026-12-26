#ifndef FRAY_APPLICATION_STYLE_MANAGER_HPP
#define FRAY_APPLICATION_STYLE_MANAGER_HPP

#include "application_history_manager.hpp"

namespace fray
{
    class ApplicationStyleManager
    {
        private:
            std::mutex& _mutex;
            ApplicationStateManager& _state;
            const projects::ProjectRegistry& _registry;
            ApplicationHistoryManager& _history;
        public:
            ApplicationStyleManager(
                std::mutex& mutex,
                ApplicationStateManager& state,
                const projects::ProjectRegistry& registry,
                ApplicationHistoryManager& history)
                : _mutex(mutex), _state(state), _registry(registry), _history(history)
            {
            }

            F_err loadNativeComponentVariants(
                std::string& contents,
                F_ulonglong* epoch = nullptr)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (epoch)
                    *epoch = _state.epochLocked();
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s", errors::description(errors::STYLE_LOAD_UNAVAILABLE));
                    return errors::FAILED_LOAD_STATE;
                }
                ERR(_state.recoverNativeStylesLocked(*store));
                ERR(style::loadStyleFile(_state.directoryLocked(),
                                         style::nativeComponentVariantsFile,
                                         R"({"version":1,"variants":[]})",
                                         contents));
                return errors::NONE;
            }

            F_err loadWindowSizes(
                std::string& contents)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                ERR(style::loadStyleFile(
                    _state.directoryLocked(), style::windowSizesFile, "{}", contents));
                return errors::NONE;
            }

            F_err saveWindowSizes(
                const WindowSizes& sizes)
            {
                const auto valid = [](F_ulong value) { return value > 0 && value <= 100000; };
                if (!valid(sizes.main_width()) || !valid(sizes.main_height()) ||
                    !valid(sizes.loading_width()) || !valid(sizes.loading_height()))
                {
                    logs::engineError("%s",
                        errors::description(errors::INVALID_WINDOW_DIMENSIONS));
                    return errors::INVALID_MESSAGE;
                }
                const std::string value =
                    "{\"main\":{\"width\":" + std::to_string(sizes.main_width()) +
                    ",\"height\":" + std::to_string(sizes.main_height()) +
                    "},\"loading\":{\"width\":" + std::to_string(sizes.loading_width()) +
                    ",\"height\":" + std::to_string(sizes.loading_height()) + "}}";
                std::lock_guard<std::mutex> lock(_mutex);
                ERR(style::saveStyleFile(_state.directoryLocked(), style::windowSizesFile, value));
                return errors::NONE;
            }

            F_err saveNativeComponentVariants(
                const std::string& before,
                const std::string& contents,
                F_ulonglong epoch)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (before.size() > style::maximumStyleSize ||
                    contents.size() > style::maximumStyleSize ||
                    before.find('\0') != std::string::npos || contents.find('\0') != std::string::npos)
                {
                    logs::engineError("%s", errors::description(errors::INVALID_STYLE_CONTENTS));
                    return errors::INVALID_MESSAGE;
                }
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s", errors::description(errors::STYLE_SAVE_UNAVAILABLE));
                    return errors::FAILED_SAVE_STATE;
                }
                if (epoch != _state.epochLocked())
                {
                    logs::engineError("%s", errors::description(errors::STYLE_DATABASE_CHANGED));
                    return errors::FAILED_HISTORY;
                }
                auto& state = *store;
                ERR(_state.recoverNativeStylesLocked(state));
                std::string current;
                ERR(style::loadStyleFile(
                    _state.directoryLocked(), style::nativeComponentVariantsFile, "", current, false));
                if (current != before)
                {
                    logs::engineError("%s", errors::description(errors::STYLE_FILE_CHANGED));
                    return errors::FAILED_HISTORY;
                }
                if (before == contents)
                    return errors::NONE;
                ERR(_history.applicationHistoryTransactionLocked(
                    [&](state::StateManager& store, history::HistoryManager& history) -> F_err
                    {
                        std::optional<history::Node> action;
                        if (style::recordRevision(
                                history, applicationStyleDomain, before, contents, action) !=
                            errors::NONE)
                            return errors::FAILED_HISTORY;
                        ERR(style::stageReplacement(store, before, contents));
                        return errors::NONE;
                    }));
                ERR(_state.recoverNativeStylesLocked(state));
                return errors::NONE;
            }

            F_err readApplicationStyleWorkbench(
                std::optional<history::Node>& head,
                std::string& drafts,
                F_ulonglong& epoch,
                std::string* styles = nullptr)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                head.reset();
                drafts.clear();
                epoch = _state.epochLocked();
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s",
                        errors::description(errors::WORKBENCH_LOAD_UNAVAILABLE));
                    return errors::FAILED_LOAD_STATE;
                }
                auto& state = *store;
                if (styles)
                {
                    ERR(_state.recoverNativeStylesLocked(state));
                    ERR(style::loadStyleFile(
                        _state.directoryLocked(), style::nativeComponentVariantsFile, "", *styles, false));
                }
                ERR(readStyleWorkbenchDrafts(state, drafts));
                ERR(history::HistoryManager(state).head(applicationStyleWorkbenchDomain, head));
                return errors::NONE;
            }

            F_err recordApplicationStyleWorkbench(
                const std::string& before,
                const std::string& after,
                const std::string& draftsBefore,
                const std::string& draftsAfter,
                F_ulonglong epoch,
                const std::string& stylesBefore = "",
                const std::string& stylesAfter = "")
            {
                if (before.empty() || after.empty() || draftsAfter.empty() ||
                    before.size() > projects::maxLayoutBytes ||
                    after.size() > projects::maxLayoutBytes ||
                    draftsBefore.size() > projects::maxLayoutBytes ||
                    draftsAfter.size() > projects::maxLayoutBytes ||
                    stylesBefore.empty() != stylesAfter.empty() ||
                    stylesBefore.size() > style::maximumStyleSize ||
                    stylesAfter.size() > style::maximumStyleSize ||
                    stylesBefore.find('\0') != std::string::npos ||
                    stylesAfter.find('\0') != std::string::npos)
                {
                    logs::engineError("%s", errors::description(errors::INVALID_WORKBENCH_SIZE));
                    return errors::INVALID_MESSAGE;
                }
                std::lock_guard<std::mutex> lock(_mutex);
                auto* store = _state.storeLocked();
                if (!store)
                {
                    logs::engineError("%s",
                        errors::description(errors::WORKBENCH_SAVE_UNAVAILABLE));
                    return errors::FAILED_HISTORY;
                }
                if (!stylesBefore.empty())
                {
                    ERR(_state.recoverNativeStylesLocked(*store));
                    std::string current;
                    ERR(style::loadStyleFile(
                        _state.directoryLocked(), style::nativeComponentVariantsFile, "", current, false));
                    if (current != stylesBefore)
                    {
                        logs::engineError("%s",
                            errors::description(errors::WORKBENCH_STYLE_CHANGED));
                        return errors::FAILED_HISTORY;
                    }
                }
                ERR(_history.applicationHistoryTransactionLocked(
                    [&](state::StateManager& state, history::HistoryManager& history) -> F_err
                    {
                        if (epoch != _state.epochLocked())
                        {
                            logs::engineError("%s",
                                errors::description(errors::WORKBENCH_DATABASE_CHANGED));
                            return errors::FAILED_HISTORY;
                        }
                        std::optional<history::Node> head;
                        std::optional<history::Node> latest;
                        std::string currentDrafts;
                        ERR(readStyleWorkbenchDrafts(state, currentDrafts));
                        if (history.head(applicationStyleWorkbenchDomain, head) != errors::NONE ||
                            history.latest(applicationStyleWorkbenchDomain, latest) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (currentDrafts != draftsBefore || (head && head->payload != before) ||
                            (!head && latest) ||
                            (latest && latest->revision >= static_cast<F_ulonglong>(INT64_MAX)))
                        {
                            logs::engineError("%s",
                                errors::description(errors::STALE_WORKBENCH_HISTORY));
                            return errors::FAILED_HISTORY;
                        }
                        std::optional<history::Node> styleAction;
                        if (!stylesBefore.empty() && style::recordRevision(history,
                                                                           applicationStyleDomain,
                                                                           stylesBefore,
                                                                           stylesAfter,
                                                                           styleAction) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (before != after)
                        {
                            F_bool created = false;
                            if (!head &&
                                (history.record(applicationStyleWorkbenchDomain, 0, before, created) !=
                                     errors::NONE ||
                                 !created))
                                return errors::FAILED_HISTORY;
                            const F_ulonglong revision = latest ? latest->revision + 1 : 1;
                            if (history.record(
                                    applicationStyleWorkbenchDomain, revision, after, created) !=
                                    errors::NONE ||
                                !created)
                                return errors::FAILED_HISTORY;
                            if (styleAction)
                            {
                                std::optional<history::Node> columnAction;
                                if (history.head(applicationStyleWorkbenchDomain, columnAction) !=
                                        errors::NONE ||
                                    !columnAction ||
                                    history.group(*styleAction, *columnAction) != errors::NONE)
                                    return errors::FAILED_HISTORY;
                            }
                        }
                        if (styleAction &&
                            style::stageReplacement(state, stylesBefore, stylesAfter) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        if (currentDrafts != draftsAfter)
                            ERR(writeStyleWorkbenchDrafts(state, draftsAfter));
                        return errors::NONE;
                    }));
                if (!stylesBefore.empty())
                    ERR(_state.recoverNativeStylesLocked(*store));
                return errors::NONE;
            }

            F_err stepApplicationStyleGroup(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& stylesBefore,
                const std::string& columnsBefore,
                std::vector<history::Node>& restored)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                restored.clear();
                auto* store = _state.storeLocked();
                if (!store || !selected.step ||
                    epoch != _state.epochLocked() || !_registry.matchesActiveProjectLocked(projectId))
                {
                    logs::engineError("%s", errors::description(errors::STALE_LINKED_SELECTION));
                    return errors::FAILED_HISTORY;
                }
                auto& state = *store;
                ERR(_state.recoverNativeStylesLocked(state));
                std::string current;
                ERR(style::loadStyleFile(
                    _state.directoryLocked(), style::nativeComponentVariantsFile, "", current, false));
                if (current != stylesBefore)
                {
                    logs::engineError("%s", errors::description(errors::LINKED_REGISTRY_CHANGED));
                    return errors::FAILED_HISTORY;
                }
                std::vector<history::Node> result;
                ERR(_history.applicationHistoryTransactionLocked(
                    [&](state::StateManager& store, history::HistoryManager& history) -> F_err
                    {
                        std::optional<history::Node> columns;
                        std::optional<history::Node> styleHead;
                        if (history.head(applicationStyleWorkbenchDomain, columns) != errors::NONE ||
                            !columns || columns->payload != columnsBefore ||
                            history.head(applicationStyleDomain, styleHead) != errors::NONE ||
                            !styleHead || styleHead->payload != current ||
                            history.applyGroup(selected, redo, result) != errors::NONE)
                        {
                            logs::engineError("%s",
                                errors::description(errors::LINKED_COLUMNS_CHANGED));
                            return errors::FAILED_HISTORY;
                        }
                        const auto styles =
                            std::find_if(result.begin(),
                                         result.end(),
                                         [](const history::Node& node)
                                         { return node.domain == applicationStyleDomain; });
                        const auto workbench =
                            std::find_if(result.begin(),
                                         result.end(),
                                         [](const history::Node& node)
                                         { return node.domain == applicationStyleWorkbenchDomain; });
                        if (result.size() != 2 || styles == result.end() || workbench == result.end())
                        {
                            logs::engineError("%s",
                                errors::description(errors::INVALID_LINKED_DOMAINS));
                            return errors::FAILED_HISTORY;
                        }
                        ERR(style::stageReplacement(store, current, styles->payload));
                        return errors::NONE;
                    }));
                ERR(_state.recoverNativeStylesLocked(state));
                restored = std::move(result);
                return errors::NONE;
            }

            F_err stepApplicationStyleWorkbench(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                restored.reset();
                std::optional<history::Node> result;
                const F_err status = _history.applicationHistoryTransaction(
                    [&](state::StateManager&, history::HistoryManager& history) -> F_err
                    {
                        if (!selected.step ||
                            selected.step->action.domain != applicationStyleWorkbenchDomain ||
                            epoch != _state.epochLocked() || !_registry.matchesActiveProjectLocked(projectId))
                        {
                            logs::engineError("%s",
                                errors::description(errors::STALE_WORKBENCH_SELECTION));
                            return errors::FAILED_HISTORY;
                        }
                        std::optional<history::Node> head;
                        if (history.head(applicationStyleWorkbenchDomain, head) != errors::NONE ||
                            !head || head->payload != before)
                        {
                            logs::engineError("%s",
                                errors::description(errors::WORKBENCH_COLUMNS_CHANGED));
                            return errors::FAILED_HISTORY;
                        }
                        if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                            history.head(applicationStyleWorkbenchDomain, result) != errors::NONE ||
                            !result)
                            return errors::FAILED_HISTORY;
                        return errors::NONE;
                    });
                if (status == errors::NONE)
                    restored = std::move(result);
                return status;
            }

            F_err stepApplicationStyles(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                restored.reset();
                auto* store = _state.storeLocked();
                if (!store || !selected.step ||
                    selected.step->action.domain != applicationStyleDomain ||
                    epoch != _state.epochLocked() || !_registry.matchesActiveProjectLocked(projectId))
                {
                    logs::engineError("%s", errors::description(errors::STALE_STYLE_SELECTION));
                    return errors::FAILED_HISTORY;
                }
                auto& state = *store;
                ERR(_state.recoverNativeStylesLocked(state));
                std::string current;
                ERR(style::loadStyleFile(
                    _state.directoryLocked(), style::nativeComponentVariantsFile, "", current, false));
                if (current != before)
                {
                    logs::engineError("%s",
                        errors::description(errors::DISPLAYED_REGISTRY_CHANGED));
                    return errors::FAILED_HISTORY;
                }
                std::optional<history::Node> result;
                ERR(_history.applicationHistoryTransactionLocked(
                    [&](state::StateManager& store, history::HistoryManager& history) -> F_err
                    {
                        std::optional<history::Node> head;
                        if (history.head(applicationStyleDomain, head) != errors::NONE || !head ||
                            head->payload != current)
                        {
                            logs::engineError("%s", errors::description(errors::STALE_STYLE_FILE));
                            return errors::FAILED_HISTORY;
                        }
                        if (history.apply(*selected.step, redo, selected.changes) != errors::NONE ||
                            history.head(applicationStyleDomain, result) != errors::NONE || !result)
                            return errors::FAILED_HISTORY;
                        ERR(style::stageReplacement(store, current, result->payload));
                        return errors::NONE;
                    }));
                ERR(_state.recoverNativeStylesLocked(state));
                restored = std::move(result);
                return errors::NONE;
            }

        private:
            static F_err readStyleWorkbenchDrafts(
                state::StateManager& state,
                std::string& drafts)
            {
                drafts.clear();
                return state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (sqlite3_exec(db,
                                         "CREATE TABLE IF NOT EXISTS fray_style_workbench_drafts "
                                         "(id INTEGER PRIMARY KEY CHECK(id=1), drafts TEXT NOT NULL)",
                                         nullptr,
                                         nullptr,
                                         nullptr) != SQLITE_OK)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_INITIALIZE_DRAFTS),
                                sqlite3_errmsg(db));
                            return errors::FAILED_LOAD_STATE;
                        }
                        sqlite3_stmt* raw = nullptr;
                        if (sqlite3_prepare_v2(
                                db,
                                "SELECT drafts FROM fray_style_workbench_drafts WHERE id=1",
                                -1,
                                &raw,
                                nullptr) != SQLITE_OK)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_READ_DRAFTS),
                                sqlite3_errmsg(db));
                            sqlite3_finalize(raw);
                            return errors::FAILED_LOAD_STATE;
                        }
                        std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> query(
                            raw, sqlite3_finalize);
                        const F_long result = sqlite3_step(query.get());
                        if (result == SQLITE_DONE)
                            return errors::NONE;
                        if (result != SQLITE_ROW || sqlite3_column_type(query.get(), 0) != SQLITE_TEXT)
                        {
                            logs::engineError("%s",
                                errors::description(errors::INVALID_DRAFT_DATA));
                            return errors::FAILED_LOAD_STATE;
                        }
                        const auto* text = sqlite3_column_text(query.get(), 0);
                        if (!text)
                        {
                            logs::engineError("%s",
                                errors::description(errors::INVALID_DRAFT_TEXT));
                            return errors::FAILED_LOAD_STATE;
                        }
                        drafts.assign(reinterpret_cast<const F_char*>(text),
                                      sqlite3_column_bytes(query.get(), 0));
                        return errors::NONE;
                    });
            }

            static F_err writeStyleWorkbenchDrafts(
                state::StateManager& state,
                const std::string& drafts)
            {
                return state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        sqlite3_stmt* raw = nullptr;
                        if (sqlite3_prepare_v2(
                                db,
                                "INSERT INTO fray_style_workbench_drafts(id, drafts) VALUES(1, ?1) "
                                "ON CONFLICT(id) DO UPDATE SET drafts=excluded.drafts",
                                -1,
                                &raw,
                                nullptr) != SQLITE_OK)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_PREPARE_DRAFTS),
                                sqlite3_errmsg(db));
                            sqlite3_finalize(raw);
                            return errors::FAILED_SAVE_STATE;
                        }
                        std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(
                            raw, sqlite3_finalize);
                        if (sqlite3_bind_text64(statement.get(),
                                                1,
                                                drafts.data(),
                                                drafts.size(),
                                                SQLITE_TRANSIENT,
                                                SQLITE_UTF8) != SQLITE_OK ||
                            sqlite3_step(statement.get()) != SQLITE_DONE)
                        {
                            logs::engineError("%s %s",
                                errors::description(errors::FAILED_SAVE_DRAFTS),
                                sqlite3_errmsg(db));
                            return errors::FAILED_SAVE_STATE;
                        }
                        return errors::NONE;
                    });
            }

    };
}

#endif
