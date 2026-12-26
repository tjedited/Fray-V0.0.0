#ifndef FRAY_HISTORY_MANAGER_HPP
#define FRAY_HISTORY_MANAGER_HPP

#include <algorithm>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <sqlite3.h>

#include "../core/errors.hpp"
#include "../logs/log_functions.hpp"
#include "state_manager.hpp"
#include "../core/types.hpp"
#include "../core/uid.hpp"

namespace fray
{
    namespace history
    {
        struct Node
        {
            F_longlong id = 0;
            std::string uid;
            F_longlong parentId = 0;
            F_longlong sequence = 0;
            F_ulonglong revision = 0;
            std::string domain;
            std::string payload;
        };

        struct Step
        {
            Node current;
            Node action;
            Node target;
            std::string undoUid;
            F_longlong undoSequence = 0;
        };

        struct Selection
        {
            std::optional<Step> step;
            F_longlong changes = 0;
        };

        class HistoryManager
        {
            private:
            using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;
            state::StateManager& _state;

            static Statement prepare(
                sqlite3* db, const F_char* sql)
            {
                sqlite3_stmt* raw = nullptr;
                if (sqlite3_prepare_v2(db, sql, -1, &raw, nullptr) != SQLITE_OK)
                {
                    logs::engineError(
                        "%s: %s",
                        errors::description(errors::HISTORY_FAILED_TO_PREPARE_HISTORY_STATEMENT),
                        sqlite3_errmsg(db));
                    sqlite3_finalize(raw);
                    return Statement(nullptr, sqlite3_finalize);
                }
                return Statement(raw, sqlite3_finalize);
            }

            static F_bool bindText(
                sqlite3_stmt* statement, int index, const std::string& value)
            {
                return sqlite3_bind_text64(statement,
                                           index,
                                           value.data(),
                                           value.size(),
                                           SQLITE_TRANSIENT,
                                           SQLITE_UTF8) == SQLITE_OK;
            }

            static F_bool run(
                sqlite3* db, const F_char* sql)
            {
                if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK)
                    return true;
                logs::engineError("%s: %s",
                                  errors::description(errors::HISTORY_HISTORY_STATEMENT_FAILED),
                                  sqlite3_errmsg(db));
                return false;
            }

            static F_bool ensureTables(
                sqlite3* db)
            {
                if (!run(db,
                         "CREATE TABLE IF NOT EXISTS fray_history_nodes ("
                         "node_id INTEGER PRIMARY KEY AUTOINCREMENT, "
                         "domain TEXT NOT NULL, "
                         "revision INTEGER NOT NULL, "
                         "parent_id INTEGER, "
                         "sequence INTEGER NOT NULL, "
                         "payload TEXT NOT NULL, "
                         "created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')), "
                         "UNIQUE (domain, revision))") ||
                    !run(db,
                         "CREATE TABLE IF NOT EXISTS fray_history_heads ("
                         "domain TEXT PRIMARY KEY NOT NULL, "
                         "node_id INTEGER NOT NULL)") ||
                    !run(db,
                         "CREATE TABLE IF NOT EXISTS fray_history_redo ("
                         "undo_sequence INTEGER PRIMARY KEY NOT NULL, "
                         "undo_uid TEXT NOT NULL UNIQUE, "
                         "domain TEXT NOT NULL, action_id INTEGER NOT NULL)") ||
                    !run(db,
                         "CREATE TABLE IF NOT EXISTS fray_history_groups ("
                         "first_id INTEGER PRIMARY KEY, second_id INTEGER NOT NULL UNIQUE, "
                         "CHECK(first_id < second_id))"))
                    return false;
                auto schema = prepare(db,
                                      "SELECT EXISTS(SELECT 1 FROM fray_history_nodes), "
                                      "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND "
                                      "name='fray_history_node_uids'), "
                                      "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND "
                                      "name='fray_history_order')");
                if (!schema)
                    return false;
                if (sqlite3_step(schema.get()) != SQLITE_ROW)
                {
                    logs::engineError(
                        "%s: %s",
                        errors::description(errors::HISTORY_CANNOT_INSPECT_HISTORY_SCHEMA),
                        sqlite3_errmsg(db));
                    return false;
                }
                if (sqlite3_column_int(schema.get(), 0) &&
                    (!sqlite3_column_int(schema.get(), 1) || !sqlite3_column_int(schema.get(), 2)))
                {
                    logs::engineError(
                        "%s",
                        errors::description(
                            errors::HISTORY_CANNOT_OPEN_HISTORY_EXISTING_JOURNAL_LACKS));
                    return false;
                }
                schema.reset();
                return run(db,
                           "CREATE TABLE IF NOT EXISTS fray_history_node_uids ("
                           "node_id INTEGER PRIMARY KEY NOT NULL, uid TEXT NOT NULL UNIQUE)") &&
                       run(db,
                           "CREATE TABLE IF NOT EXISTS fray_history_order ("
                           "sequence INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE)");
            }

            static F_bool readNode(
                sqlite3_stmt* statement, Node& node)
            {
                if (sqlite3_column_type(statement, 6) != SQLITE_TEXT)
                {
                    logs::engineError(
                        "%s",
                        errors::description(errors::HISTORY_CANNOT_READ_HISTORY_NODE_IDENTITY_IS));
                    return false;
                }
                node.id = sqlite3_column_int64(statement, 0);
                node.domain.assign(
                    reinterpret_cast<const F_char*>(sqlite3_column_text(statement, 1)),
                    static_cast<F_size>(sqlite3_column_bytes(statement, 1)));
                node.revision = static_cast<F_ulonglong>(sqlite3_column_int64(statement, 2));
                node.parentId = sqlite3_column_int64(statement, 3);
                node.sequence = sqlite3_column_int64(statement, 4);
                node.payload.assign(
                    reinterpret_cast<const F_char*>(sqlite3_column_text(statement, 5)),
                    static_cast<F_size>(sqlite3_column_bytes(statement, 5)));
                node.uid.assign(reinterpret_cast<const F_char*>(sqlite3_column_text(statement, 6)),
                                static_cast<F_size>(sqlite3_column_bytes(statement, 6)));
                if (!identity::valid(node.uid))
                {
                    logs::engineError("%s",
                                      errors::description(
                                          errors::HISTORY_CANNOT_READ_HISTORY_NODE_IDENTITY_IS_2));
                    return false;
                }
                return true;
            }

            static constexpr const F_char* nodeColumns =
                "node_id, domain, revision, COALESCE(parent_id, 0), sequence, payload, "
                "(SELECT uid FROM fray_history_node_uids WHERE node_id = "
                "fray_history_nodes.node_id)";

            static F_bool insertOrder(
                sqlite3* db, const std::string& uid, F_longlong& sequence)
            {
                if (!identity::valid(uid))
                {
                    logs::engineError(
                        "%s",
                        errors::description(
                            errors::HISTORY_CANNOT_RESERVE_HISTORY_ORDER_INVALID_ACTION));
                    return false;
                }
                auto insert = prepare(db, "INSERT INTO fray_history_order (uid) VALUES (?1)");
                if (!insert || !bindText(insert.get(), 1, uid) ||
                    sqlite3_step(insert.get()) != SQLITE_DONE)
                {
                    logs::engineError(
                        "%s: %s",
                        errors::description(errors::HISTORY_CANNOT_RESERVE_HISTORY_ORDER),
                        sqlite3_errmsg(db));
                    return false;
                }
                sequence = sqlite3_last_insert_rowid(db);
                return true;
            }

            static F_err selectNode(
                sqlite3* db,
                const F_char* sql,
                const std::string& domain,
                std::optional<F_longlong> number,
                std::optional<Node>& found)
            {
                found.reset();
                if (!ensureTables(db))
                    return errors::FAILED_HISTORY;
                auto statement = prepare(db, sql);
                if (!statement || (!domain.empty() && !bindText(statement.get(), 1, domain)) ||
                    (number && sqlite3_bind_int64(statement.get(), 2, *number) != SQLITE_OK))
                    return errors::FAILED_HISTORY;
                const int step = sqlite3_step(statement.get());
                if (step == SQLITE_ROW)
                {
                    Node node;
                    if (!readNode(statement.get(), node))
                        return errors::FAILED_HISTORY;
                    found = std::move(node);
                }
                else if (step != SQLITE_DONE)
                {
                    logs::engineError("%s: %s",
                                      errors::description(errors::HISTORY_FAILED_TO_READ_HISTORY),
                                      sqlite3_errmsg(db));
                    return errors::FAILED_HISTORY;
                }
                return errors::NONE;
            }

            public:
            explicit HistoryManager(
                state::StateManager& state)
                : _state(state)
            {
            }

            F_err reserveOrder(
                const std::string& uid, F_longlong& sequence)
            {
                sequence = 0;
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !insertOrder(db, uid, sequence))
                            return errors::FAILED_HISTORY;
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err orderFor(
                const std::string& uid, std::optional<F_longlong>& sequence)
            {
                sequence.reset();
                if (!identity::valid(uid))
                {
                    logs::engineError(
                        "%s",
                        errors::description(errors::HISTORY_CANNOT_LOOK_UP_HISTORY_ORDER_INVALID));
                    return errors::FAILED_HISTORY;
                }
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto query =
                            prepare(db, "SELECT sequence FROM fray_history_order WHERE uid = ?1");
                        if (!query || !bindText(query.get(), 1, uid))
                            return errors::FAILED_HISTORY;
                        const int result = sqlite3_step(query.get());
                        if (result == SQLITE_ROW)
                            sequence = sqlite3_column_int64(query.get(), 0);
                        else if (result != SQLITE_DONE)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_CANNOT_LOOK_UP_HISTORY_ORDER),
                                sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err record(
                const std::string& domain,
                F_ulonglong revision,
                const std::string& payload,
                F_bool& created,
                const std::string& actionUid = "")
            {
                created = false;
                if (domain.empty() || revision > static_cast<F_ulonglong>(INT64_MAX) ||
                    (!actionUid.empty() && !identity::valid(actionUid)))
                {
                    logs::engineError("%s",
                                      errors::description(
                                          errors::HISTORY_CANNOT_RECORD_HISTORY_INVALID_DOMAIN_OR));
                    return errors::FAILED_HISTORY;
                }
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !run(db, "SAVEPOINT fray_history_record"))
                            return errors::FAILED_HISTORY;
                        const auto rollback = [db](F_err)
                        {
                            if (run(db, "ROLLBACK TO fray_history_record"))
                                run(db, "RELEASE fray_history_record");
                        };
                        const auto fail = [&rollback]
                        {
                            rollback(errors::FAILED_HISTORY);
                            return errors::FAILED_HISTORY;
                        };
                        std::optional<Node> existing;
                        ERR(selectNode(
                                db,
                                (std::string("SELECT ") + nodeColumns +
                                 " FROM fray_history_nodes WHERE domain = ?1 AND revision = ?2")
                                    .c_str(),
                                domain,
                                static_cast<F_longlong>(revision),
                                existing),
                            rollback);
                        if (existing)
                            return run(db, "RELEASE fray_history_record") ? errors::NONE : fail();
                        auto clearRedo =
                            prepare(db, "DELETE FROM fray_history_redo WHERE domain = ?1");
                        if (!clearRedo || !bindText(clearRedo.get(), 1, domain) ||
                            sqlite3_step(clearRedo.get()) != SQLITE_DONE)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_CANNOT_CLEAR_DOMAIN_REDO),
                                sqlite3_errmsg(db));
                            return fail();
                        }
                        std::optional<Node> head;
                        ERR(selectNode(
                                db,
                                (std::string("SELECT ") + nodeColumns +
                                 " FROM fray_history_nodes WHERE node_id = "
                                 "(SELECT node_id FROM fray_history_heads WHERE domain = ?1)")
                                    .c_str(),
                                domain,
                                std::nullopt,
                                head),
                            rollback);
                        const std::string uid =
                            actionUid.empty() ? identity::hex(identity::generate()) : actionUid;
                        F_longlong sequence = 0;
                        if (!insertOrder(db, uid, sequence))
                            return fail();
                        auto insert = prepare(db,
                                              "INSERT INTO fray_history_nodes (domain, revision, "
                                              "parent_id, sequence, payload) "
                                              "VALUES (?1, ?2, ?3, ?4, ?5)");
                        if (!insert || !bindText(insert.get(), 1, domain) ||
                            sqlite3_bind_int64(
                                insert.get(), 2, static_cast<F_longlong>(revision)) != SQLITE_OK ||
                            (head ? sqlite3_bind_int64(insert.get(), 3, head->id)
                                  : sqlite3_bind_null(insert.get(), 3)) != SQLITE_OK ||
                            sqlite3_bind_int64(insert.get(), 4, sequence) != SQLITE_OK ||
                            !bindText(insert.get(), 5, payload) ||
                            sqlite3_step(insert.get()) != SQLITE_DONE)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_FAILED_TO_RECORD_HISTORY),
                                sqlite3_errmsg(db));
                            return fail();
                        }
                        const F_longlong id = sqlite3_last_insert_rowid(db);
                        auto identify = prepare(
                            db,
                            "INSERT INTO fray_history_node_uids (node_id, uid) VALUES (?1, ?2)");
                        if (!identity::valid(uid) || !identify ||
                            sqlite3_bind_int64(identify.get(), 1, id) != SQLITE_OK ||
                            !bindText(identify.get(), 2, uid) ||
                            sqlite3_step(identify.get()) != SQLITE_DONE)
                        {
                            logs::engineError("%s: %s",
                                              errors::description(
                                                  errors::HISTORY_FAILED_TO_IDENTIFY_HISTORY_NODE),
                                              sqlite3_errmsg(db));
                            return fail();
                        }
                        auto point = prepare(
                            db,
                            "INSERT INTO fray_history_heads (domain, node_id) VALUES (?1, ?2) "
                            "ON CONFLICT(domain) DO UPDATE SET node_id = excluded.node_id");
                        if (!point || !bindText(point.get(), 1, domain) ||
                            sqlite3_bind_int64(point.get(), 2, id) != SQLITE_OK ||
                            sqlite3_step(point.get()) != SQLITE_DONE)
                        {
                            logs::engineError("%s: %s",
                                              errors::description(
                                                  errors::HISTORY_FAILED_TO_MOVE_THE_HISTORY_HEAD),
                                              sqlite3_errmsg(db));
                            return fail();
                        }
                        if (!run(db, "RELEASE fray_history_record"))
                            return fail();
                        created = true;
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err head(
                const std::string& domain, std::optional<Node>& node)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        ERR(selectNode(
                            db,
                            (std::string("SELECT ") + nodeColumns +
                             " FROM fray_history_nodes WHERE node_id = "
                             "(SELECT node_id FROM fray_history_heads WHERE domain = ?1)")
                                .c_str(),
                            domain,
                            std::nullopt,
                            node));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err find(
                const std::string& domain, F_ulonglong revision, std::optional<Node>& node)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        ERR(selectNode(
                            db,
                            (std::string("SELECT ") + nodeColumns +
                             " FROM fray_history_nodes WHERE domain = ?1 AND revision = ?2")
                                .c_str(),
                            domain,
                            static_cast<F_longlong>(revision),
                            node));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err latest(
                const std::string& domain, std::optional<Node>& node)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        ERR(selectNode(db,
                                       (std::string("SELECT ") + nodeColumns +
                                        " FROM fray_history_nodes WHERE domain = ?1 "
                                        "ORDER BY revision DESC LIMIT 1")
                                           .c_str(),
                                       domain,
                                       std::nullopt,
                                       node));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err parent(
                const Node& node, std::optional<Node>& found)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        ERR(selectNode(db,
                                       (std::string("SELECT ") + nodeColumns +
                                        " FROM fray_history_nodes WHERE node_id = ?2")
                                           .c_str(),
                                       "",
                                       node.parentId,
                                       found));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err child(
                const Node& node, std::optional<Node>& found)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        ERR(selectNode(db,
                                       (std::string("SELECT ") + nodeColumns +
                                        " FROM fray_history_nodes WHERE parent_id = ?2 "
                                        "ORDER BY sequence DESC LIMIT 1")
                                           .c_str(),
                                       "",
                                       node.id,
                                       found));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err redoCandidate(
                const Node& head, std::optional<Step>& selected)
            {
                selected.reset();
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto query = prepare(
                            db,
                            "SELECT redo.action_id, redo.undo_uid, redo.undo_sequence "
                            "FROM fray_history_redo AS redo JOIN fray_history_nodes AS action "
                            "ON action.node_id = redo.action_id AND action.domain = redo.domain "
                            "WHERE redo.domain = ?1 AND action.parent_id = ?2 "
                            "AND NOT EXISTS (SELECT 1 FROM fray_history_groups AS groups "
                            "JOIN fray_history_nodes AS partner ON partner.node_id = "
                            "CASE WHEN groups.first_id = action.node_id THEN groups.second_id ELSE "
                            "groups.first_id END "
                            "WHERE (groups.first_id = action.node_id OR groups.second_id = "
                            "action.node_id) "
                            "AND (NOT EXISTS (SELECT 1 FROM fray_history_heads AS heads WHERE "
                            "heads.domain = partner.domain "
                            "AND heads.node_id = partner.parent_id) OR NOT EXISTS "
                            "(SELECT 1 FROM fray_history_redo AS tickets WHERE tickets.action_id = "
                            "partner.node_id))) "
                            "ORDER BY redo.undo_sequence DESC LIMIT 1");
                        if (!query || !bindText(query.get(), 1, head.domain) ||
                            sqlite3_bind_int64(query.get(), 2, head.id) != SQLITE_OK)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_CANNOT_SELECT_REDO),
                                sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        const int result = sqlite3_step(query.get());
                        if (result == SQLITE_DONE)
                            return errors::NONE;
                        if (result != SQLITE_ROW)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_CANNOT_SELECT_REDO),
                                sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        const auto id = sqlite3_column_int64(query.get(), 0);
                        const auto* rawUid = sqlite3_column_text(query.get(), 1);
                        const std::string uid =
                            rawUid ? reinterpret_cast<const F_char*>(rawUid) : "";
                        const auto sequence = sqlite3_column_int64(query.get(), 2);
                        std::optional<Node> action;
                        if (!identity::valid(uid) || sequence <= 0)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_SELECT_REDO_INVALID_UNDO_TICKET));
                            return errors::FAILED_HISTORY;
                        }
                        ERR(selectNode(db,
                                       (std::string("SELECT ") + nodeColumns +
                                        " FROM fray_history_nodes WHERE node_id = ?2")
                                           .c_str(),
                                       "",
                                       id,
                                       action));
                        if (!action)
                            return errors::FAILED_HISTORY;
                        selected = Step{head, *action, *action, uid, sequence};
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err heads(
                std::vector<Node>& nodes)
            {
                nodes.clear();
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto statement = prepare(db,
                                                 (std::string("SELECT ") + nodeColumns +
                                                  " FROM fray_history_nodes WHERE node_id IN "
                                                  "(SELECT node_id FROM fray_history_heads)")
                                                     .c_str());
                        if (!statement)
                            return errors::FAILED_HISTORY;
                        int step;
                        while ((step = sqlite3_step(statement.get())) == SQLITE_ROW)
                        {
                            Node node;
                            if (!readNode(statement.get(), node))
                                return errors::FAILED_HISTORY;
                            nodes.push_back(std::move(node));
                        }
                        if (step != SQLITE_DONE)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_FAILED_TO_READ_HISTORY_HEADS),
                                sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err peek(
                const std::string& domain, F_bool redo, std::optional<Step>& selected)
            {
                selected.reset();
                std::vector<Node> current;
                ERR(heads(current));
                for (const auto& head : current)
                {
                    if (!domain.empty() && head.domain != domain)
                        continue;
                    if (redo)
                    {
                        std::optional<Step> candidate;
                        const auto clearSelection = [&](F_err) { selected.reset(); };
                        ERR(redoCandidate(head, candidate), clearSelection);
                        if (candidate &&
                            (!selected || candidate->undoSequence > selected->undoSequence))
                            selected = std::move(candidate);
                    }
                    else if (head.parentId != 0)
                    {
                        std::optional<Node> paired;
                        ERR(partner(head, paired));
                        if (paired &&
                            std::none_of(current.begin(),
                                         current.end(),
                                         [&](const Node& node) { return node.id == paired->id; }))
                            continue;
                        std::optional<Node> candidate;
                        const auto restoreSelection = [&](F_err) { selected.reset(); };
                        ERR(parent(head, candidate), restoreSelection);
                        if (candidate && (!selected || head.sequence > selected->action.sequence))
                            selected = Step{head, head, *candidate};
                    }
                }
                return errors::NONE;
            }

            F_err snapshot(
                const std::string& domain, F_bool redo, Selection& selected)
            {
                selected = {};
                std::lock_guard<std::recursive_mutex> lock(_state.mutex());
                ERR(peek(domain, redo, selected.step));
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        selected.changes = sqlite3_total_changes64(db);
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err isCurrent(
                const Selection& selected, F_bool& current)
            {
                current = false;
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        current = sqlite3_total_changes64(db) == selected.changes;
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err group(
                const Node& first, const Node& second)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || first.id <= 0 || second.id <= 0 ||
                            first.id == second.id || !first.parentId || !second.parentId ||
                            first.domain == second.domain)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_GROUP_HISTORY_INVALID_ACTIONS));
                            return errors::FAILED_HISTORY;
                        }
                        auto insert = prepare(
                            db,
                            "INSERT INTO fray_history_groups(first_id, second_id) "
                            "SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM fray_history_groups "
                            "WHERE first_id IN (?1, ?2) OR second_id IN (?1, ?2)) "
                            "AND EXISTS (SELECT 1 FROM fray_history_heads WHERE node_id = ?1) "
                            "AND EXISTS (SELECT 1 FROM fray_history_heads WHERE node_id = ?2)");
                        if (!insert ||
                            sqlite3_bind_int64(insert.get(), 1, std::min(first.id, second.id)) !=
                                SQLITE_OK ||
                            sqlite3_bind_int64(insert.get(), 2, std::max(first.id, second.id)) !=
                                SQLITE_OK ||
                            sqlite3_step(insert.get()) != SQLITE_DONE || sqlite3_changes(db) != 1)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_GROUP_HISTORY_ACTIONS_CHANGED_OR));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err partner(
                const Node& node, std::optional<Node>& paired)
            {
                paired.reset();
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        ERR(selectNode(
                            db,
                            (std::string("SELECT ") + nodeColumns +
                             " FROM fray_history_nodes WHERE node_id = (SELECT CASE WHEN first_id "
                             "= ?2 "
                             "THEN second_id ELSE first_id END FROM fray_history_groups "
                             "WHERE first_id = ?2 OR second_id = ?2)")
                                .c_str(),
                            "",
                            node.id,
                            paired));
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            F_err applyGroup(
                const Selection& selected, F_bool redo, std::vector<Node>& restored)
            {
                restored.clear();
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        F_bool current = false;
                        std::optional<Node> paired;
                        std::optional<Step> other;
                        if (!selected.step)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_RESTORE_GROUPED_HISTORY_SELECTION_OR));
                            return errors::FAILED_HISTORY;
                        }
                        ERR(isCurrent(selected, current));
                        ERR(partner(selected.step->action, paired));
                        if (!current || !paired)
                            ERR(errors::FAILED_HISTORY,
                                errors::HISTORY_CANNOT_RESTORE_GROUPED_HISTORY_SELECTION_OR);
                        ERR(peek(paired->domain, redo, other));
                        if (!other || other->action.id != paired->id)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_RESTORE_GROUPED_HISTORY_SELECTION_OR));
                            return errors::FAILED_HISTORY;
                        }
                        if (!run(db, "SAVEPOINT fray_history_group"))
                            return errors::FAILED_HISTORY;
                        const auto rollback = [db](F_err)
                        {
                            if (run(db, "ROLLBACK TO fray_history_group"))
                                run(db, "RELEASE fray_history_group");
                        };
                        ERR(applySingle(*selected.step, redo, selected.changes), rollback);
                        ERR(applySingle(*other, redo), rollback);
                        if (!run(db, "RELEASE fray_history_group"))
                        {
                            rollback(errors::FAILED_HISTORY);
                            return errors::FAILED_HISTORY;
                        }
                        restored = {selected.step->target, other->target};
                        return errors::NONE;
                    }));
                return errors::NONE;
            }

            private:
            F_err applySingle(
                const Step& selected,
                F_bool redo,
                const std::optional<F_longlong>& expectedChanges = std::nullopt,
                const std::string& undoUid = "")
            {
                const auto& action = selected.action;
                const auto& target = selected.target;
                const auto& current = selected.current;
                if (action.domain.empty() || action.domain != target.domain ||
                    action.domain != current.domain || !identity::valid(action.uid) ||
                    !identity::valid(target.uid) || !identity::valid(current.uid) ||
                    action.parentId == 0 ||
                    (redo && (!identity::valid(selected.undoUid) || selected.undoSequence <= 0 ||
                              !undoUid.empty())) ||
                    (!redo && !undoUid.empty() && !identity::valid(undoUid)) ||
                    (redo ? target.id != action.id || target.uid != action.uid ||
                                current.id != action.parentId
                          : target.id != action.parentId || current.id != action.id ||
                                current.uid != action.uid))
                {
                    logs::engineError(
                        "%s",
                        errors::description(
                            errors::HISTORY_CANNOT_APPLY_HISTORY_STEP_INVALID_SELECTION));
                    return errors::FAILED_HISTORY;
                }
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        if (expectedChanges && sqlite3_total_changes64(db) != *expectedChanges)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_APPLY_HISTORY_STEP_DATABASE_CHANGED));
                            return errors::FAILED_HISTORY;
                        }
                        if (!run(db, "SAVEPOINT fray_history_apply"))
                            return errors::FAILED_HISTORY;
                        const auto fail = [db]
                        {
                            if (run(db, "ROLLBACK TO fray_history_apply"))
                                run(db, "RELEASE fray_history_apply");
                            return errors::FAILED_HISTORY;
                        };
                        if (redo)
                        {
                            auto remove = prepare(
                                db,
                                "DELETE FROM fray_history_redo WHERE domain = ?1 "
                                "AND action_id = ?2 AND undo_uid = ?3 AND undo_sequence = ?4");
                            if (!remove || !bindText(remove.get(), 1, action.domain) ||
                                sqlite3_bind_int64(remove.get(), 2, action.id) != SQLITE_OK ||
                                !bindText(remove.get(), 3, selected.undoUid) ||
                                sqlite3_bind_int64(remove.get(), 4, selected.undoSequence) !=
                                    SQLITE_OK ||
                                sqlite3_step(remove.get()) != SQLITE_DONE ||
                                sqlite3_changes(db) != 1)
                            {
                                logs::engineError(
                                    "%s",
                                    errors::description(
                                        errors::HISTORY_CANNOT_APPLY_REDO_UNDO_TICKET_IS));
                                return fail();
                            }
                        }
                        else
                        {
                            const std::string uid =
                                undoUid.empty() ? identity::hex(identity::generate()) : undoUid;
                            F_longlong sequence = 0;
                            if (!insertOrder(db, uid, sequence))
                                return fail();
                            auto insert = prepare(db,
                                                  "INSERT INTO fray_history_redo "
                                                  "(undo_sequence, undo_uid, domain, action_id) "
                                                  "VALUES (?1, ?2, ?3, ?4)");
                            if (!insert ||
                                sqlite3_bind_int64(insert.get(), 1, sequence) != SQLITE_OK ||
                                !bindText(insert.get(), 2, uid) ||
                                !bindText(insert.get(), 3, action.domain) ||
                                sqlite3_bind_int64(insert.get(), 4, action.id) != SQLITE_OK ||
                                sqlite3_step(insert.get()) != SQLITE_DONE)
                            {
                                logs::engineError(
                                    "%s: %s",
                                    errors::description(errors::HISTORY_CANNOT_RECORD_UNDO_TICKET),
                                    sqlite3_errmsg(db));
                                return fail();
                            }
                        }
                        auto update =
                            prepare(db,
                                    "UPDATE fray_history_heads SET node_id = ?3 WHERE domain = ?1 "
                                    "AND node_id = ?2 "
                                    "AND EXISTS (SELECT 1 FROM fray_history_nodes AS action "
                                    "JOIN fray_history_nodes AS parent ON parent.node_id = "
                                    "action.parent_id "
                                    "AND parent.domain = action.domain "
                                    "JOIN fray_history_node_uids AS action_uid ON "
                                    "action_uid.node_id = action.node_id "
                                    "JOIN fray_history_node_uids AS parent_uid ON "
                                    "parent_uid.node_id = parent.node_id "
                                    "WHERE action.domain = ?1 AND action.node_id = ?4 AND "
                                    "action.parent_id = ?5 "
                                    "AND action_uid.uid = ?6 AND parent_uid.uid = ?7)");
                        if (!update || !bindText(update.get(), 1, action.domain) ||
                            sqlite3_bind_int64(
                                update.get(), 2, redo ? action.parentId : action.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 3, target.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 4, action.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 5, action.parentId) != SQLITE_OK ||
                            !bindText(update.get(), 6, action.uid) ||
                            !bindText(update.get(), 7, redo ? current.uid : target.uid) ||
                            sqlite3_step(update.get()) != SQLITE_DONE)
                        {
                            logs::engineError(
                                "%s: %s",
                                errors::description(errors::HISTORY_CANNOT_APPLY_HISTORY_STEP),
                                sqlite3_errmsg(db));
                            return fail();
                        }
                        if (sqlite3_changes(db) != 1)
                        {
                            logs::engineError(
                                "%s",
                                errors::description(
                                    errors::HISTORY_CANNOT_APPLY_HISTORY_STEP_SELECTION_IS));
                            return fail();
                        }
                        return run(db, "RELEASE fray_history_apply") ? errors::NONE : fail();
                    }));
                return errors::NONE;
            }

            public:
            F_err apply(
                const Step& selected,
                F_bool redo,
                const std::optional<F_longlong>& expectedChanges = std::nullopt,
                const std::string& undoUid = "")
            {
                std::optional<Node> paired;
                ERR(partner(selected.action, paired));
                if (paired)
                {
                    logs::engineError(
                        "%s", errors::description(errors::HISTORY_CANNOT_RESTORE_ONE_HALF_OF_A));
                    return errors::FAILED_HISTORY;
                }
                ERR(applySingle(selected, redo, expectedChanges, undoUid));
                return errors::NONE;
            }

            F_err step(
                const std::string& domain,
                F_bool redo,
                std::optional<Node>& target,
                const std::string& undoUid = "")
            {
                target.reset();
                std::optional<Step> selected;
                ERR(peek(domain, redo, selected));
                if (selected)
                {
                    ERR(apply(*selected, redo, std::nullopt, undoUid));
                    target = std::move(selected->target);
                }
                return errors::NONE;
            }

            F_err resetDomain(
                const std::string& domain)
            {
                if (domain.empty())
                {
                    logs::engineError(
                        "%s",
                        errors::description(errors::HISTORY_CANNOT_RESET_HISTORY_INVALID_DOMAIN));
                    return errors::FAILED_HISTORY;
                }
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !run(db, "SAVEPOINT fray_history_reset"))
                            return errors::FAILED_HISTORY;
                        const auto fail = [db]
                        {
                            if (run(db, "ROLLBACK TO fray_history_reset"))
                                run(db, "RELEASE fray_history_reset");
                            return errors::FAILED_HISTORY;
                        };
                        for (const F_char* sql :
                             {"DELETE FROM fray_history_groups WHERE first_id IN "
                              "(SELECT node_id FROM fray_history_nodes WHERE domain = ?1) OR "
                              "second_id IN "
                              "(SELECT node_id FROM fray_history_nodes WHERE domain = ?1)",
                              "DELETE FROM fray_history_redo WHERE domain = ?1",
                              "DELETE FROM fray_history_heads WHERE domain = ?1"})
                        {
                            auto remove = prepare(db, sql);
                            if (!remove || !bindText(remove.get(), 1, domain) ||
                                sqlite3_step(remove.get()) != SQLITE_DONE)
                            {
                                logs::engineError("%s: %s",
                                                  errors::description(
                                                      errors::HISTORY_CANNOT_RESET_HISTORY_DOMAIN),
                                                  sqlite3_errmsg(db));
                                return fail();
                            }
                        }
                        return run(db, "RELEASE fray_history_reset") ? errors::NONE : fail();
                    }));
                return errors::NONE;
            }

            F_err moveHead(
                const std::string& domain, F_longlong nodeId)
            {
                ERR(_state.withDatabase(
                    [&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto update =
                            prepare(db,
                                    "INSERT INTO fray_history_heads (domain, node_id) "
                                    "SELECT domain, node_id FROM fray_history_nodes WHERE domain = "
                                    "?1 AND node_id = ?2 "
                                    "ON CONFLICT(domain) DO UPDATE SET node_id = excluded.node_id");
                        if (!update || !bindText(update.get(), 1, domain) ||
                            sqlite3_bind_int64(update.get(), 2, nodeId) != SQLITE_OK ||
                            sqlite3_step(update.get()) != SQLITE_DONE || sqlite3_changes(db) == 0)
                        {
                            logs::engineError("%s",
                                              errors::description(
                                                  errors::HISTORY_CANNOT_MOVE_THE_HISTORY_HEAD_NO));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    }));
                return errors::NONE;
            }
        };
    } // namespace history
} // namespace fray

#endif
