#ifndef FRAY_LOGS_LOG_STORE_HPP
#define FRAY_LOGS_LOG_STORE_HPP

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <sqlite3.h>

#include "../errors.hpp"
#include "../uid.hpp"
#include "log.hpp"

namespace fray
{

    namespace logs
    {
        enum class LogSourceKind : F_uchar
        {
            application,
            project,
            plugin
        };

        struct LogSource
        {
            LogSourceKind kind = LogSourceKind::application;
            std::string id;

            F_bool operator==(
                const LogSource& other) const
            {
                return kind == other.kind && id == other.id;
            }

            F_bool operator<(
                const LogSource& other) const
            {
                return kind < other.kind || (kind == other.kind && id < other.id);
            }
        };

        struct Entry
        {

            std::string uid;

            std::uint64_t arrivedUs = 0;

            int process = 0;

            std::string level;

            std::uint32_t thread = 0;

            LogSource source;

            std::string text;

            int kind = 0;

            int destination = 0;

            std::uint64_t operation = 0;

            std::string refUid;

            bool consoleVisible = true;
        };

        struct Query
        {

            std::uint64_t beforeUs = 0;

            std::uint32_t limit = 100;

            std::vector<int> processes;

            std::vector<std::string> levels;

            std::optional<LogSource> source;

            std::string contains;

            bool consoleOnly = false;
        };

        struct Page
        {

            std::vector<Entry> entries;

            bool exhausted = true;
        };

        class LogStore
        {
            private:

                struct Database
                {

                    sqlite3* db = nullptr;

                    std::filesystem::path path;

                    std::mutex mutex;

                    F_err close()
                    {
                        std::lock_guard<std::mutex> lock(mutex);
                        if (!db)
                            return errors::NONE;
                        const int result = sqlite3_close(db);
                        if (result != SQLITE_OK)
                        {
                            stdoutError("Cannot close log database: %s", sqlite3_errmsg(db));
                            return errors::FAILED_CLOSE_STORE;
                        }
                        db = nullptr;
                        return errors::NONE;
                    }

                    ~Database()
                    {
                        close();
                    }
                };

                struct Folder
                {

                    std::filesystem::path path;

                    std::shared_ptr<Database> session;
                };

                std::mutex _mutex;

                std::filesystem::path _appFolder;

                std::map<LogSource, Folder> _sources;

                std::map<LogSource, std::vector<Entry>> _opening;

                std::map<LogSource, LogSource> _resolvedOpening;

                std::shared_ptr<Database> _app;

                std::atomic<std::uint64_t> _last{0};

                static std::uint64_t nowUs()
                {
                    using namespace std::chrono;
                    return static_cast<std::uint64_t>(
                        duration_cast<microseconds>(system_clock::now().time_since_epoch()).count());
                }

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
                        "thread INTEGER NOT NULL, source_kind INTEGER NOT NULL, source_id TEXT NOT NULL, text TEXT NOT NULL,"
                        "kind INTEGER NOT NULL DEFAULT 0, destination INTEGER NOT NULL DEFAULT 0,"
                        "operation INTEGER NOT NULL DEFAULT 0, ref_uid TEXT NOT NULL DEFAULT '',"
                        "console_visible INTEGER NOT NULL DEFAULT 1);";
                    if (sqlite3_exec(database->db, schema, nullptr, nullptr, nullptr) != SQLITE_OK)
                        return nullptr;
                    sqlite3_stmt* check = nullptr;
                    if (sqlite3_prepare_v2(database->db,
                                           "SELECT console_visible,source_kind,source_id FROM log LIMIT 0;",
                                           -1, &check, nullptr) != SQLITE_OK)
                    {
                        stdoutError("Cannot open log session: %s", sqlite3_errmsg(database->db));
                        sqlite3_finalize(check);
                        return nullptr;
                    }
                    sqlite3_finalize(check);
                    return database;
                }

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

                static void insert(
                    Database& database,
                    const Entry& entry)
                {
                    std::lock_guard<std::mutex> lock(database.mutex);
                    if (!database.db)
                    {
                        stdoutError("Cannot write log entry: session is closed.");
                        return;
                    }
                    sqlite3_stmt* statement = nullptr;
                    if (sqlite3_prepare_v2(database.db,
                            "INSERT INTO log(arrived_us,uid,process,level,thread,source_kind,source_id,text,kind,destination,operation,ref_uid,console_visible) "
                            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?);",
                            -1, &statement, nullptr) != SQLITE_OK)
                    {
                        stdoutError("Cannot prepare log entry: %s", sqlite3_errmsg(database.db));
                        return;
                    }
                    sqlite3_bind_int64(statement, 1, static_cast<sqlite3_int64>(entry.arrivedUs));
                    sqlite3_bind_text(statement, 2, entry.uid.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 3, entry.process);
                    sqlite3_bind_text(statement, 4, entry.level.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int64(statement, 5, entry.thread);
                    sqlite3_bind_int(statement, 6, static_cast<int>(entry.source.kind));
                    sqlite3_bind_text(statement, 7, entry.source.id.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_text(statement, 8, entry.text.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 9, entry.kind);
                    sqlite3_bind_int(statement, 10, entry.destination);
                    sqlite3_bind_int64(statement, 11, static_cast<sqlite3_int64>(entry.operation));
                    sqlite3_bind_text(statement, 12, entry.refUid.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int(statement, 13, entry.consoleVisible ? 1 : 0);
                    if (sqlite3_step(statement) != SQLITE_DONE)
                        stdoutError("Cannot write log entry: %s", sqlite3_errmsg(database.db));
                    sqlite3_finalize(statement);
                }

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

                static void select(
                    sqlite3* db,
                    const Query& query,
                    std::size_t count,
                    std::vector<Entry>& out)
                {
                    std::string sql = "SELECT arrived_us,uid,process,level,thread,source_kind,source_id,text,kind,destination,"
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
                    if (query.source)
                        sql += " AND source_kind = ? AND source_id = ?";
                    if (!query.contains.empty())
                        sql += " AND text LIKE ? ESCAPE '\\'";
                    sql += " ORDER BY arrived_us DESC LIMIT ?;";

                    sqlite3_stmt* statement = nullptr;
                    if (sqlite3_prepare_v2(db, sql.c_str(), -1, &statement, nullptr) != SQLITE_OK)
                    {
                        stdoutError("Cannot read log entries: %s", sqlite3_errmsg(db));
                        return;
                    }
                    int index = 1;
                    if (query.beforeUs)
                        sqlite3_bind_int64(statement, index++, static_cast<sqlite3_int64>(query.beforeUs));
                    for (const int process : query.processes)
                        sqlite3_bind_int(statement, index++, process);
                    for (const auto& level : query.levels)
                        sqlite3_bind_text(statement, index++, level.c_str(), -1, SQLITE_TRANSIENT);
                    if (query.source)
                    {
                        sqlite3_bind_int(statement, index++, static_cast<int>(query.source->kind));
                        sqlite3_bind_text(statement, index++, query.source->id.c_str(), -1, SQLITE_TRANSIENT);
                    }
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
                        entry.source.kind = static_cast<LogSourceKind>(sqlite3_column_int(statement, 5));
                        entry.source.id = reinterpret_cast<const char*>(sqlite3_column_text(statement, 6));
                        entry.text = reinterpret_cast<const char*>(sqlite3_column_text(statement, 7));
                        entry.kind = sqlite3_column_int(statement, 8);
                        entry.destination = sqlite3_column_int(statement, 9);
                        entry.operation = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 10));
                        entry.refUid = reinterpret_cast<const char*>(sqlite3_column_text(statement, 11));
                        entry.consoleVisible = sqlite3_column_int(statement, 12) != 0;
                        out.push_back(std::move(entry));
                    }
                    if (result != SQLITE_DONE)
                        stdoutError("Cannot read log entries: %s", sqlite3_errmsg(db));
                    sqlite3_finalize(statement);
                }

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
                        if (sqlite3_open_v2(uri.c_str(), &closed.db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nullptr) ==
                            SQLITE_OK)
                            select(closed.db, query, count, out);
                    }
                }

            public:

                void setApplicationFolder(
                    const std::filesystem::path& folder)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _appFolder = folder;
                    _app.reset();
                }

                void beginOpening(
                    const LogSource& openingSource)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _resolvedOpening.erase(openingSource);
                    _opening.try_emplace(openingSource);
                }

                void openSource(
                    const LogSource& source,
                    const std::filesystem::path& folderPath,
                    const LogSource& openingSource)
                {
                    Folder folder;
                    folder.path = folderPath;
                    folder.session = create(folder.path, nextStamp());
                    if (!folder.session)
                        stdoutWarn("Cannot open source log session in %s; using application log.",
                                    folder.path.string().c_str());
                    std::vector<Entry> buffered;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto held = _opening.find(openingSource);
                        if (held != _opening.end())
                        {
                            buffered = std::move(held->second);
                            _opening.erase(held);
                        }
                        _sources[source] = folder;
                        _resolvedOpening[openingSource] = source;
                    }
                    for (auto& entry : buffered)
                    {
                        entry.source = source;
                        if (folder.session)
                            insert(*folder.session, entry);
                        else
                            persistApplication(entry);
                    }
                }

                void discardOpening(
                    const LogSource& openingSource)
                {
                    {
                        std::vector<Entry> buffered;
                        {
                            std::lock_guard<std::mutex> lock(_mutex);
                            _resolvedOpening[openingSource] = LogSource{};
                            const auto held = _opening.find(openingSource);
                            if (held == _opening.end())
                                return;
                            buffered = std::move(held->second);
                            _opening.erase(held);
                        }
                        for (auto& entry : buffered)
                        {
                            entry.source = {};
                            persist(entry);
                        }
                    }
                }

                F_err suspendSource(
                    const LogSource& source)
                {
                    std::shared_ptr<Database> session;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _sources.find(source);
                        if (found != _sources.end())
                            session = found->second.session;
                    }
                    if (!session || session->close() == errors::NONE)
                        return errors::NONE;
                    return errors::FAILED_CLOSE_STORE;
                }

                F_err moveSource(
                    const LogSource& source,
                    const std::filesystem::path& folderPath)
                {
                    std::shared_ptr<Database> session;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _sources.find(source);
                        if (found == _sources.end() || !found->second.session)
                            return errors::NONE;
                        session = found->second.session;
                    }
                    if (session->close() != errors::NONE)
                        return errors::FAILED_CLOSE_STORE;
                    const auto file = folderPath / session->path.filename();
                    // Open and close once so the last connection removes the files, then keep writing.
                    openFile(file).reset();
                    auto reopened = openFile(file);
                    if (!reopened)
                        stdoutError("Cannot reopen source log session in %s.", folderPath.string().c_str());
                    const F_err result = reopened ? errors::NONE : errors::FAILED_OPEN_STORE;
                    std::lock_guard<std::mutex> lock(_mutex);
                    const auto found = _sources.find(source);
                    if (found != _sources.end() && found->second.session == session)
                    {
                        found->second.path = folderPath;
                        found->second.session = std::move(reopened);
                    }
                    return result;
                }

                F_err closeSource(
                    const LogSource& source)
                {
                    Folder folder;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto found = _sources.find(source);
                        if (found == _sources.end())
                            return errors::NONE;
                        folder = std::move(found->second);
                        _sources.erase(found);
                    }
                    if (folder.session && folder.session->close() != errors::NONE)
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        _sources.emplace(source, std::move(folder));
                        return errors::FAILED_CLOSE_STORE;
                    }
                    return errors::NONE;
                }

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
                            stdoutError("Cannot identify log entry: %s", error.what());
                            return std::nullopt;
                        }
                        catch (const std::bad_alloc& error)
                        {
                            stdoutError("Cannot identify log entry: %s", error.what());
                            return std::nullopt;
                        }
                    }
                    if (!identity::valid(entry.uid))
                    {
                        stdoutError("Cannot identify log entry: invalid UID.");
                        return std::nullopt;
                    }
                    entry.arrivedUs = nextStamp(entry.arrivedUs);
                    return entry;
                }

                void persist(
                    const Entry& original)
                {
                    Entry entry = original;
                    std::shared_ptr<Database> database;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto resolved = _resolvedOpening.find(entry.source);
                        if (resolved != _resolvedOpening.end())
                            entry.source = resolved->second;
                        const auto opening = _opening.find(entry.source);
                        if (opening != _opening.end())
                        {
                            opening->second.push_back(entry);
                            return;
                        }
                        const auto source = _sources.find(entry.source);
                        if (entry.source.kind != LogSourceKind::application &&
                            source != _sources.end() && source->second.session)
                            database = source->second.session;
                        else
                        {
                            if (!_app && !_appFolder.empty())
                                _app = create(_appFolder, entry.arrivedUs);
                            database = _app;
                            if (!database)
                                stdoutError("Cannot open application log session in %s.",
                                            _appFolder.string().c_str());
                        }
                    }
                    if (database)
                        insert(*database, entry);
                }

                void persistApplication(
                    const Entry& original)
                {
                    Entry entry = original;
                    std::shared_ptr<Database> database;
                    {
                        std::lock_guard<std::mutex> lock(_mutex);
                        const auto resolved = _resolvedOpening.find(entry.source);
                        if (resolved != _resolvedOpening.end())
                        {
                            entry.source = resolved->second;
                        }
                        if (!_app && !_appFolder.empty())
                            _app = create(_appFolder, entry.arrivedUs);
                        database = _app;
                        if (!database)
                            stdoutError("Cannot open application log session in %s.", _appFolder.string().c_str());
                    }
                    if (database)
                        insert(*database, entry);
                }

                std::optional<Entry> write(
                    Entry entry)
                {
                    auto prepared = prepare(std::move(entry));
                    if (prepared)
                        persist(*prepared);
                    return prepared;
                }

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
                        for (const auto& source : _sources)
                            folders.push_back(source.second);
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

#endif
