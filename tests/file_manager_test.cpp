#include "manager_close_test_helper.hpp"
#include "project_close_test_helper.hpp"
#include "project_open_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <sqlite3.h>
#include <zip.h>

#include <cassert>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>

#ifndef _WIN32
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

static std::string readFile(const fs::path& path)
{
    std::ifstream input(path, std::ios::binary);
    assert(input.is_open());
    return std::string(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
}

static void writeFile(const fs::path& path, const std::string& value)
{
    fs::create_directories(path.parent_path());
    std::ofstream output(path, std::ios::binary);
    output << value;
    output.close();
    assert(output.good());
}

static void createArchive(const fs::path& path, const char* name, const char* contents, bool symlink = false)
{
    int error = 0;
    zip_t* archive = zip_open(path.string().c_str(), ZIP_CREATE | ZIP_EXCL, &error);
    assert(archive != nullptr);
    zip_source_t* source = zip_source_buffer(archive, contents, std::char_traits<char>::length(contents), 0);
    assert(source != nullptr);
    const zip_int64_t index = zip_file_add(archive, name, source, ZIP_FL_ENC_UTF_8);
    assert(index >= 0);
    if (symlink)
        assert(zip_file_set_external_attributes(archive, index, 0, ZIP_OPSYS_UNIX, 0120777U << 16) == 0);
    assert(zip_close(archive) == 0);
}

static bool archiveHas(const fs::path& path, const char* name)
{
    int error = 0;
    zip_t* archive = zip_open(path.string().c_str(), ZIP_RDONLY | ZIP_CHECKCONS, &error);
    assert(archive != nullptr);
    const bool found = zip_name_locate(archive, name, 0) >= 0;
    zip_discard(archive);
    return found;
}

static int storedVersion(const fs::path& database)
{
    sqlite3* db = nullptr;
    sqlite3_stmt* statement = nullptr;
    assert(sqlite3_open_v2(database.string().c_str(), &db, SQLITE_OPEN_READONLY, nullptr) == SQLITE_OK);
    assert(sqlite3_prepare_v2(db,
        "SELECT value FROM fray_state_46726179 WHERE key = 'project.version.major'",
        -1, &statement, nullptr) == SQLITE_OK);
    assert(sqlite3_step(statement) == SQLITE_ROW);
    const int value = sqlite3_column_int(statement, 0);
    assert(sqlite3_finalize(statement) == SQLITE_OK);
    assert(sqlite3_close(db) == SQLITE_OK);
    return value;
}

/**
 * @brief Verifies application database selection survives restart and failed switches preserve active state.
 * @param root Existing test directory.
 */
static void testApplicationSelection(
    const fs::path& root)
{
    const auto directory = root / "application-selection";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "Alternative") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.set("application.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "SelectionApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        const auto initial = app.applicationStatePath();
        const auto locator = directory / fray::state::applicationLocationFile;
        assert(fs::create_directory(locator));
        assert(app.switchApplicationState(directory / "Alternative.sqlite") != fray::errors::NONE);
        assert(app.applicationStatePath() == initial);
        assert(fs::remove(locator));
        assert(app.switchApplicationState(directory / "Alternative.sqlite") == fray::errors::NONE);
        assert(app.applicationStatePath() == fs::canonical(directory) / "Alternative.sqlite");
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "SelectionApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.applicationStatePath() == fs::canonical(directory) / "Alternative.sqlite");
        bool value = false;
        assert(app.get("application.preferences.packageOnClose", value) == fray::errors::NONE && value);
    }
    fs::rename(directory / "Alternative.sqlite", directory / "temporarily-missing.sqlite");
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "SelectionApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() != fray::errors::NONE);
        assert(app.applicationStatePath().empty());
    }
    fs::rename(directory / "temporarily-missing.sqlite", directory / "Alternative.sqlite");
}

int main(int argc, char** argv)
{
    assert(argc == 2);
    const fs::path root(argv[1]);
    const fs::path archive = root / "TestProject.fry";
    const fs::path folder = root / "TestProject";
    const fs::path database = folder / "TestProject.sqlite";
    const fs::path other = root / "OtherProject";
    const fs::path backup = root / "test-backup";

    testApplicationSelection(root);

    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::FAILED_OPEN_STORE);
        bool rejectedLateFolder = false;
        try { app.setApplicationStateFolder(root); }
        catch (const std::logic_error&) { rejectedLateFolder = true; }
        assert(rejectedLateFolder);
    }

    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "ExampleApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        {
            fray::FrayManager duplicate(appThreads);
            duplicate.setTestLogManager(logManager);
            assert(duplicate.init() == fray::errors::FAILED_START);
        }
        {
            fray::FrayManager duplicate(appThreads);
            duplicate.setTestLogManager(logManager);
            assert(duplicate.init() == fray::errors::FAILED_START);
        }

        assert(app.openApplicationState() == fray::errors::NONE);
        assert(app.set("application.preference", true) == fray::errors::NONE);
        assert(app.openState("plugin") == fray::errors::NONE);
        assert(app.state("plugin").set("plugin.preference", 42) == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::FAILED_OPEN_STORE);
        {
            fray::files::FileManager alternative;
            fray::state::StateManager state;
            assert(alternative.openDirectory(root, "Alternative") == fray::errors::NONE);
            assert(state.open(alternative) == fray::errors::NONE);
            assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
            assert(state.set("application.preferences.packageOnClose", true) == fray::errors::NONE);
            assert(state.close() == fray::errors::NONE);
            assert(alternative.close() == fray::errors::NONE);
        }
        assert(app.switchApplicationState(root / "missing.sqlite") != fray::errors::NONE);
        {
            sqlite3* unrelated = nullptr;
            const auto path = (root / "unrelated.sqlite").string();
            assert(sqlite3_open(path.c_str(), &unrelated) == SQLITE_OK);
            assert(sqlite3_exec(unrelated, "CREATE TABLE unrelated (value TEXT)", nullptr, nullptr, nullptr) == SQLITE_OK);
            assert(sqlite3_close(unrelated) == SQLITE_OK);
            assert(app.switchApplicationState(path) != fray::errors::NONE);
            assert(sqlite3_open(path.c_str(), &unrelated) == SQLITE_OK);
            sqlite3_stmt* statement = nullptr;
            assert(sqlite3_prepare_v2(unrelated,
                "SELECT count(*) FROM sqlite_master WHERE name='fray_state_46726179'", -1, &statement, nullptr) == SQLITE_OK);
            assert(sqlite3_step(statement) == SQLITE_ROW && sqlite3_column_int(statement, 0) == 0);
            assert(sqlite3_finalize(statement) == SQLITE_OK);
            assert(sqlite3_close(unrelated) == SQLITE_OK);
        }
        {
            fray::files::FileManager held;
            assert(held.openDatabase(root / "Alternative.sqlite") == fray::errors::NONE);
            assert(app.switchApplicationState(root / "Alternative.sqlite") != fray::errors::NONE);
            assert(held.close() == fray::errors::NONE);
        }
        {
            fray::files::FileManager invalid;
            fray::state::StateManager state;
            assert(invalid.openDirectory(root, "InvalidPreferences") == fray::errors::NONE);
            assert(state.open(invalid) == fray::errors::NONE);
            assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
            assert(state.set("application.preferences.packageOnClose", "not a boolean") == fray::errors::NONE);
            assert(state.close() == fray::errors::NONE);
            assert(invalid.close() == fray::errors::NONE);
            assert(app.switchApplicationState(root / "InvalidPreferences.sqlite") != fray::errors::NONE);
        }
        bool applicationPreference = false;
        assert(app.get("application.preference", applicationPreference) == fray::errors::NONE && applicationPreference);
        assert(app.switchApplicationState(root / "Alternative.sqlite") == fray::errors::NONE);
        assert(app.applicationStatePath() == fs::canonical(root) / "Alternative.sqlite");
        bool package = false;
        assert(app.get("application.preferences.packageOnClose", package) == fray::errors::NONE && package);
        assert(app.set("application.session.openProjects", "keep") == fray::errors::NONE);
        assert(app.resetApplicationPreferences() == fray::errors::NONE);
        assert(app.get("application.preferences.packageOnClose", package) == fray::errors::NONE && !package);
        std::string session;
        assert(app.get("application.session.openProjects", session) == fray::errors::NONE && session == "keep");
        assert(app.applicationStatePath() == fs::canonical(root) / "Alternative.sqlite");
        assert(app.switchApplicationState(root / "ExampleApplication.sqlite") == fray::errors::NONE);
        assert(app.get("application.preference", applicationPreference) == fray::errors::NONE && applicationPreference);
        int originalPluginValue = 0;
        assert(app.state("plugin").get("plugin.preference", originalPluginValue) == fray::errors::NONE &&
               originalPluginValue == 42);
        assert(app.set("application.preferences.packageOnClose", true) == fray::errors::NONE);
        const auto explicitProject = root / "ExplicitDefault";
        assert(openProjectForTest(app, explicitProject.string(), fray::files::ConflictChoice::Ask, false,
                                  fray::files::OpenMode::CreateNew) == fray::errors::NONE);
        bool explicitDefault = false;
        assert(app.project("ExplicitDefault").get("project.preferences.packageOnClose", explicitDefault) ==
               fray::errors::NONE && explicitDefault);
        assert(app.project("ExplicitDefault").set("project.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "ExplicitDefault") == fray::errors::NONE);

        assert(openProjectForTest(app, archive.string()) == fray::errors::NONE);
        assert(fs::is_regular_file(root / "TestProject.lock"));
        assert(!fs::exists(root / "TestProject.fry.lock"));
        fray::files::FileManager competingProject;
        assert(competingProject.open(folder.string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(openProjectForTest(app, archive.string()) == fray::errors::PROJECT_ALREADY_OPEN);
        auto& project = app.project("TestProject");
        bool newProjectPackages = false;
        assert(project.get("project.preferences.packageOnClose", newProjectPackages) == fray::errors::NONE &&
               newProjectPackages);
        assert(app.set("application.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(project.get("project.preferences.packageOnClose", newProjectPackages) == fray::errors::NONE &&
               newProjectPackages);
        assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(project.name() == "TestProject");
        assert(project.applicationId() == "ExampleApplication");
        assert(fs::is_directory(folder) && fs::is_regular_file(database));
        assert(!fs::exists(archive));
        std::string name;
        assert(project.get("project.info.name", name) == fray::errors::NONE && name == "TestProject");
        assert(project.set("project.version.major", 0) == fray::errors::NONE);
        assert(project.set("project.version.minor", 1) == fray::errors::NONE);
        assert(storedVersion(database) == 0);
        assert(!fs::exists(archive));

        assert(project.openState("plugin") == fray::errors::NONE);
        assert(project.openState("plugin") == fray::errors::NONE);
        assert(project.openState("") == fray::errors::FAILED_OPEN_STORE);
        auto& plugin = project.state("plugin");
        assert(plugin.projectName() == "TestProject");
        assert(plugin.applicationId() == "ExampleApplication");
        assert(plugin.set("plugin.value", "preserved") == fray::errors::NONE);
        fs::path asset;
        assert(project.fileManager().filePath("plugins/example.txt", asset) == fray::errors::NONE);
        writeFile(asset, "plugin content");
        assert(project.fileManager().filePath("../outside", asset) == fray::errors::FAILED_OPEN_PROJECT);

        assert(openProjectForTest(app, other.string()) == fray::errors::NONE);
        assert(app.project("OtherProject").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(app.project("OtherProject").set("project.version.major", 7) == fray::errors::NONE);
        const fs::path trailing = root / "Trailing";
        assert(fs::create_directory(trailing));
        assert(openProjectForTest(app, trailing.string() + "/") == fray::errors::NONE);
        assert(app.project("Trailing").name() == "Trailing");
        assert(app.project("Trailing").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "Trailing") == fray::errors::NONE);
        int version = -1;
        assert(project.get("project.version.major", version) == fray::errors::NONE && version == 0);
        fs::copy(folder, backup, fs::copy_options::recursive);
        assert(closeAllForTest(app) == fray::errors::NONE);
        assert(!fs::exists(root / "TestProject.lock") && !fs::exists(root / "OtherProject.lock"));
        assert(fs::exists(archive) && fs::exists(root / "OtherProject.fry"));
        assert(!fs::exists(folder) && !fs::exists(other) && !fs::exists(trailing));
        assert(archiveHas(archive, "TestProject.sqlite"));
        assert(archiveHas(archive, "plugins/example.txt"));
    }

    fs::copy(backup, folder, fs::copy_options::recursive);
    {
        writeFile(root / "TestProject-unselected-1" / "keep.txt", "keep folder");
        createArchive(root / "TestProject-unselected-2.fry", "keep.txt", "keep archive");
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "ExampleApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(root);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        bool preference = false;
        assert(app.get("application.preference", preference) == fray::errors::NONE && preference);
        assert(app.openState("plugin") == fray::errors::NONE);
        int pluginValue = 0;
        assert(app.state("plugin").get("plugin.preference", pluginValue) == fray::errors::NONE && pluginValue == 42);
        assert(openProjectForTest(app, archive.string()) == fray::errors::PROJECT_CONFLICT);
        assert(openProjectForTest(app, archive.string(), fray::files::ConflictChoice::Folder) == fray::errors::NONE);
        auto& project = app.project("TestProject");
        bool retainedPackaging = false;
        assert(project.get("project.preferences.packageOnClose", retainedPackaging) == fray::errors::NONE &&
               retainedPackaging);
        const fs::path renamedArchive = root / "TestProject-unselected-3.fry";
        assert(!fs::exists(root / "TestProject-unselected-3.lock"));
        assert(!fs::exists(archive) && fs::exists(renamedArchive));
        assert(archiveHas(renamedArchive, "TestProject-unselected-3.sqlite"));
        assert(readFile(root / "TestProject-unselected-1" / "keep.txt") == "keep folder");
        assert(archiveHas(root / "TestProject-unselected-2.fry", "keep.txt"));
        assert(project.set("project.version.major", 9) == fray::errors::NONE);
        assert(storedVersion(database) == 9);
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(fs::exists(archive) && !fs::exists(folder));
        assert(closeManagedProjectForTest(app, "TestProject") == fray::errors::NONE);
        assert(openProjectForTest(app, renamedArchive.string()) == fray::errors::NONE);
        auto& renamedProject = app.project("TestProject-unselected-3");
        int version = -1;
        assert(renamedProject.get("project.version.major", version) == fray::errors::NONE && version == 0);
        assert(renamedProject.openState("plugin") == fray::errors::NONE);
        std::string value;
        assert(renamedProject.state("plugin").get("plugin.value", value) == fray::errors::NONE && value == "preserved");
        assert(closeProjectForTest(renamedProject) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "TestProject-unselected-3") == fray::errors::NONE);

        fs::copy(backup, folder, fs::copy_options::recursive);
        assert(openProjectForTest(app, archive.string()) == fray::errors::PROJECT_CONFLICT);
        assert(openProjectForTest(app, archive.string(), fray::files::ConflictChoice::Archive) == fray::errors::NONE);
        auto& fromArchive = app.project("TestProject");
        const fs::path archiveWorkspace = fromArchive.fileManager().workingDirectory();
        assert(archiveWorkspace.filename() == "TestProject");
        assert(archiveWorkspace.parent_path() == fs::canonical(root));
        const fs::path renamedFolder = root / "TestProject-unselected-4";
        assert(!fs::exists(root / "TestProject-unselected-4.lock"));
        assert(!fs::exists(root / "TestProject-unselected-4.fry.lock"));
        assert(storedVersion(renamedFolder / "TestProject-unselected-4.sqlite") == 0);
        fray::files::FileManager competingWorkspace;
        assert(competingWorkspace.open(archiveWorkspace.string(), fray::files::ConflictChoice::Archive) ==
               fray::errors::FAILED_OPEN_PROJECT);
        assert(readFile(fromArchive.fileManager().workingDirectory() / "plugins/example.txt") == "plugin content");
        assert(fromArchive.get("project.version.major", version) == fray::errors::NONE && version == 9);
        assert(fromArchive.openState("plugin") == fray::errors::NONE);
        assert(fromArchive.state("plugin").get("plugin.value", value) == fray::errors::NONE && value == "preserved");
        assert(fromArchive.set("project.version.major", 12) == fray::errors::NONE);
#ifndef _WIN32
        const fs::path link = fromArchive.fileManager().workingDirectory() / "outside-link";
        fs::create_symlink(root / "outside", link);
        // The .fry is replaced by a database snapshot while the project is open.
        assert(!fs::exists(archive));
        std::size_t snapshots = 0;
        for (const auto& entry : fs::directory_iterator(fromArchive.fileManager().workingDirectory() / "snapshots"))
            snapshots += entry.path().extension() == ".sqlite";
        assert(snapshots >= 1);
        assert(closeProjectForTest(fromArchive) == fray::errors::FAILED_SAVE_PROJECT);
        assert(fs::is_regular_file(root / "TestProject.lock"));
        assert(!fs::exists(archive) && fs::is_directory(fromArchive.fileManager().workingDirectory()));
        assert(fs::remove(link));
#endif
        assert(closeProjectForTest(fromArchive) == fray::errors::NONE);
        assert(storedVersion(renamedFolder / "TestProject-unselected-4.sqlite") == 0);
        assert(!fs::exists(archiveWorkspace));
        assert(archiveHas(archive, "plugins/example.txt"));
        assert(closeManagedProjectForTest(app, "TestProject") == fray::errors::NONE);
        assert(openProjectForTest(app, archive.string()) == fray::errors::NONE);
        auto& reopenedArchive = app.project("TestProject");
        assert(reopenedArchive.get("project.version.major", version) == fray::errors::NONE && version == 12);
        assert(closeProjectForTest(reopenedArchive) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "TestProject") == fray::errors::NONE);
        assert(openProjectForTest(app, renamedFolder.string()) == fray::errors::NONE);
        auto& renamedFolderProject = app.project("TestProject-unselected-4");
        assert(renamedFolderProject.get("project.version.major", version) == fray::errors::NONE && version == 0);
        assert(renamedFolderProject.set("project.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(closeProjectForTest(renamedFolderProject) == fray::errors::NONE);
        assert(fs::is_directory(renamedFolder) && !fs::exists(root / "TestProject-unselected-4.fry"));
    }

    {
        fray::files::FileManager files;
        fray::files::FileManager competing;
        const fs::path path = root / "Project.v1.fry";
        assert(files.open(path.string()) == fray::errors::NONE);
        assert(fs::is_regular_file(root / "Project.v1.lock"));
        assert(!fs::exists(root / "Project.v1.fry.lock"));
        assert(competing.open((root / "Project.v1").string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(files.close() == fray::errors::NONE);
        assert(!fs::exists(root / "Project.v1.lock"));
    }

    {
        const fs::path archive = root / "StaleLock.fry";
        const fs::path lock = root / "StaleLock.lock";
        writeFile(lock, "");
        fray::files::FileManager files;
        fray::files::FileManager competing;
        assert(files.open(archive.string()) == fray::errors::NONE);
        assert(competing.open(archive.string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(fs::is_regular_file(lock));
        assert(files.close() == fray::errors::NONE);
        assert(!fs::exists(lock));
    }

    {
        const fs::path lock = root / "Occupied.lock";
        writeFile(lock, "do not remove");
        fray::files::FileManager files;
        assert(files.open((root / "Occupied.fry").string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(readFile(lock) == "do not remove");
    }

#ifndef _WIN32
    {
        const fs::path folder = root / "Concurrent";
        const fs::path guard = root / "concurrent-guard";
        assert(fs::create_directory(folder));
        pid_t children[4];
        for (auto& child : children)
        {
            child = fork();
            assert(child >= 0);
            if (child == 0)
            {
                for (int i = 0; i < 100; ++i)
                {
                    fray::files::FileManager files;
                    if (files.open(folder.string()) != fray::errors::NONE)
                        continue;
                    std::error_code error;
                    if (!fs::create_directory(guard, error) || error)
                        _exit(1);
                    usleep(1000);
                    if (!fs::remove(guard, error) || error || files.close() != fray::errors::NONE)
                        _exit(1);
                }
                _exit(0);
            }
        }
        for (pid_t child : children)
        {
            int status = 0;
            assert(waitpid(child, &status, 0) == child);
            assert(WIFEXITED(status) && WEXITSTATUS(status) == 0);
        }
        assert(!fs::exists(root / "Concurrent.lock"));
    }

    if (geteuid() != 0)
    {
        const fs::path parent = root / "LockCleanup";
        const fs::path folder = parent / "Project";
        assert(fs::create_directories(folder));
        fray::files::FileManager files;
        assert(files.open(folder.string()) == fray::errors::NONE);
        fs::permissions(parent, fs::perms::owner_read | fs::perms::owner_exec);
        assert(files.close() == fray::errors::FAILED_CLOSE_PROJECT);
        assert(fs::exists(parent / "Project.lock"));
        fs::permissions(parent, fs::perms::owner_all);
        assert(files.close() == fray::errors::NONE);
        assert(!fs::exists(parent / "Project.lock"));
    }
#endif

    {
        const fs::path path = root / "EmptyFolder.fry";
        const fs::path folder = root / "EmptyFolder";
        createArchive(path, "asset.txt", "archive");
        assert(fs::create_directory(folder));
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Archive) == fray::errors::NONE);
        assert(fs::is_empty(root / "EmptyFolder-unselected-1"));
        assert(readFile(folder / "asset.txt") == "archive");
        assert(files.close() == fray::errors::NONE);
    }

    {
        const fs::path path = root / "InvalidArchive.fry";
        writeFile(path, "not a zip");
        writeFile(root / "InvalidArchive" / "asset.txt", "folder");
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Folder) == fray::errors::NONE);
        assert(readFile(root / "InvalidArchive-unselected-1.fry") == "not a zip");
        assert(readFile(root / "InvalidArchive" / "asset.txt") == "folder");
        assert(files.close() == fray::errors::NONE);
    }

    {
        const fs::path path = root / "NoDatabase.fry";
        const fs::path folder = root / "NoDatabase";
        createArchive(path, "NoDatabase-unselected-1.sqlite", "keep");
        writeFile(folder / "keep.txt", "folder");
        const std::string original = readFile(path);
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Folder) == fray::errors::NONE);
        assert(readFile(root / "NoDatabase-unselected-1.fry") == original);
        assert(files.close() == fray::errors::NONE);
    }

    {
        const fs::path path = root / "Unpackaged.fry";
        const fs::path workspace = root / "Unpackaged";
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, path.string()) == fray::errors::NONE);
        auto& project = app.project("Unpackaged");
        assert(project.set("project.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(project.set("project.version.major", 42) == fray::errors::NONE);
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(fs::is_directory(workspace) && !fs::exists(path));
        assert(closeManagedProjectForTest(app, "Unpackaged") == fray::errors::NONE);
        assert(openProjectForTest(app, workspace.string()) == fray::errors::NONE);
        auto& reopened = app.project("Unpackaged");
        bool package = true;
        int version = 0;
        assert(reopened.get("project.preferences.packageOnClose", package) == fray::errors::NONE && !package);
        assert(reopened.get("project.version.major", version) == fray::errors::NONE && version == 42);
        assert(reopened.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(closeProjectForTest(reopened) == fray::errors::NONE);
        assert(!fs::exists(workspace) && archiveHas(path, "Unpackaged.sqlite"));
        assert(closeManagedProjectForTest(app, "Unpackaged") == fray::errors::NONE);
        const std::string saved = readFile(path);
        assert(openProjectForTest(app, path.string()) == fray::errors::NONE);
        auto& extracted = app.project("Unpackaged");
        assert(extracted.set("project.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(extracted.set("project.version.major", 43) == fray::errors::NONE);
        assert(closeProjectForTest(extracted) == fray::errors::NONE);
        assert(fs::is_directory(workspace) && !fs::exists(path));
        assert(std::distance(fs::directory_iterator(workspace / "snapshots"), fs::directory_iterator()) >= 1);
        assert(closeManagedProjectForTest(app, "Unpackaged") == fray::errors::NONE);
        assert(openProjectForTest(app, path.string()) == fray::errors::NONE);
        assert(app.project("Unpackaged").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(closeManagedProjectForTest(app, "Unpackaged") == fray::errors::NONE);
        assert(fs::exists(path) && !fs::exists(workspace));
    }

    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        const fs::path path = root / "InvalidPreference.fry";
        assert(openProjectForTest(app, path.string()) == fray::errors::NONE);
        auto& project = app.project("InvalidPreference");
        assert(project.set("project.preferences.packageOnClose", "not a boolean") == fray::errors::NONE);
        assert(closeProjectForTest(project) == fray::errors::FAILED_CLOSE_PROJECT);
        assert(!fs::exists(path) && fs::is_directory(root / "InvalidPreference"));
        assert(project.set("project.preferences.packageOnClose", false) == fray::errors::NONE);
        assert(closeProjectForTest(project) == fray::errors::NONE);
    }

    {
        const fs::path path = root / "Collision.fry";
        const fs::path workspace = root / "Collision";
        createArchive(path, "asset.txt", "archive");
        const std::string saved = readFile(path);
        writeFile(workspace / "Collision.sqlite", "original");
        writeFile(workspace / "Collision-unselected-1.sqlite", "other");
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Archive) == fray::errors::FAILED_OPEN_PROJECT);
        assert(readFile(path) == saved && readFile(workspace / "Collision.sqlite") == "original");
        assert(readFile(workspace / "Collision-unselected-1.sqlite") == "other" && !fs::exists(root / "Collision-unselected-1"));
        assert(!fs::exists(root / "Collision.lock") && !fs::exists(root / "Collision-unselected-1.lock"));
    }

    {
        const fs::path path = root / "Sidecars.fry";
        const fs::path workspace = root / "Sidecars";
        createArchive(path, "asset.txt", "archive");
        writeFile(workspace / "Sidecars.sqlite", "database");
        writeFile(workspace / "Sidecars.sqlite-wal", "wal");
        writeFile(workspace / "Sidecars.sqlite-shm", "shm");
        writeFile(workspace / "Sidecars.sqlite-journal", "journal");
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Archive) == fray::errors::NONE);
        const fs::path renamed = root / "Sidecars-unselected-1";
        assert(readFile(renamed / "Sidecars-unselected-1.sqlite") == "database");
        assert(readFile(renamed / "Sidecars-unselected-1.sqlite-wal") == "wal");
        assert(readFile(renamed / "Sidecars-unselected-1.sqlite-shm") == "shm");
        assert(readFile(renamed / "Sidecars-unselected-1.sqlite-journal") == "journal");
        assert(files.close() == fray::errors::NONE);
    }

    {
        const fs::path path = root / "ArchiveCollision.fry";
        const fs::path workspace = root / "ArchiveCollision";
        int error = 0;
        zip_t* zip = zip_open(path.string().c_str(), ZIP_CREATE | ZIP_EXCL, &error);
        assert(zip != nullptr);
        for (const char* name : {"ArchiveCollision.sqlite", "ArchiveCollision-unselected-1.sqlite"})
        {
            zip_source_t* source = zip_source_buffer(zip, "data", 4, 0);
            assert(source != nullptr && zip_file_add(zip, name, source, ZIP_FL_ENC_UTF_8) >= 0);
        }
        assert(zip_close(zip) == 0);
        const std::string saved = readFile(path);
        writeFile(workspace / "keep.txt", "folder");
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Folder) == fray::errors::FAILED_OPEN_PROJECT);
        assert(readFile(path) == saved && readFile(workspace / "keep.txt") == "folder");
        assert(!fs::exists(root / "ArchiveCollision-unselected-1.fry"));
    }

    {
        const fs::path path = root / "ArchiveSidecars.fry";
        const fs::path workspace = root / "ArchiveSidecars";
        int error = 0;
        zip_t* zip = zip_open(path.string().c_str(), ZIP_CREATE | ZIP_EXCL, &error);
        assert(zip != nullptr);
        for (const char* name : {"ArchiveSidecars.sqlite", "ArchiveSidecars.sqlite-wal",
                                 "ArchiveSidecars.sqlite-shm", "ArchiveSidecars.sqlite-journal"})
        {
            zip_source_t* source = zip_source_buffer(zip, "data", 4, 0);
            assert(source != nullptr && zip_file_add(zip, name, source, ZIP_FL_ENC_UTF_8) >= 0);
        }
        assert(zip_close(zip) == 0);
        writeFile(workspace / "keep.txt", "folder");
        fray::files::FileManager files;
        assert(files.open(path.string(), fray::files::ConflictChoice::Folder) == fray::errors::NONE);
        const fs::path renamed = root / "ArchiveSidecars-unselected-1.fry";
        assert(archiveHas(renamed, "ArchiveSidecars-unselected-1.sqlite"));
        assert(archiveHas(renamed, "ArchiveSidecars-unselected-1.sqlite-wal"));
        assert(archiveHas(renamed, "ArchiveSidecars-unselected-1.sqlite-shm"));
        assert(archiveHas(renamed, "ArchiveSidecars-unselected-1.sqlite-journal"));
        assert(!archiveHas(renamed, "ArchiveSidecars.sqlite"));
        assert(files.close() == fray::errors::NONE);
    }

    {
        const fs::path missing = root / "Missing.fry";
        createArchive(missing, "asset.txt", "keep");
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, missing.string()) == fray::errors::NONE);
        auto& project = app.project("Missing");
        assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(fs::exists(root / "Missing" / "Missing.sqlite"));
        assert(readFile(root / "Missing" / "asset.txt") == "keep");
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(!fs::exists(root / "Missing"));
        assert(archiveHas(missing, "Missing.sqlite") && archiveHas(missing, "asset.txt"));
    }

    {
        const fs::path unsafe = root / "Unsafe.fry";
        createArchive(unsafe, "../escape.txt", "unsafe");
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, unsafe.string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(!fs::exists(root / "escape.txt") && !fs::exists(root / "Unsafe"));
        assert(!fs::exists(root / "Unsafe.lock"));
        assert(archiveHas(unsafe, "../escape.txt"));
    }

    {
        const fs::path unsafe = root / "Symlink.fry";
        createArchive(unsafe, "link", "target", true);
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, unsafe.string()) == fray::errors::FAILED_OPEN_PROJECT);
        assert(!fs::exists(root / "Symlink"));
    }

    {
        const fs::path broken = root / "Broken";
        writeFile(broken / "Broken.sqlite", "not a database");
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, broken.string()) == fray::errors::FAILED_OPEN_STORE);
        assert(readFile(broken / "Broken.sqlite") == "not a database");
        assert(!fs::exists(root / "Broken.fry"));
    }

    {
        const fs::path race = root / "Race.fry";
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, race.string()) == fray::errors::NONE);
        auto& project = app.project("Race");
        assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        createArchive(race, "external.txt", "keep");
        const std::string external = readFile(race);
        assert(closeProjectForTest(project) == fray::errors::FAILED_SAVE_PROJECT);
        assert(readFile(race) == external);
        assert(fs::exists(project.fileManager().workingDirectory() / "Race.sqlite"));
        assert(fs::remove(race));
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(!fs::exists(root / "Race"));
    }

    {
        const fs::path protectedFolder = root / "Protected";
        assert(fs::create_directory(protectedFolder));
        const fs::path previous = fs::current_path();
        fs::current_path(protectedFolder);
        {
            fray::threads::ThreadManager appThreads;
            fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
            fray::FrayManager app(appThreads);
            app.setTestLogManager(logManager);
            assert(app.init() == fray::errors::NONE);
            assert(openProjectForTest(app, protectedFolder.string()) == fray::errors::NONE);
            assert(app.project("Protected").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
            assert(closeProjectForTest(app.project("Protected")) == fray::errors::FAILED_CLOSE_PROJECT);
            assert(fs::exists(root / "Protected.fry") && fs::is_directory(protectedFolder));
        }
        fs::current_path(previous);
    }

    {
        const fs::path repository = root / "Repository";
        writeFile(repository / ".git" / "config", "keep");
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, repository.string()) == fray::errors::NONE);
        assert(app.project("Repository").set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(closeProjectForTest(app.project("Repository")) == fray::errors::NONE);
        assert(!fs::exists(repository));
        assert(archiveHas(root / "Repository.fry", ".git/config"));
    }

#ifndef _WIN32
    {
        const fs::path linkProject = root / "LinkProject.fry";
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, linkProject.string()) == fray::errors::NONE);
        auto& project = app.project("LinkProject");
        assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        const fs::path link = project.fileManager().workingDirectory() / "link";
        fs::create_symlink(root / "outside", link);
        assert(closeProjectForTest(project) == fray::errors::FAILED_SAVE_PROJECT);
        assert(!fs::exists(linkProject) && fs::exists(project.fileManager().workingDirectory()));
        assert(fs::remove(link));
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(!fs::exists(root / "LinkProject"));
        assert(archiveHas(linkProject, "LinkProject.sqlite"));
    }

    if (geteuid() != 0)
    {
        const fs::path cleanup = root / "Cleanup.fry";
        const fs::path workspace = root / "Cleanup";
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, cleanup.string()) == fray::errors::NONE);
        auto& project = app.project("Cleanup");
        assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
        assert(project.set("value", 42) == fray::errors::NONE);
        fs::permissions(workspace, fs::perms::owner_read | fs::perms::owner_exec);
        assert(closeProjectForTest(project) == fray::errors::FAILED_CLOSE_PROJECT);
        assert(fs::exists(cleanup) && fs::exists(workspace));
        const std::string saved = readFile(cleanup);
        assert(project.openState("plugin") == fray::errors::FAILED_OPEN_STORE);
        fs::permissions(workspace, fs::perms::owner_all);
        assert(closeProjectForTest(project) == fray::errors::NONE);
        assert(!fs::exists(workspace) && readFile(cleanup) == saved);
        assert(openProjectForTest(app, cleanup.string()) == fray::errors::NONE);
        int value = 0;
        assert(app.project("Cleanup").get("value", value) == fray::errors::NONE && value == 42);
        assert(closeProjectForTest(app.project("Cleanup")) == fray::errors::NONE);
    }
#endif

    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        const fs::path automatic = root / "Automatic.fry";
        assert(openProjectForTest(app, automatic.string()) == fray::errors::NONE);
        assert(app.project("Automatic").set("value", 42) == fray::errors::NONE);
    }
    assert(!fs::exists(root / "Automatic.fry"));
    assert(fs::is_regular_file(root / "Automatic" / "Automatic.sqlite"));
    assert(!fs::exists(root / "Automatic.lock"));
}
