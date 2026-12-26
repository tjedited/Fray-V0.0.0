/**
 * @file
 * @brief Provides typed key-value state storage backed by SQLite.
 * Application and project components need persistent values without interpreting SQLite rows themselves.
 * This store records keys with stable type tags in named tables, like labeled drawers in a shared cabinet.
 * See fray::state::StateManager for the storage interface.
 */
#ifndef FRAY_STATE_MANAGER_HPP
#define FRAY_STATE_MANAGER_HPP

#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <type_traits>
#include <variant>
#include <vector>

#include <sqlite3.h>

#include "types.hpp"
#include "errors.hpp"
#include "logs/log_functions.hpp"
#include "file_manager.hpp"

namespace fray
{
    /**
     * @brief Groups typed state storage for application and project data.
     * State consumers need named stores backed by a managed database connection.
     * The state manager presents typed keys over SQLite, like labeled drawers in a cabinet.
     * See fray::state::StateManager for opening and using a store.
     */
    namespace state
    {
        /**
         * @brief Owns a SQLite connection and a typed key/value state table.
         * Named stores keep application and project values separate while preserving their types.
         * The manager validates keys and stored values around SQLite operations, like a cabinet with typed drawers.
         * See fray::state::StateManager::open to attach a store.
         * Database operations serialize on a recursive mutex; the attached FileManager is borrowed, not owned.
         */
        class StateManager
        {
            public:
                /**
                 * @brief Byte sequence stored as a SQLite blob.
                 * Binary values need to retain their bytes, including an empty sequence.
                 * This vector is the blob's in-memory container, like an envelope of raw bytes.
                 * See fray::state::StateManager::read for decoding.
                 */
                using Binary = std::vector<std::uint8_t>;

            private:
                /**
                 * @brief Supported state value; variant order defines persistent type tags and must remain stable.
                 * A stable mapping lets reads recognize the representation written by earlier sessions.
                 * The variant index determines the tag, like a numbered label on each drawer.
                 * See fray::state::StateManager::write for serialization.
                 */
                using Value = std::variant<std::string, std::int64_t, double, bool, Binary>;
                /**
                 * @brief SQLite statement owner that finalizes its statement on destruction.
                 * Prepared statements must be released on both success and failure.
                 * This owning pointer finalizes the statement automatically, like returning a borrowed query form.
                 * See fray::state::StateManager::statementFailure for early finalization.
                 */
                using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;
                /**
                 * @brief Serializes database and mutable store operations; recursive for nested calls.
                 */
                mutable std::recursive_mutex _mutex;
                /**
                 * @brief Owned SQLite connection, or null when closed.
                 */
                sqlite3* _db = nullptr;
                /**
                 * @brief Encoded name of the active state table.
                 */
                std::string _table;
                /**
                 * @brief Borrowed attached project file manager, valid only while its lifetime token is alive.
                 */
                fray::files::FileManager* _files = nullptr;
                /**
                 * @brief Weak lifetime token guarding access to the borrowed file manager.
                 */
                std::weak_ptr<int> _filesLifetime;
                /**
                 * @brief Project name captured when the store opened.
                 */
                std::string _projectName;
                /**
                 * @brief Application identifier captured when the store opened.
                 */
                std::string _applicationId;

                /**
                 * @brief Check that the borrowed file manager still exists.
                 * A store must not access its file owner after that owner has been destroyed.
                 * The weak lifetime token checks the borrowed pointer, like verifying that a key's owner is still present.
                 * See fray::state::StateManager::releaseProject for detachment.
                 * Logs on failure; callers accessing store state must hold _mutex.
                 * @return True if available; false if missing or destroyed.
                 */
                F_bool projectAvailable()
                {
                    if (_files == nullptr || _filesLifetime.expired())
                    {
                        fray::logs::engineError("Cannot access state: its file manager has been destroyed.");
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Detach the live file manager and clear the associated project metadata.
                 * Closing the store must release its attachment without dereferencing a destroyed owner.
                 * It checks the lifetime token, detaches when possible and clears the metadata.
                 * This is like returning a borrowed key if its owner still exists. See fray::state::StateManager::close.
                 * Call while holding _mutex, or during destruction after concurrent use has stopped.
                 */
                F_void releaseProject()
                {
                    if (_files != nullptr && !_filesLifetime.expired())
                        _files->detach();
                    _files = nullptr;
                    _filesLifetime.reset();
                    _projectName.clear();
                    _applicationId.clear();
                }

                /**
                 * @brief Encode a logical table name as a safe SQLite identifier.
                 * User-facing store names must not become arbitrary SQL syntax.
                 * Each byte becomes hexadecimal after a fixed prefix, like converting a label to a restricted alphabet.
                 * See fray::state::StateManager::renameTable for another use of the encoding.
                 * @param name Logical table name, encoded byte by byte.
                 * @return The fray_state_ prefix followed by lowercase hexadecimal bytes.
                 */
                static std::string tableName(
                    const std::string& name)
                {
                    static constexpr F_char hex[] = "0123456789abcdef";
                    std::string result = "fray_state_";
                    for (unsigned char byte : name)
                    {
                        result += hex[byte >> 4];
                        result += hex[byte & 15];
                    }
                    return result;
                }

                /**
                 * @brief Create a typed state table or validate an existing table's columns.
                 * A store needs the expected columns and constraints before reading or writing values.
                 * It checks an existing table or creates one with type checks, like preparing labeled drawers.
                 * See fray::state::StateManager::open for initialization.
                 * Requires an open database and _mutex held; logs SQLite or schema failures.
                 * @param name Encoded SQL table identifier.
                 * @return True on success; false on inspection, schema, or creation failure.
                 */
                F_bool createTable(
                    const std::string& name)
                {
                    F_bool exists;
                    if (!tableExists(name.c_str(), exists))
                        return false;
                    if (exists && !hasExpectedColumns(name.c_str(), {"key", "type", "value"}))
                        return false;
                    const std::string sql =
                        "CREATE TABLE IF NOT EXISTS " + name +
                        " (key TEXT PRIMARY KEY NOT NULL, type INTEGER NOT NULL, value NOT NULL, "
                        "CHECK((type = 1 AND typeof(value) = 'text') OR "
                        "(type = 2 AND typeof(value) = 'integer') OR "
                        "(type = 3 AND typeof(value) = 'real') OR "
                        "(type = 4 AND typeof(value) = 'integer' AND value IN (0, 1)) OR "
                        "(type = 5 AND typeof(value) = 'blob')))";
                    if (sqlite3_exec(_db, sql.c_str(), nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to create state table: %s", sqlite3_errmsg(_db));
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Close the SQLite connection after initialization fails.
                 * Failed initialization must not leave the manager using a partially opened connection.
                 * It attempts to close and clears the pointer on success, like returning a key after a failed setup.
                 * See fray::state::StateManager::open for the initialization path.
                 * Requires _mutex held; logs a close failure.
                 */
                F_void closeAfterOpenFailure()
                {
                    if (_db == nullptr)
                        return;
                    const int result = sqlite3_close_v2(_db);
                    if (result == SQLITE_OK)
                        _db = nullptr;
                    else
                        fray::logs::engineError("Failed to close store: %s", sqlite3_errstr(result));
                }

                /**
                 * @brief Roll back the current SQLite transaction and log any failure.
                 * Failed initialization should not leave its table changes committed.
                 * This issues a rollback, like discarding an unfinished setup form.
                 * See fray::state::StateManager::open for the transaction.
                 * Requires an open database and _mutex held.
                 */
                F_void rollback()
                {
                    if (sqlite3_exec(_db, "ROLLBACK", nullptr, nullptr, nullptr) != SQLITE_OK)
                        fray::logs::engineError("Failed to roll back store transaction: %s", sqlite3_errmsg(_db));
                }

                /**
                 * @brief Validate a state key and log invalid input.
                 * Empty keys and embedded NUL bytes cannot identify usable state entries.
                 * The check rejects both before SQL binding, like checking that a drawer label is legible.
                 * See fray::state::StateManager::write for a caller.
                 * @param key Key to check; must be nonempty and contain no NUL.
                 * @return True for a valid key; false otherwise.
                 */
                F_bool validKey(
                    const std::string& key) const
                {
                    if (key.empty() || key.find('\0') != std::string::npos)
                    {
                        fray::logs::engineError("State key must be nonempty and contain no null characters.");
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Inspect whether an SQLite table exists, rejecting a matching view.
                 * Initialization and recovery need to distinguish a real table from a conflicting view.
                 * The helper queries SQLite metadata case-insensitively, like checking the cabinet's inventory.
                 * See fray::state::StateManager::createTable for a caller.
                 * Requires an open database and _mutex held.
                 * @param name Table name to look up case-insensitively.
                 * @param exists Receives whether the table exists on success.
                 * @return True if inspection succeeded; false on SQL failure or a matching view.
                 */
                F_bool tableExists(
                    const F_char* name,
                    F_bool& exists)
                {
                    sqlite3_stmt* raw = nullptr;
                    const int prepared = sqlite3_prepare_v2(_db,
                        "SELECT type FROM sqlite_master WHERE type IN ('table', 'view') AND name = ? COLLATE NOCASE",
                        -1, &raw, nullptr);
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK ||
                        sqlite3_bind_text(statement.get(), 1, name, -1, SQLITE_STATIC) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to inspect state tables: %s", sqlite3_errmsg(_db));
                        return false;
                    }
                    const int result = sqlite3_step(statement.get());
                    if (result != SQLITE_ROW && result != SQLITE_DONE)
                    {
                        fray::logs::engineError("Failed to inspect state tables: %s", sqlite3_errmsg(_db));
                        return false;
                    }
                    if (result == SQLITE_ROW)
                    {
                        const auto* type = reinterpret_cast<const F_char*>(sqlite3_column_text(statement.get(), 0));
                        if (type == nullptr || std::strcmp(type, "table") != 0)
                        {
                            fray::logs::engineError("Cannot open store: %s is not a table.", name);
                            return false;
                        }
                    }
                    exists = result == SQLITE_ROW;
                    return true;
                }

                /**
                 * @brief Check that a table has exactly the named columns.
                 * Existing tables must have the expected shape before the store uses them.
                 * It compares column names and counts, like checking a form has the required fields.
                 * See fray::state::StateManager::createTable for validation.
                 * Requires an open database and _mutex held; column types are not checked.
                 * @param table Table to inspect.
                 * @param expected Exact expected column names.
                 * @return True if names and count match; false on mismatch or SQL error.
                 */
                F_bool hasExpectedColumns(
                    const F_char* table,
                    std::initializer_list<const F_char*> expected)
                {
                    sqlite3_stmt* raw = nullptr;
                    const int prepared = sqlite3_prepare_v2(_db, "SELECT name FROM pragma_table_xinfo(?)",
                                                            -1, &raw, nullptr);
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK ||
                        sqlite3_bind_text(statement.get(), 1, table, -1, SQLITE_STATIC) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to inspect state schema: %s", sqlite3_errmsg(_db));
                        return false;
                    }
                    std::size_t count = 0;
                    int result;
                    while ((result = sqlite3_step(statement.get())) == SQLITE_ROW)
                    {
                        const auto* name = reinterpret_cast<const F_char*>(sqlite3_column_text(statement.get(), 0));
                        F_bool found = false;
                        if (name != nullptr)
                            for (const F_char* candidate : expected)
                                if (std::strcmp(name, candidate) == 0)
                                    found = true;
                        if (!found)
                        {
                            fray::logs::engineError("Invalid state table: unexpected column in %s.", table);
                            return false;
                        }
                        ++count;
                    }
                    if (result != SQLITE_DONE || count != expected.size())
                    {
                        fray::logs::engineError("Invalid state schema for %s.", table);
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Classify and log a failed state statement after finalizing it.
                 * Callers need to distinguish a missing state table from another SQLite failure.
                 * It preserves the error, finalizes the statement and checks the table, like checking why a form failed.
                 * See fray::state::StateManager::read for a caller.
                 * Requires an open database and _mutex held.
                 * @param statement Statement to finalize before inspecting the table.
                 * @param operation Operation name used in the error message.
                 * @param failure Error to return when the table exists or inspection fails.
                 * @return STATE_NOT_FOUND if the table is missing; otherwise failure.
                 */
                F_err statementFailure(
                    Statement& statement,
                    const F_char* operation,
                    F_err failure)
                {
                    const std::string error = sqlite3_errmsg(_db);
                    statement.reset();
                    F_bool exists;
                    if (!tableExists(_table.c_str(), exists))
                        return failure;
                    if (!exists)
                    {
                        fray::logs::engineError("State table not found.");
                        return fray::errors::STATE_NOT_FOUND;
                    }
                    fray::logs::engineError("Failed to %s state: %s", operation, error.c_str());
                    return failure;
                }

                /**
                 * @brief Escape bytes for diagnostic log output.
                 * State values can contain control characters and arbitrary bytes that would obscure log entries.
                 * This escapes quotes, backslashes and non-printable bytes, like making a label safe to print.
                 * See fray::state::StateManager::logSet for the formatted output.
                 * @param text Bytes to escape.
                 * @return Escaped text without surrounding quotes.
                 */
                static std::string escaped(
                    const std::string& text)
                {
                    static constexpr F_char hex[] = "0123456789abcdef";
                    std::string result;
                    for (unsigned char byte : text)
                    {
                        if (byte == '\\' || byte == '"')
                        {
                            result += '\\';
                            result += static_cast<F_char>(byte);
                        }
                        else if (byte < 0x20 || byte >= 0x7f)
                        {
                            result += "\\x";
                            result += hex[byte >> 4];
                            result += hex[byte & 15];
                        }
                        else
                            result += static_cast<F_char>(byte);
                    }
                    return result;
                }

                /**
                 * @brief Log a successfully saved key and its formatted value.
                 * A successful write can be inspected with its type-appropriate value in the Engine log.
                 * It formats strings, numbers, booleans or bytes before logging, like writing a readable receipt.
                 * See fray::state::StateManager::write for the caller.
                 * @param key Saved state key.
                 * @param value Saved typed value.
                 */
                static F_void logSet(
                    const std::string& key,
                    const Value& value)
                {
                    std::string formatted;
                    if (const auto* text = std::get_if<std::string>(&value))
                        formatted = "\"" + escaped(*text) + "\"";
                    else if (const auto* integer = std::get_if<std::int64_t>(&value))
                        formatted = std::to_string(*integer);
                    else if (const auto* real = std::get_if<double>(&value))
                    {
                        F_char buffer[128];
                        std::snprintf(buffer, sizeof(buffer), "%.*g", std::numeric_limits<double>::max_digits10, *real);
                        formatted = buffer;
                    }
                    else if (const auto* boolean = std::get_if<bool>(&value))
                        formatted = *boolean ? "true" : "false";
                    else
                    {
                        static constexpr F_char hex[] = "0123456789abcdef";
                        formatted = "0x";
                        for (std::uint8_t byte : std::get<Binary>(value))
                        {
                            formatted += hex[byte >> 4];
                            formatted += hex[byte & 15];
                        }
                    }
                    fray::logs::engineInfo("Set state \"%s\" = %s", escaped(key).c_str(), formatted.c_str());
                }

                /**
                 * @brief Insert or replace a typed value in the state table.
                 * Persistence must retain both the key's value and its type across sessions.
                 * It binds the key, type tag and value into an upsert, like replacing a labeled drawer's contents.
                 * See fray::state::StateManager::read for retrieval.
                 * Locks _mutex, may recreate a missing table once, and logs successful writes and failures.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to persist; floating-point values must be finite.
                 * @param retry Whether a missing table may be recreated and the write retried.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on store, value, or SQLite failure.
                 */
                F_err write(
                    const std::string& key,
                    const Value& value,
                    F_bool retry = true)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot save state: store is not open.");
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_SAVE_STATE;
                    if (!validKey(key))
                        return fray::errors::INVALID_STATE_KEY;
                    if (const auto* real = std::get_if<double>(&value); real != nullptr && !std::isfinite(*real))
                    {
                        fray::logs::engineError("Cannot save a non-finite floating-point value.");
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    sqlite3_stmt* raw = nullptr;
                    const std::string sql = "INSERT INTO " + _table +
                        " (key, type, value) VALUES (?, ?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET type = excluded.type, value = excluded.value";
                    int prepared = sqlite3_prepare_v2(_db, sql.c_str(), -1, &raw, nullptr);
                    if (prepared != SQLITE_OK)
                    {
                        const std::string error = sqlite3_errmsg(_db);
                        sqlite3_finalize(raw);
                        raw = nullptr;
                        F_bool exists;
                        if (!tableExists(_table.c_str(), exists))
                            return fray::errors::FAILED_SAVE_STATE;
                        if (exists)
                        {
                            fray::logs::engineError("Failed to save state: %s", error.c_str());
                            return fray::errors::FAILED_SAVE_STATE;
                        }
                        if (!retry || !createTable(_table))
                        {
                            fray::logs::engineError("Failed to save state: %s", error.c_str());
                            return fray::errors::FAILED_SAVE_STATE;
                        }
                        retry = false;
                        prepared = sqlite3_prepare_v2(_db, sql.c_str(), -1, &raw, nullptr);
                    }
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to save state: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    int bound = sqlite3_bind_text64(statement.get(), 1, key.data(), key.size(), SQLITE_TRANSIENT, SQLITE_UTF8);
                    if (bound == SQLITE_OK)
                        bound = sqlite3_bind_int(statement.get(), 2, static_cast<int>(value.index()) + 1);
                    if (bound == SQLITE_OK)
                    {
                        if (const auto* text = std::get_if<std::string>(&value))
                            bound = sqlite3_bind_text64(statement.get(), 3, text->data(), text->size(), SQLITE_TRANSIENT, SQLITE_UTF8);
                        else if (const auto* integer = std::get_if<std::int64_t>(&value))
                            bound = sqlite3_bind_int64(statement.get(), 3, *integer);
                        else if (const auto* real = std::get_if<double>(&value))
                            bound = sqlite3_bind_double(statement.get(), 3, *real);
                        else if (const auto* boolean = std::get_if<bool>(&value))
                            bound = sqlite3_bind_int(statement.get(), 3, *boolean ? 1 : 0);
                        else
                        {
                            const auto& binary = std::get<Binary>(value);
                            bound = binary.empty()
                                ? sqlite3_bind_zeroblob(statement.get(), 3, 0)
                                : sqlite3_bind_blob64(statement.get(), 3, binary.data(), binary.size(), SQLITE_TRANSIENT);
                        }
                    }
                    if (bound != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to save state: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    if (sqlite3_step(statement.get()) != SQLITE_DONE)
                    {
                        const std::string error = sqlite3_errmsg(_db);
                        statement.reset();
                        F_bool exists;
                        if (!tableExists(_table.c_str(), exists))
                            return fray::errors::FAILED_SAVE_STATE;
                        if (!exists && retry && createTable(_table))
                            return write(key, value, false);
                        fray::logs::engineError("Failed to save state: %s", error.c_str());
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    statement.reset();
                    logSet(key, value);
                    return fray::errors::NONE;
                }

                /**
                 * @brief Read and validate a typed state value.
                 * Reads must reject mismatched tags and malformed SQLite values instead of silently converting them.
                 * The helper checks the tag and representation before decoding, like inspecting a drawer before taking its contents.
                 * See fray::state::StateManager::write for the stored format.
                 * Locks _mutex; output is changed only on a successful read.
                 * @param key Nonempty key without NUL bytes.
                 * @param output Receives the decoded value on success.
                 * @param expectedType Persisted type tag expected for T (1 through 5).
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE for other failures.
                 */
                template<typename T>
                F_err read(
                    const std::string& key,
                    T& output,
                    int expectedType)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot load state: store is not open.");
                        return fray::errors::FAILED_LOAD_STATE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_LOAD_STATE;
                    if (!validKey(key))
                        return fray::errors::INVALID_STATE_KEY;
                    sqlite3_stmt* raw = nullptr;
                    const std::string sql = "SELECT type, value FROM " + _table + " WHERE key = ?";
                    const int prepared = sqlite3_prepare_v2(_db, sql.c_str(), -1, &raw, nullptr);
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK)
                    {
                        return statementFailure(statement, "load", fray::errors::FAILED_LOAD_STATE);
                    }
                    if (sqlite3_bind_text64(statement.get(), 1, key.data(), key.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to load state: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_LOAD_STATE;
                    }
                    const int result = sqlite3_step(statement.get());
                    if (result == SQLITE_DONE)
                    {
                        fray::logs::engineError("State key not found: %s", key.c_str());
                        return fray::errors::STATE_NOT_FOUND;
                    }
                    if (result != SQLITE_ROW)
                    {
                        return statementFailure(statement, "load", fray::errors::FAILED_LOAD_STATE);
                    }
                    if (sqlite3_column_type(statement.get(), 0) != SQLITE_INTEGER)
                    {
                        fray::logs::engineError("Failed to load state: invalid value type.");
                        return fray::errors::FAILED_LOAD_STATE;
                    }
                    const sqlite3_int64 storedType = sqlite3_column_int64(statement.get(), 0);
                    if (storedType < 1 || storedType > 5)
                        return invalidStoredValue();
                    if (storedType != expectedType)
                    {
                        fray::logs::engineError("Cannot load state: value type does not match.");
                        return fray::errors::STATE_TYPE_MISMATCH;
                    }
                    if constexpr (std::is_same_v<T, std::string>)
                    {
                        if (sqlite3_column_type(statement.get(), 1) != SQLITE_TEXT)
                            return invalidStoredValue();
                        const auto* text = reinterpret_cast<const char*>(sqlite3_column_text(statement.get(), 1));
                        if (text == nullptr)
                            return invalidStoredValue();
                        output.assign(text, sqlite3_column_bytes(statement.get(), 1));
                    }
                    else if constexpr (std::is_same_v<T, std::int64_t>)
                    {
                        if (sqlite3_column_type(statement.get(), 1) != SQLITE_INTEGER)
                            return invalidStoredValue();
                        output = sqlite3_column_int64(statement.get(), 1);
                    }
                    else if constexpr (std::is_same_v<T, double>)
                    {
                        if (sqlite3_column_type(statement.get(), 1) != SQLITE_FLOAT ||
                            !std::isfinite(sqlite3_column_double(statement.get(), 1)))
                            return invalidStoredValue();
                        output = sqlite3_column_double(statement.get(), 1);
                    }
                    else if constexpr (std::is_same_v<T, bool>)
                    {
                        if (sqlite3_column_type(statement.get(), 1) != SQLITE_INTEGER)
                            return invalidStoredValue();
                        const auto number = sqlite3_column_int64(statement.get(), 1);
                        if (number != 0 && number != 1)
                            return invalidStoredValue();
                        output = number != 0;
                    }
                    else
                    {
                        if (sqlite3_column_type(statement.get(), 1) != SQLITE_BLOB)
                            return invalidStoredValue();
                        const int size = sqlite3_column_bytes(statement.get(), 1);
                        const auto* bytes = static_cast<const std::uint8_t*>(sqlite3_column_blob(statement.get(), 1));
                        if (size > 0 && bytes == nullptr)
                            return invalidStoredValue();
                        if (size == 0)
                            output.clear();
                        else
                            output.assign(bytes, bytes + size);
                    }
                    return fray::errors::NONE;
                }

                /**
                 * @brief Log an invalid stored value.
                 * Corrupt or incompatible stored representations must be reported as load failures.
                 * This logs the problem and returns the shared error, like marking a damaged record unreadable.
                 * See fray::state::StateManager::read for validation.
                 * @return FAILED_LOAD_STATE.
                 */
                F_err invalidStoredValue()
                {
                    fray::logs::engineError("Failed to load state: invalid stored value.");
                    return fray::errors::FAILED_LOAD_STATE;
                }

            public:
                /**
                 * @brief Construct a closed state manager.
                 * A new manager has no connection or attached file owner.
                 * It starts with an empty store handle, like an unopened cabinet.
                 * See fray::state::StateManager::open to initialize it.
                 */
                StateManager() = default;
                /**
                 * @brief Disallow copying the owned connection.
                 * Copying a live SQLite handle would make its ownership ambiguous.
                 * The deleted constructor keeps the connection with one manager, like issuing one cabinet key.
                 * See fray::state::StateManager for the owned state.
                 */
                StateManager(
                    const StateManager&) = delete;
                /**
                 * @brief Disallow copy assignment of the owned connection.
                 * Assigning a connection by copying would duplicate ownership of a live resource.
                 * The deleted operation preserves one owner, like refusing to duplicate a cabinet key.
                 * See fray::state::StateManager for the owned state.
                 */
                StateManager& operator=(
                    const StateManager&) = delete;

                /**
                 * @brief Close the connection and detach from the file manager if still alive.
                 * Destruction must release the database and any valid file-manager attachment.
                 * It closes the connection and checks the lifetime token before detaching, like returning borrowed keys.
                 * See fray::state::StateManager::close for explicit cleanup.
                 * The owner must stop concurrent use before destruction; close failures are logged.
                 */
                ~StateManager()
                {
                    if (_db != nullptr)
                    {
                        const int result = sqlite3_close_v2(_db);
                        if (result != SQLITE_OK)
                            fray::logs::engineError("Failed to close store: %s", sqlite3_errstr(result));
                    }
                    releaseProject();
                }

                /**
                 * @brief Open and initialize a SQLite state table in the file manager's directory.
                 * A state store needs a validated database and table before its keys can be accessed.
                 * It opens SQLite, initializes or checks the named table transactionally, and attaches to the file owner.
                 * This is like preparing a labeled cabinet before issuing its key. See fray::files::FileManager for file ownership.
                 * Locks _mutex, creates the table in a transaction, and attaches to the borrowed file manager on success.
                 * @param files Open file manager; it must remain alive while used.
                 * @param table Nonempty logical table name without NUL bytes.
                 * @param applicationId Application identifier retained as metadata.
                 * @param requireExistingTable Reject a database without this state table instead of creating one.
                 * @return NONE on success; FAILED_OPEN_STORE for an invalid project, name, path, existing connection, or SQLite failure.
                 */
                F_err open(
                    fray::files::FileManager& files,
                    const std::string& table = "Fray",
                    const std::string& applicationId = "",
                    bool requireExistingTable = false)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (!files.isOpen())
                    {
                        fray::logs::engineError("Cannot open state: file manager is not open.");
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    if (_db != nullptr || table.empty() || table.find('\0') != std::string::npos)
                    {
                        fray::logs::engineError("Cannot open store: invalid table or a database is already open.");
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    std::filesystem::path path;
                    if (files.filePath(files.databaseFileName(), path) != fray::errors::NONE)
                        return fray::errors::FAILED_OPEN_STORE;
                    std::error_code pathError;
                    const auto status = std::filesystem::symlink_status(path, pathError);
                    if ((pathError && pathError != std::errc::no_such_file_or_directory) ||
                        std::filesystem::is_symlink(status))
                    {
                        fray::logs::engineError("Cannot open project database: invalid file path.");
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    const std::string filename = path.string();
                    const int flags = SQLITE_OPEN_READWRITE | (files.requiresExistingDatabase() ? 0 : SQLITE_OPEN_CREATE);
                    const int result = sqlite3_open_v2(filename.c_str(), &_db, flags, nullptr);
                    if (result != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to open store: %s",
                            _db != nullptr ? sqlite3_errmsg(_db) : sqlite3_errstr(result));
                        closeAfterOpenFailure();
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    if (sqlite3_exec(_db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to begin store initialization: %s", sqlite3_errmsg(_db));
                        closeAfterOpenFailure();
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    const std::string requestedTable = tableName(table);
                    bool exists = false;
                    if ((requireExistingTable &&
                         (!tableExists(requestedTable.c_str(), exists) || !exists ||
                          !hasExpectedColumns(requestedTable.c_str(), {"key", "type", "value"}))) ||
                        (!requireExistingTable && !createTable(requestedTable)))
                    {
                        if (requireExistingTable && !exists)
                            fray::logs::engineError("Cannot open store: required state table does not exist.");
                        rollback();
                        closeAfterOpenFailure();
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    if (sqlite3_exec(_db, "COMMIT", nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to commit store initialization: %s", sqlite3_errmsg(_db));
                        rollback();
                        closeAfterOpenFailure();
                        return fray::errors::FAILED_OPEN_STORE;
                    }
                    _table = requestedTable;
                    _files = &files;
                    _filesLifetime = files.lifetime();
                    _projectName = files.projectName();
                    _applicationId = applicationId;
                    files.attach();
                    return fray::errors::NONE;
                }

                /**
                 * @brief Return the project name captured at open; its contents change on open or close.
                 * Callers can identify the file owner's project without querying it again.
                 * This exposes the stored name, like reading the label captured when a cabinet was opened.
                 * See fray::state::StateManager::open for capture.
                 * Does not acquire _mutex; synchronize with open and close.
                 * @return Borrowed reference to the stored project name.
                 */
                const std::string& projectName() const { return _projectName; }
                /**
                 * @brief Return the application identifier captured at open; its contents change on open or close.
                 * Consumers can identify the application associated with the store.
                 * This exposes the stored identifier, like reading the owner label captured at opening.
                 * See fray::state::StateManager::open for capture.
                 * Does not acquire _mutex; synchronize with open and close.
                 * @return Borrowed reference to the stored application identifier.
                 */
                const std::string& applicationId() const { return _applicationId; }
                /**
                 * @brief Check whether a database connection is open.
                 * Callers may need to distinguish an initialized store from a closed one.
                 * It checks the connection under the mutex, like checking whether a cabinet is open.
                 * See fray::state::StateManager::open for initialization.
                 * Locks _mutex.
                 * @return True if open; false otherwise.
                 */
                bool isOpen() const
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    return _db != nullptr;
                }

                /**
                 * @brief Run a callback against the open database for supporting tables.
                 * Supporting services such as history need the same connection without racing close or rename.
                 * The callback runs while the store mutex is held, like borrowing a cabinet key under supervision.
                 * See fray::history::HistoryManager for a supporting-table consumer.
                 * Holds _mutex throughout the callback so close or rename cannot swap the connection; the pointer is borrowed for the call.
                 * @param function Callable receiving sqlite3* and returning an F_err.
                 * @return FAILED_HISTORY if closed; otherwise the callback's result.
                 */
                template<typename Function>
                F_err withDatabase(
                    Function&& function)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot use the database: store is not open.");
                        return fray::errors::FAILED_HISTORY;
                    }
                    return function(_db);
                }

                /**
                 * @brief Return the store mutex, held by the owner across close and reopen during file rename.
                 * Coordinating a rename requires excluding concurrent access across both lifecycle operations.
                 * The owner receives the same recursive mutex used by the store, like a shared lock on the cabinet.
                 * See fray::state::StateManager::close for closing the connection.
                 * @return Borrowed reference to the store's recursive mutex.
                 */
                std::recursive_mutex& mutex() { return _mutex; }

                /**
                 * @brief Close the database and detach the project.
                 * The file owner must be released before its project can be saved or closed.
                 * This closes the connection and releases the attachment, like returning a cabinet key.
                 * See fray::state::StateManager::open for attachment.
                 * Locks _mutex; logs errors.
                 * @return NONE on success; FAILED_CLOSE_STORE if not open or SQLite close fails.
                 */
                F_err close()
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot close store: no database is open.");
                        return fray::errors::FAILED_CLOSE_STORE;
                    }
                    const int result = sqlite3_close_v2(_db);
                    if (result != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to close store: %s", sqlite3_errstr(result));
                        return fray::errors::FAILED_CLOSE_STORE;
                    }
                    _db = nullptr;
                    _table.clear();
                    releaseProject();
                    return fray::errors::NONE;
                }

                /**
                 * @brief Save a string state value.
                 * String values need a text type tag for later checked reads.
                 * The overload passes a string variant to the shared writer, like filing text in a labeled drawer.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to save.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on an invalid value or storage failure.
                 */
                F_err set(
                    const std::string& key,
                    const std::string& value) { return write(key, Value(value)); }
                /**
                 * @brief Save a NUL-terminated string; a null pointer is rejected.
                 * C string callers need the same text representation as string callers.
                 * This checks the pointer and converts it before saving, like copying a label into a record.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to save.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on an invalid value or storage failure.
                 */
                F_err set(
                    const std::string& key,
                    const F_char* value)
                {
                    if (value == nullptr)
                    {
                        fray::logs::engineError("Cannot save state: string value is null.");
                        return fray::errors::FAILED_SAVE_STATE;
                    }
                    return set(key, std::string(value));
                }
                /**
                 * @brief Save a finite double state value.
                 * Floating-point values are stored with a real type tag.
                 * The shared writer rejects non-finite numbers, like refusing an unreadable measurement.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to save.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on an invalid value or storage failure.
                 */
                F_err set(
                    const std::string& key,
                    double value) { return write(key, Value(value)); }
                /**
                 * @brief Save a boolean state value.
                 * Boolean state needs a distinct tag rather than being confused with an integer.
                 * The shared writer stores it as zero or one, like recording a checked or unchecked box.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to save.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on an invalid value or storage failure.
                 */
                F_err set(
                    const std::string& key,
                    bool value) { return write(key, Value(value)); }
                /**
                 * @brief Save a binary blob state value.
                 * Binary data must retain its exact bytes, including an empty blob.
                 * The shared writer binds the sequence as a blob, like filing an opaque envelope.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Value to save.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on an invalid value or storage failure.
                 */
                F_err set(
                    const std::string& key,
                    const Binary& value) { return write(key, Value(value)); }

                /**
                 * @brief Save an integral value as signed 64-bit state.
                 * Integer callers share one persisted representation without silently overflowing it.
                 * Unsigned inputs are checked before conversion, like checking a number fits on a form.
                 * See fray::state::StateManager::write for persistence.
                 * The underlying write locks _mutex and logs successful writes.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Integer to save; unsigned values must fit in int64_t.
                 * @return NONE on success, STATE_VALUE_OUT_OF_RANGE for an oversized unsigned value, INVALID_STATE_KEY for an invalid key, or FAILED_SAVE_STATE on storage failure.
                 */
                template<typename T, std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, bool>, int> = 0>
                F_err set(
                    const std::string& key,
                    T value)
                {
                    if constexpr (std::is_unsigned_v<T>)
                    {
                        if (static_cast<std::uintmax_t>(value) >
                            static_cast<std::uintmax_t>(std::numeric_limits<std::int64_t>::max()))
                        {
                            fray::logs::engineError("Cannot save state: integer is out of range.");
                            return fray::errors::STATE_VALUE_OUT_OF_RANGE;
                        }
                    }
                    return write(key, Value(static_cast<std::int64_t>(value)));
                }

                /**
                 * @brief Read a string state value.
                 * Text reads must not silently accept values stored under another type tag.
                 * The shared reader validates and decodes the text, like checking a drawer label before opening it.
                 * See fray::state::StateManager::read for validation.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the value on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE on other failures.
                 */
                F_err get(
                    const std::string& key,
                    std::string& value) { return read(key, value, 1); }
                /**
                 * @brief Read a double state value.
                 * Real values must have the expected tag and a valid finite SQLite representation.
                 * The shared reader validates the stored number, like checking a measurement before copying it.
                 * See fray::state::StateManager::read for validation.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the value on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE on other failures.
                 */
                F_err get(
                    const std::string& key,
                    double& value) { return read(key, value, 3); }
                /**
                 * @brief Read a boolean state value.
                 * Boolean reads must distinguish a true or false value from arbitrary integers.
                 * The shared reader accepts only the expected tag and zero or one, like checking a marked box.
                 * See fray::state::StateManager::read for validation.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the value on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE on other failures.
                 */
                F_err get(
                    const std::string& key,
                    bool& value) { return read(key, value, 4); }
                /**
                 * @brief Read a binary blob state value.
                 * Binary reads must preserve the stored bytes without treating them as text.
                 * The shared reader validates and copies the blob, like retrieving an opaque envelope.
                 * See fray::state::StateManager::read for validation.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the value on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE on other failures.
                 */
                F_err get(
                    const std::string& key,
                    Binary& value) { return read(key, value, 5); }

                /**
                 * @brief Check whether a state key exists.
                 * Callers can test for a key without decoding its value.
                 * The query looks for a matching row, like checking a drawer label without opening it.
                 * See fray::state::StateManager::read for retrieving a value.
                 * Locks _mutex.
                 * @param key Nonempty key without NUL bytes.
                 * @param exists Receives true if present or false if absent on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing table, or FAILED_LOAD_STATE on other failures.
                 */
                F_err contains(
                    const std::string& key,
                    F_bool& exists)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot inspect state: store is not open.");
                        return fray::errors::FAILED_LOAD_STATE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_LOAD_STATE;
                    if (!validKey(key))
                        return fray::errors::INVALID_STATE_KEY;
                    sqlite3_stmt* raw = nullptr;
                    const std::string sql = "SELECT 1 FROM " + _table + " WHERE key = ?";
                    const int prepared = sqlite3_prepare_v2(_db, sql.c_str(), -1, &raw, nullptr);
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK)
                        return statementFailure(statement, "inspect", fray::errors::FAILED_LOAD_STATE);
                    if (sqlite3_bind_text64(statement.get(), 1, key.data(), key.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to inspect state: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_LOAD_STATE;
                    }
                    const int result = sqlite3_step(statement.get());
                    if (result != SQLITE_ROW && result != SQLITE_DONE)
                        return statementFailure(statement, "inspect", fray::errors::FAILED_LOAD_STATE);
                    exists = result == SQLITE_ROW;
                    return fray::errors::NONE;
                }

                /**
                 * @brief Read a float state value.
                 * Float callers need a checked conversion from the stored double representation.
                 * This rejects values outside float range before assigning, like checking a measurement fits its scale.
                 * See fray::state::StateManager::read for decoding the stored double.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the value on success.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, STATE_VALUE_OUT_OF_RANGE if the stored double is outside float range, or FAILED_LOAD_STATE on other failures.
                 */
                F_err get(
                    const std::string& key,
                    float& value)
                {
                    double stored;
                    const F_err result = read(key, stored, 3);
                    if (result != fray::errors::NONE)
                        return result;
                    if (std::abs(stored) > std::numeric_limits<float>::max() ||
                        (stored != 0 && std::abs(stored) < std::numeric_limits<float>::denorm_min()))
                    {
                        fray::logs::engineError("Cannot load state: floating-point value is out of range.");
                        return fray::errors::STATE_VALUE_OUT_OF_RANGE;
                    }
                    value = static_cast<float>(stored);
                    return fray::errors::NONE;
                }

                /**
                 * @brief Read an integer state value into a checked destination type.
                 * Narrow or unsigned destinations must not silently truncate or wrap stored integers.
                 * This checks the signed 64-bit value before conversion, like verifying a number fits its field.
                 * See fray::state::StateManager::read for decoding.
                 * The underlying read locks _mutex; value is unchanged on failure.
                 * @param key Nonempty key without NUL bytes.
                 * @param value Receives the converted value on success.
                 * @return NONE on success, STATE_VALUE_OUT_OF_RANGE if conversion cannot fit, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, STATE_TYPE_MISMATCH for a different type, or FAILED_LOAD_STATE on other failures.
                 */
                template<typename T, std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, bool>, int> = 0>
                F_err get(
                    const std::string& key,
                    T& value)
                {
                    std::int64_t stored;
                    const F_err result = read(key, stored, 2);
                    if (result != fray::errors::NONE)
                        return result;
                    F_bool inRange = true;
                    if constexpr (std::is_signed_v<T>)
                    {
                        if constexpr (std::numeric_limits<T>::digits < std::numeric_limits<std::int64_t>::digits)
                            inRange = stored >= static_cast<std::int64_t>(std::numeric_limits<T>::min()) &&
                                      stored <= static_cast<std::int64_t>(std::numeric_limits<T>::max());
                    }
                    else
                        inRange = stored >= 0 &&
                                  static_cast<std::uint64_t>(stored) <= std::numeric_limits<T>::max();
                    if (!inRange)
                    {
                        fray::logs::engineError("Cannot load state: integer is out of range.");
                        return fray::errors::STATE_VALUE_OUT_OF_RANGE;
                    }
                    value = static_cast<T>(stored);
                    return fray::errors::NONE;
                }

                /**
                 * @brief Remove a state key.
                 * Consumers need to delete one value without dropping the rest of the table.
                 * The method deletes the matching row and reports missing keys, like clearing one drawer.
                 * See fray::state::StateManager::removeTable for removing the whole table.
                 * Locks _mutex.
                 * @param key Nonempty key without NUL bytes.
                 * @return NONE on success, INVALID_STATE_KEY for an invalid key, STATE_NOT_FOUND for a missing key or table, or FAILED_REMOVE_STATE on other failures.
                 */
                F_err remove(
                    const std::string& key)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot remove state: store is not open.");
                        return fray::errors::FAILED_REMOVE_STATE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_REMOVE_STATE;
                    if (!validKey(key))
                        return fray::errors::INVALID_STATE_KEY;
                    sqlite3_stmt* raw = nullptr;
                    const std::string sql = "DELETE FROM " + _table + " WHERE key = ?";
                    const int prepared = sqlite3_prepare_v2(_db, sql.c_str(), -1, &raw, nullptr);
                    Statement statement(raw, sqlite3_finalize);
                    if (prepared != SQLITE_OK)
                    {
                        return statementFailure(statement, "remove", fray::errors::FAILED_REMOVE_STATE);
                    }
                    if (sqlite3_bind_text64(statement.get(), 1, key.data(), key.size(), SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to remove state: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_REMOVE_STATE;
                    }
                    if (sqlite3_step(statement.get()) != SQLITE_DONE)
                    {
                        return statementFailure(statement, "remove", fray::errors::FAILED_REMOVE_STATE);
                    }
                    if (sqlite3_changes(_db) == 0)
                    {
                        fray::logs::engineError("State key not found: %s", key.c_str());
                        return fray::errors::STATE_NOT_FOUND;
                    }
                    statement.reset();
                    return fray::errors::NONE;
                }

                /**
                 * @brief Drop the current state table without closing the store.
                 * A named store can be cleared independently of other tables in the database.
                 * The method drops its active table, like removing one cabinet's drawers.
                 * See fray::state::StateManager::write for later recreation.
                 * Locks _mutex; a later write can recreate the table.
                 * @return NONE on success, STATE_NOT_FOUND if the table is missing, or FAILED_REMOVE_STATE on other failures.
                 */
                F_err removeTable()
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr)
                    {
                        fray::logs::engineError("Cannot remove state table: store is not open.");
                        return fray::errors::FAILED_REMOVE_STATE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_REMOVE_STATE;
                    F_bool exists;
                    if (!tableExists(_table.c_str(), exists))
                        return fray::errors::FAILED_REMOVE_STATE;
                    if (!exists)
                    {
                        fray::logs::engineError("State table not found.");
                        return fray::errors::STATE_NOT_FOUND;
                    }
                    const std::string sql = "DROP TABLE " + _table;
                    if (sqlite3_exec(_db, sql.c_str(), nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to remove state table: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_REMOVE_STATE;
                    }
                    return fray::errors::NONE;
                }

                /**
                 * @brief Rename the current state table to an encoded logical name.
                 * A store can change its logical name without discarding its values.
                 * It checks for collisions and renames the encoded table, like relabeling a cabinet.
                 * See fray::state::StateManager::tableName for the encoding.
                 * Locks _mutex and updates the active table name on success.
                 * @param name New nonempty logical name without NUL bytes.
                 * @return NONE on success, STATE_NOT_FOUND if the source is missing, or FAILED_RENAME_STATE_TABLE for invalid input, an existing destination, or other failure.
                 */
                F_err renameTable(
                    const std::string& name)
                {
                    std::lock_guard<std::recursive_mutex> lock(_mutex);
                    if (_db == nullptr || name.empty() || name.find('\0') != std::string::npos)
                    {
                        fray::logs::engineError("Cannot rename state table: store is not open or name is invalid.");
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    }
                    if (!projectAvailable())
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    F_bool exists;
                    if (!tableExists(_table.c_str(), exists))
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    if (!exists)
                    {
                        fray::logs::engineError("State table not found.");
                        return fray::errors::STATE_NOT_FOUND;
                    }
                    const std::string renamed = tableName(name);
                    if (renamed == _table)
                        return fray::errors::NONE;
                    if (!tableExists(renamed.c_str(), exists))
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    if (exists)
                    {
                        fray::logs::engineError("Cannot rename state table: destination already exists.");
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    }
                    const std::string sql = "ALTER TABLE " + _table + " RENAME TO " + renamed;
                    if (sqlite3_exec(_db, sql.c_str(), nullptr, nullptr, nullptr) != SQLITE_OK)
                    {
                        fray::logs::engineError("Failed to rename state table: %s", sqlite3_errmsg(_db));
                        return fray::errors::FAILED_RENAME_STATE_TABLE;
                    }
                    _table = renamed;
                    return fray::errors::NONE;
                }
        };
    }
}

#endif
