#include "../Engine/fray/log_store.hpp"
#include "../Engine/fray/log_manager.hpp"

#include <cassert>
#include <filesystem>
#include <string>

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

    {
        LogStore store;
        store.setApplicationFolder(root / "logs");
        store.openProject("p1", root / "Project");
        for (int i = 0; i < 10; ++i)
            store.write(entry(i % 2 ? 3 : 1, i == 4 ? "ERR" : "INF", i % 3 == 0 ? "p1" : "", "line " + std::to_string(i) + " 50%"));

        // Application and project lines come back as one list in arrival order, and project lines are in the project.
        Query all;
        all.limit = 100;
        const auto everything = store.page(all);
        assert(everything.entries.size() == 10 && everything.exhausted);
        for (std::size_t i = 0; i < 10; ++i)
            assert(everything.entries[i].text == "line " + std::to_string(i) + " 50%");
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
        std::size_t files = 0;
        for (const auto& item : std::filesystem::directory_iterator(root / "logs"))
            if (item.path().extension() == ".sqlite")
                ++files;
        assert(files == 2);
        store.openProject("p2", root / "Closed");
        store.write(entry(1, "INF", "p2", "closing"));
        store.closeProject("p2");
        for (const auto& item : std::filesystem::directory_iterator(root / "Closed" / "logs"))
            assert(item.path().extension() == ".sqlite");
    }

    // With the store gone, the application folder has no -wal or -shm files left either.
    for (const auto& item : std::filesystem::directory_iterator(root / "logs"))
        assert(item.path().extension() == ".sqlite");

    // The log sink sees every printed line with the thread's project tag.
    {
        std::string seen;
        fray::log::setSink([&seen](const char*, const char* level, F_long, const std::string& project, const char* text)
        { seen = std::string(level) + "|" + project + "|" + text; });
        fray::log::threadProject() = "p9";
        fray::log::engineWarn("hello");
        fray::log::setSink(nullptr);
        fray::log::threadProject().clear();
        assert(seen == "WRN|p9|hello");
    }

    std::filesystem::remove_all(root);
}
