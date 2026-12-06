#include "project_open_test_helper.hpp"
#include "project_rename_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <cassert>
#include <filesystem>
#include <optional>

namespace fs = std::filesystem;

/**
 * @brief Verifies application history follows the selected database and survives reopening.
 * Independent application databases need separate journals without affecting project history.
 * This records a node in each database and switches between them like changing filing cabinets.
 * See fray::FrayManager::applicationHistory for the borrowed manager.
 * @param root Existing test directory.
 */
static void testApplicationHistory(
    const fs::path& root)
{
    const auto directory = root / "application-history";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "Alternative") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    const auto alternate = directory / "Alternative.sqlite";
    fs::path initial;
    {
        fray::FrayManager app("HistoryApplication");
        assert(app.openApplicationState(directory) == fray::errors::NONE);
        initial = app.applicationStatePath();
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(app.applicationHistory().record("styles", 1, "original", created) == fray::errors::NONE && created);
        assert(app.applicationHistory().head("styles", node) == fray::errors::NONE && node);
        const auto firstOrder = node->sequence;
        const auto projectUid = fray::identity::hex(fray::identity::generate());
        std::int64_t reserved = 0;
        assert(app.applicationHistory().reserveOrder(projectUid, reserved) == fray::errors::NONE &&
               reserved > firstOrder);
        assert(app.applicationHistory().record("styles", 2, "edited", created) == fray::errors::NONE && created);
        assert(app.applicationHistory().head("styles", node) == fray::errors::NONE && node &&
               node->sequence > reserved);
        std::optional<std::int64_t> linked;
        assert(app.applicationHistory().orderFor(projectUid, linked) == fray::errors::NONE && linked && *linked == reserved);
        const auto unlinkedUid = fray::identity::hex(fray::identity::generate());
        assert(app.applicationHistory().orderFor(unlinkedUid, linked) == fray::errors::NONE && !linked);
        assert(app.applicationHistory().reserveOrder(projectUid, reserved) == fray::errors::FAILED_HISTORY && reserved == 0);
        assert(app.applicationHistory().step("", false, node) == fray::errors::NONE && node && node->payload == "original");
        assert(app.applicationHistory().step("", true, node) == fray::errors::NONE && node && node->payload == "edited");
        assert(app.applicationHistory().record("workspace", 1, "initial", created) == fray::errors::NONE && created);
        assert(app.applicationHistory().record("workspace", 2, "changed", created) == fray::errors::NONE && created);
        std::optional<fray::history::Step> candidate;
        assert(app.applicationHistory().peek("", false, candidate) == fray::errors::NONE && candidate &&
               candidate->action.payload == "changed" && candidate->target.payload == "initial");
        assert(app.applicationHistory().head("workspace", node) == fray::errors::NONE && node &&
               node->payload == "changed");
        assert(app.applicationHistory().step("", false, node) == fray::errors::NONE &&
               node && node->payload == "initial");
        assert(app.applicationHistory().peek("", false, candidate) == fray::errors::NONE && candidate &&
               candidate->action.payload == "edited" && candidate->target.payload == "original");
        assert(app.applicationHistory().step("", false, node) == fray::errors::NONE &&
               node && node->payload == "original");
        assert(app.applicationHistory().peek("", true, candidate) == fray::errors::NONE && candidate &&
               candidate->action.payload == "edited" && candidate->target.payload == "edited");
        assert(app.applicationHistory().step("", true, node) == fray::errors::NONE &&
               node && node->payload == "edited");
        assert(app.applicationHistory().step("", true, node) == fray::errors::NONE &&
               node && node->payload == "changed");
        assert(app.applicationHistory().peek("missing", false, candidate) == fray::errors::NONE && !candidate);
        assert(app.applicationHistory().peek("workspace", false, candidate) == fray::errors::NONE && candidate);
        assert(app.applicationHistory().record("workspace", 3, "newer", created) == fray::errors::NONE && created);
        assert(app.applicationHistory().apply(*candidate, false) == fray::errors::FAILED_HISTORY);
        assert(app.applicationHistory().head("workspace", node) == fray::errors::NONE &&
               node && node->payload == "newer");
        assert(app.switchApplicationState(alternate) == fray::errors::NONE);
        assert(app.applicationHistory().head("styles", node) == fray::errors::NONE && !node);
        assert(app.applicationHistory().record("styles", 1, "alternate", created) == fray::errors::NONE && created);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.applicationHistory().head("styles", node) == fray::errors::NONE && node && node->payload == "edited");
        assert(app.switchApplicationState(alternate) == fray::errors::NONE);
    }
    {
        fray::FrayManager app("HistoryApplication");
        assert(app.openApplicationState(directory) == fray::errors::NONE);
        std::optional<fray::history::Node> node;
        assert(app.applicationHistory().head("styles", node) == fray::errors::NONE && node && node->payload == "alternate");
    }
}

/**
 * @brief Exercises durable preference recording, restoration, and transactional failures.
 * Preference values and journal heads must remain consistent across navigation and database reopening.
 * The test edits and reopens a settings card, then rejects a write to verify both parts roll back together.
 * See fray::FrayManager::stepApplicationPreferences for restoration.
 * @param root Existing test directory.
 */
static void testPreferenceHistory(
    const fs::path& root)
{
    const auto directory = root / "preference-history";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "OtherPreferences") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    {
        fray::FrayManager app("PreferenceHistory");
        assert(app.openApplicationState(directory) == fray::errors::NONE);
        const auto initial = app.applicationStatePath();
        const auto initialEpoch = app.applicationHistoryEpoch();
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.applicationHistoryEpoch() == initialEpoch);
        fray::ApplicationPreferenceChange change;
        fray::ApplicationPreferences snapshot;
        std::optional<fray::history::Node> head;
        bool changed = true;
        assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && !changed);
        change.set_package_on_close(true);
        assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
        assert(app.applicationHistory().head("application:preferences", head) == fray::errors::NONE &&
               head && head->revision == 1);
        assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
        assert(app.applicationHistory().head("application:preferences", head) == fray::errors::NONE &&
               head && head->revision == 1);
        change.set_reopen_projects_on_launch(true);
        assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
        std::optional<fray::history::Step> selected;
        assert(app.applicationHistory().peek("application:preferences", false, selected) == fray::errors::NONE && selected);
        selected->target.payload = "not a stored preference snapshot";
        assert(app.stepApplicationPreferences(false, changed, &*selected, initialEpoch) == fray::errors::NONE && changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && !snapshot.reopen_projects_on_launch());
        assert(app.stepApplicationPreferences(false, changed, &*selected, initialEpoch) == fray::errors::FAILED_HISTORY && !changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && !snapshot.reopen_projects_on_launch());
        assert(app.stepApplicationPreferences(true, changed) == fray::errors::NONE && changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && snapshot.reopen_projects_on_launch());
        assert(app.resetApplicationPreferences() == fray::errors::NONE);
        assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && snapshot.reopen_projects_on_launch());

        change.set_default_save_location(directory.string());
        assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
        assert(app.stepApplicationPreferences(true, changed) == fray::errors::NONE && !changed);
        assert(app.applicationHistory().head("application:preferences", head) == fray::errors::NONE &&
               head && head->revision == 4);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_preference BEFORE UPDATE ON fray_state_46726179 "
                "WHEN NEW.key = 'application.preferences.packageOnClose' BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        change.set_package_on_close(false);
        assert(app.changeApplicationPreferences(change) != fray::errors::NONE);
        assert(app.stepApplicationPreferences(false, changed) != fray::errors::NONE && !changed);
        assert(app.applicationHistory().head("application:preferences", head) == fray::errors::NONE &&
               head && head->revision == 4);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && snapshot.default_save_location() == directory.string());
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_preference", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.applicationHistory().peek("application:preferences", false, selected) == fray::errors::NONE &&
               selected && selected->current.revision == 4);
        assert(app.switchApplicationState(directory / "OtherPreferences.sqlite") == fray::errors::NONE);
        assert(app.applicationHistoryEpoch() != initialEpoch);
        assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && !changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               !snapshot.package_on_close() && snapshot.default_save_location().empty());
        change.set_package_on_close(true);
        assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.stepApplicationPreferences(false, changed, &*selected, initialEpoch) == fray::errors::FAILED_HISTORY && !changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.package_on_close() && snapshot.default_save_location() == directory.string());
        assert(app.applicationHistory().head("application:preferences", head) == fray::errors::NONE &&
               head && head->revision == 4);
    }
    {
        fray::FrayManager app("PreferenceHistory");
        assert(app.openApplicationState(directory) == fray::errors::NONE);
        bool changed = false;
        fray::ApplicationPreferences snapshot;
        assert(app.stepApplicationPreferences(false, changed) == fray::errors::NONE && changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.default_save_location().empty() && snapshot.package_on_close());
        assert(app.stepApplicationPreferences(true, changed) == fray::errors::NONE && changed);
        assert(app.readApplicationPreferences(snapshot) == fray::errors::NONE &&
               snapshot.default_save_location() == directory.string());
    }
}

/**
 * @brief Verifies application snapshot selection does not roll back an open project.
 * Application recovery must restore its own state without modifying a project's newer changes.
 * The test copies an application database, edits both scopes, and selects the copy like retrieving an older cabinet.
 * See fray::FrayManager::switchApplicationState for database selection.
 * @param root Existing test directory.
 */
static void testApplicationSnapshotKeepsProject(
    const fs::path& root)
{
    const auto directory = root / "application-snapshot";
    assert(fs::create_directory(directory));
    fray::FrayManager app("SnapshotApplication");
    assert(app.openApplicationState(directory) == fray::errors::NONE);
    assert(openProjectForTest(app, (root / "SnapshotProject").string()) == fray::errors::NONE);
    fray::ApplicationPreferenceChange change;
    change.set_package_on_close(true);
    assert(app.changeApplicationPreferences(change) == fray::errors::NONE);

    const auto snapshot = directory / "Snapshot.sqlite";
    assert(app.state("Fray").withDatabase([&](sqlite3* source) -> F_err
    {
        sqlite3* destination = nullptr;
        if (sqlite3_open(snapshot.string().c_str(), &destination) != SQLITE_OK)
        {
            sqlite3_close(destination);
            return fray::errors::FAILED_SAVE_STATE;
        }
        sqlite3_backup* backup = sqlite3_backup_init(destination, "main", source, "main");
        const int copied = backup ? sqlite3_backup_step(backup, -1) : SQLITE_ERROR;
        const int finished = backup ? sqlite3_backup_finish(backup) : SQLITE_ERROR;
        const int closed = sqlite3_close(destination);
        return copied == SQLITE_DONE && finished == SQLITE_OK && closed == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_SAVE_STATE;
    }) == fray::errors::NONE);

    auto& project = app.project("SnapshotProject");
    bool created = false;
    assert(project.history().record("layout:default", 1, "old layout", created) == fray::errors::NONE && created);
    assert(project.history().record("layout:default", 2, "new layout", created) == fray::errors::NONE && created);
    assert(project.set("project.preferences.packageOnClose", true) == fray::errors::NONE);
    change.set_package_on_close(false);
    assert(app.changeApplicationPreferences(change) == fray::errors::NONE);
    assert(app.switchApplicationState(snapshot) == fray::errors::NONE);
    fray::ApplicationPreferences preferences;
    assert(app.readApplicationPreferences(preferences) == fray::errors::NONE && preferences.package_on_close());
    std::optional<fray::history::Node> head;
    assert(project.history().head("layout:default", head) == fray::errors::NONE &&
           head && head->revision == 2 && head->payload == "new layout");
    bool package = false;
    assert(project.get("project.preferences.packageOnClose", package) == fray::errors::NONE && package);
}

/**
 * @brief Verifies history identities survive snapshots and distinguish reused revisions.
 * A restored database can create a different action with the same local revision and row identifier.
 * The test copies a journal and records divergent actions, like labeling pages before making two copies.
 * See fray::history::Node::uid for the shared action identity.
 * @param root Existing test directory.
 */
static void testSnapshotHistoryIdentity(
    const fs::path& root)
{
    const auto directory = root / "history-identities";
    assert(fs::create_directory(directory));
    const auto copy = directory / "Copy.sqlite";
    std::string firstUid;
    std::string originalUid;
    std::optional<fray::history::Step> originalStep;
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "Original") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        auto history = fray::history::HistoryManager(state);
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(history.record("layout", 1, "baseline", created) == fray::errors::NONE && created);
        assert(history.head("layout", node) == fray::errors::NONE && node && fray::identity::valid(node->uid));
        firstUid = node->uid;
        assert(state.withDatabase([&](sqlite3* source) -> F_err
        {
            sqlite3* destination = nullptr;
            if (sqlite3_open(copy.string().c_str(), &destination) != SQLITE_OK)
            {
                sqlite3_close(destination);
                return fray::errors::FAILED_SAVE_STATE;
            }
            sqlite3_backup* backup = sqlite3_backup_init(destination, "main", source, "main");
            const int copied = backup ? sqlite3_backup_step(backup, -1) : SQLITE_ERROR;
            const int finished = backup ? sqlite3_backup_finish(backup) : SQLITE_ERROR;
            const int closed = sqlite3_close(destination);
            return copied == SQLITE_DONE && finished == SQLITE_OK && closed == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_SAVE_STATE;
        }) == fray::errors::NONE);
        assert(history.record("layout", 2, "original edit", created) == fray::errors::NONE && created);
        assert(history.head("layout", node) == fray::errors::NONE && node && fray::identity::valid(node->uid));
        originalUid = node->uid;
        assert(originalUid != firstUid);
        assert(history.peek("layout", false, originalStep) == fray::errors::NONE && originalStep);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDatabase(copy) == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        auto history = fray::history::HistoryManager(state);
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(history.head("layout", node) == fray::errors::NONE && node && node->uid == firstUid);
        assert(history.record("layout", 2, "restored edit", created) == fray::errors::NONE && created);
        assert(history.head("layout", node) == fray::errors::NONE && node && node->revision == 2 &&
               node->uid != originalUid && fray::identity::valid(node->uid));
        const auto restoredUid = node->uid;
        assert(history.apply(*originalStep, false) == fray::errors::FAILED_HISTORY);
        assert(history.head("layout", node) == fray::errors::NONE && node && node->uid == restoredUid);
        assert(state.close() == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(history.head("layout", node) == fray::errors::NONE && node && node->uid == restoredUid);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
}

/**
 * @brief Verifies legacy history nodes receive durable identities without changing their history.
 * Existing databases predate action identities and must remain usable after the schema is extended.
 * The test creates a legacy journal and reopens its migrated node, like labeling an old page in place.
 * See fray::history::HistoryManager::head for the migrating read.
 * @param root Existing test directory.
 */
static void testLegacyHistoryIdentity(
    const fs::path& root)
{
    const auto directory = root / "legacy-history-identities";
    assert(fs::create_directory(directory));
    fray::files::FileManager files;
    fray::state::StateManager state;
    assert(files.openDirectory(directory, "Legacy") == fray::errors::NONE);
    assert(state.open(files) == fray::errors::NONE);
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        const char* sql =
            "CREATE TABLE fray_history_nodes (node_id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL, "
            "revision INTEGER NOT NULL, parent_id INTEGER, sequence INTEGER NOT NULL, payload TEXT NOT NULL, "
            "created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')), UNIQUE(domain, revision));"
            "CREATE TABLE fray_history_heads (domain TEXT PRIMARY KEY NOT NULL, node_id INTEGER NOT NULL);"
            "INSERT INTO fray_history_nodes (domain, revision, sequence, payload) VALUES ('layout', 1, 1, 'legacy');"
            "INSERT INTO fray_history_heads VALUES ('layout', 1)";
        return sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    auto history = fray::history::HistoryManager(state);
    std::optional<fray::history::Node> node;
    assert(state.withDatabase([&](sqlite3* db) -> F_err
    {
        const auto rejectMigration = [](void*, int operation, const char* name, const char*, const char*, const char*) -> int
        {
            return operation == SQLITE_CREATE_TABLE && name && std::string(name) == "fray_history_node_uids"
                ? SQLITE_DENY : SQLITE_OK;
        };
        assert(sqlite3_set_authorizer(db, rejectMigration, nullptr) == SQLITE_OK);
        assert(history.head("layout", node) == fray::errors::FAILED_HISTORY && !node);
        assert(sqlite3_set_authorizer(db, nullptr, nullptr) == SQLITE_OK);
        return fray::errors::NONE;
    }) == fray::errors::NONE);
    assert(history.head("layout", node) == fray::errors::NONE && node &&
           node->payload == "legacy" && fray::identity::valid(node->uid));
    const auto uid = node->uid;
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        return sqlite3_exec(db, "CREATE TRIGGER reject_identity BEFORE INSERT ON fray_history_node_uids "
                                "BEGIN SELECT RAISE(ABORT, 'rejected'); END", nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    bool created = true;
    assert(history.record("layout", 2, "rejected", created) == fray::errors::FAILED_HISTORY && !created);
    assert(history.find("layout", 2, node) == fray::errors::NONE && !node);
    assert(history.head("layout", node) == fray::errors::NONE && node && node->uid == uid);
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        return sqlite3_exec(db, "DROP TRIGGER reject_identity", nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    assert(state.close() == fray::errors::NONE);
    assert(state.open(files) == fray::errors::NONE);
    assert(history.head("layout", node) == fray::errors::NONE && node && node->uid == uid);
    assert(state.close() == fray::errors::NONE);
    assert(files.close() == fray::errors::NONE);
}

/**
 * @brief Exercises project and application history persistence and navigation.
 * Separate journals must keep their own branches across reopening and database changes.
 * The test records and revisits entries like bookmarks in separate cabinets; see testApplicationHistory.
 * @param argc Argument count.
 * @param argv Test directory argument.
 * @return Zero when all checks pass.
 */
int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const fs::path root = argv[1];
    {
        fray::FrayManager app;
        assert(openProjectForTest(app, (root / "History").string()) == fray::errors::NONE);
        auto history = app.project("History").history();
        std::optional<fray::history::Node> node;
        bool created = false;

        assert(history.head("layout:default", node) == fray::errors::NONE && !node);
        assert(history.record("layout:default", 1, "one", created) == fray::errors::NONE && created);
        assert(history.record("layout:default", 2, "two", created) == fray::errors::NONE && created);
        assert(history.record("other", 1, "elsewhere", created) == fray::errors::NONE && created);

        // A repeated revision changes nothing.
        assert(history.record("layout:default", 2, "changed", created) == fray::errors::NONE && !created);
        assert(history.head("layout:default", node) == fray::errors::NONE && node->payload == "two");
        const auto second = *node;
        assert(second.revision == 2 && second.parentId != 0);

        // Sequence orders actions across domains.
        std::optional<fray::history::Node> other;
        assert(history.head("other", other) == fray::errors::NONE && other->sequence > second.sequence);
        assert(other->parentId == 0);

        // Moving back and recording again branches without deleting the abandoned node.
        assert(history.moveHead("layout:default", second.parentId) == fray::errors::NONE);
        assert(history.head("layout:default", node) == fray::errors::NONE && node->revision == 1);
        assert(history.record("layout:default", 3, "three", created) == fray::errors::NONE && created);
        assert(history.head("layout:default", node) == fray::errors::NONE && node->payload == "three" &&
               node->parentId == second.parentId);
        assert(history.find("layout:default", 2, node) == fray::errors::NONE && node && node->payload == "two");
        assert(history.latest("layout:default", node) == fray::errors::NONE && node->revision == 3);

        // A node can only be adopted by the domain it belongs to.
        assert(history.moveHead("layout:default", other->id) == fray::errors::FAILED_HISTORY);
        assert(history.record("", 1, "x", created) == fray::errors::FAILED_HISTORY);

        assert(app.project("History").set("project.preferences.packageOnClose", false) == fray::errors::NONE);
    }
    {
        // History survives closing and reopening the project.
        fray::FrayManager app;
        assert(openProjectForTest(app, (root / "History").string()) == fray::errors::NONE);
        auto history = app.project("History").history();
        std::optional<fray::history::Node> node;
        assert(history.head("layout:default", node) == fray::errors::NONE && node && node->payload == "three");
        assert(history.latest("layout:default", node) == fray::errors::NONE && node->revision == 3);

        // The project ID is generated once and survives a rename, unlike the path.
        const std::string id = app.project("History").id();
        assert(id.size() == 32);
        auto& renamed = app.project("History");
        assert(renamed.set("project.info.name", "Renamed") == fray::errors::NONE);
        assert(projectRenameResultForTest(renamed) == fray::errors::NONE);
        assert(app.project("Renamed").id() == id);
        assert(app.project("Renamed").history().head("layout:default", node) == fray::errors::NONE &&
               node->payload == "three");
    }
    {
        fray::FrayManager app;
        assert(openProjectForTest(app, (root / "Renamed").string()) == fray::errors::NONE);
        assert(app.project("Renamed").id().size() == 32);
    }
    testApplicationHistory(root);
    testPreferenceHistory(root);
    testApplicationSnapshotKeepsProject(root);
    testSnapshotHistoryIdentity(root);
    testLegacyHistoryIdentity(root);
    return 0;
}
