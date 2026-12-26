/**
 * @file
 * @brief Stores application or project history so independent domains can navigate undo and redo branches.
 * Per-domain heads and durable nodes retain history without forcing domains to interpret each other's payloads.
 * The manager records nodes in its owner's database and moves heads without deleting branches.
 * Like separate bookmarks in a branching journal, each domain can revisit its own actions.
 * See fray::history::HistoryManager for recording and navigation.
 */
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

#include "errors.hpp"
#include "logs/log_functions.hpp"
#include "state_manager.hpp"
#include "types.hpp"
#include "uid.hpp"

namespace fray
{
    /**
     * @brief Groups durable history nodes and operations.
     * Separate domains keep action payloads independent while sharing their owner's database.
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
             * @brief Stable identity of this action, retained when its database is copied.
             */
            std::string uid;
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
         * @brief Identifies an available history action and the node it would restore.
         * Comparing journals requires the action's order without moving either journal's head first.
         * The action and destination are copied together, like checking which bookmark would move before turning a page.
         * See fray::history::HistoryManager::peek for selection.
         */
        struct Step
        {
            /** @brief Head that must still be selected when this step is applied. */
            Node current;
            /** @brief The applied or undone action used to determine ordering. */
            Node action;
            /** @brief The node to restore if this step is applied. */
            Node target;
            /** @brief Identity of the undo that made a redo available, empty for an undo. */
            std::string undoUid;
            /** @brief Store-local ordering of that undo, zero for an undo. */
            std::int64_t undoSequence = 0;
        };

        /**
         * @brief Captures a candidate and the owning connection's change counter.
         * Cross-queue decisions must detect intervening changes even when a head returns to its former node.
         * The counter acts like a stamp on the whole journal, including changes in other domains.
         * See fray::history::HistoryManager::snapshot for capture.
         */
        struct Selection
        {
            /** @brief Candidate to apply, or empty when no action is eligible. */
            std::optional<Step> step;
            /** @brief SQLite connection change counter at the time of selection. */
            std::int64_t changes = 0;
        };

        /**
         * @brief Records and navigates undo/redo history in an owner's state database.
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
                        logs::engineError("Failed to prepare history statement: %s", sqlite3_errmsg(db));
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
                    logs::engineError("History statement failed: %s", sqlite3_errmsg(db));
                    return false;
                }

                /**
                 * @brief Ensures history tables and stable node identities exist.
                 * Separate tables preserve the action tree, bookmarks, and identities across database snapshots.
                 * The helper creates tables for a new journal and rejects incomplete existing journals rather than
                 * inventing identities or ordering for their entries.
                 * See fray::history::HistoryManager::record for inserting a node.
                 * @param db Open database connection, protected by its state mutex.
                 * @return True if the tables exist or were created; false on SQL failure.
                 */
                static bool ensureTables(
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
                        !run(db, "CREATE TABLE IF NOT EXISTS fray_history_groups ("
                        "first_id INTEGER PRIMARY KEY, second_id INTEGER NOT NULL UNIQUE, CHECK(first_id < second_id))"))
                        return false;
                    auto schema = prepare(db,
                        "SELECT EXISTS(SELECT 1 FROM fray_history_nodes), "
                        "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='fray_history_node_uids'), "
                        "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='fray_history_order')");
                    if (!schema)
                        return false;
                    if (sqlite3_step(schema.get()) != SQLITE_ROW)
                    {
                        logs::engineError("Cannot inspect history schema: %s", sqlite3_errmsg(db));
                        return false;
                    }
                    if (sqlite3_column_int(schema.get(), 0) &&
                        (!sqlite3_column_int(schema.get(), 1) || !sqlite3_column_int(schema.get(), 2)))
                    {
                        logs::engineError("Cannot open history: existing journal lacks identities or ordering.");
                        return false;
                    }
                    schema.reset();
                    return run(db, "CREATE TABLE IF NOT EXISTS fray_history_node_uids ("
                                   "node_id INTEGER PRIMARY KEY NOT NULL, uid TEXT NOT NULL UNIQUE)") &&
                           run(db, "CREATE TABLE IF NOT EXISTS fray_history_order ("
                                   "sequence INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE)");
                }

                /**
                 * @brief Copies a history node from the current SQLite result row.
                 * A shared column order keeps history queries and node decoding consistent.
                 * It reads the ID, domain, revision, parent, sequence, payload, and UID, like transcribing
                 * a journal entry. See fray::history::HistoryManager::selectNode for a caller.
                 * @param statement Statement positioned on a node row.
                 * @param node Receives the copied node on success.
                 * @return True if the node has a valid identity; false otherwise.
                 */
                static bool readNode(
                    sqlite3_stmt* statement,
                    Node& node)
                {
                    if (sqlite3_column_type(statement, 6) != SQLITE_TEXT)
                    {
                        logs::engineError("Cannot read history: node identity is missing.");
                        return false;
                    }
                    node.id = sqlite3_column_int64(statement, 0);
                    node.domain.assign(reinterpret_cast<const char*>(sqlite3_column_text(statement, 1)),
                                       static_cast<std::size_t>(sqlite3_column_bytes(statement, 1)));
                    node.revision = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 2));
                    node.parentId = sqlite3_column_int64(statement, 3);
                    node.sequence = sqlite3_column_int64(statement, 4);
                    node.payload.assign(reinterpret_cast<const char*>(sqlite3_column_text(statement, 5)),
                                        static_cast<std::size_t>(sqlite3_column_bytes(statement, 5)));
                    node.uid.assign(reinterpret_cast<const char*>(sqlite3_column_text(statement, 6)),
                                    static_cast<std::size_t>(sqlite3_column_bytes(statement, 6)));
                    if (!identity::valid(node.uid))
                    {
                        logs::engineError("Cannot read history: node identity is invalid.");
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Column order expected by readNode, with null parents mapped to zero.
                 */
                static constexpr const char* nodeColumns =
                    "node_id, domain, revision, COALESCE(parent_id, 0), sequence, payload, "
                    "(SELECT uid FROM fray_history_node_uids WHERE node_id = fray_history_nodes.node_id)";

                /**
                 * @brief Reserves an ordering position for an identified action.
                 * Application and project actions need one comparable sequence in the application database.
                 * The insert obtains a durable number, like issuing a numbered ticket before forwarding work.
                 * See fray::history::HistoryManager::reserveOrder for cross-store use.
                 * @param db Open database protected by its state mutex.
                 * @param uid Stable action identity.
                 * @param sequence Receives the reserved sequence.
                 * @return True on success, false on invalid identity or SQLite failure.
                 */
                static bool insertOrder(
                    sqlite3* db,
                    const std::string& uid,
                    std::int64_t& sequence)
                {
                    if (!identity::valid(uid))
                    {
                        logs::engineError("Cannot reserve history order: invalid action identity.");
                        return false;
                    }
                    auto insert = prepare(db, "INSERT INTO fray_history_order (uid) VALUES (?1)");
                    if (!insert || !bindText(insert.get(), 1, uid) || sqlite3_step(insert.get()) != SQLITE_DONE)
                    {
                        logs::engineError("Cannot reserve history order: %s", sqlite3_errmsg(db));
                        return false;
                    }
                    sequence = sqlite3_last_insert_rowid(db);
                    return true;
                }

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
                    {
                        Node node;
                        if (!readNode(statement.get(), node))
                            return errors::FAILED_HISTORY;
                        found = std::move(node);
                    }
                    else if (step != SQLITE_DONE)
                    {
                        logs::engineError("Failed to read history: %s", sqlite3_errmsg(db));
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
                 * @brief Reserves this store's order for an action recorded by another store.
                 * Project workers cannot share the application database sequence directly.
                 * The application queue records the action UID before dispatch, like issuing a ticket before
                 * sending a job to another desk. See fray::history::HistoryManager::orderFor.
                 * An unused reservation is harmless if the other store never records the action.
                 * @param uid Stable action identity.
                 * @param sequence Receives the reserved order on success.
                 * @return NONE on success, otherwise a history error.
                 */
                F_err reserveOrder(
                    const std::string& uid,
                    std::int64_t& sequence)
                {
                    sequence = 0;
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !insertOrder(db, uid, sequence))
                            return errors::FAILED_HISTORY;
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Looks up this store's order for an action identity.
                 * A project action may be absent from the currently selected application database.
                 * The query returns an optional ticket number, like checking whether a job appears in this office's ledger.
                 * See fray::history::HistoryManager::reserveOrder for creating a ticket.
                 * @param uid Stable action identity.
                 * @param sequence Receives its order, or an empty optional if it is unlinked.
                 * @return NONE on successful lookup, otherwise a history error.
                 */
                F_err orderFor(
                    const std::string& uid,
                    std::optional<std::int64_t>& sequence)
                {
                    sequence.reset();
                    if (!identity::valid(uid))
                    {
                        logs::engineError("Cannot look up history order: invalid action identity.");
                        return errors::FAILED_HISTORY;
                    }
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto query = prepare(db, "SELECT sequence FROM fray_history_order WHERE uid = ?1");
                        if (!query || !bindText(query.get(), 1, uid))
                            return errors::FAILED_HISTORY;
                        const int result = sqlite3_step(query.get());
                        if (result == SQLITE_ROW)
                            sequence = sqlite3_column_int64(query.get(), 0);
                        else if (result != SQLITE_DONE)
                        {
                            logs::engineError("Cannot look up history order: %s", sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Records an action under its domain's current head and advances that head atomically.
                 * A savepoint keeps the new node and bookmark consistent, while preserving branches after undo.
                 * It rejects invalid input, ignores duplicate domain/revision pairs, inserts a node, and updates
                 * the head, like adding a journal entry and moving its bookmark together.
                 * See fray::history::HistoryManager::moveHead for navigating existing nodes.
                 *
                 * Database work runs on the calling thread under the state mutex. A surrounding transaction
                 * can include the node and its associated state change in the same commit.
                 * @param domain Nonempty owning domain.
                 * @param revision Domain revision, at most INT64_MAX.
                 * @param payload Opaque domain data to store.
                 * @param created Set true only when a new node commits; otherwise false.
                 * @param actionUid Optional preassigned action UID; empty generates a new identity.
                 * @return errors::NONE on insertion or duplicate; errors::FAILED_HISTORY for invalid input, a closed store, or database failure.
                 */
                F_err record(
                    const std::string& domain,
                    std::uint64_t revision,
                    const std::string& payload,
                    bool& created,
                    const std::string& actionUid = "")
                {
                    created = false;
                    if (domain.empty() || revision > static_cast<std::uint64_t>(INT64_MAX) ||
                        (!actionUid.empty() && !identity::valid(actionUid)))
                    {
                        logs::engineError("Cannot record history: invalid domain or revision.");
                        return errors::FAILED_HISTORY;
                    }
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !run(db, "SAVEPOINT fray_history_record"))
                            return errors::FAILED_HISTORY;
                        const auto fail = [db]
                        {
                            if (run(db, "ROLLBACK TO fray_history_record"))
                                run(db, "RELEASE fray_history_record");
                            return errors::FAILED_HISTORY;
                        };
                        std::optional<Node> existing;
                        if (selectNode(db, (std::string("SELECT ") + nodeColumns +
                                            " FROM fray_history_nodes WHERE domain = ?1 AND revision = ?2").c_str(),
                                       domain, static_cast<std::int64_t>(revision), existing) != errors::NONE)
                            return fail();
                        if (existing)
                            return run(db, "RELEASE fray_history_record") ? errors::NONE : fail();
                        auto clearRedo = prepare(db, "DELETE FROM fray_history_redo WHERE domain = ?1");
                        if (!clearRedo || !bindText(clearRedo.get(), 1, domain) ||
                            sqlite3_step(clearRedo.get()) != SQLITE_DONE)
                        {
                            logs::engineError("Cannot clear domain redo: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        std::optional<Node> head;
                        if (selectNode(db, (std::string("SELECT ") + nodeColumns +
                                            " FROM fray_history_nodes WHERE node_id = "
                                            "(SELECT node_id FROM fray_history_heads WHERE domain = ?1)").c_str(),
                                       domain, std::nullopt, head) != errors::NONE)
                            return fail();
                        const std::string uid = actionUid.empty() ? identity::hex(identity::generate()) : actionUid;
                        std::int64_t sequence = 0;
                        if (!insertOrder(db, uid, sequence))
                            return fail();
                        auto insert = prepare(db,
                            "INSERT INTO fray_history_nodes (domain, revision, parent_id, sequence, payload) "
                            "VALUES (?1, ?2, ?3, ?4, ?5)");
                        if (!insert || !bindText(insert.get(), 1, domain) ||
                            sqlite3_bind_int64(insert.get(), 2, static_cast<std::int64_t>(revision)) != SQLITE_OK ||
                            (head ? sqlite3_bind_int64(insert.get(), 3, head->id) : sqlite3_bind_null(insert.get(), 3)) !=
                                SQLITE_OK ||
                            sqlite3_bind_int64(insert.get(), 4, sequence) != SQLITE_OK ||
                            !bindText(insert.get(), 5, payload) || sqlite3_step(insert.get()) != SQLITE_DONE)
                        {
                            logs::engineError("Failed to record history: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        const std::int64_t id = sqlite3_last_insert_rowid(db);
                        auto identify = prepare(db, "INSERT INTO fray_history_node_uids (node_id, uid) VALUES (?1, ?2)");
                        if (!identity::valid(uid) || !identify ||
                            sqlite3_bind_int64(identify.get(), 1, id) != SQLITE_OK ||
                            !bindText(identify.get(), 2, uid) || sqlite3_step(identify.get()) != SQLITE_DONE)
                        {
                            logs::engineError("Failed to identify history node: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        auto point = prepare(db,
                            "INSERT INTO fray_history_heads (domain, node_id) VALUES (?1, ?2) "
                            "ON CONFLICT(domain) DO UPDATE SET node_id = excluded.node_id");
                        if (!point || !bindText(point.get(), 1, domain) ||
                            sqlite3_bind_int64(point.get(), 2, id) != SQLITE_OK ||
                            sqlite3_step(point.get()) != SQLITE_DONE)
                        {
                            logs::engineError("Failed to move the history head: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        if (!run(db, "RELEASE fray_history_record"))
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
                 * @brief Finds the most recent eligible undo in one domain.
                 * Redo must follow actual undo order rather than the action's original creation order.
                 * The query selects an undone child of the current head, like finding the top usable ticket.
                 * See fray::history::HistoryManager::apply for creating and consuming tickets.
                 * @param head Current domain head.
                 * @param selected Receives the eligible redo, or an empty optional.
                 * @return NONE on success, otherwise a history or state error.
                 */
                F_err redoCandidate(
                    const Node& head,
                    std::optional<Step>& selected)
                {
                    selected.reset();
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        auto query = prepare(db,
                            "SELECT redo.action_id, redo.undo_uid, redo.undo_sequence "
                            "FROM fray_history_redo AS redo JOIN fray_history_nodes AS action "
                            "ON action.node_id = redo.action_id AND action.domain = redo.domain "
                            "WHERE redo.domain = ?1 AND action.parent_id = ?2 "
                            "AND NOT EXISTS (SELECT 1 FROM fray_history_groups AS groups "
                            "JOIN fray_history_nodes AS partner ON partner.node_id = "
                            "CASE WHEN groups.first_id = action.node_id THEN groups.second_id ELSE groups.first_id END "
                            "WHERE (groups.first_id = action.node_id OR groups.second_id = action.node_id) "
                            "AND (NOT EXISTS (SELECT 1 FROM fray_history_heads AS heads WHERE heads.domain = partner.domain "
                            "AND heads.node_id = partner.parent_id) OR NOT EXISTS "
                            "(SELECT 1 FROM fray_history_redo AS tickets WHERE tickets.action_id = partner.node_id))) "
                            "ORDER BY redo.undo_sequence DESC LIMIT 1");
                        if (!query || !bindText(query.get(), 1, head.domain) ||
                            sqlite3_bind_int64(query.get(), 2, head.id) != SQLITE_OK)
                        {
                            logs::engineError("Cannot select redo: %s", sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        const int result = sqlite3_step(query.get());
                        if (result == SQLITE_DONE)
                            return errors::NONE;
                        if (result != SQLITE_ROW)
                        {
                            logs::engineError("Cannot select redo: %s", sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        const auto id = sqlite3_column_int64(query.get(), 0);
                        const auto* rawUid = sqlite3_column_text(query.get(), 1);
                        const std::string uid = rawUid ? reinterpret_cast<const char*>(rawUid) : "";
                        const auto sequence = sqlite3_column_int64(query.get(), 2);
                        std::optional<Node> action;
                        if (!identity::valid(uid) || sequence <= 0 ||
                            selectNode(db, (std::string("SELECT ") + nodeColumns +
                                " FROM fray_history_nodes WHERE node_id = ?2").c_str(),
                                "", id, action) != errors::NONE || !action)
                        {
                            logs::engineError("Cannot select redo: invalid undo ticket.");
                            return errors::FAILED_HISTORY;
                        }
                        selected = Step{head, *action, *action, uid, sequence};
                        return errors::NONE;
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
                        {
                            Node node;
                            if (!readNode(statement.get(), node))
                                return errors::FAILED_HISTORY;
                            nodes.push_back(std::move(node));
                        }
                        if (step != SQLITE_DONE)
                        {
                            logs::engineError("Failed to read history heads: %s", sqlite3_errmsg(db));
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Selects an undo or redo candidate without changing the history head.
                 * Cross-scope navigation must compare actions before deciding which store to modify.
                 * It chooses the newest applied action or most recent eligible undo and its destination, like comparing
                 * bookmarks before moving one. See fray::history::HistoryManager::step for single-store navigation.
                 * The owning queue must coordinate history changes across selection and application.
                 * @param domain Domain to step, or empty to consider every domain in this store.
                 * @param redo True to redo, false to undo.
                 * @param selected Receives the action and destination, or an empty optional if no step is available.
                 * @return errors::NONE on successful selection, otherwise a history error.
                 */
                F_err peek(
                    const std::string& domain,
                    bool redo,
                    std::optional<Step>& selected)
                {
                    selected.reset();
                    std::vector<Node> current;
                    if (heads(current) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    for (const auto& head : current)
                    {
                        if (!domain.empty() && head.domain != domain)
                            continue;
                        if (redo)
                        {
                            std::optional<Step> candidate;
                            if (redoCandidate(head, candidate) != errors::NONE)
                            {
                                selected.reset();
                                return errors::FAILED_HISTORY;
                            }
                            if (candidate && (!selected || candidate->undoSequence > selected->undoSequence))
                                selected = std::move(candidate);
                        }
                        else if (head.parentId != 0)
                        {
                            std::optional<Node> paired;
                            if (partner(head, paired) != errors::NONE) return errors::FAILED_HISTORY;
                            if (paired && std::none_of(current.begin(), current.end(), [&](const Node& node)
                                { return node.id == paired->id; })) continue;
                            std::optional<Node> candidate;
                            if (parent(head, candidate) != errors::NONE)
                            {
                                selected.reset();
                                return errors::FAILED_HISTORY;
                            }
                            if (candidate && (!selected || head.sequence > selected->action.sequence))
                                selected = Step{head, head, *candidate};
                        }
                    }
                    return errors::NONE;
                }

                /**
                 * @brief Selects a candidate and captures the database connection's change counter atomically.
                 * An asynchronous comparison must detect any intervening database writes, including a head
                 * that moved away and back. The state mutex keeps the selection and counter together, like
                 * stamping a bookmark before handing it to another desk. See fray::history::HistoryManager::apply.
                 * The selection is valid only for the same open database connection.
                 * @param domain Domain to step, or empty to consider every domain.
                 * @param redo True for redo, false for undo.
                 * @param selected Receives the candidate and change counter.
                 * @return NONE on success, otherwise a history or state error.
                 */
                F_err snapshot(
                    const std::string& domain,
                    bool redo,
                    Selection& selected)
                {
                    selected = {};
                    std::lock_guard<std::recursive_mutex> lock(_state.mutex());
                    if (peek(domain, redo, selected.step) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        selected.changes = sqlite3_total_changes64(db);
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Checks whether the open database connection has changed since a selection.
                 * A candidate from another queue cannot safely win a comparison after unrelated writes.
                 * The counter rejects all intervening writes conservatively, like checking a journal's stamp.
                 * See fray::history::HistoryManager::snapshot for capture.
                 * @param selected Selection to check on the same connection.
                 * @param current Set true only when its counter still matches.
                 * @return NONE on success, otherwise a state error.
                 */
                F_err isCurrent(
                    const Selection& selected,
                    bool& current)
                {
                    current = false;
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        current = sqlite3_total_changes64(db) == selected.changes;
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Links two domain revisions into one atomic user action.
                 * Separate payload owners still need coordinated undo and redo.
                 * The durable link joins two bookmarks without merging their journals. See fray::history::HistoryManager::applyGroup.
                 * Record both nodes and their link in the owner's transaction.
                 * @param first First newly recorded action.
                 * @param second Second newly recorded action.
                 * @return NONE on success, otherwise a history error.
                 */
                F_err group(
                    const Node& first,
                    const Node& second)
                {
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || first.id <= 0 || second.id <= 0 || first.id == second.id ||
                            !first.parentId || !second.parentId || first.domain == second.domain)
                        {
                            logs::engineError("Cannot group history: invalid actions.");
                            return errors::FAILED_HISTORY;
                        }
                        auto insert = prepare(db, "INSERT INTO fray_history_groups(first_id, second_id) "
                            "SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM fray_history_groups "
                            "WHERE first_id IN (?1, ?2) OR second_id IN (?1, ?2)) "
                            "AND EXISTS (SELECT 1 FROM fray_history_heads WHERE node_id = ?1) "
                            "AND EXISTS (SELECT 1 FROM fray_history_heads WHERE node_id = ?2)");
                        if (!insert || sqlite3_bind_int64(insert.get(), 1, std::min(first.id, second.id)) != SQLITE_OK ||
                            sqlite3_bind_int64(insert.get(), 2, std::max(first.id, second.id)) != SQLITE_OK ||
                            sqlite3_step(insert.get()) != SQLITE_DONE || sqlite3_changes(db) != 1)
                        {
                            logs::engineError("Cannot group history: actions changed or are already grouped.");
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    });
                }

                /**
                 * @brief Reads a linked action without changing either domain.
                 * Owners must detect coordinated actions before restoring independent payloads.
                 * This checks the second bookmark's label. See fray::history::HistoryManager::group.
                 * @param node Action to inspect.
                 * @param paired Receives its partner, or empty for an ordinary action.
                 * @return NONE on success, otherwise a history error.
                 */
                F_err partner(
                    const Node& node,
                    std::optional<Node>& paired)
                {
                    paired.reset();
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db)) return errors::FAILED_HISTORY;
                        return selectNode(db, (std::string("SELECT ") + nodeColumns +
                            " FROM fray_history_nodes WHERE node_id = (SELECT CASE WHEN first_id = ?2 "
                            "THEN second_id ELSE first_id END FROM fray_history_groups "
                            "WHERE first_id = ?2 OR second_id = ?2)").c_str(), "", node.id, paired);
                    });
                }

                /**
                 * @brief Restores both bookmarks of a selected linked action atomically.
                 * A stale partner or failed second move must leave both domains unchanged.
                 * The savepoint moves the paired bookmarks together. See fray::history::HistoryManager::snapshot for the captured guard.
                 * @param selected Captured first action and database change counter.
                 * @param redo True for redo, false for undo.
                 * @param restored Receives both destination nodes on success.
                 * @return NONE on success, otherwise a stale selection or history error.
                 */
                F_err applyGroup(
                    const Selection& selected,
                    bool redo,
                    std::vector<Node>& restored)
                {
                    restored.clear();
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        bool current = false;
                        std::optional<Node> paired;
                        std::optional<Step> other;
                        if (!selected.step || isCurrent(selected, current) != errors::NONE || !current ||
                            partner(selected.step->action, paired) != errors::NONE || !paired ||
                            peek(paired->domain, redo, other) != errors::NONE || !other || other->action.id != paired->id)
                        {
                            logs::engineError("Cannot restore grouped history: selection or partner changed.");
                            return errors::FAILED_HISTORY;
                        }
                        if (!run(db, "SAVEPOINT fray_history_group")) return errors::FAILED_HISTORY;
                        if (applySingle(*selected.step, redo, selected.changes) == errors::NONE &&
                            applySingle(*other, redo) == errors::NONE && run(db, "RELEASE fray_history_group"))
                        {
                            restored = { selected.step->target, other->target };
                            return errors::NONE;
                        }
                        if (run(db, "ROLLBACK TO fray_history_group")) run(db, "RELEASE fray_history_group");
                        return errors::FAILED_HISTORY;
                    });
                }
            private:
                /**
                 * @brief Applies a previously selected undo or redo only if its source head is still current.
                 * An independently queued comparison must not overwrite a newer history head.
                 * The conditional update verifies the head and parent link together, like moving a bookmark only
                 * if it is still on the page inspected earlier. See fray::history::HistoryManager::peek.
                 * The owning queue must still coordinate intervening history operations, including head changes
                 * that return to the same node. Apply only to the same database used for selection.
                 * @param selected Action and destination returned by peek.
                 * @param redo True for redo, false for undo.
                 * @param expectedChanges Optional connection counter captured by snapshot.
                 * @param undoUid Optional preassigned undo identity, used to order a project undo in application history.
                 * @return errors::NONE on success; errors::FAILED_HISTORY for a stale or invalid selection or database error.
                 */
                F_err applySingle(
                    const Step& selected,
                    bool redo,
                    const std::optional<std::int64_t>& expectedChanges = std::nullopt,
                    const std::string& undoUid = "")
                {
                    const auto& action = selected.action;
                    const auto& target = selected.target;
                    const auto& current = selected.current;
                    if (action.domain.empty() || action.domain != target.domain || action.domain != current.domain ||
                        !identity::valid(action.uid) || !identity::valid(target.uid) || !identity::valid(current.uid) ||
                        action.parentId == 0 ||
                        (redo && (!identity::valid(selected.undoUid) || selected.undoSequence <= 0 || !undoUid.empty())) ||
                        (!redo && !undoUid.empty() && !identity::valid(undoUid)) ||
                        (redo ? target.id != action.id || target.uid != action.uid || current.id != action.parentId
                              : target.id != action.parentId || current.id != action.id || current.uid != action.uid))
                    {
                        logs::engineError("Cannot apply history step: invalid selection.");
                        return errors::FAILED_HISTORY;
                    }
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db))
                            return errors::FAILED_HISTORY;
                        if (expectedChanges && sqlite3_total_changes64(db) != *expectedChanges)
                        {
                            logs::engineError("Cannot apply history step: database changed after selection.");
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
                            auto remove = prepare(db, "DELETE FROM fray_history_redo WHERE domain = ?1 "
                                "AND action_id = ?2 AND undo_uid = ?3 AND undo_sequence = ?4");
                            if (!remove || !bindText(remove.get(), 1, action.domain) ||
                                sqlite3_bind_int64(remove.get(), 2, action.id) != SQLITE_OK ||
                                !bindText(remove.get(), 3, selected.undoUid) ||
                                sqlite3_bind_int64(remove.get(), 4, selected.undoSequence) != SQLITE_OK ||
                                sqlite3_step(remove.get()) != SQLITE_DONE || sqlite3_changes(db) != 1)
                            {
                                logs::engineError("Cannot apply redo: undo ticket is stale or unavailable.");
                                return fail();
                            }
                        }
                        else
                        {
                            const std::string uid = undoUid.empty() ? identity::hex(identity::generate()) : undoUid;
                            std::int64_t sequence = 0;
                            if (!insertOrder(db, uid, sequence))
                                return fail();
                            auto insert = prepare(db, "INSERT INTO fray_history_redo "
                                "(undo_sequence, undo_uid, domain, action_id) VALUES (?1, ?2, ?3, ?4)");
                            if (!insert || sqlite3_bind_int64(insert.get(), 1, sequence) != SQLITE_OK ||
                                !bindText(insert.get(), 2, uid) || !bindText(insert.get(), 3, action.domain) ||
                                sqlite3_bind_int64(insert.get(), 4, action.id) != SQLITE_OK ||
                                sqlite3_step(insert.get()) != SQLITE_DONE)
                            {
                                logs::engineError("Cannot record undo ticket: %s", sqlite3_errmsg(db));
                                return fail();
                            }
                        }
                        auto update = prepare(db,
                            "UPDATE fray_history_heads SET node_id = ?3 WHERE domain = ?1 AND node_id = ?2 "
                            "AND EXISTS (SELECT 1 FROM fray_history_nodes AS action "
                            "JOIN fray_history_nodes AS parent ON parent.node_id = action.parent_id "
                            "AND parent.domain = action.domain "
                            "JOIN fray_history_node_uids AS action_uid ON action_uid.node_id = action.node_id "
                            "JOIN fray_history_node_uids AS parent_uid ON parent_uid.node_id = parent.node_id "
                            "WHERE action.domain = ?1 AND action.node_id = ?4 AND action.parent_id = ?5 "
                            "AND action_uid.uid = ?6 AND parent_uid.uid = ?7)");
                        if (!update || !bindText(update.get(), 1, action.domain) ||
                            sqlite3_bind_int64(update.get(), 2, redo ? action.parentId : action.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 3, target.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 4, action.id) != SQLITE_OK ||
                            sqlite3_bind_int64(update.get(), 5, action.parentId) != SQLITE_OK ||
                            !bindText(update.get(), 6, action.uid) ||
                            !bindText(update.get(), 7, redo ? current.uid : target.uid) ||
                            sqlite3_step(update.get()) != SQLITE_DONE)
                        {
                            logs::engineError("Cannot apply history step: %s", sqlite3_errmsg(db));
                            return fail();
                        }
                        if (sqlite3_changes(db) != 1)
                        {
                            logs::engineError("Cannot apply history step: selection is stale or invalid.");
                            return fail();
                        }
                        return run(db, "RELEASE fray_history_apply") ? errors::NONE : fail();
                    });
                }

            public:
                /**
                 * @brief Restores an ordinary action while refusing half of a linked action.
                 * Linked payload owners must validate and restore both domains together.
                 * This prevents moving just one paired bookmark. See fray::history::HistoryManager::applyGroup.
                 * @param selected Captured ordinary action.
                 * @param redo True for redo, false for undo.
                 * @param expectedChanges Optional captured database change counter.
                 * @param undoUid Optional preassigned undo identity.
                 * @return NONE on success, otherwise a grouped action, stale state, or history error.
                 */
                F_err apply(
                    const Step& selected,
                    bool redo,
                    const std::optional<std::int64_t>& expectedChanges = std::nullopt,
                    const std::string& undoUid = "")
                {
                    std::optional<Node> paired;
                    if (partner(selected.action, paired) != errors::NONE) return errors::FAILED_HISTORY;
                    if (paired)
                    {
                        logs::engineError("Cannot restore one half of a linked history action.");
                        return errors::FAILED_HISTORY;
                    }
                    return applySingle(selected, redo, expectedChanges, undoUid);
                }

                /**
                 * @brief Selects and applies one undo or redo across the requested domains.
                 * Application and project journals need identical branch and ordering rules.
                 * The newest applied action is undone, or the most recent eligible undo is redone, like moving
                 * the next eligible bookmark in a journal. See fray::history::HistoryManager::peek.
                 * The owning queue must serialize concurrent history operations around this call.
                 * @param domain Domain to step, or empty to consider every domain in this store.
                 * @param redo True to redo, false to undo.
                 * @param target Receives the restored node, or an empty optional if no step is available.
                 * @param undoUid Optional preassigned identity for an undo.
                 * @return errors::NONE on success, otherwise a history error.
                 */
                F_err step(
                    const std::string& domain,
                    bool redo,
                    std::optional<Node>& target,
                    const std::string& undoUid = "")
                {
                    target.reset();
                    std::optional<Step> selected;
                    if (peek(domain, redo, selected) != errors::NONE)
                        return errors::FAILED_HISTORY;
                    if (selected)
                    {
                        if (apply(*selected, redo, std::nullopt, undoUid) != errors::NONE)
                            return errors::FAILED_HISTORY;
                        target = std::move(selected->target);
                    }
                    return errors::NONE;
                }

                /**
                 * @brief Detaches a domain's current head and redo tickets without deleting its nodes.
                 * A shared external resource may need a fresh baseline when its application database changes.
                 * Links involving the reset domain are detached so its abandoned actions cannot restore another domain.
                 * This clears its bookmarks atomically, like shelving a journal without tearing out its pages.
                 * See fray::history::HistoryManager::record for starting the new baseline.
                 * The next baseline must use a revision greater than the domain's latest retained node.
                 * Use an enclosing transaction when the reset and new baseline must commit together.
                 * @param domain Nonempty domain to detach.
                 * @return NONE on success, otherwise a history or state error.
                 */
                F_err resetDomain(
                    const std::string& domain)
                {
                    if (domain.empty())
                    {
                        logs::engineError("Cannot reset history: invalid domain.");
                        return errors::FAILED_HISTORY;
                    }
                    return _state.withDatabase([&](sqlite3* db) -> F_err
                    {
                        if (!ensureTables(db) || !run(db, "SAVEPOINT fray_history_reset"))
                            return errors::FAILED_HISTORY;
                        const auto fail = [db]
                        {
                            if (run(db, "ROLLBACK TO fray_history_reset"))
                                run(db, "RELEASE fray_history_reset");
                            return errors::FAILED_HISTORY;
                        };
                        for (const char* sql : {"DELETE FROM fray_history_groups WHERE first_id IN "
                                                "(SELECT node_id FROM fray_history_nodes WHERE domain = ?1) OR second_id IN "
                                                "(SELECT node_id FROM fray_history_nodes WHERE domain = ?1)",
                                                "DELETE FROM fray_history_redo WHERE domain = ?1",
                                                "DELETE FROM fray_history_heads WHERE domain = ?1"})
                        {
                            auto remove = prepare(db, sql);
                            if (!remove || !bindText(remove.get(), 1, domain) || sqlite3_step(remove.get()) != SQLITE_DONE)
                            {
                                logs::engineError("Cannot reset history domain: %s", sqlite3_errmsg(db));
                                return fail();
                            }
                        }
                        return run(db, "RELEASE fray_history_reset") ? errors::NONE : fail();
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
                            logs::engineError("Cannot move the history head: no such node in the domain.");
                            return errors::FAILED_HISTORY;
                        }
                        return errors::NONE;
                    });
                }
        };
    }
}

#endif
