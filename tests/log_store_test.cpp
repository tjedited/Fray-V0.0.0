#include "../Engine/fray/logs/log_functions.hpp"

#include <cassert>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <thread>
#include <vector>

using fray::logs::Entry;
using fray::logs::LogSource;
using fray::logs::LogSourceKind;
using fray::logs::LogStore;
using fray::logs::Query;

static LogSource projectSource(
    const std::string& id)
{
    return {LogSourceKind::project, id};
}

static Entry entry(
    int process,
    const std::string& level,
    const std::string& sourceId,
    const std::string& text)
{
    Entry value;
    value.process = process;
    value.level = level;
    if (!sourceId.empty())
        value.source = projectSource(sourceId);
    value.text = text;
    return value;
}

int main()
{
    const auto root = std::filesystem::temp_directory_path() / "fray_log_store_test";
    std::filesystem::remove_all(root);
    std::string appUid;
    std::string projectUid;

    {
        const auto folder = root / "visibility" / "logs";
        {
            LogStore store;
            store.setApplicationFolder(folder);
            store.write(entry(1, "INF", "", "visible before"));
            auto hidden = entry(1, "INF", "", "log only");
            hidden.consoleVisible = false;
            store.write(std::move(hidden));
            store.write(entry(1, "INF", "", "visible after"));
            Query query;
            query.consoleOnly = true;
            query.limit = 1;
            auto page = store.page(query);
            assert(page.entries.size() == 1 && page.entries[0].text == "visible after" && !page.exhausted);
            query.beforeUs = page.entries[0].arrivedUs;
            page = store.page(query);
            assert(page.entries.size() == 1 && page.entries[0].text == "visible before" && page.exhausted);
        }
        LogStore reopened;
        reopened.setApplicationFolder(folder);
        const auto all = reopened.page(Query());
        assert(all.entries.size() == 3 && !all.entries[1].consoleVisible);
        Query visible;
        visible.consoleOnly = true;
        assert(reopened.page(visible).entries.size() == 2);
    }

    // Preparing an entry does not write it; the same identity and stamp are used when it is later persisted.
    {
        LogStore store;
        store.setApplicationFolder(root / "prepared" / "logs");
        const auto prepared = store.prepare(entry(1, "INF", "", "prepared independently"));
        assert(prepared && store.page(Query()).entries.empty());
        store.persist(*prepared);
        const auto page = store.page(Query());
        assert(page.entries.size() == 1 && page.entries[0].uid == prepared->uid);
        assert(page.entries[0].arrivedUs == prepared->arrivedUs);

        // Command and receipt rows keep what the Console needs to show them again.
        auto command = entry(1, "INF", "", "Command");
        command.kind = 2;
        command.destination = 4;
        command.operation = 7;
        command.refUid = "00112233445566778899aabbccddeeff";
        store.persist(*store.prepare(std::move(command)));
        const auto kinds = store.page(Query());
        assert(kinds.entries.size() == 2 && kinds.entries[0].kind == 0 && kinds.entries[0].refUid.empty());
        assert(kinds.entries[1].kind == 2 && kinds.entries[1].destination == 4 && kinds.entries[1].operation == 7 &&
               kinds.entries[1].refUid == "00112233445566778899aabbccddeeff");

        std::vector<std::vector<std::uint64_t>> stamps(4);
        std::vector<std::thread> writers;
        for (auto& values : stamps)
            writers.emplace_back([&store, &values]
            {
                for (int i = 0; i < 100; ++i)
                {
                    const auto value = store.prepare(entry(1, "INF", "", "concurrent"));
                    assert(value);
                    values.push_back(value->arrivedUs);
                }
            });
        for (auto& writer : writers)
            writer.join();
        std::set<std::uint64_t> unique;
        for (const auto& values : stamps)
            for (const auto stamp : values)
                assert(unique.insert(stamp).second);
        assert(unique.size() == 400);
    }

    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        store.openSource(projectSource("p1"), root / "Project" / "logs");
        auto invalid = entry(1, "INF", "", "invalid identity");
        invalid.uid = "not-a-uid";
        assert(!store.write(std::move(invalid)));
        for (int i = 0; i < 10; ++i)
        {
            auto value = entry(i % 2 ? 3 : 1, i == 4 ? "ERR" : "INF", i % 3 == 0 ? "p1" : "", "line " + std::to_string(i) + " 50%");
            if (i == 0)
                value.uid = "00112233445566778899aabbccddeeff";
            const auto stored = store.write(std::move(value));
            assert(stored);
            if (i == 0)
                projectUid = stored->uid;
            if (i == 1)
                appUid = stored->uid;
        }

        // Application and project lines come back as one list in arrival order, and project lines are in the project.
        Query all;
        all.limit = 100;
        const auto everything = store.page(all);
        assert(everything.entries.size() == 10 && everything.exhausted);
        for (std::size_t i = 0; i < 10; ++i)
            assert(everything.entries[i].text == "line " + std::to_string(i) + " 50%");
        std::set<std::string> identities;
        for (const auto& value : everything.entries)
        {
            assert(value.uid.size() == 32);
            assert(identities.insert(value.uid).second);
        }
        assert(everything.entries[0].uid == "00112233445566778899aabbccddeeff");
        assert(everything.entries[1].uid == appUid);
        assert(std::filesystem::exists(root / "Project" / "logs"));
        assert(std::filesystem::exists(root / "logs"));

        // Chunks walk backwards from the cursor.
        Query chunk;
        chunk.limit = 4;
        auto page = store.page(chunk);
        assert(page.entries.size() == 4 && !page.exhausted && page.entries.front().text == "line 6 50%");
        chunk.beforeUs = page.entries.front().arrivedUs;
        page = store.page(chunk);
        assert(page.entries.size() == 4 && page.entries.front().text == "line 2 50%");
        chunk.beforeUs = page.entries.front().arrivedUs;
        page = store.page(chunk);
        assert(page.entries.size() == 2 && page.exhausted);

        Query filter;
        filter.levels = {"ERR"};
        assert(store.page(filter).entries.size() == 1);
        filter = Query();
        filter.processes = {3};
        assert(store.page(filter).entries.size() == 5);
        filter = Query();
        filter.source = projectSource("p1");
        assert(store.page(filter).entries.size() == 4);
        filter = Query();
        filter.contains = "line 7 50%";
        assert(store.page(filter).entries.size() == 1);
        filter.contains = "%";
        assert(store.page(filter).entries.size() == 10);
    }

    // A later session starts a fresh file, and the old one is still reachable.
    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        store.write(entry(1, "INF", "", "second session"));
        Query all;
        const auto page = store.page(all);
        assert(page.entries.size() >= 6 && page.entries.back().text == "second session");
        store.openSource(projectSource("p1"), root / "Project" / "logs");
        Query projectHistory;
        projectHistory.source = projectSource("p1");
        const auto previousProject = store.page(projectHistory);
        assert(previousProject.entries.size() == 4 && previousProject.exhausted);
        const auto combined = store.page(all);
        assert(combined.entries.size() == 11 && combined.entries.back().text == "second session");
        assert(combined.entries[0].uid == projectUid && combined.entries[1].uid == appUid);
        std::size_t files = 0;
        for (const auto& item : std::filesystem::directory_iterator(root / "logs"))
            if (item.path().extension() == ".sqlite")
                ++files;
        assert(files == 2);
        store.openSource(projectSource("p2"), root / "Closed" / "logs");
        store.write(entry(1, "INF", "p2", "closing"));
        const auto fallback = store.prepare(entry(1, "INF", "p2", "post-barrier"));
        assert(fallback);
        store.persistApplication(*fallback);
        assert(store.closeSource(projectSource("p2")) == fray::errors::NONE);
        Query fallbackQuery;
        fallbackQuery.source = projectSource("p2");
        const auto fallbackPage = store.page(fallbackQuery);
        assert(fallbackPage.entries.size() == 1 && fallbackPage.entries[0].uid == fallback->uid);
        for (const auto& item : std::filesystem::directory_iterator(root / "Closed" / "logs"))
            assert(item.path().extension() == ".sqlite");
    }

    // Lines logged while a project opens are held, then written to its log once its id is known.
    {
        fray::logs::LogManager manager;
        manager.setApplicationFolder(root / "logs");
        manager.start();
        const auto openingSource = projectSource("opening:1");
        const auto failedOpeningSource = projectSource("opening:2");
        const auto stable = projectSource("p3");
        manager.beginSource(openingSource);
        manager.beginSource(failedOpeningSource);
        const auto opening = manager.prepare(entry(1, "INF", "opening:1", "opening line"));
        assert(opening);
        manager.persist(*opening);
        manager.startSource(openingSource, "opening");
        manager.registerSource(stable, openingSource);
        manager.persist(manager.prepare(entry(1, "INF", "p3", "registered line")).value());
        manager.openSource(stable, root / "Opened" / "logs");
        manager.persist(manager.prepare(entry(1, "INF", "opening:1", "late opening line")).value());
        manager.persist(manager.prepare(entry(1, "INF", "opening:2", "failed line")).value());
        manager.discardOpening(failedOpeningSource);
        manager.persist(manager.prepare(entry(1, "INF", "opening:2", "late failed line")).value());
        manager.retireSource(failedOpeningSource);
        manager.requestSourceStop(openingSource);
        manager.joinSource(stable);
        manager.stop();
        Query mine;
        mine.source = openingSource;
        const auto page = manager.page(mine);
        assert(page.entries.size() == 3 && page.entries[0].text == "opening line");
        assert(page.entries[0].uid == opening->uid && page.entries[0].arrivedUs == opening->arrivedUs);
        assert(page.entries[1].text == "registered line");
        assert(page.entries[2].text == "late opening line");
        for (const auto& line : page.entries) assert(line.source == stable);
        mine.beforeUs = page.entries[0].arrivedUs + 1;
        assert(manager.page(mine).entries.size() == 1);
        Query all;
        bool failedKept = false, lateFailedKept = false;
        for (const auto& line : manager.page(all).entries)
        {
            failedKept = failedKept || (line.text == "failed line" &&
                line.source.kind == LogSourceKind::application);
            lateFailedKept = lateFailedKept || (line.text == "late failed line" &&
                line.source.kind == LogSourceKind::application);
        }
        assert(failedKept && lateFailedKept);
        assert(manager.closeSource(openingSource) == fray::errors::NONE);
    }

    // A closed worker can outlive the stable key, but must never retire its replacement.
    {
        fray::logs::LogManager manager;
        const auto first = projectSource("opening:first");
        const auto second = projectSource("opening:second");
        const auto stable = projectSource("reopened");
        manager.beginSource(first);
        manager.startSource(first, "first");
        manager.registerSource(stable, first);
        manager.openSource(stable, root / "Reopened" / "logs");
        manager.beginSource(second);
        manager.startSource(second, "second");
        bool rejectedDuplicate = false;
        try { manager.registerSource(stable, second); }
        catch (const std::logic_error&) { rejectedDuplicate = true; }
        assert(rejectedDuplicate);
        assert(manager.queueSourceClose(first, [] {}));
        manager.requestSourceStop(first);
        manager.joinSource(first);
        assert(manager.sourceCloseReady(first));
        manager.registerSource(stable, second);
        manager.openSource(stable, root / "Reopened" / "logs");
        manager.retireSource(first);
        assert(manager.sourceRunning(stable));
        manager.persist(manager.prepare(entry(1, "INF", second.id, "new session")).value());
        manager.retireSource(second);
        Query query;
        query.source = stable;
        const auto page = manager.page(query);
        assert(page.entries.size() == 1 && page.entries.front().text == "new session");
    }

    // A folder renamed from outside moves the open session file; closing must still remove its -wal and -shm.
    {
        LogStore store;
        store.openSource(projectSource("p3"), root / "BeforeRename" / "logs");
        Query mine;
        mine.source = projectSource("p3");
        store.write(entry(1, "INF", "p3", "before rename"));
        assert(store.suspendSource(projectSource("p3")) == fray::errors::NONE);
        std::filesystem::rename(root / "BeforeRename", root / "Renamed");
        assert(store.moveSource(projectSource("p3"), root / "Renamed" / "logs") == fray::errors::NONE);
        store.write(entry(1, "INF", "p3", "after rename"));
        assert(store.page(mine).entries.size() == 2);
        assert(store.closeSource(projectSource("p3")) == fray::errors::NONE);
        for (const auto& item : std::filesystem::directory_iterator(root / "Renamed" / "logs"))
            assert(item.path().extension() == ".sqlite");
    }

    // A failed session reopen is reported and later entries fall back to the application log.
    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        store.openSource(projectSource("p5"), root / "MoveFailure" / "logs");
        assert(store.moveSource(projectSource("p5"), root / "MissingFolder" / "logs") ==
               fray::errors::FAILED_OPEN_STORE);
        store.write(entry(1, "INF", "p5", "rename reopen fallback"));
        Query query;
        query.source = projectSource("p5");
        const auto page = store.page(query);
        assert(page.entries.size() == 1 && page.entries[0].text == "rename reopen fallback");
    }

    // Opening lines fall back to the application log if a project log directory cannot be created.
    {
        fray::logs::LogManager manager;
        manager.setApplicationFolder(root / "logs");
        const auto blocked = root / "not-a-directory";
        std::ofstream(blocked) << "file";
        const auto openingSource = projectSource("opening:failure");
        manager.beginSource(openingSource);
        manager.startSource(openingSource, "fallback");
        const auto line = entry(1, "INF", openingSource.id, "project opening fallback");
        manager.persist(manager.prepare(line).value());
        manager.registerSource(projectSource("p4"), openingSource);
        manager.openSource(openingSource, blocked);
        manager.retireSource(openingSource);
        Query query;
        query.source = projectSource("p4");
        const auto page = manager.page(query);
        assert(page.entries.size() == 1 && page.entries[0].text == "project opening fallback");
    }

    // With the store gone, the application folder has no -wal or -shm files left either.
    for (const auto& item : std::filesystem::directory_iterator(root / "logs"))
        assert(item.path().extension() == ".sqlite");

    // A session that never closed cleanly keeps its rows in a -wal file; they must still be readable.
    {
        const auto folder = root / "crashed" / "logs";
        std::filesystem::create_directories(folder);
        const auto live = root / "crashed" / "live.sqlite";
        sqlite3* db = nullptr;
        assert(sqlite3_open(live.string().c_str(), &db) == SQLITE_OK);
        assert(sqlite3_exec(db, "PRAGMA journal_mode=WAL;"
            "CREATE TABLE log(arrived_us INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, process INTEGER NOT NULL, level TEXT NOT NULL,"
            "thread INTEGER NOT NULL, source_kind INTEGER NOT NULL, source_id TEXT NOT NULL, text TEXT NOT NULL, kind INTEGER NOT NULL DEFAULT 0,"
            "destination INTEGER NOT NULL DEFAULT 0, operation INTEGER NOT NULL DEFAULT 0, ref_uid TEXT NOT NULL DEFAULT '',"
            "console_visible INTEGER NOT NULL DEFAULT 1);"
            "INSERT INTO log VALUES(1,'u',0,'INF',0,0,'','left in the wal',0,0,0,'',1);", nullptr, nullptr, nullptr) == SQLITE_OK);
        // Copy while the connection is open, as a killed process would leave it.
        std::filesystem::copy_file(live, folder / "session-1.sqlite");
        std::filesystem::copy_file(live.string() + "-wal", (folder / "session-1.sqlite").string() + "-wal");
        sqlite3_close(db);
        LogStore store;
        store.setApplicationFolder(folder);
        const auto page = store.page(Query());
        assert(page.entries.size() == 1 && page.entries[0].text == "left in the wal");
        Query visible;
        visible.consoleOnly = true;
        assert(store.page(visible).entries.size() == 1);
    }

    // Source category is part of identity, so equal IDs route and filter independently.
    {
        LogStore store;
        store.setApplicationFolder(root / "same-id" / "application");
        const LogSource project{LogSourceKind::project, "shared"};
        const LogSource plugin{LogSourceKind::plugin, "shared"};
        store.openSource(project, root / "same-id" / "projects" / "logs");
        store.openSource(plugin, root / "same-id" / "plugins" / "logs");
        Entry projectEntry;
        projectEntry.level = "INF";
        projectEntry.source = project;
        projectEntry.text = "project source";
        store.write(std::move(projectEntry));
        Entry pluginEntry;
        pluginEntry.level = "INF";
        pluginEntry.source = plugin;
        pluginEntry.text = "plugin source";
        store.write(std::move(pluginEntry));

        Query projectQuery;
        projectQuery.source = project;
        Query pluginQuery;
        pluginQuery.source = plugin;
        assert(store.page(projectQuery).entries[0].text == "project source");
        assert(store.page(pluginQuery).entries[0].text == "plugin source");
    }

    // The LogManager recorder receives each line with the thread's source identity.
    {
        std::string seen;
        auto& logs = fray::logs::LogFunctions::instance();
        logs.enableCapture();
        logs.attach([&seen](const fray::logs::CapturedLog& entry)
        {
            seen = entry.level + "|" + entry.source.id + "|" + entry.text;
        });
        fray::logs::currentLogSource() = projectSource("p9");
        fray::logs::engineWarn("hello");
        logs.detach();
        fray::logs::currentLogSource() = {};
        assert(seen == "WRN|p9|hello");
    }

    std::filesystem::remove_all(root);
}
