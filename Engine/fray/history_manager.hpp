/**
 * @file
 * @brief Stores project history so independent domains can navigate undo and redo branches.
 * Per-domain heads and durable nodes let a project retain history without forcing domains to interpret each
 * other's payloads. The manager records nodes in the project database and moves heads without deleting branches.
 * Like separate bookmarks in a branching journal, each domain can revisit its own actions.
 * See fray::history::HistoryManager for recording and navigation.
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
    /**
     * @brief Groups durable project history nodes and operations.
     * Separate domains keep action payloads independent while sharing one project database.
     * The manager stores nodes and domain heads, like separate bookmarks in a branching journal.
     * See fray::history::HistoryManager for recording and looking up actions.
     */
    namespace history
    {
        /**
         * @brief Represents one recorded action in a domain's history.
         * Keeping the payload opaque lets each domain interpret its own actions.
         * A node carries its identity, parent, revision, global sequence, domain, and payload, like one dated
         * entry in a branching journal. See fray::history::HistoryManager::record for creating nodes.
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
         * @brief Records and navigates undo/redo history in the project's state database.
         * Durable per-domain heads preserve independent branches when a domain records after undo.
         * The manager queries nodes and moves heads under the state store's database mutex, like moving
         * bookmarks through a branching journal. See fray::state::StateManager for the database owner.
         *
         * The referenced state must outlive this manager. Database operations run on the calling thread under the state mutex.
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
                 * @brief Prepares an SQLite statement for a history operation.
                 * An owning statement ensures SQLite resources are finalized when the caller finishes.
                 * The helper prepares the SQL and logs failures, like preparing a query card before consulting
                 * the journal. See fray::history::HistoryManager::selectNode for a query caller.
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
                 * @brief Binds history text to an SQLite statement parameter.
                 * Copying the text into SQLite keeps the binding valid independently of the caller's string.
                 * The helper uses a transient UTF-8 binding, like attaching a copy of a search label to a query.
                 * See fray::history::HistoryManager::selectNode for a caller.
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
                 * @brief Executes a history SQL statement and reports failure.
                 * A shared helper keeps transaction and schema operations consistent. It calls SQLite and logs
                 * an error when execution fails, like filing a journal instruction and reporting a rejected one.
                 * See fray::history::HistoryManager::ensureTables for schema setup.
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
                 * @brief Ensures the database has tables for history nodes and domain heads.
                 * Separate tables preserve the action tree and each domain's current position.
                 * The helper issues create-if-needed statements, like preparing a journal and its bookmark index.
                 * See fray::history::HistoryManager::record for inserting a node.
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
                 * @brief Copies a history node from the current SQLite result row.
                 * A shared column order keeps history queries and node decoding consistent.
                 * It reads the ID, domain, revision, parent, sequence, and payload, like transcribing
                 * a journal entry. See fray::history::HistoryManager::selectNode for a caller.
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
                 * @brief Retrieves at most one history node using a supplied query.
                 * Centralizing bindings and row decoding keeps navigation queries consistent.
                 * It ensures the tables exist, prepares and binds the statement, then reads an optional row,
                 * like looking up one journal entry by its index. See fray::history::HistoryManager::head.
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
                 * @brief Connects history operations to the project state store.
                 * Borrowing the store keeps history and project state in the same database.
                 * The manager retains a reference to the owner, like using the journal kept in the project's
                 * filing cabinet. See fray::state::StateManager for the database owner.
                 * @param state State store that must outlive this manager.
                 */
                explicit HistoryManager(
                    state::StateManager& state)
                    : _state(state)
                {
                }

                /**
                 * @brief Records an action under its domain's current head and advances that head atomically.
                 * A transaction keeps the new node and bookmark consistent, while preserving branches after undo.
                 * It rejects invalid input, ignores duplicate domain/revision pairs, inserts a node, and updates
                 * the head, like adding a journal entry and moving its bookmark together.
                 * See fray::history::HistoryManager::moveHead for navigating existing nodes.
                 *
                 * Database work runs on the calling thread under the state mutex.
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
                 * @brief Finds the node currently selected by a domain's head.
                 * A head identifies the domain's current position without deleting other branches.
                 * The query looks up the head's node under the state mutex, like reading a bookmark in a journal.
                 * See fray::history::HistoryManager::moveHead for changing that position.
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
                 * @brief Looks up a domain's node by its revision.
                 * Domain and revision together identify an action independently of the current head.
                 * The query selects the matching node under the state mutex, like finding a numbered journal entry.
                 * See fray::history::HistoryManager::latest for the highest revision.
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
                 * @brief Finds the highest recorded revision in a domain across its branches.
                 * The latest revision can differ from the current head after undo.
                 * The query orders the domain's nodes by revision under the state mutex, like finding the
                 * highest numbered entry regardless of the bookmark. See fray::history::HistoryManager::head.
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
                 * @brief Finds the previous node linked from a history node.
                 * Following the stored parent supports undo without deleting newer branches.
                 * The query looks up the parent ID under the state mutex, like turning back to the preceding
                 * journal entry. See fray::history::HistoryManager::child for forward navigation.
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
                 * @brief Finds the most recently recorded child of a node for redo.
                 * Choosing by recording sequence makes the default forward branch deterministic.
                 * The query selects the newest child under the state mutex, like following the latest
                 * continuation of a journal entry. See fray::history::HistoryManager::parent for undo navigation.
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
                 * @brief Reads the currently selected nodes across domains.
                 * A combined snapshot lets a caller inspect each domain's current history position.
                 * The query gathers nodes referenced by head rows under the state mutex, like reading all
                 * bookmarks in a shared journal. See fray::history::HistoryManager::head for one domain.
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
                 * @brief Moves a domain's current history position to an existing node.
                 * Updating the head rather than deleting nodes preserves alternate branches for later navigation.
                 * The operation checks the node belongs to the domain and updates its head under the state mutex,
                 * like moving a bookmark without tearing pages out. See fray::history::HistoryManager::head.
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
