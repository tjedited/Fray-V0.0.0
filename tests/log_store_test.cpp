#include "../Engine/fray/log_manager.hpp"
#include "../Engine/fray/log_functions.hpp"

#include <cassert>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <thread>
#include <vector>

using fray::logs::Entry;
using fray::logs::LogStore;
using fray::logs::Query;

static Entry entry(
    int process,
    const std::string& level,
    const std::string& project,
    const std::string& text)
{
    Entry value;
    value.process = process;
    value.level = level;
    value.project = project;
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
        store.openProject("p1", root / "Project");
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
        filter.filterProject = true;
        filter.project = "p1";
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
        store.openProject("p1", root / "Project");
        Query projectHistory;
        projectHistory.filterProject = true;
        projectHistory.project = "p1";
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
        store.openProject("p2", root / "Closed");
        store.write(entry(1, "INF", "p2", "closing"));
        const auto fallback = store.prepare(entry(1, "INF", "p2", "post-barrier"));
        assert(fallback);
        store.persistApplication(*fallback);
        store.closeProject("p2");
        Query fallbackQuery;
        fallbackQuery.filterProject = true;
        fallbackQuery.project = "p2";
        const auto fallbackPage = store.page(fallbackQuery);
        assert(fallbackPage.entries.size() == 1 && fallbackPage.entries[0].uid == fallback->uid);
        for (const auto& item : std::filesystem::directory_iterator(root / "Closed" / "logs"))
            assert(item.path().extension() == ".sqlite");
    }

    // Lines logged while a project opens are held, then written to its log once its id is known.
    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        const auto opening = store.write(entry(1, "INF", "opening:1", "opening line"));
        assert(opening);
        store.write(entry(1, "INF", "opening:2", "failed line"));
        store.openProject("p3", root / "Opened", "opening:1");
        store.discardOpening("opening:2");
        store.write(entry(1, "INF", "opening:1", "late opening line"));
        store.write(entry(1, "INF", "opening:2", "late failed line"));
        Query mine;
        mine.filterProject = true;
        mine.project = "p3";
        const auto page = store.page(mine);
        assert(page.entries.size() == 2 && page.entries[0].text == "opening line" && page.entries[0].uid == opening->uid);
        assert(page.entries[1].text == "late opening line");
        mine.beforeUs = page.entries[0].arrivedUs + 1;
        assert(store.page(mine).entries.size() == 1);
        mine.beforeUs = 0;
        Query all;
        bool failedKept = false, lateFailedKept = false;
        for (const auto& line : store.page(all).entries)
        {
            failedKept = failedKept || (line.text == "failed line" && line.project.empty());
            lateFailedKept = lateFailedKept || (line.text == "late failed line" && line.project.empty());
        }
        assert(failedKept && lateFailedKept);

        // A folder renamed from outside moves the open session file; closing must still remove its -wal and -shm.
        store.write(entry(1, "INF", "p3", "before rename"));
        std::filesystem::rename(root / "Opened", root / "Renamed");
        assert(store.moveProject("p3", root / "Renamed"));
        store.write(entry(1, "INF", "p3", "after rename"));
        assert(store.page(mine).entries.size() == 4);
        store.closeProject("p3");
        for (const auto& item : std::filesystem::directory_iterator(root / "Renamed" / "logs"))
            assert(item.path().extension() == ".sqlite");
    }

    // A failed session reopen is reported and later entries fall back to the application log.
    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        store.openProject("p5", root / "MoveFailure");
        assert(!store.moveProject("p5", root / "MissingFolder"));
        store.write(entry(1, "INF", "p5", "rename reopen fallback"));
        Query query;
        query.filterProject = true;
        query.project = "p5";
        const auto page = store.page(query);
        assert(page.entries.size() == 1 && page.entries[0].text == "rename reopen fallback");
    }

    // Opening lines fall back to the application log if a project log directory cannot be created.
    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        const auto blocked = root / "not-a-directory";
        std::ofstream(blocked) << "file";
        store.beginOpening("opening:failure");
        store.write(entry(1, "INF", "opening:failure", "project opening fallback"));
        store.openProject("p4", blocked, "opening:failure");
        Query query;
        query.filterProject = true;
        query.project = "p4";
        const auto page = store.page(query);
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
            "thread INTEGER NOT NULL, project TEXT NOT NULL, text TEXT NOT NULL, kind INTEGER NOT NULL DEFAULT 0,"
            "destination INTEGER NOT NULL DEFAULT 0, operation INTEGER NOT NULL DEFAULT 0, ref_uid TEXT NOT NULL DEFAULT '',"
            "console_visible INTEGER NOT NULL DEFAULT 1);"
            "INSERT INTO log VALUES(1,'u',0,'INF',0,'','left in the wal',0,0,0,'',1);", nullptr, nullptr, nullptr) == SQLITE_OK);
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

    // A session without the current visibility column is not interpreted as visible.
    {
        const auto folder = root / "incompatible" / "logs";
        std::filesystem::create_directories(folder);
        const auto old = folder / "session-1.sqlite";
        sqlite3* db = nullptr;
        assert(sqlite3_open(old.string().c_str(), &db) == SQLITE_OK);
        assert(sqlite3_exec(db, "CREATE TABLE log(arrived_us INTEGER PRIMARY KEY, uid TEXT NOT NULL,"
            "process INTEGER NOT NULL, level TEXT NOT NULL, thread INTEGER NOT NULL, project TEXT NOT NULL,"
            "text TEXT NOT NULL, kind INTEGER NOT NULL, destination INTEGER NOT NULL, operation INTEGER NOT NULL,"
            "ref_uid TEXT NOT NULL); INSERT INTO log VALUES(1,'u',0,'INF',0,'','old',0,0,0,'');",
            nullptr, nullptr, nullptr) == SQLITE_OK);
        sqlite3_close(db);
        LogStore store;
        store.setApplicationFolder(folder);
        assert(store.page(Query()).entries.empty());
        assert(std::filesystem::exists(old));
    }

    // The log sink sees every printed line with the thread's project tag.
    {
        std::string seen;
        fray::log::setSink([&seen](const char*, const char* level, F_long, const std::string& project, const char* text, bool)
        { seen = std::string(level) + "|" + project + "|" + text; });
        fray::log::threadProject() = "p9";
        fray::log::engineWarn("hello");
        fray::log::setSink(nullptr);
        fray::log::threadProject().clear();
        assert(seen == "WRN|p9|hello");
    }

    std::filesystem::remove_all(root);
}
