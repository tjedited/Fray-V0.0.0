/* log_store.hpp */

#ifndef _FRAY_LOG_STORE_HPP_
#define _FRAY_LOG_STORE_HPP_

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include <sqlite3.h>

namespace fray
{
    namespace logs
    {
        // One line of any process's log. arrivedUs is microseconds since the Unix epoch, assigned by the store
        // and never repeated, so it is both the sort order and the paging cursor.
        struct Entry
        {
            std::uint64_t arrivedUs = 0;
            int process = 0;
            std::string level;
            std::uint32_t thread = 0;
            // The project's id. Empty means the application.
            std::string project;
            std::string text;
        };

        struct Query
        {
            // 0 means the newest entries.
            std::uint64_t beforeUs = 0;
            std::uint32_t limit = 100;
            std::vector<int> processes;
            std::vector<std::string> levels;
            bool filterProject = false;
            std::string project;
            std::string contains;
        };

        struct Page
        {
            // Oldest first.
            std::vector<Entry> entries;
            bool exhausted = true;
        };

        // Every session writes its own SQLite file, kept forever. Application entries go to the folder next to the
        // Engine; a project's entries go to the logs folder inside its working folder. A page spans all of them.
        class LogStore
        {
            private:
                struct Database
                {
                    sqlite3* db = nullptr;
                    ~Database()
                    {
                        if (db)
                            sqlite3_close(db);
                    }
                };
                struct Folder
                {
                    std::filesystem::path path;
                    std::shared_ptr<Database> session;
                };

                std::mutex _mutex;
                std::filesystem::path _appFolder;
                std::map<std::string, Folder> _projects;
                std::shared_ptr<Database> _app;
                std::uint64_t _last = 0;

                static std::uint64_t nowUs()
                {
                    using namespace std::chrono;
                    return static_cast<std::uint64_t>(
                        duration_cast<microseconds>(system_clock::now().time_since_epoch()).count());
                }

                static std::shared_ptr<Database> create(
                    const std::filesystem::path& folder,
                    std::uint64_t stamp)
                {
                    std::error_code error;
                    std::filesystem::create_directories(folder, error);
                    if (error)
                        return nullptr;
                    auto database = std::make_shared<Database>();
                    const auto file = folder / ("session-" + std::to_string(stamp) + ".sqlite");
                    if (sqlite3_open(file.string().c_str(), &database->db) != SQLITE_OK)
                        return nullptr;
                    // Some SQLite builds (Apple's) keep the -wal and -shm files after the last connection closes.
                    int persist = 0;
                    sqlite3_file_control(database->db, "main", SQLITE_FCNTL_PERSIST_WAL, &persist);
                    sqlite3_exec(database->db, "PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;", nullptr, nullptr, nullptr);
                    const char* schema =
                        "CREATE TABLE IF NOT EXISTS log("
                        "arrived_us INTEGER PRIMARY KEY, process INTEGER NOT NULL, level TEXT NOT NULL,"
                        "thread INTEGER NOT NULL, project TEXT NOT NULL, text TEXT NOT NULL);";
                    if (sqlite3_exec(database->db, schema, nullptr, nullptr, nullptr) != SQLITE_OK)
                        return nullptr;
                    return database;
                }

                static void insert(
                    Database& database,
                    const Entry& entry)
                {
                    sqlite3_stmt* statement = nullptr;
                    if (sqlite3_prepare_v2(database.db,
                            "INSERT INTO log(arrived_us,process,level,thread,project,text) VALUES(?,?,?,?,?,?);",
                            -1, &statement, nullptr) != SQLITE_OK)
                        return;
                    sqlite3_bind_int64(statement, 1, static_cast<sqlite3_int64>(entry.arrivedUs));
                    sqlite3_bind_int(statement, 2, entry.process);
                    sqlite3_bind_text(statement, 3, entry.level.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int64(statement, 4, entry.thread);
                    sqlite3_bind_text(statement, 5, entry.project.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_bind_text(statement, 6, entry.text.c_str(), -1, SQLITE_TRANSIENT);
                    sqlite3_step(statement);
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

                // The newest entries matching the query in one database file, newest first.
                static void select(
                    sqlite3* db,
                    const Query& query,
                    std::size_t count,
                    std::vector<Entry>& out)
                {
                    std::string sql = "SELECT arrived_us,process,level,thread,project,text FROM log WHERE 1=1";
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
                        return;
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
                    while (sqlite3_step(statement) == SQLITE_ROW)
                    {
                        Entry entry;
                        entry.arrivedUs = static_cast<std::uint64_t>(sqlite3_column_int64(statement, 0));
                        entry.process = sqlite3_column_int(statement, 1);
                        entry.level = reinterpret_cast<const char*>(sqlite3_column_text(statement, 2));
                        entry.thread = static_cast<std::uint32_t>(sqlite3_column_int64(statement, 3));
                        entry.project = reinterpret_cast<const char*>(sqlite3_column_text(statement, 4));
                        entry.text = reinterpret_cast<const char*>(sqlite3_column_text(statement, 5));
                        out.push_back(std::move(entry));
                    }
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
                        const auto stamp = std::strtoull(name.c_str() + 8, nullptr, 10);
                        // A session cannot hold entries older than its own start.
                        if (query.beforeUs && stamp >= query.beforeUs)
                            continue;
                        std::shared_ptr<Database> live = folder.session;
                        if (live && live->db && sqlite3_db_filename(live->db, "main") &&
                            std::filesystem::path(sqlite3_db_filename(live->db, "main")).filename() == path.filename())
                        {
                            select(live->db, query, count, out);
                            continue;
                        }
                        // A closed session is never written again, so open it immutable: no -wal or -shm is needed or created.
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
                // The folder for application entries, which are also where a project's go if it has no folder yet.
                void setApplicationFolder(
                    const std::filesystem::path& folder)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _appFolder = folder;
                    _app.reset();
                }

                // A project's entries go to <working folder>/logs/. A new file starts each time one is opened.
                void openProject(
                    const std::string& id,
                    const std::filesystem::path& workingFolder)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    Folder folder;
                    folder.path = workingFolder / "logs";
                    folder.session = create(folder.path, _last = std::max(_last + 1, nowUs()));
                    _projects[id] = std::move(folder);
                }

                void closeProject(
                    const std::string& id)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _projects.erase(id);
                }

                // Stamps and writes the entry, and returns it as stored.
                Entry write(
                    Entry entry)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    entry.arrivedUs = _last = std::max(_last + 1, nowUs());
                    const auto project = _projects.find(entry.project);
                    if (!entry.project.empty() && project != _projects.end() && project->second.session)
                    {
                        insert(*project->second.session, entry);
                        return entry;
                    }
                    if (!_app && !_appFolder.empty())
                        _app = create(_appFolder, entry.arrivedUs);
                    if (_app)
                        insert(*_app, entry);
                    return entry;
                }

                // The newest entries before the cursor, across the application and every open project, oldest first.
                Page page(
                    const Query& query)
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    const std::size_t limit = std::max<std::uint32_t>(query.limit, 1);
                    std::vector<Entry> found;
                    if (!_appFolder.empty())
                    {
                        Folder app;
                        app.path = _appFolder;
                        app.session = _app;
                        selectFolder(app, query, limit + 1, found);
                    }
                    for (const auto& project : _projects)
                        selectFolder(project.second, query, limit + 1, found);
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
