/**
 * @file
 * @brief Stores recovery metadata for the Engine-adjacent style registry.
 * The application database and shared file cannot be committed together.
 * A durable intent records unfinished replacements, like a work order beside a journal.
 * See fray::style::readRecovery.
 */
#ifndef FRAY_APPLICATION_STYLE_HISTORY_HPP
#define FRAY_APPLICATION_STYLE_HISTORY_HPP

#include <memory>
#include <climits>
#include <optional>
#include <string>

#include "state_manager.hpp"
#include "history_manager.hpp"

namespace fray::style
{
    /**
     * @brief Records a guarded style revision inside the owner's transaction.
     * Ordinary and coordinated edits need identical baseline and exhaustion checks.
     * This files one style card without replacing the file. See fray::style::stageReplacement for the recovery work order.
     * @param history Application journal.
     * @param domain Style history domain.
     * @param before Expected current registry.
     * @param after Edited registry.
     * @param action Receives the recorded node, or empty for a no-op.
     * @return NONE on success, otherwise a stale state or history error.
     */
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
        if (history.head(domain, head) != errors::NONE || history.latest(domain, latest) != errors::NONE)
            return errors::FAILED_HISTORY;
        const auto max = static_cast<std::uint64_t>(INT64_MAX);
        if ((head && head->payload != before) ||
            (before != after && latest && latest->revision > max - (head ? 1 : 2)))
        {
            logs::engineError("Cannot save application styles: history is stale or exhausted.");
            return errors::FAILED_HISTORY;
        }
        if (before == after) return errors::NONE;
        std::uint64_t revision = latest ? latest->revision + 1 : 0;
        bool created = false;
        if (!head && (history.record(domain, revision++, before, created) != errors::NONE || !created))
            return errors::FAILED_HISTORY;
        if (history.record(domain, revision, after, created) != errors::NONE || !created ||
            history.head(domain, action) != errors::NONE || !action)
            return errors::FAILED_HISTORY;
        return errors::NONE;
    }

    /**
     * @brief Pending style-file replacement and database-switch marker.
     * File replacement can be interrupted after history commits.
     * The expected and desired contents make recovery conditional, like checking a work order before filing.
     * See fray::style::readRecovery.
     */
    struct Recovery
    {
        /** @brief Expected file contents when a replacement is pending. */
        std::optional<std::string> before;
        /** @brief Desired file contents when a replacement is pending. */
        std::optional<std::string> after;
        /** @brief Whether a database switch requires a new style baseline. */
        bool rebase = false;
    };

    /**
     * @brief Ensures the private style recovery table exists.
     * Recovery metadata needs a stable home separate from logged application state values.
     * This creates a single-row table, like reserving a work-order slot; see fray::style::readRecovery.
     * @param db Open application database.
     * @return True on success.
     */
    inline bool ensureRecoveryTable(
        sqlite3* db)
    {
        if (sqlite3_exec(db, "CREATE TABLE IF NOT EXISTS fray_style_recovery ("
            "id INTEGER PRIMARY KEY CHECK(id = 1), before TEXT, after TEXT, "
            "rebase INTEGER NOT NULL DEFAULT 0 CHECK(rebase IN (0, 1)), "
            "CHECK((before IS NULL) = (after IS NULL)))", nullptr, nullptr, nullptr) == SQLITE_OK)
            return true;
        logs::engineError("Cannot initialize style recovery: %s", sqlite3_errmsg(db));
        return false;
    }

    /**
     * @brief Reads style recovery metadata without creating a pending operation.
     * Startup and database switching must distinguish unfinished work from a clean database.
     * This checks the single work-order slot; see fray::style::stageReplacement.
     * @param state Open application state.
     * @param recovery Receives the current recovery metadata.
     * @return NONE on success, otherwise a database error.
     */
    inline F_err readRecovery(
        state::StateManager& state,
        Recovery& recovery)
    {
        recovery = {};
        return state.withDatabase([&](sqlite3* db) -> F_err
        {
            if (!ensureRecoveryTable(db)) return errors::FAILED_HISTORY;
            sqlite3_stmt* raw = nullptr;
            if (sqlite3_prepare_v2(db, "SELECT before, after, rebase FROM fray_style_recovery WHERE id = 1",
                                   -1, &raw, nullptr) != SQLITE_OK)
            {
                logs::engineError("Cannot read style recovery: %s", sqlite3_errmsg(db));
                sqlite3_finalize(raw);
                return errors::FAILED_HISTORY;
            }
            std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> query(raw, sqlite3_finalize);
            const int result = sqlite3_step(query.get());
            if (result == SQLITE_DONE) return errors::NONE;
            if (result != SQLITE_ROW)
            {
                logs::engineError("Cannot read style recovery: %s", sqlite3_errmsg(db));
                return errors::FAILED_HISTORY;
            }
            const int beforeType = sqlite3_column_type(query.get(), 0);
            const int afterType = sqlite3_column_type(query.get(), 1);
            const int markerType = sqlite3_column_type(query.get(), 2);
            const int marker = sqlite3_column_int(query.get(), 2);
            if (markerType != SQLITE_INTEGER || (marker != 0 && marker != 1) ||
                !((beforeType == SQLITE_NULL && afterType == SQLITE_NULL) ||
                  (beforeType == SQLITE_TEXT && afterType == SQLITE_TEXT)))
            {
                logs::engineError("Cannot read style recovery: invalid stored metadata.");
                return errors::FAILED_HISTORY;
            }
            if (beforeType == SQLITE_TEXT)
            {
                const auto* before = sqlite3_column_text(query.get(), 0);
                const auto* after = sqlite3_column_text(query.get(), 1);
                if (!before || !after)
                {
                    logs::engineError("Cannot read style recovery: invalid contents.");
                    return errors::FAILED_HISTORY;
                }
                recovery.before = std::string(reinterpret_cast<const char*>(before), sqlite3_column_bytes(query.get(), 0));
                recovery.after = std::string(reinterpret_cast<const char*>(after), sqlite3_column_bytes(query.get(), 1));
            }
            recovery.rebase = marker != 0;
            return errors::NONE;
        });
    }

    /**
     * @brief Records an expected and desired style-file replacement.
     * History and its recovery intent must be committed in the same transaction.
     * The insert refuses an existing unfinished job, like requiring an empty work-order slot.
     * See fray::style::readRecovery for recovery.
     * @param state Open application state.
     * @param before Expected current file contents.
     * @param after Desired replacement contents.
     * @return NONE on success, otherwise a database error.
     */
    inline F_err stageReplacement(
        state::StateManager& state,
        const std::string& before,
        const std::string& after)
    {
        return state.withDatabase([&](sqlite3* db) -> F_err
        {
            if (!ensureRecoveryTable(db)) return errors::FAILED_HISTORY;
            sqlite3_stmt* raw = nullptr;
            if (sqlite3_prepare_v2(db, "INSERT INTO fray_style_recovery(id, before, after) VALUES(1, ?1, ?2) "
                "ON CONFLICT(id) DO UPDATE SET before=excluded.before, after=excluded.after "
                "WHERE before IS NULL AND rebase=0", -1, &raw, nullptr) != SQLITE_OK)
            {
                logs::engineError("Cannot prepare style recovery: %s", sqlite3_errmsg(db));
                sqlite3_finalize(raw);
                return errors::FAILED_HISTORY;
            }
            std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(raw, sqlite3_finalize);
            if (sqlite3_bind_text64(statement.get(), 1, before.data(), before.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK ||
                sqlite3_bind_text64(statement.get(), 2, after.data(), after.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK ||
                sqlite3_step(statement.get()) != SQLITE_DONE || sqlite3_changes(db) != 1)
            {
                logs::engineError("Cannot stage style recovery: %s", sqlite3_errmsg(db));
                return errors::FAILED_HISTORY;
            }
            return errors::NONE;
        });
    }

    /**
     * @brief Updates the style recovery slot or its database-switch marker.
     * Completed writes and switches must not be replayed after reopening.
     * The update clears selected work-order fields atomically; see fray::style::readRecovery.
     * @param state Open application state.
     * @param rebase New switch marker.
     * @param clearReplacement Whether to discard the pending replacement.
     * @return NONE on success, otherwise a database error.
     */
    inline F_err updateRecovery(
        state::StateManager& state,
        bool rebase,
        bool clearReplacement)
    {
        return state.withDatabase([&](sqlite3* db) -> F_err
        {
            if (!ensureRecoveryTable(db)) return errors::FAILED_HISTORY;
            const char* sql = clearReplacement
                ? "INSERT INTO fray_style_recovery(id, rebase) VALUES(1, ?1) "
                  "ON CONFLICT(id) DO UPDATE SET before=NULL, after=NULL, rebase=excluded.rebase"
                : "INSERT INTO fray_style_recovery(id, rebase) VALUES(1, ?1) "
                  "ON CONFLICT(id) DO UPDATE SET rebase=excluded.rebase";
            sqlite3_stmt* raw = nullptr;
            if (sqlite3_prepare_v2(db, sql, -1, &raw, nullptr) != SQLITE_OK)
            {
                logs::engineError("Cannot update style recovery: %s", sqlite3_errmsg(db));
                sqlite3_finalize(raw);
                return errors::FAILED_HISTORY;
            }
            std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(raw, sqlite3_finalize);
            if (sqlite3_bind_int(statement.get(), 1, rebase ? 1 : 0) != SQLITE_OK ||
                sqlite3_step(statement.get()) != SQLITE_DONE)
            {
                logs::engineError("Cannot update style recovery: %s", sqlite3_errmsg(db));
                return errors::FAILED_HISTORY;
            }
            return errors::NONE;
        });
    }
}

#endif
