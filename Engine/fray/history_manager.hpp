/**
 * @file
 * @brief Stores and restores project undo and redo history across independent domains.
 */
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
    /** @brief Project history actions and undo/redo storage across independent domains. */
    namespace history
    {
        /**
         * @brief One recorded history action with domain-defined opaque payload.
         */
        struct Node
        {
            /**
             * @brief Database identifier of this node.
             */
            std::int64_t id = 0;
            /**
             * @brief Parent node identifier, or 0 for the first node in a domain.
             */
            std::int64_t parentId = 0;
            /**
             * @brief Global recording order across domains.
             */
            std::int64_t sequence = 0;
            /**
             * @brief Recorder-assigned, never-reused revision within the domain.
             */
            std::uint64_t revision = 0;
            /**
             * @brief Domain that owns and interprets this action.
             */
            std::string domain;
            /**
             * @brief Opaque action data interpreted by its domain.
             */
            std::string payload;
        };

        /**
         * @brief Accesses project undo/redo trees stored beside state in the project database.
         * Each domain has a head; recording after undo creates a recoverable branch. The referenced state must outlive this manager. Database operations run on the calling thread under the state mutex.
         */
        class HistoryManager
        {
            private:
                /**
                 * @brief Owns an SQLite statement and finalizes it on destruction.
                 */
                using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;
                /**
                 * @brief Non-owning reference to the state store and its database mutex.
                 */
                state::StateManager& _state;

                /**
                 * @brief Prepares an SQLite statement and logs failures.
                 * @param db Open database connection, protected by its state mutex.
                 * @param sql SQL text to prepare.
                 * @return Owning statement, or a null statement on error.
                 */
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

                /**
                 * @brief Binds a copied UTF-8 string to a statement parameter.
                 * @param statement Prepared statement.
                 * @param index One-based SQLite parameter index.
                 * @param value Text to copy into the binding.
                 * @return True on success; false on an SQLite binding error.
                 */
                static bool bindText(
                    sqlite3_stmt* statement,
                    int index,
                    const std::string& value)
                {
                    return sqlite3_bind_text64(statement, index, value.data(), value.size(), SQLITE_TRANSIENT,
                                               SQLITE_UTF8) == SQLITE_OK;
                }

                /**
                 * @brief Executes SQL and logs an SQLite failure.
                 * @param db Open database connection, protected by its state mutex.
                 * @param sql SQL text to execute.
                 * @return True on success; false if execution fails.
                 */
                static bool run(
                    sqlite3* db,
                    const char* sql)
                {
                    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK)
                        return true;
                    log::engineError("History statement failed: %s", sqlite3_errmsg(db));
                    return false;
                }

                /**
                 * @brief Creates the history node and head tables if absent.
                 * @param db Open database connection, protected by its state mutex.
                 * @return True if both tables exist or were created; false on SQL failure.
                 */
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

                /**
                 * @brief Reads a node from the current row in nodeColumns order.
                 * @param statement Statement positioned on a node row.
                 * @return Copied node data.
                 */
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

                /**
                 * @brief Column order expected by readNode, with null parents mapped to zero.
                 */
                static constexpr const char* nodeColumns =
                    "node_id, domain, revision, COALESCE(parent_id, 0), sequence, payload";

                /**
                 * @brief Ensures history tables and reads at most one node.
                 * @param db Open database connection, protected by its state mutex.
                 * @param sql Query selecting columns in nodeColumns order.
                 * @param domain Domain bound at parameter 1 when nonempty.
                 * @param number Optional integer bound at parameter 2.
                 * @param found Cleared and populated when a row is found.
                 * @return errors::NONE on success, including no row; errors::FAILED_HISTORY on SQL failure.
                 */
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
                /**
                 * @brief Borrows the state store that owns the project database.
                 * @param state State store that must outlive this manager.
                 */
                explicit HistoryManager(
                    state::StateManager& state)
                    : _state(state)
                {
                }

                /**
                 * @brief Records a new node under the domain head and advances the head transactionally.
                 * An existing domain/revision is ignored; recording after moving the head creates a branch. Takes the state mutex on the calling thread.
                 * @param domain Nonempty owning domain.
                 * @param revision Domain revision, at most INT64_MAX.
                 * @param payload Opaque domain data to store.
                 * @param created Set true only when a new node commits; otherwise false.
                 * @return errors::NONE on insertion or duplicate; errors::FAILED_HISTORY for invalid input, a closed store, or database failure.
                 */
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

                /**
                 * @brief Finds the current node for a domain under the state mutex.
                 * @param domain Domain to query.
                 * @param node Receives the node, or an empty optional if none exists.
                 * @return errors::NONE on successful query; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Finds a domain node by revision under the state mutex.
                 * @param domain Domain to query.
                 * @param revision Revision to look up, converted to an SQLite signed integer.
                 * @param node Receives the node, or an empty optional if not found.
                 * @return errors::NONE on successful query; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Finds the highest revision in a domain across all branches under the state mutex.
                 * @param domain Domain to query.
                 * @param node Receives the node, or an empty optional if none exists.
                 * @return errors::NONE on successful query; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Finds a node’s parent under the state mutex.
                 * @param node Node whose parent identifier is queried.
                 * @param found Receives the parent, or an empty optional if absent.
                 * @return errors::NONE on successful query; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Finds the most recently recorded child for redo under the state mutex.
                 * @param node Parent node to query.
                 * @param found Receives the child, or an empty optional if absent.
                 * @return errors::NONE on successful query; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Reads all domain heads under the state mutex.
                 * @param nodes Cleared then populated with current nodes; may be partial on SQL failure.
                 * @return errors::NONE on success; errors::FAILED_HISTORY on a closed store or SQL failure.
                 */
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

                /**
                 * @brief Moves a domain head to an existing node without deleting branches.
                 * Runs on the calling thread under the state mutex.
                 * @param domain Domain whose head is moved.
                 * @param nodeId Identifier of a node in that domain.
                 * @return errors::NONE on success; errors::FAILED_HISTORY if the store is closed, the node is absent, or SQL fails.
                 */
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
