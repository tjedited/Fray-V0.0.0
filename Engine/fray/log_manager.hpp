/**
 * @file
 * @brief Owns Engine log capture, persistence, and independent logging queues.
 * The Engine needs one lifetime for early diagnostics and the workers that file session records.
 * This manager keeps the inbox, filing store, and project routes together like a records office.
 * See fray::logs::LogManager for the logging lifecycle.
 */
#ifndef FRAY_LOG_MANAGER_HPP
#define FRAY_LOG_MANAGER_HPP

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <sqlite3.h>

#include "log_functions.hpp"
#include "thread_manager.hpp"
#include "uid.hpp"

namespace fray
{
    namespace log
    {
        /**
         * @brief Captures startup log entries and submits later entries through an attached recorder.
         * Startup can produce logs before storage and renderer forwarding are available, so a temporary buffer
         * preserves early entries. A shared callback state holds the buffer and protects the recording function,
         * like an inbox that starts collecting notes before the office opens.
         * See fray::log::EngineLogSink::Attachment for replay and lifetime management.
         *
         * Construct before startup logging. The attachment must be destroyed before the recorder's dependencies.
         */
        class EngineLogSink
        {
            /**
             * @brief Owns the information needed to replay one captured Engine log entry.
             * Copying the fields keeps startup entries valid after the original logging call returns.
             * It stores the text, context, timestamp, and Console visibility, like a complete note in an inbox.
             * See fray::log::EngineLogSink::Attachment for replaying captured entries.
             */
            struct Captured
            {
                /** Log severity name. */
                std::string level;
                /** Thread identifier associated with the entry. */
                F_long thread;
                /** Project associated with the entry, if any. */
                std::string project;
                /** Captured message text. */
                std::string text;
                /** Capture time in microseconds since the system clock epoch. */
                std::uint64_t arrivedUs;
                /** Whether the entry should be shown in the Console. */
                bool consoleVisible;
            };

            /**
             * @brief Holds the sink's buffer, recorder, and callback-lifetime bookkeeping.
             * Shared ownership keeps callback state alive while a sink snapshot is in flight.
             * A mutex protects attachment and active-call state, like a guarded inbox and its ledger.
             * See fray::log::EngineLogSink::detach for releasing the recorder safely.
             */
            struct State
            {
                /** Guards the fields in this state. */
                std::mutex mutex;
                /** Wakes a detaching owner when active callbacks finish. */
                std::condition_variable idle;
                /** Startup entries awaiting attachment. */
                std::vector<Captured> pending;
                /** Local recording function, empty before attachment or after detachment. */
                EngineLogRecorder recorder;
                /** Number of callbacks currently using the recorder. */
                std::size_t active = 0;
                /** Whether the sink has stopped accepting calls. */
                bool detached = false;
            };

            /**
             * @brief Accounts for an in-flight callback until its recorder access is complete.
             * A scope guard releases the count even if recording exits through an exception.
             * Its destructor decrements the active count and wakes a detaching owner when it reaches zero,
             * like checking an active visitor out of a guarded office. See fray::log::EngineLogSink::detach.
             */
            struct ActiveCall
            {
                /** Shared state whose active count this guard releases. */
                std::shared_ptr<State> state;
                /**
                 * @brief Releases one callback's active recorder use on scope exit.
                 * Decrementing under the mutex lets detachment know when the recorder is no longer in use.
                 * It signals the condition variable when the count reaches zero, like checking out the last
                 * visitor and notifying the office. See fray::log::EngineLogSink::detach for the wait.
                 */
                ~ActiveCall()
                {
                    std::lock_guard<std::mutex> lock(state->mutex);
                    if (--state->active == 0)
                        state->idle.notify_all();
                }
            };

            /**
             * @brief Clears a logging callback's thread-local recursion flag on scope exit.
             * Recursive logging from the recording path must not re-enter the same sink indefinitely.
             * The guard resets the flag even on an exceptional exit, like reopening an inbox after processing a note.
             * See fray::log::EngineLogSink for where the guard is used.
             */
            struct RecursionGuard
            {
                /** Thread-local flag owned by the active callback. */
                bool& busy;
                /**
                 * @brief Clears the active callback's recursion flag on scope exit.
                 * Resetting the flag allows future independent log calls on the thread to be captured.
                 * It sets the referenced flag to false, like reopening an inbox after a note is handled.
                 * See fray::log::EngineLogSink for the guarded callback.
                 */
                ~RecursionGuard() { busy = false; }
            };

            /** Callback state shared with in-flight sink snapshots. */
            std::shared_ptr<State> _state = std::make_shared<State>();

            /**
             * @brief Removes the sink and releases its attached recorder.
             * In-flight local callbacks must finish before the recorder's dependencies can be destroyed safely.
             * It marks the sink detached, unregisters it, waits for active callbacks, and clears the recorder,
             * like closing an inbox after its current visitors leave. See fray::log::EngineLogSink::Attachment
             * for the owner that invokes detachment.
             *
             * Call while the recorder's dependencies are still alive, and not from a sink callback.
             */
            void detach()
            {
                std::unique_lock<std::mutex> lock(_state->mutex);
                if (_state->detached)
                    return;
                _state->detached = true;
                lock.unlock();
                setSink(nullptr);
                lock.lock();
                _state->idle.wait(lock, [this] { return _state->active == 0; });
                if (!_state->pending.empty())
                {
                    std::fprintf(stderr, "Cannot store %zu startup log entries: log sink was never attached.\n",
                                 _state->pending.size());
                    _state->pending.clear();
                }
                _state->recorder = nullptr;
            }

        public:
            /**
             * @brief Installs the Engine log callback before the recording path is created.
             * Capturing early lines preserves startup diagnostics until a recording path is available.
             * The callback copies each entry into the pending buffer or passes it to the attached recorder,
             * like opening an inbox before the office is staffed.
             * See fray::log::EngineLogSink::Attachment for replaying the buffer.
             */
            EngineLogSink()
            {
                setSink([state = _state](const F_char*, const F_char* level, F_long thread,
                                         const std::string& project, const F_char* message, bool consoleVisible)
                {
                    thread_local bool busy = false;
                    if (busy)
                        return;
                    busy = true;
                    RecursionGuard guard{busy};
                    const auto now = std::chrono::system_clock::now().time_since_epoch();
                    Captured entry{level, thread, project, message, static_cast<std::uint64_t>(
                        std::chrono::duration_cast<std::chrono::microseconds>(now).count()), consoleVisible};
                    {
                        std::lock_guard<std::mutex> lock(state->mutex);
                        if (state->detached)
                            return;
                        if (!state->recorder)
                        {
                            state->pending.push_back(std::move(entry));
                            return;
                        }
                        ++state->active;
                    }
                    ActiveCall active{state};
                    state->recorder(entry.level.c_str(), entry.thread, entry.project, entry.text.c_str(),
                                    entry.arrivedUs, entry.consoleVisible);
                });
            }

            /**
             * @brief Prevents copying the owner of the installed sink.
             * One owner keeps registration and detachment responsibilities unambiguous.
             * The copy constructor is deleted, like assigning an inbox a single custodian.
             * See fray::log::EngineLogSink::Attachment for the recorder lifetime boundary.
             */
            EngineLogSink(const EngineLogSink&) = delete;
            /**
             * @brief Prevents copy assignment of the installed sink owner.
             * Unique ownership avoids replacing the object responsible for detachment.
             * The assignment operator is deleted, like keeping one custodian for an inbox.
             * See fray::log::EngineLogSink::Attachment for attachment ownership.
             */
            EngineLogSink& operator=(const EngineLogSink&) = delete;

            /**
             * @brief Detaches the sink when its owner is destroyed.
             * Removing the callback avoids leaving it registered after its owner goes away.
             * The destructor calls detach, like closing the inbox when its custodian leaves.
             * See fray::log::EngineLogSink::detach for the local callback wait and lifetime requirements.
             */
            ~EngineLogSink() { detach(); }

            /**
             * @brief Owns the period during which the sink may use a recording function.
             * A scoped attachment makes the recorder's dependency lifetimes explicit.
             * Construction attaches it and replays buffered entries; destruction detaches the sink,
             * like staffing an inbox for a defined shift. See fray::log::EngineLogSink for capture behavior.
             *
             * Declare after the recorder's dependencies so it is destroyed before them.
             */
            class Attachment
            {
                /** Sink detached when the attachment ends. */
                EngineLogSink& _sink;
            public:
                /**
                 * @brief Attaches a recorder and submits buffered startup lines in capture order.
                 * Replaying the buffer preserves early diagnostics when normal recording becomes available.
                 * Under the sink mutex it checks attachment state, submits pending entries, and stores the
                 * recorder, like handing the inbox's accumulated notes to its new staff.
                 * See fray::log::EngineLogSink::detach for the lifetime boundary.
                 * @param sink Startup sink that must outlive this attachment.
                 * @param recorder Local recording function whose dependencies must outlive this attachment.
                 * @throws std::invalid_argument If the recorder is empty.
                 * @throws std::logic_error If the sink is already attached or detached.
                 */
                Attachment(
                    EngineLogSink& sink,
                    EngineLogRecorder recorder)
                    : _sink(sink)
                {
                    std::lock_guard<std::mutex> lock(sink._state->mutex);
                    if (!recorder)
                        throw std::invalid_argument("Engine log recorder must not be empty.");
                    if (sink._state->recorder || sink._state->detached)
                        throw std::logic_error("Engine log sink is already attached or detached.");
                    SinkSuppression suppression;
                    for (const auto& entry : sink._state->pending)
                        recorder(entry.level.c_str(), entry.thread, entry.project, entry.text.c_str(),
                                 entry.arrivedUs, entry.consoleVisible);
                    sink._state->pending.clear();
                    sink._state->recorder = std::move(recorder);
                }
                /**
                 * @brief Prevents copying the scoped attachment.
                 * A single attachment owns detachment so manager lifetimes remain clear.
                 * The copy constructor is deleted, like assigning one custodian to a staffed inbox.
                 * See fray::log::EngineLogSink::detach for cleanup.
                 */
                Attachment(const Attachment&) = delete;
                /**
                 * @brief Prevents copy assignment of the scoped attachment.
                 * Unique ownership keeps detachment tied to the original scope.
                 * The operator is deleted, like keeping one custodian for the inbox's shift.
                 * See fray::log::EngineLogSink::detach for cleanup.
                 */
                Attachment& operator=(const Attachment&) = delete;
                /**
                 * @brief Detaches the sink when the attachment scope ends.
                 * Detachment prevents callbacks from using the recorder after its dependencies are destroyed.
                 * It delegates to the sink's cleanup, like closing the inbox at the end of the staff's shift.
                 * See fray::log::EngineLogSink::detach for the callback wait.
                 */
                ~Attachment() { _sink.detach(); }
            };

        };
    }
}

namespace fray
{
    /**
     * @brief Groups persistent log entries, query options, and session storage.
     * Shared record and paging types let application and project logs be browsed together.
     * The store writes session databases and merges filtered results, like searching a library of journals.
     * See fray::logs::LogStore for the storage operations.
     */
    namespace logs
    {
        /**
         * @brief Represents one process log or tracked event for persistence and display.
         * A common record carries identity, routing context, and content across application and project sessions.
         * The store assigns an increasing arrival timestamp for ordering and paging, like indexing each journal
         * entry by its arrival. See fray::logs::LogStore::prepare for identification and stamping.
         */
        struct Entry
        {
            /** @brief Globally unique lowercase hexadecimal entry identity. */
            std::string uid;
            /**
             * @brief Store-assigned arrival timestamp in microseconds since the Unix epoch.
             */
            std::uint64_t arrivedUs = 0;
            /**
             * @brief Source process identifier.
             */
            int process = 0;
            /**
             * @brief Log severity label.
             */
            std::string level;
            /**
             * @brief Source thread identifier.
             */
            std::uint32_t thread = 0;
            /**
             * @brief Project identifier; empty denotes the application.
             */
            std::string project;
            /**
             * @brief Log message text.
             */
            std::string text;
            /** @brief What the row records: 0 line, 1 command, 2 receipt, 3 notification, 4 session start (LogEntryKind). */
            int kind = 0;
            /** @brief Destination process of a command or receipt; zero for lines. */
            int destination = 0;
            /** @brief Command id of a command or receipt; zero for lines. */
            std::uint64_t operation = 0;
            /** @brief For a receipt, the UID of the command it confirms; empty otherwise. */
            std::string refUid;
            /** @brief Whether this entry may be delivered to the Console or loading window. */
            bool consoleVisible = true;
        };

        /**
         * @brief Describes filters and an arrival cursor for a log-history page.
         * A cursor and bounded result count allow older entries to be loaded incrementally.
         * The store applies the selected process, severity, project, text, and visibility filters,
         * like filling out a search slip for a library index. See fray::logs::LogStore::page for the query.
         */
        struct Query
        {
            /**
             * @brief Exclusive arrival cursor; zero selects the newest entries.
             */
            std::uint64_t beforeUs = 0;
            /**
             * @brief Maximum results requested; page enforces a minimum of one.
             */
            std::uint32_t limit = 100;
            /**
             * @brief Allowed process identifiers; empty disables this filter.
             */
            std::vector<int> processes;
            /**
             * @brief Allowed severity labels; empty disables this filter.
             */
            std::vector<std::string> levels;
            /**
             * @brief Whether to filter by the exact project identifier.
             */
            bool filterProject = false;
            /**
             * @brief Project identifier to match when filterProject is true; empty selects application entries.
             */
            std::string project;
            /**
             * @brief Literal SQLite LIKE substring filter for message text; empty disables it.
             */
            std::string contains;
            /** @brief Exclude entries intended only for the persisted log. */
            bool consoleOnly = false;
        };

        /**
         * @brief Returns a batch of matching entries and whether older matches remain.
         * An exhaustion flag tells a caller when to stop requesting more history.
         * The page holds entries oldest first and the flag, like a batch of journal cards and an end marker.
         * See fray::logs::LogStore::page for assembling a batch.
         */
        struct Page
        {
            /**
             * @brief Matching entries ordered oldest first.
             */
            std::vector<Entry> entries;
            /**
             * @brief True when no additional matching entries were found beyond this page.
             */
            bool exhausted = true;
        };

        /**
         * @brief Persists and queries application and project logs across session SQLite files.
         * Separate session files retain historical records while a combined page lets the Console browse them
         * in arrival order. The store routes stamped entries to application or project sessions, buffers opening
         * entries, and merges query results, like indexing several journals as one collection.
         * See fray::logs::LogStore::prepare for stamping and fray::logs::LogStore::page for retrieval.
         *
         * Project logs use their working folder's logs directory. Pages span the application and currently open projects.
         */
        class LogStore
        {
            private:
                /**
                 * @brief Owns and serializes access to one SQLite session connection.
                 * A shared connection owner lets in-flight operations keep the session alive.
                 * Its mutex protects the handle and explicit close, like guarding access to one journal volume.
                 * See fray::logs::LogStore::openFile for opening a session.
                 */
                struct Database
                {
                    /**
                     * @brief Owned SQLite handle, or null before opening.
                     */
                    sqlite3* db = nullptr;
                    /** @brief Path used when this connection was opened. */
                    std::filesystem::path path;
                    /** @brief Serializes use and explicit closure of this connection. */
                    std::mutex mutex;
                    /**
                     * @brief Closes a session connection after its current locked use completes.
                     * Serializing close with database operations avoids closing a handle while it is in use.
                     * It locks the connection and asks SQLite to close it, like closing a journal after the
                     * current reader leaves. See fray::logs::LogStore::closeProject for a caller.
                     * @return True if closed; false if SQLite refuses to close it.
                     */
                    bool close()
                    {
                        std::lock_guard<std::mutex> lock(mutex);
                        if (!db)
                            return true;
                        const int result = sqlite3_close(db);
                        if (result != SQLITE_OK)
                        {
                            std::fprintf(stderr, "Cannot close log database: %s\n", sqlite3_errmsg(db));
                            return false;
                        }
                        db = nullptr;
                        return true;
                    }
                    /**
                     * @brief Releases the owned SQLite connection when the database owner is destroyed.
                     * Cleanup prevents a session handle from outliving its owner.
                     * The destructor delegates to close, like putting a journal away after its final reader.
                     * See fray::logs::LogStore::Database::close for the close operation.
                     */
                    ~Database()
                    {
                        close();
                    }
                };
                /**
                 * @brief Associates a log directory with its current session connection.
                 * Keeping both values together lets queries include historical files and the live session.
                 * The folder stores a path and optional shared connection, like a journal shelf and its open volume.
                 * See fray::logs::LogStore::selectFolder for reading sessions.
                 */
                struct Folder
                {
                    /**
                     * @brief Directory containing session database files.
                     */
                    std::filesystem::path path;
                    /**
                     * @brief Shared owner of the current session connection, if available.
                     */
                    std::shared_ptr<Database> session;
                };

                /**
                 * @brief Protects folder registrations, opening buffers, and session references.
                 */
                std::mutex _mutex;
                /**
                 * @brief Application log session directory.
                 */
                std::filesystem::path _appFolder;
                /**
                 * @brief Currently open project folders indexed by project id.
                 */
                std::map<std::string, Folder> _projects;
                /**
                 * @brief Lines buffered before a project opens, keyed by opening tag.
                 */
                std::map<std::string, std::vector<Entry>> _opening;
                /**
                 * @brief Resolved opening tags; an empty ID sends late entries to the application log.
                 */
                std::map<std::string, std::string> _resolvedOpening;
                /**
                 * @brief Shared owner of the current application session connection.
                 */
                std::shared_ptr<Database> _app;
                /**
                 * @brief Last allocated arrival timestamp or session stamp.
                 */
                std::atomic<std::uint64_t> _last{0};

                /**
                 * @brief Reads the system clock for a log arrival timestamp.
                 * A common microsecond representation supports ordering across session files.
                 * It converts the current system-clock duration, like reading the clock before indexing a journal entry.
                 * See fray::logs::LogStore::nextStamp for monotonic allocation.
                 * @return Current clock value in microseconds.
                 */
                static std::uint64_t nowUs()
                {
                    using namespace std::chrono;
                    return static_cast<std::uint64_t>(
                        duration_cast<microseconds>(system_clock::now().time_since_epoch()).count());
                }

                /**
                 * @brief Allocates an increasing timestamp without accessing SQLite.
                 * Unique, increasing stamps let entries from different sessions be merged and paged.
                 * An atomic compare-and-exchange advances the last stamp beyond prior values and at least to
                 * the observed time, like issuing the next index number at a journal desk.
                 * See fray::logs::LogStore::prepare for entry stamping.
                 * @param observedUs Captured arrival time, or zero to use the current time.
                 * @return A timestamp at least observedUs and greater than every previous stamp in this store.
                 */
                std::uint64_t nextStamp(
                    std::uint64_t observedUs = 0)
                {
                    auto previous = _last.load(std::memory_order_relaxed);
                    const auto observed = observedUs ? observedUs : nowUs();
                    for (;;)
                    {
                        const auto next = std::max(previous + 1, observed);
                        if (_last.compare_exchange_weak(previous, next, std::memory_order_relaxed))
                            return next;
                    }
                }

                /**
                 * @brief Opens a session database and ensures its log schema exists.
                 * A common schema lets current and older sessions be queried consistently.
                 * The helper opens SQLite, configures it, creates the table, and adds a missing visibility column,
                 * like preparing a journal volume with the required index fields.
                 * See fray::logs::LogStore::create for session creation.
                 *
                 * Configures WAL and normal synchronization; SQLite setup failures other than opening or schema creation are ignored.
                 * @param file Database path to open.
                 * @return Shared database owner on success; null on open or schema failure.
                 */
                static std::shared_ptr<Database> openFile(
                    const std::filesystem::path& file)
                {
                    auto database = std::make_shared<Database>();
                    database->path = file;
                    if (sqlite3_open(file.string().c_str(), &database->db) != SQLITE_OK)
                        return nullptr;
                    // Some SQLite builds (Apple's) keep the -wal and -shm files after the last connection closes.
                    int persist = 0;
                    sqlite3_file_control(database->db, "main", SQLITE_FCNTL_PERSIST_WAL, &persist);
                    sqlite3_exec(database->db, "PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;", nullptr, nullptr, nullptr);
                    const char* schema =
                        "CREATE TABLE IF NOT EXISTS log("
                        "arrived_us INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, process INTEGER NOT NULL, level TEXT NOT NULL,"
                        "thread INTEGER NOT NULL, project TEXT NOT NULL, text TEXT NOT NULL,"
                        "kind INTEGER NOT NULL DEFAULT 0, destination INTEGER NOT NULL DEFAULT 0,"
                        "operation INTEGER NOT NULL DEFAULT 0, ref_uid TEXT NOT NULL DEFAULT '',"
                        "console_visible INTEGER NOT NULL DEFAULT 1);";
                    if (sqlite3_exec(database->db, schema, nullptr, nullptr, nullptr) != SQLITE_OK)
                        return nullptr;
                    sqlite3_stmt* check = nullptr;
                    if (sqlite3_prepare_v2(database->db, "SELECT console_visible FROM log LIMIT 0;",
                                           -1, &check, nullptr) != SQLITE_OK)
                    {
                        std::fprintf(stderr, "Cannot open log session: %s\n", sqlite3_errmsg(database->db));
                        sqlite3_finalize(check);
                        return nullptr;
                    }
                    sqlite3_finalize(check);
                    return database;
                }

                /**
                 * @brief Creates a log folder if needed and opens a new session database in it.
                 * Per-session files keep historical logs separate from the current session.
                 * The helper creates the directory and uses a stamped filename, like opening a dated journal volume.
                 * See fray::logs::LogStore::openFile for schema initialization.
                 * @param folder Directory to create if necessary.
                 * @param stamp Timestamp incorporated in the session filename.
                 * @return Shared database owner on success; null if directory creation or database opening fails.
                 */
                static std::shared_ptr<Database> create(
                    const std::filesystem::path& folder,
                    std::uint64_t stamp)
                {
                    std::error_code error;
                    std::filesystem::create_directories(folder, error);
                    if (error)
                        return nullptr;
                    return openFile(folder / ("session-" + std::to_string(stamp) + ".sqlite"));
                }

                /**
                 * @brief Writes a stamped entry to an open session database.
                 * Persisting the complete record makes it available to later history queries.
                 * The helper locks the connection, binds the entry fields, and executes an insert, like filing
                 * an indexed card in a journal. See fray::logs::LogStore::persist for routing entries to sessions.
                 *
                 * SQLite prepare or write failures are reported directly to stderr to avoid log recursion.
                 * @param database Open database receiving the entry.
                 * @param entry Stamped entry to insert.
                 */
                static void insert(
                    Database& database,
                    const Entry& entry)
                {
                    std::lock_guard<std::mutex> lock(database.mutex);
                    if (!database.db)
                    {
                        std::fprintf(stderr, "Cannot write log entry: session is closed.\n");
                        return;
                    }
                    sqlite3_stmt* statement = nullptr;
                    if (sqlite3_prepare_v2(database.db,
                            "INSERT INTO log(arrived_us,uid,process,level,thread,project,text,kind,destination,operation,ref_uid,console_visible) "
                            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?);",
                            -1, &statement, nullptr) != SQLITE_OK)
                    {
                        std::fprintf(stderr, "Cannot prepare log entry: %s\n", sqlite3_errmsg(database.db));
                        return;
                    }
                    sqlite3_bind_int64(statement, 1, static_cast<sqlite3_int64>(entry.arrivedUs));
                    sqlite3_bind_text(statement, 2, entry.uid.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 3, entry.process);
                    sqlite3_bind_text(statement, 4, entry.level.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int64(statement, 5, entry.thread);
                    sqlite3_bind_text(statement, 6, entry.project.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_text(statement, 7, entry.text.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 8, entry.kind);
                    sqlite3_bind_int(statement, 9, entry.destination);
                    sqlite3_bind_int64(statement, 10, static_cast<sqlite3_int64>(entry.operation));
                    sqlite3_bind_text(statement, 11, entry.refUid.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 12, entry.consoleVisible ? 1 : 0);
                    if (sqlite3_step(statement) != SQLITE_DONE)
                        std::fprintf(stderr, "Cannot write log entry: %s\n", sqlite3_errmsg(database.db));
                    sqlite3_finalize(statement);
                }

                /**
                 * @brief Escapes special SQLite LIKE characters in a text filter.
                 * Treating user text literally prevents percent and underscore from acting as wildcards.
                 * The helper prefixes wildcard and escape characters with a backslash, like quoting special
                 * symbols on a search slip. See fray::logs::LogStore::select for applying the filter.
                 * @param text Literal substring to escape.
                 * @return Escaped LIKE pattern fragment.
                 */
                static std::string escape(
                    const std::string& text)
                {
                    std::string out;
                    for (const char c : text)
                    {
                        if (c == '\\' || c == '%' || c == '_')
                            out += '\\';
                        out += c;
                    }
                    return out;
                }

                /**
                 * @brief Reads the newest matching rows from one session database.
                 * Applying the cursor and filters in SQLite bounds each session's contribution to a combined page.
                 * The helper binds the selected filters and appends rows in descending arrival order, like
                 * collecting the newest matching cards from one journal. See fray::logs::LogStore::page for merging.
                 *
                 * SQL preparation or stepping failures are reported directly to stderr.
                 * @param db Open SQLite database to query.
                 * @param query Cursor and filters to apply.
                 * @param count Maximum number of rows to append.
                 * @param out Destination vector; existing entries are retained.
                 */
                static void select(
                    sqlite3* db,
                    const Query& query,
                    std::size_t count,
                    std::vector<Entry>& out)
                {
                    std::string sql = "SELECT arrived_us,uid,process,level,thread,project,text,kind,destination,"
                                      "operation,ref_uid,console_visible FROM log WHERE 1=1";
                    if (query.consoleOnly)
                        sql += " AND console_visible = 1";
                    if (query.beforeUs)
                        sql += " AND arrived_us < ?";
                    if (!query.processes.empty())
                    {
                        sql += " AND process IN (";
                        for (std::size_t i = 0; i < query.processes.size(); ++i)
                            sql += i ? ",?" : "?";
                        sql += ")";
                    }
                    if (!query.levels.empty())
                    {
                        sql += " AND level IN (";
                        for (std::size_t i = 0; i < query.levels.size(); ++i)
                            sql += i ? ",?" : "?";
                        sql += ")";
                    }
                    if (query.filterProject)
                        sql += " AND project = ?";
                    if (!query.contains.empty())
                        sql += " AND text LIKE ? ESCAPE '\\'";
                    sql += " ORDER BY arrived_us DESC LIMIT ?;";

                    sqlite3_stmt* statement = nullptr;
                    if (sqlite3_prepare_v2(db, sql.c_str(), -1, &statement, nullptr) != SQLITE_OK)
                    {
                        std::fprintf(stderr, "Cannot read log entries: %s\n", sqlite3_errmsg(db));
                        return;
                    }
                    int index = 1;
                    if (query.beforeUs)
                        sqlite3_bind_int64(statement, index++, static_cast<sqlite3_int64>(query.beforeUs));
                    for (const int process : query.processes)
                        sqlite3_bind_int(statement, index++, process);
                    for (const auto& level : query.levels)
                        sqlite3_bind_text(statement, index++, level.c_str(), -1, SQLITE_TRANSIENT);
                    if (query.filterProject)
                        sqlite3_bind_text(statement, index++, query.project.c_str(), -1, SQLITE_TRANSIENT);
                    if (!query.contains.empty())
                    {
                        const std::string pattern = "%" + escape(query.contains) + "%";
                        sqlite3_bind_text(statement, index++, pattern.c_str(), -1, SQLITE_TRANSIENT);
                    }
                    sqlite3_bind_int64(statement, index, static_cast<sqlite3_int64>(count));
                    int result;
                    while ((result = sqlite3_step(statement)) == SQLITE_ROW)
                    {
                        Entry entry;
                        entry.arrivedUs = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 0));
                        entry.uid = reinterpret_cast<const char*>(sqlite3_column_text(statement, 1));
                        entry.process = sqlite3_column_int(statement, 2);
                        entry.level = reinterpret_cast<const char*>(sqlite3_column_text(statement, 3));
                        entry.thread = static_cast<std::uint32_t>(sqlite3_column_int64(statement, 4));
                        entry.project = reinterpret_cast<const char*>(sqlite3_column_text(statement, 5));
                        entry.text = reinterpret_cast<const char*>(sqlite3_column_text(statement, 6));
                        entry.kind = sqlite3_column_int(statement, 7);
                        entry.destination = sqlite3_column_int(statement, 8);
                        entry.operation = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 9));
                        entry.refUid = reinterpret_cast<const char*>(sqlite3_column_text(statement, 10));
                        entry.consoleVisible = sqlite3_column_int(statement, 11) != 0;
                        out.push_back(std::move(entry));
                    }
                    if (result != SQLITE_DONE)
                        std::fprintf(stderr, "Cannot read log entries: %s\n", sqlite3_errmsg(db));
                    sqlite3_finalize(statement);
                }

                /**
                 * @brief Collects matching rows from session files in one log folder.
                 * Searching both the current session and retained files makes older history available.
                 * It uses the live connection where available, recovers sessions with a nonempty WAL, and opens
                 * cleanly closed sessions read-only and immutable, like checking each volume on a journal shelf.
                 * See fray::logs::LogStore::select for querying each session.
                 * @param folder Folder and optional live session to scan.
                 * @param query Cursor and filters to apply.
                 * @param count Maximum rows to select from each session.
                 * @param out Destination vector; existing entries are retained.
                 */
                void selectFolder(
                    const Folder& folder,
                    const Query& query,
                    std::size_t count,
                    std::vector<Entry>& out)
                {
                    std::error_code error;
                    for (std::filesystem::directory_iterator it(folder.path, error), end; !error && it != end; it.increment(error))
                    {
                        const auto& path = it->path();
                        const auto name = path.filename().string();
                        if (name.rfind("session-", 0) != 0 || path.extension() != ".sqlite")
                            continue;
                        std::shared_ptr<Database> live = folder.session;
                        if (live)
                        {
                            std::lock_guard<std::mutex> lock(live->mutex);
                            if (live->db && sqlite3_db_filename(live->db, "main") &&
                                std::filesystem::path(sqlite3_db_filename(live->db, "main")).filename() == path.filename())
                            {
                                select(live->db, query, count, out);
                                continue;
                            }
                        }
                        // A session that ended without a clean close (crash, kill) still has its rows in a -wal file,
                        // which an immutable open would ignore. Open those normally so SQLite recovers and checkpoints them.
                        std::error_code walError;
                        const auto walSize = std::filesystem::file_size(path.string() + "-wal", walError);
                        if (!walError && walSize > 0)
                        {
                            Database recovered;
                            if (sqlite3_open_v2(path.string().c_str(), &recovered.db, SQLITE_OPEN_READWRITE, nullptr) == SQLITE_OK)
                                select(recovered.db, query, count, out);
                            continue;
                        }
                        // A cleanly closed session is never written again, so open it immutable: no -wal or -shm is needed or created.
                        std::string uri = "file:";
                        for (const unsigned char c : path.string())
                        {
                            static const char* hex = "0123456789ABCDEF";
                            if (std::isalnum(c) || c == '/' || c == '-' || c == '_' || c == '.')
                                uri.push_back(static_cast<char>(c));
                            else
                            {
                                uri.push_back('%');
                                uri.push_back(hex[c >> 4]);
                                uri.push_back(hex[c & 15]);
                            }
                        }
                        uri += "?immutable=1";
                        Database closed;
                        if (sqlite3_open_v2(uri.c_str(), &closed.db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nullptr) == SQLITE_OK)
                            select(closed.db, query, count, out);
                    }
                }

            public:
                /**
                 * @brief Sets the folder used for application and fallback log sessions.
                 * A separate application destination keeps non-project entries out of project folders.
                 * The store replaces the folder and releases its current session reference under the mutex,
                 * like assigning a new shelf for application journals. See fray::logs::LogStore::persist.
                 *
                 * Locks _mutex and closes the current application session when no other owner remains.
                 * @param folder Directory for application session files.
                 */
                void setApplicationFolder(
                    const std::filesystem::path& folder)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _appFolder = folder;
                    _app.reset();
                }

                /**
                 * @brief Identifies a temporary project-opening tag.
                 * Opening tags distinguish entries that need buffering before a project ID is known.
                 * The helper checks the prefix, like recognizing a temporary label on a journal bundle.
                 * See fray::logs::LogStore::beginOpening for starting an opening.
                 * @param project Project identifier or opening tag.
                 * @return True if it starts with "opening:"; false otherwise.
                 */
                static bool isOpeningTag(
                    const std::string& project)
                {
                    return project.rfind("opening:", 0) == 0;
                }

                /**
                 * @brief Starts tracking a project-opening tag for subsequent entries.
                 * Clearing an old resolution allows a reused tag to represent the new opening.
                 * The store removes its prior resolution under the mutex, like reusing a temporary label for
                 * a new journal bundle. See fray::logs::LogStore::openProject for resolving the tag.
                 * @param openingTag Temporary identifier for the opening project.
                 */
                void beginOpening(
                    const std::string& openingTag)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _resolvedOpening.erase(openingTag);
                }

                /**
                 * @brief Opens a project session and transfers entries buffered during its opening.
                 * Buffering preserves early project diagnostics before the final project ID is known.
                 * The store creates the session, registers the folder, resolves the opening tag, and writes
                 * buffered entries, like assigning a temporary bundle to its permanent journal.
                 * See fray::logs::LogStore::discardOpening for a failed opening.
                 *
                 * Creates `<workingFolder>/logs` and a session file. Falls back to the application log if creation fails.
                 * @param id Project identifier assigned to buffered entries.
                 * @param workingFolder Project working directory.
                 * @param openingTag Tag whose buffered lines should be transferred, if present.
                 */
                void openProject(
                    const std::string& id,
                    const std::filesystem::path& workingFolder,
                    const std::string& openingTag = std::string())
                {
                    Folder folder;
                    folder.path = workingFolder / "logs";
                    folder.session = create(folder.path, nextStamp());
                    if (!folder.session)
                        std::fprintf(stderr, "Cannot open project log session in %s; using application log.\n",
                                     folder.path.string().c_str());
                    std::vector<Entry> buffered;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto held = _opening.find(openingTag);
                        if (held != _opening.end())
                        {
                            buffered = std::move(held->second);
                            _opening.erase(held);
                        }
                        _projects[id] = folder;
                        if (!openingTag.empty())
                            _resolvedOpening[openingTag] = id;
                    }
                    for (auto& entry : buffered)
                    {
                        entry.project = id;
                        if (folder.session)
                            insert(*folder.session, entry);
                        else
                            persistApplication(entry);
                    }
                }

                /**
                 * @brief Routes buffered entries from a failed project opening to the application log.
                 * Keeping failed-opening diagnostics with application logs makes them available without a project session.
                 * The store resolves the tag to the application and replays its buffered entries, like moving an
                 * unclaimed bundle to the main journal. See fray::logs::LogStore::openProject for successful openings.
                 *
                 * Clears the project tag and discards buffered lines even if the application session cannot be opened.
                 * @param openingTag Tag identifying the buffered lines.
                 */
                void discardOpening(
                    const std::string& openingTag)
                {
                    {
                        std::vector<Entry> buffered;
                        {
                            std::lock_guard<std::mutex> lock(_mutex);
                            _resolvedOpening[openingTag] = "";
                            const auto held = _opening.find(openingTag);
                            if (held == _opening.end())
                                return;
                            buffered = std::move(held->second);
                            _opening.erase(held);
                        }
                        for (auto& entry : buffered)
                        {
                            entry.project.clear();
                            persist(entry);
                        }
                    }
                }

                /**
                 * @brief Closes a project's current session connection before its folder moves.
                 * Releasing the SQLite handle helps the owner move the project and its session files.
                 * The helper finds the session and closes it, like closing a journal before moving its shelf.
                 * See fray::logs::LogStore::moveProject for reopening after the move.
                 * @param id Open project identifier.
                 * @return True if the connection is closed or no session exists.
                 */
                bool suspendProject(
                    const std::string& id)
                {
                    std::shared_ptr<Database> session;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _projects.find(id);
                        if (found != _projects.end())
                            session = found->second.session;
                    }
                    return !session || session->close();
                }

                /**
                 * @brief Reopens a project's session at its new working-folder path.
                 * Updating the connection and registered folder keeps later entries associated with the moved project.
                 * It closes the old handle, opens the moved session, and updates the registration when still current,
                 * like moving a journal shelf and reopening its current volume.
                 * See fray::logs::LogStore::suspendProject for closing before a move.
                 *
                 * The moved file is opened and closed once so SQLite can clean up WAL files before it is reopened for use.
                 * @param id Open project identifier.
                 * @param workingFolder New project working directory.
                 * @return True when the session was reopened or no session exists.
                 */
                bool moveProject(
                    const std::string& id,
                    const std::filesystem::path& workingFolder)
                {
                    std::shared_ptr<Database> session;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _projects.find(id);
                        if (found == _projects.end() || !found->second.session)
                            return true;
                        session = found->second.session;
                    }
                    if (!session->close())
                        return false;
                    const auto folder = workingFolder / "logs";
                    const auto file = folder / session->path.filename();
                    // Open and close once so the last connection removes the files, then keep writing.
                    openFile(file).reset();
                    auto reopened = openFile(file);
                    if (!reopened)
                        std::fprintf(stderr, "Cannot reopen project log session in %s.\n", folder.string().c_str());
                    const bool success = static_cast<bool>(reopened);
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = _projects.find(id);
                    if (found != _projects.end() && found->second.session == session)
                    {
                        found->second.path = folder;
                        found->second.session = std::move(reopened);
                    }
                    return success;
                }

                /**
                 * @brief Removes a project from the active log-folder registry and closes its session.
                 * Closing releases SQLite resources when a project is no longer open.
                 * The store removes the registration, attempts to close the connection, and restores the
                 * registration if closing fails, like removing a shelf only after its open journal is closed.
                 * See fray::logs::LogStore::openProject for registering a project.
                 *
                 * Waits for in-flight operations on this connection before releasing it.
                 * @param id Project identifier to close.
                 * @return True if the connection was closed or the project was absent.
                 */
                bool closeProject(
                    const std::string& id)
                {
                    Folder folder;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _projects.find(id);
                        if (found == _projects.end())
                            return true;
                        folder = std::move(found->second);
                        _projects.erase(found);
                    }
                    if (folder.session && !folder.session->close())
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        _projects.emplace(id, std::move(folder));
                        return false;
                    }
                    return true;
                }

                /**
                 * @brief Assigns or validates an entry's UID and allocates its arrival timestamp.
                 * Stable identity and ordered timestamps let later persistence and display refer to the same entry.
                 * The helper generates a missing UID, validates it, and allocates a stamp without accessing SQLite,
                 * like labeling and indexing a journal card before filing it.
                 * See fray::logs::LogStore::persist for the next step.
                 *
                 * UID generation failures and invalid supplied UIDs are reported directly to stderr and the entry is dropped.
                 * @param entry Entry to stamp and route; arrivedUs may contain a captured arrival time, and an empty UID is assigned.
                 * @return Stamped entry, or nullopt if the UID is invalid or could not be assigned.
                 */
                std::optional<Entry> prepare(
                    Entry entry)
                {
                    if (entry.uid.empty())
                    {
                        try
                        {
                            entry.uid = identity::hex(identity::generate());
                        }
                        catch (const std::runtime_error& error)
                        {
                            std::fprintf(stderr, "Cannot identify log entry: %s\n", error.what());
                            return std::nullopt;
                        }
                        catch (const std::bad_alloc& error)
                        {
                            std::fprintf(stderr, "Cannot identify log entry: %s\n", error.what());
                            return std::nullopt;
                        }
                    }
                    if (!identity::valid(entry.uid))
                    {
                        std::fprintf(stderr, "Cannot identify log entry: invalid UID.\n");
                        return std::nullopt;
                    }
                    entry.arrivedUs = nextStamp(entry.arrivedUs);
                    return entry;
                }

                /**
                 * @brief Routes an already prepared entry to its project, opening buffer, or application session.
                 * Keeping routing separate from stamping lets callers reuse one identity and arrival time.
                 * The store resolves opening tags, chooses a session or buffer, and inserts when a session is available,
                 * like filing an indexed card on the appropriate shelf.
                 * See fray::logs::LogStore::prepare for identification and stamping.
                 *
                 * Database insert errors are printed directly to stderr.
                 * @param original Entry returned by prepare.
                 */
                void persist(
                    const Entry& original)
                {
                    Entry entry = original;
                    std::shared_ptr<Database> database;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        if (isOpeningTag(entry.project))
                        {
                            const auto resolved = _resolvedOpening.find(entry.project);
                            if (resolved != _resolvedOpening.end())
                                entry.project = resolved->second;
                        }
                        const auto project = _projects.find(entry.project);
                        if (isOpeningTag(entry.project) && project == _projects.end())
                        {
                            _opening[entry.project].push_back(entry);
                            return;
                        }
                        if (!entry.project.empty() && project != _projects.end() && project->second.session)
                            database = project->second.session;
                        else
                        {
                            if (!_app && !_appFolder.empty())
                                _app = create(_appFolder, entry.arrivedUs);
                            database = _app;
                            if (!database)
                                std::fprintf(stderr, "Cannot open application log session in %s.\n", _appFolder.string().c_str());
                        }
                    }
                    if (database)
                        insert(*database, entry);
                }

                /**
                 * @brief Writes a prepared entry to the application session without clearing its project identity.
                 * Explicit application routing supports entries that should not use the project session.
                 * It resolves any opening tag, opens the application session when needed, and inserts the entry,
                 * like filing a project-labeled card on the application shelf.
                 * See fray::logs::LogStore::persist for ordinary routing.
                 * @param original Prepared entry to persist.
                 */
                void persistApplication(
                    const Entry& original)
                {
                    Entry entry = original;
                    std::shared_ptr<Database> database;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        if (isOpeningTag(entry.project))
                        {
                            const auto resolved = _resolvedOpening.find(entry.project);
                            if (resolved != _resolvedOpening.end())
                                entry.project = resolved->second;
                        }
                        if (!_app && !_appFolder.empty())
                            _app = create(_appFolder, entry.arrivedUs);
                        database = _app;
                        if (!database)
                            std::fprintf(stderr, "Cannot open application log session in %s.\n", _appFolder.string().c_str());
                    }
                    if (database)
                        insert(*database, entry);
                }

                /**
                 * @brief Prepares and attempts to persist a log entry in one synchronous call.
                 * Combining the steps is convenient when a caller does not need to separate stamping from storage.
                 * It prepares the entry and passes it to persistence, like labeling a journal card before filing it.
                 * See fray::logs::LogStore::prepare and fray::logs::LogStore::persist for the individual steps.
                 * @param entry Entry with an optional captured arrival time and missing UID to assign.
                 * @return Prepared entry even if persistence fails, or nullopt if its UID is invalid or unavailable.
                 */
                std::optional<Entry> write(
                    Entry entry)
                {
                    auto prepared = prepare(std::move(entry));
                    if (prepared)
                        persist(*prepared);
                    return prepared;
                }

                /**
                 * @brief Retrieves a page of the newest matching entries across registered log folders.
                 * A shared cursor and bounded page let callers browse older application and project logs together.
                 * The store snapshots folders, gathers matching rows, sorts by arrival, and returns the selected
                 * entries oldest first, like combining indexed cards from several journals.
                 * See fray::logs::Query for the cursor and filters.
                 *
                 * Takes a snapshot of registered folders; inaccessible files and SQLite query errors are skipped.
                 * @param query Cursor, limit, and filters for the page.
                 * @return Matching entries oldest first and an exhaustion flag; at least one entry is requested.
                 */
                Page page(
                    const Query& query)
                {
                    const std::size_t limit = std::max<std::uint32_t>(query.limit, 1);
                    std::vector<Entry> found;
                    std::vector<Folder> folders;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        if (!_appFolder.empty())
                            folders.push_back(Folder{_appFolder, _app});
                        for (const auto& project : _projects)
                            folders.push_back(project.second);
                    }
                    for (const auto& folder : folders)
                        selectFolder(folder, query, limit + 1, found);
                    std::sort(found.begin(), found.end(),
                        [](const Entry& a, const Entry& b) { return a.arrivedUs > b.arrivedUs; });
                    Page result;
                    result.exhausted = found.size() <= limit;
                    if (found.size() > limit)
                        found.resize(limit);
                    std::reverse(found.begin(), found.end());
                    result.entries = std::move(found);
                    return result;
                }
        };
    }
}

namespace fray
{
    class FrayManager;
    class ProjectManager;

    namespace logs
    {
        /**
         * @brief Owns capture, storage, and local queues for Engine logs.
         * Early diagnostics and later session writes need a shared lifetime without blocking other processes.
         * The manager retains its inbox and independent filing queues like a staffed records office.
         * See fray::FrayManager for project lifecycle and Console coordination.
         */
        class LogManager
        {
            friend class fray::FrayManager;

            /**
             * @brief Tracks a project's independent log queue and temporary buffers.
             * Project opening and renaming need ordered writes without blocking other projects.
             * The worker retains its pending entries like a project-specific filing desk.
             * See fray::logs::LogManager::persist for routing.
             */
            struct ProjectLogWorker
            {
                /** @brief Queue draining this project's log writes. */
                std::shared_ptr<threads::TaskQueue> queue = std::make_shared<threads::TaskQueue>();
                /** @brief Worker identifier in the shared thread manager. */
                threads::ThreadManager::Id thread = 0;
                /** @brief Whether the project session is being closed. */
                bool closing = false;
                /** @brief Opening tag or stable ID, guarded by the project routes mutex. */
                std::string identity;
                /** @brief Result of the queued log-close operation. */
                std::atomic<bool> closeReady{false};
                /** @brief Whether entries are held while the session opens. */
                bool opening = false;
                /** @brief Entries received while the session opens. */
                std::vector<Entry> duringOpening;
                /** @brief Whether entries are held during a folder rename. */
                bool renaming = false;
                /** @brief Entries captured while the log connection is suspended. */
                std::vector<Entry> duringRename;
                /** @brief Close held until the rename has resumed its log session. */
                std::function<void()> deferredClose;
            };

            /** @brief Optional early Engine log capture. */
            std::unique_ptr<log::EngineLogSink> _sink;
            /** @brief Persistent application and project sessions. */
            LogStore _store;
            /** @brief Worker for application log writes and history reads. */
            threads::ThreadManager::Id _thread = 0;
            /** @brief Whether this manager has started or shut down its application worker. */
            bool _started = false;
            /** @brief Whether the application log worker has been shut down. */
            bool _stopped = false;
            /** @brief Queue for application log writes and history reads. */
            std::shared_ptr<threads::TaskQueue> _queue = std::make_shared<threads::TaskQueue>();
            /** @brief Protects the project route maps. */
            std::mutex _projectMutex;
            /** @brief Routes opening tags and project IDs to log workers. */
            std::unordered_map<std::string, std::shared_ptr<ProjectLogWorker>> _projectRoutes;
            /** @brief Resolves registered project paths to log workers. */
            std::unordered_map<std::string, std::shared_ptr<ProjectLogWorker>> _projectPaths;
            /** @brief Project objects and their open log IDs, guarded by the application mutex. */
            std::unordered_map<ProjectManager*, std::string> _projectIds;
            /** @brief Connection to the application's recording path. */
            std::unique_ptr<log::EngineLogSink::Attachment> _attachment;

        public:
            /** @brief Whether to capture process-wide Engine logging. */
            enum class Capture
            {
                enabled,  /**< Capture Engine logs immediately. */
                disabled  /**< Record explicitly submitted entries without installing a global sink. */
            };

            /**
             * @brief Creates a log manager and optionally starts Engine capture immediately.
             * Standalone coordinators can record submitted entries without claiming the process-wide sink.
             * The selected capture mode opens an inbox when needed, like choosing whether to staff a public desk.
             * See fray::log::EngineLogSink for startup buffering.
             * @param capture Whether to install the global Engine log sink.
             */
            explicit LogManager(
                Capture capture = Capture::enabled)
            {
                if (capture == Capture::enabled)
                    _sink = std::make_unique<log::EngineLogSink>();
            }

            /**
             * @brief Selects the application session directory.
             * Application-level logs need a destination separate from project logs.
             * The store retains the folder like an address on the application filing cabinet.
             * See fray::logs::LogStore::setApplicationFolder for the storage operation.
             * @param folder Folder containing application log sessions.
             */
            void setApplicationFolder(
                const std::filesystem::path& folder)
            {
                _store.setApplicationFolder(folder);
            }

        private:
            /**
             * @brief Starts the application log worker.
             * Persistence and history must not block the Console or project workers.
             * The thread drains its own queue like a clerk assigned to the application filing desk.
             * See fray::logs::LogManager::stop for draining and joining the worker.
             * @param threads Registry that owns the worker thread.
             * @throws std::logic_error If the log manager has already started or stopped.
             */
            void start(
                threads::ThreadManager& threads)
            {
                if (_started || _stopped)
                    throw std::logic_error("LogManager cannot be restarted.");
                _started = true;
                _thread = threads.spawn("application-logs", [queue = _queue](threads::StopToken)
                {
                    queue->run();
                });
            }

            /**
             * @brief Connects early capture to the application's recording path.
             * Buffered Engine lines need replay once the local workers are ready.
             * The attachment replays and retains the recorder like staffing the startup inbox.
             * See fray::log::EngineLogSink::Attachment for lifetime and replay guarantees.
             * @param recorder Recording function whose dependencies must outlive the attachment.
             */
            void attach(
                const log::EngineLogRecorder& recorder)
            {
                if (_sink)
                    _attachment = std::make_unique<log::EngineLogSink::Attachment>(*_sink, recorder);
            }

            /**
             * @brief Detaches capture and drains the application log worker.
             * Callbacks must stop before their dependencies and queued writes are released.
             * The manager closes the inbox, drains the queue, and joins its worker like closing a filing desk.
             * See fray::logs::LogManager::start for worker creation.
             * @param threads Registry containing the worker.
             */
            void stop(
                threads::ThreadManager& threads)
            {
                _stopped = true;
                _attachment.reset();
                _queue->shutdown();
                threads.join(_thread);
            }

            /**
             * @brief Assigns identity and arrival ordering to a log entry.
             * Persistence and Console delivery need to share the same prepared record.
             * The store stamps the entry like numbering a report before distributing copies.
             * See fray::logs::LogStore::prepare for validation and ordering.
             * @param entry Entry to prepare.
             * @return Prepared entry, or empty when preparation fails.
             */
            std::optional<Entry> prepare(
                Entry entry)
            {
                return _store.prepare(std::move(entry));
            }

            /**
             * @brief Reads a page from the application and project sessions.
             * Console history combines records from independent storage locations.
             * The store merges matching entries like collecting one page from several filing cabinets.
             * See fray::logs::LogManager::queueHistory for ordered asynchronous submission.
             * @param query Page filters and cursor.
             * @return Merged page of matching entries.
             */
            Page page(
                const Query& query)
            {
                return _store.page(query);
            }

            /**
             * @brief Queues a history task after prior writes on each project log worker.
             * History must include accepted project writes without blocking the message thread.
             * Independent barriers submit the task to the application queue like collecting desk stamps.
             * See fray::logs::LogManager::page for reading the resulting history.
             * @param task History work to execute on the application log worker.
             */
            void queueHistory(
                std::function<void()> task)
            {
                auto remaining = std::make_shared<std::atomic<std::size_t>>(1);
                const auto completed = [queue = _queue, task = std::move(task), remaining]
                {
                    if (remaining->fetch_sub(1) == 1 && !queue->post(task))
                        std::fprintf(stderr, "Cannot queue log page request: application log worker is shutting down.\n");
                };
                {
                    std::lock_guard<std::mutex> lock(_projectMutex);
                    std::unordered_set<ProjectLogWorker*> seen;
                    for (const auto& route : _projectRoutes)
                    {
                        if (!seen.insert(route.second.get()).second)
                            continue;
                        ++*remaining;
                        if (!route.second->queue->post(completed))
                        {
                            std::fprintf(stderr, "Cannot queue project log history barrier: worker is shutting down.\n");
                            completed();
                        }
                    }
                }
                completed();
            }

            /**
             * @brief Registers a temporary route before a project starts opening.
             * Early project entries need a destination before the stable project identity exists.
             * The manager registers its tag and path like opening a temporary project file.
             * See fray::logs::LogManager::openProject for resolving the route.
             * @param tag Temporary opening identity.
             * @param path Normalized project path.
             * @param worker Project's log worker.
             */
            void beginProject(
                const std::string& tag,
                const std::string& path,
                const std::shared_ptr<ProjectLogWorker>& worker)
            {
                _store.beginOpening(tag);
                std::lock_guard<std::mutex> lock(_projectMutex);
                worker->identity = tag;
                _projectRoutes.emplace(tag, worker);
                _projectPaths[path] = worker;
            }

            /**
             * @brief Registers the stable identity and starts buffering while its session opens.
             * Concurrent entries must not reach a project session before it is ready.
             * A queued marker and route update reserve the filing desk like replacing a temporary label.
             * See fray::logs::LogManager::openProject for opening and releasing the buffered entries.
             * The caller holds the application mutex for project identity tracking.
             * @param project Registered project.
             * @param id Stable project identity.
             * @param worker Project's log worker.
             * @throws std::runtime_error If the opening marker cannot be queued.
             */
            void registerProject(
                ProjectManager* project,
                const std::string& id,
                const std::shared_ptr<ProjectLogWorker>& worker)
            {
                std::lock_guard<std::mutex> lock(_projectMutex);
                if (!worker->queue->post([worker] { worker->opening = true; }))
                    throw std::runtime_error("Cannot queue project log opening: project log worker is shutting down.");
                _projectIds[project] = id;
                worker->identity = id;
                _projectRoutes[id] = worker;
            }

            /**
             * @brief Opens a project session and releases entries buffered during opening.
             * Project logs must remain ordered and fall back to application storage if opening fails.
             * The worker flushes its pending reports after the session is ready, like reopening a filing desk.
             * See fray::logs::LogManager::registerProject for the queued opening marker.
             * @param worker Project's log worker.
             * @param id Stable project identity.
             * @param folder Project working folder.
             * @param tag Temporary opening identity.
             */
            void openProject(
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::string& id,
                const std::filesystem::path& folder,
                const std::string& tag)
            {
                try
                {
                    _store.openProject(id, folder, tag);
                }
                catch (const std::exception&)
                {
                    if (!worker->queue->post([this, worker, id, tag]
                    {
                        try
                        {
                            _store.discardOpening(tag);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(stderr, "Cannot discard opening logs: %s\n", error.what());
                        }
                        for (const auto& entry : worker->duringOpening)
                        {
                            try
                            {
                                auto fallback = entry;
                                if (fallback.project == tag)
                                    fallback.project = id;
                                _store.persistApplication(fallback);
                            }
                            catch (const std::exception& error)
                            {
                                std::fprintf(stderr, "Cannot store buffered project log: %s\n", error.what());
                            }
                        }
                        worker->duringOpening.clear();
                        worker->opening = false;
                    }))
                        std::fprintf(stderr, "Cannot release buffered project logs: project log worker is shutting down.\n");
                    throw;
                }
                if (!worker->queue->post([this, worker]
                {
                    for (const auto& entry : worker->duringOpening)
                    {
                        try
                        {
                            _store.persist(entry);
                        }
                        catch (const std::exception& error)
                        {
                            std::fprintf(stderr, "Cannot store buffered project log: %s\n", error.what());
                        }
                    }
                    worker->duringOpening.clear();
                    worker->opening = false;
                }))
                    std::fprintf(stderr, "Cannot release buffered project logs: project log worker is shutting down.\n");
            }

            /**
             * @brief Removes a retired project's routes and joins its log worker.
             * A retired worker must no longer receive writes and must finish its queued work.
             * The manager removes its addresses before draining its queue like closing a filing desk.
             * See fray::logs::LogManager::beginProject for registration.
             * @param worker Project's log worker.
             * @param threads Registry containing the worker.
             */
            void retireProject(
                const std::shared_ptr<ProjectLogWorker>& worker,
                threads::ThreadManager& threads)
            {
                {
                    std::lock_guard<std::mutex> lock(_projectMutex);
                    for (auto it = _projectRoutes.begin(); it != _projectRoutes.end();)
                        if (it->second == worker)
                            it = _projectRoutes.erase(it);
                        else
                            ++it;
                    for (auto it = _projectPaths.begin(); it != _projectPaths.end();)
                        if (it->second == worker)
                            it = _projectPaths.erase(it);
                        else
                            ++it;
                }
                worker->queue->shutdown();
                threads.join(worker->thread);
            }

            /**
             * @brief Queues a project log close and then invokes its local continuation.
             * Project packaging must follow queued log writes and any in-progress rename.
             * The worker closes the session or defers it until the rename finishes like clearing a filing desk.
             * See fray::logs::LogManager::openProject for opening a session.
             * The caller holds the project's rename mutex.
             * @param worker Project's log worker.
             * @param id Stable project identity.
             * @param continuation Local work to submit after the close attempt.
             * @return True when the close was queued; false if the log worker is stopped.
             */
            bool queueProjectClose(
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::string& id,
                std::function<void()> continuation)
            {
                worker->closeReady = false;
                std::lock_guard<std::mutex> lock(_projectMutex);
                worker->closing = true;
                auto close = [this, worker, id, continuation = std::move(continuation)]
                {
                    bool closed = false;
                    try
                    {
                        closed = _store.closeProject(id);
                    }
                    catch (const std::exception& error)
                    {
                        std::fprintf(stderr, "Cannot close project log: %s\n", error.what());
                    }
                    if (!closed)
                    {
                        std::lock_guard<std::mutex> lock(_projectMutex);
                        worker->closing = false;
                    }
                    worker->closeReady = closed;
                    continuation();
                };
                const bool posted = worker->queue->post([worker, close = std::move(close)]
                {
                    if (worker->renaming)
                        worker->deferredClose = close;
                    else
                        close();
                });
                if (!posted)
                    worker->closing = false;
                return posted;
            }

            /**
             * @brief Queues rename coordination unless the project log is closing.
             * Rename and close submissions must be serialized without waiting on the project worker.
             * The manager checks the route state and posts the local task like reserving a filing desk.
             * See fray::logs::LogManager::suspendProject for beginning the move.
             * @param worker Project's log worker.
             * @param task Rename coordination to run on the log worker.
             * @return True when queued, or false if closing or stopped.
             */
            bool queueProjectRename(
                const std::shared_ptr<ProjectLogWorker>& worker,
                std::function<void()> task)
            {
                std::lock_guard<std::mutex> lock(_projectMutex);
                return !worker->closing && worker->queue->post(std::move(task));
            }

            /**
             * @brief Suspends a project's log session for a folder rename.
             * The log connection must release the old location while retaining incoming entries.
             * The worker marks the rename and suspends the store like closing a journal before moving it.
             * See fray::logs::LogManager::resumeProject for reopening the session.
             * @param worker Project's log worker.
             * @param id Stable project identity.
             * @return True when the session was suspended.
             */
            bool suspendProject(
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::string& id)
            {
                worker->renaming = true;
                bool suspended = false;
                try
                {
                    suspended = _store.suspendProject(id);
                }
                catch (const std::exception& error)
                {
                    std::fprintf(stderr, "Cannot suspend project log: %s\n", error.what());
                }
                if (!suspended)
                    worker->renaming = false;
                return suspended;
            }

            /**
             * @brief Resumes a renamed project's session and flushes entries held during the move.
             * Log records must follow the project folder or fall back to application storage on failure.
             * The worker reopens the session and empties its buffer like reopening a moved filing desk.
             * See fray::logs::LogStore::moveProject for the session move.
             * @param worker Project's log worker.
             * @param id Stable project identity.
             * @param folder Final project working folder.
             * @return True when the session and every buffered write completed without exceptions.
             */
            bool resumeProject(
                const std::shared_ptr<ProjectLogWorker>& worker,
                const std::string& id,
                const std::filesystem::path& folder)
            {
                bool resumed = false;
                try
                {
                    resumed = _store.moveProject(id, folder);
                }
                catch (const std::exception& error)
                {
                    std::fprintf(stderr, "Cannot resume project log after rename: %s\n", error.what());
                }
                bool success = resumed;
                for (const auto& entry : worker->duringRename)
                    try
                    {
                        if (resumed)
                            _store.persist(entry);
                        else
                            _store.persistApplication(entry);
                    }
                    catch (const std::exception& error)
                    {
                        std::fprintf(stderr, "Cannot store log entry after rename: %s\n", error.what());
                        success = false;
                    }
                worker->duringRename.clear();
                worker->renaming = false;
                return success;
            }

            /**
             * @brief Releases a project close deferred while its log was being renamed.
             * A close accepted during the move must run after rename completion is reported.
             * The worker takes and invokes the pending local continuation like finishing a delayed work order.
             * See fray::logs::LogManager::queueProjectClose for deferral.
             * @param worker Project's log worker.
             */
            void releaseDeferredClose(
                const std::shared_ptr<ProjectLogWorker>& worker)
            {
                auto close = std::move(worker->deferredClose);
                if (close)
                    close();
            }

            /**
             * @brief Queues a prepared entry on its project worker or the application worker.
             * Project logs and application logs must progress independently.
             * The manager selects a project route and buffers opening or rename entries like sorting reports.
             * See fray::logs::LogStore::prepare for assigning an entry identity.
             * @param entry Prepared entry to persist.
             */
            void persist(
                const Entry& entry)
            {
                if (!entry.project.empty())
                {
                    std::lock_guard<std::mutex> lock(_projectMutex);
                    const auto found = _projectRoutes.find(entry.project);
                    if (found != _projectRoutes.end() && !found->second->closing)
                    {
                        const auto worker = found->second;
                        if (!worker->queue->post([this, entry, worker]
                        {
                            if (worker->opening)
                                worker->duringOpening.push_back(entry);
                            else if (worker->renaming)
                                worker->duringRename.push_back(entry);
                            else
                                _store.persist(entry);
                        }))
                            std::fprintf(stderr, "Cannot queue project log entry: project log worker is shutting down.\n");
                        return;
                    }
                }
                if (!_queue->post([this, entry] { _store.persistApplication(entry); }))
                    std::fprintf(stderr, "Cannot queue log entry: application log worker is shutting down.\n");
            }
        };
    }
}

#endif
