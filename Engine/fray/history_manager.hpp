#ifndef FRAY_HISTORY_MANAGER_HPP
#define FRAY_HISTORY_MANAGER_HPP

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include <sqlite3.h>

#include "errors.hpp"
#include "log_manager.hpp"
#include "state_manager.hpp"
#include "types.hpp"

namespace fray
{
    namespace history
    {
        // One recorded action. Payloads are opaque text; what they mean belongs to the domain that recorded them.
        struct Node
        {
            std::int64_t id = 0;
            std::int64_t parentId = 0;  // 0 for the first node of a domain.
            std::int64_t sequence = 0;  // Orders nodes across every domain.
            std::uint64_t revision = 0; // Counted by the recorder, per domain, never reused.
            std::string domain;
            std::string payload;
        };

        // The project's undo/redo history, stored in the project database beside its state table.
        //
        // Every domain (the layout, a plug-in, ...) owns a tree of nodes and a head pointing at its current node.
        // Recording while the head is not a leaf starts a branch; nodes are never deleted, so abandoned branches
        // stay recoverable. The global sequence orders actions across domains, which is what a global undo needs
        // to find the most recent action still in effect.
        class HistoryManager
        {
            private:
                using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;
                state::StateManager& _state;

                static Statement prepare(
                    sqlite3* db,
                    const char* sql)
                {
                    sqlite3_stmt* raw = nullptr;
                    if (sqlite3_prepare_v2(db, sql, -1, &raw, nullptr) != SQLITE_OK)
                    {
                        log::engineError("Failed to prepare history statement: %s", sqlite3_errmsg(db));
                        sqlite3_finalize(raw);
                        return Statement(nullptr, sqlite3_finalize);
                    }
                    return Statement(raw, sqlite3_finalize);
                }

                static bool bindText(
                    sqlite3_stmt* statement,
                    int index,
                    const std::string& value)
                {
                    return sqlite3_bind_text64(statement, index, value.data(), value.size(), SQLITE_TRANSIENT,
                                               SQLITE_UTF8) == SQLITE_OK;
                }

                static bool run(
                    sqlite3* db,
                    const char* sql)
                {
                    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK)
                        return true;
                    log::engineError("History statement failed: %s", sqlite3_errmsg(db));
                    return false;
                }

                static bool ensureTables(
                    sqlite3* db)
                {
                    return run(db,
                        "CREATE TABLE IF NOT EXISTS fray_history_nodes ("
                        "node_id INTEGER PRIMARY KEY AUTOINCREMENT, "
                        "domain TEXT NOT NULL, "
                        "revision INTEGER NOT NULL, "
                        "parent_id INTEGER, "
                        "sequence INTEGER NOT NULL, "
                        "payload TEXT NOT NULL, "
                        "created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')), "
                        "UNIQUE (domain, revision))") &&
                        run(db,
                        "CREATE TABLE IF NOT EXISTS fray_history_heads ("
                        "domain TEXT PRIMARY KEY NOT NULL, "
                        "node_id INTEGER NOT NULL)");
                }

                static Node readNode(
                    sqlite3_stmt* statement)
                {
                    Node node;
                    node.id = sqlite3_column_int64(statement, 0);
                    node.domain.assign(reinterpret_cast<const char*>(sqlite3_column_text(statement, 1)),
                                       static_cast<std::size_t>(sqlite3_column_bytes(statement, 1)));
                    node.revision = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 2));
                    node.parentId = sqlite3_column_int64(statement, 3);
                    node.sequence = sqlite3_column_int64(statement, 4);
                    node.payload.assign(reinterpret_cast<const char*>(sqlite3_column_text(statement, 5)),
                                        static_cast<std::size_t>(sqlite3_column_bytes(statement, 5)));
                    return node;
                }

                static constexpr const char* nodeColumns =
                    "node_id, domain, revision, COALESCE(parent_id, 0), sequence, payload";

                static F_err selectNode(
                    sqlite3* db,
                    const char* sql,
                    const std::string& domain,
                    std::optional<std::int64_t> number,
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
                        found = readNode(statement.get());
                    else if (step != SQLITE_DONE)
                    {
                        log::engineError("Failed to read history: %s", sqlite3_errmsg(db));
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

                // Adds a node under the domain's head and makes it the head. A revision the domain already has is
                // ignored, so a repeated message does nothing; `created` says which happened.
                F_err record(
                    const std::string& domain,
                    std::uint64_t revision,
                    const std::string& payload,
                    bool& created)
                {
                    created = false;
                    if (domain.empty() || revision > static_cast<std::uint64_t>(INT64_MAX))
                    {
                        log::engineError("Cannot record history: invalid domain or revision.");
                        return errors::FAILED_HISTORY;
                    }
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !run(db, "BEGIN IMMEDIATE"))
                            return errors::FAILED_HISTORY;
                        const auto fail = [db]
                        {
                            run(db, "ROLLBACK");
                            return errors::FAILED_HISTORY;
                        };
                        std::optional<Node> existing;
                        if (selectNode(db, (std::string("SELECT ") + nodeColumns +
                                            " FROM fray_history_nodes WHERE domain = ?1 AND revision = ?2").c_str(),
                                       domain, static_cast<std::int64_t>(revision), existing) != errors::NONE)
                            return fail();
                        if (existing)
                            return run(db, "COMMIT") ? errors::NONE : fail();
                        std::optional<Node> head;
                        if (selectNode(db, (std::string("SELECT ") + nodeColumns +
                                            " FROM fray_history_nodes WHERE node_id = "
                                            "(SELECT node_id FROM fray_history_heads WHERE domain = ?1)").c_str(),
                                       domain, std::nullopt, head) != errors::NONE)
                            return fail();
                        auto insert = prepare(db,
                            "INSERT INTO fray_history_nodes (domain, revision, parent_id, sequence, payload) "
                            "VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM fray_history_nodes), ?4)");
                        if (!insert || !bindText(insert.get(), 1, domain) ||
                            sqlite3_bind_int64(insert.get(), 2, static_cast<std::int64_t>(revision)) != SQLITE_OK ||
                            (head ? sqlite3_bind_int64(insert.get(), 3, head->id) : sqlite3_bind_null(insert.get(), 3)) !=
                                SQLITE_OK ||
                            !bindText(insert.get(), 4, payload) || sqlite3_step(insert.get()) != SQLITE_DONE)
                        {
                            log::engineError("Failed to record history: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        const std::int64_t id = sqlite3_last_insert_rowid(db);
                        auto point = prepare(db,
                            "INSERT INTO fray_history_heads (domain, node_id) VALUES (?1, ?2) "
                            "ON CONFLICT(domain) DO UPDATE SET node_id = excluded.node_id");
                        if (!point || !bindText(point.get(), 1, domain) ||
                            sqlite3_bind_int64(point.get(), 2, id) != SQLITE_OK ||
                            sqlite3_step(point.get()) != SQLITE_DONE)
                        {
                            log::engineError("Failed to move the history head: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        if (!run(db, "COMMIT"))
                            return fail();
                        created = true;
                        return errors::NONE;
                    });
                }

                // The domain's current node, or nothing when it has no history yet.
                F_err head(
                    const std::string& domain,
                    std::optional<Node>& node)
                {
                    return _state.withDatabase([&](sqlite3* db)
                    {
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                                               " FROM fray_history_nodes WHERE node_id = "
                                               "(SELECT node_id FROM fray_history_heads WHERE domain = ?1)").c_str(),
                                          domain, std::nullopt, node);
                    });
                }

                F_err find(
                    const std::string& domain,
                    std::uint64_t revision,
                    std::optional<Node>& node)
                {
                    return _state.withDatabase([&](sqlite3* db)
                    {
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                                               " FROM fray_history_nodes WHERE domain = ?1 AND revision = ?2").c_str(),
                                          domain, static_cast<std::int64_t>(revision), node);
                    });
                }

                // The node with the highest revision in the domain, on any branch. Revisions are never reused, so
                // the next one is numbered after it.
                F_err latest(
                    const std::string& domain,
                    std::optional<Node>& node)
                {
                    return _state.withDatabase([&](sqlite3* db)
                    {
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                                               " FROM fray_history_nodes WHERE domain = ?1 "
                                               "ORDER BY revision DESC LIMIT 1").c_str(),
                                          domain, std::nullopt, node);
                    });
                }

                F_err parent(
                    const Node& node,
                    std::optional<Node>& found)
                {
                    return _state.withDatabase([&](sqlite3* db)
                    {
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                                               " FROM fray_history_nodes WHERE node_id = ?2").c_str(),
                                          "", node.parentId, found);
                    });
                }

                // The most recently recorded child, which is where a redo goes when the node has branches.
                F_err child(
                    const Node& node,
                    std::optional<Node>& found)
                {
                    return _state.withDatabase([&](sqlite3* db)
                    {
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                                               " FROM fray_history_nodes WHERE parent_id = ?2 "
                                               "ORDER BY sequence DESC LIMIT 1").c_str(),
                                          "", node.id, found);
                    });
                }

                // Every domain's current node.
                F_err heads(
                    std::vector<Node>& nodes)
                {
                    nodes.clear();
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto statement = prepare(db, (std::string("SELECT ") + nodeColumns +
                            " FROM fray_history_nodes WHERE node_id IN (SELECT node_id FROM fray_history_heads)").c_str());
                        if (!statement)
                            return errors::FAILED_HISTORY;
                        int step;
                        while ((step = sqlite3_step(statement.get())) == SQLITE_ROW)
                            nodes.push_back(readNode(statement.get()));
                        return step == SQLITE_DONE ? errors::NONE : errors::FAILED_HISTORY;
                    });
                }

                // Points the domain's head at a node it already has. Nothing is deleted, so moving back to a node
                // and recording again starts a branch.
                F_err moveHead(
                    const std::string& domain,
                    std::int64_t nodeId)
                {
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto update = prepare(db,
                            "INSERT INTO fray_history_heads (domain, node_id) "
                            "SELECT domain, node_id FROM fray_history_nodes WHERE domain = ?1 AND node_id = ?2 "
                            "ON CONFLICT(domain) DO UPDATE SET node_id = excluded.node_id");
                        if (!update || !bindText(update.get(), 1, domain) ||
                            sqlite3_bind_int64(update.get(), 2, nodeId) != SQLITE_OK ||
                            sqlite3_step(update.get()) != SQLITE_DONE || sqlite3_changes(db) == 0)
                        {
                            log::engineError("Cannot move the history head: no such node in the domain.");
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    });
                }
        };
    }
}

#endif
