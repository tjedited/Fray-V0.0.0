#ifndef FRAY_APPLICATION_STYLE_HISTORY_HPP
#define FRAY_APPLICATION_STYLE_HISTORY_HPP

#include <memory>
#include <climits>
#include <optional>
#include <string>

#include "../../storage/state_manager.hpp"
#include "../../storage/history_manager.hpp"

namespace fray::style
{
    inline F_err recordRevision(
        history::HistoryManager& history,
        const std::string& domain,
        const std::string& before,
        const std::string& after,
        std::optional<history::Node>& action)
    {
        action.reset();
        std::optional<history::Node> head;
        std::optional<history::Node> latest;
        ERR(history.head(domain, head));
        ERR(history.latest(domain, latest));
        const auto max = static_cast<F_ulonglong>(INT64_MAX);
        if ((head && head->payload != before) ||
            (before != after && latest && latest->revision > max - (head ? 1 : 2)))
        {
            logs::engineError("%s", errors::description(errors::STYLE_HISTORY_STALE_OR_EXHAUSTED));
            return errors::FAILED_HISTORY;
        }
        if (before == after)
            return errors::NONE;
        F_ulonglong revision = latest ? latest->revision + 1 : 0;
        F_bool created = false;
        if (!head)
        {
            ERR(history.record(domain, revision++, before, created));
            if (!created)
                return errors::FAILED_HISTORY;
        }
        ERR(history.record(domain, revision, after, created));
        if (!created)
            return errors::FAILED_HISTORY;
        ERR(history.head(domain, action));
        if (!action)
            return errors::FAILED_HISTORY;
        return errors::NONE;
    }

    struct Recovery
    {
        std::optional<std::string> before;
        std::optional<std::string> after;
        F_bool rebase = false;
    };

    inline F_bool ensureRecoveryTable(
        sqlite3* db)
    {
        if (sqlite3_exec(db,
                         "CREATE TABLE IF NOT EXISTS fray_style_recovery ("
                         "id INTEGER PRIMARY KEY CHECK(id = 1), before TEXT, after TEXT, "
                         "rebase INTEGER NOT NULL DEFAULT 0 CHECK(rebase IN (0, 1)), "
                         "CHECK((before IS NULL) = (after IS NULL)))",
                         nullptr,
                         nullptr,
                         nullptr) == SQLITE_OK)
            return true;
        logs::engineError(
            "%s %s", errors::description(errors::STYLE_RECOVERY_INIT_FAILED), sqlite3_errmsg(db));
        return false;
    }

    inline F_err readRecovery(
        state::StateManager& state, Recovery& recovery)
    {
        recovery = {};
        ERR(state.withDatabase(
            [&](sqlite3* db) -> F_err
            {
                if (!ensureRecoveryTable(db))
                    return errors::FAILED_HISTORY;
                sqlite3_stmt* raw = nullptr;
                if (sqlite3_prepare_v2(
                        db,
                        "SELECT before, after, rebase FROM fray_style_recovery WHERE id = 1",
                        -1,
                        &raw,
                        nullptr) != SQLITE_OK)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_READ_FAILED),
                                      sqlite3_errmsg(db));
                    sqlite3_finalize(raw);
                    return errors::FAILED_HISTORY;
                }
                std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> query(raw,
                                                                                 sqlite3_finalize);
                const F_long result = sqlite3_step(query.get());
                if (result == SQLITE_DONE)
                    return errors::NONE;
                if (result != SQLITE_ROW)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_READ_FAILED),
                                      sqlite3_errmsg(db));
                    return errors::FAILED_HISTORY;
                }
                const F_long beforeType = sqlite3_column_type(query.get(), 0);
                const F_long afterType = sqlite3_column_type(query.get(), 1);
                const F_long markerType = sqlite3_column_type(query.get(), 2);
                const F_long marker = sqlite3_column_int(query.get(), 2);
                if (markerType != SQLITE_INTEGER || (marker != 0 && marker != 1) ||
                    !((beforeType == SQLITE_NULL && afterType == SQLITE_NULL) ||
                      (beforeType == SQLITE_TEXT && afterType == SQLITE_TEXT)))
                {
                    logs::engineError("%s",
                                      errors::description(errors::STYLE_RECOVERY_METADATA_INVALID));
                    return errors::FAILED_HISTORY;
                }
                if (beforeType == SQLITE_TEXT)
                {
                    const auto* before = sqlite3_column_text(query.get(), 0);
                    const auto* after = sqlite3_column_text(query.get(), 1);
                    if (!before || !after)
                    {
                        logs::engineError(
                            "%s", errors::description(errors::STYLE_RECOVERY_CONTENTS_INVALID));
                        return errors::FAILED_HISTORY;
                    }
                    recovery.before = std::string(reinterpret_cast<const F_char*>(before),
                                                  sqlite3_column_bytes(query.get(), 0));
                    recovery.after = std::string(reinterpret_cast<const F_char*>(after),
                                                 sqlite3_column_bytes(query.get(), 1));
                }
                recovery.rebase = marker != 0;
                return errors::NONE;
            }));
        return errors::NONE;
    }

    inline F_err stageReplacement(
        state::StateManager& state, const std::string& before, const std::string& after)
    {
        ERR(state.withDatabase(
            [&](sqlite3* db) -> F_err
            {
                if (!ensureRecoveryTable(db))
                    return errors::FAILED_HISTORY;
                sqlite3_stmt* raw = nullptr;
                if (sqlite3_prepare_v2(
                        db,
                        "INSERT INTO fray_style_recovery(id, before, after) VALUES(1, ?1, ?2) "
                        "ON CONFLICT(id) DO UPDATE SET before=excluded.before, "
                        "after=excluded.after "
                        "WHERE before IS NULL AND rebase=0",
                        -1,
                        &raw,
                        nullptr) != SQLITE_OK)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_PREPARE_FAILED),
                                      sqlite3_errmsg(db));
                    sqlite3_finalize(raw);
                    return errors::FAILED_HISTORY;
                }
                std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(
                    raw, sqlite3_finalize);
                if (sqlite3_bind_text64(statement.get(),
                                        1,
                                        before.data(),
                                        before.size(),
                                        SQLITE_TRANSIENT,
                                        SQLITE_UTF8) != SQLITE_OK ||
                    sqlite3_bind_text64(statement.get(),
                                        2,
                                        after.data(),
                                        after.size(),
                                        SQLITE_TRANSIENT,
                                        SQLITE_UTF8) != SQLITE_OK ||
                    sqlite3_step(statement.get()) != SQLITE_DONE || sqlite3_changes(db) != 1)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_STAGE_FAILED),
                                      sqlite3_errmsg(db));
                    return errors::FAILED_HISTORY;
                }
                return errors::NONE;
            }));
        return errors::NONE;
    }

    inline F_err updateRecovery(
        state::StateManager& state, F_bool rebase, F_bool clearReplacement)
    {
        ERR(state.withDatabase(
            [&](sqlite3* db) -> F_err
            {
                if (!ensureRecoveryTable(db))
                    return errors::FAILED_HISTORY;
                const F_char* sql =
                    clearReplacement ? "INSERT INTO fray_style_recovery(id, rebase) VALUES(1, ?1) "
                                       "ON CONFLICT(id) DO UPDATE SET before=NULL, after=NULL, "
                                       "rebase=excluded.rebase"
                                     : "INSERT INTO fray_style_recovery(id, rebase) VALUES(1, ?1) "
                                       "ON CONFLICT(id) DO UPDATE SET rebase=excluded.rebase";
                sqlite3_stmt* raw = nullptr;
                if (sqlite3_prepare_v2(db, sql, -1, &raw, nullptr) != SQLITE_OK)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_UPDATE_FAILED),
                                      sqlite3_errmsg(db));
                    sqlite3_finalize(raw);
                    return errors::FAILED_HISTORY;
                }
                std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(
                    raw, sqlite3_finalize);
                if (sqlite3_bind_int(statement.get(), 1, rebase ? 1 : 0) != SQLITE_OK ||
                    sqlite3_step(statement.get()) != SQLITE_DONE)
                {
                    logs::engineError("%s %s",
                                      errors::description(errors::STYLE_RECOVERY_UPDATE_FAILED),
                                      sqlite3_errmsg(db));
                    return errors::FAILED_HISTORY;
                }
                return errors::NONE;
            }));
        return errors::NONE;
    }
} // namespace fray::style

#endif
