#include "project_open_test_helper.hpp"
#include "project_rename_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <cassert>
#include <filesystem>
#include <optional>

namespace fs = std::filesystem;

/**
 * @brief Verifies a domain can start a new baseline without deleting its earlier branches.
 * Shared resources need their own fresh history when their backing database changes.
 * This resets one bookmark and its redo tickets, like shelving one journal while leaving another available.
 * See fray::history::HistoryManager::resetDomain.
 * @param root Existing test directory.
 */
static void testHistoryDomainReset(
    const fs::path& root)
{
    const auto directory = root / "history-domain-reset";
    assert(fs::create_directory(directory));
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "HistoryDomainReset");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        auto history = app.applicationHistory();
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(history.record("style", 0, "old", created) == fray::errors::NONE && created);
        assert(history.record("style", 1, "edit", created) == fray::errors::NONE && created);
        assert(history.record("other", 0, "other-old", created) == fray::errors::NONE && created);
        assert(history.record("other", 1, "other-edit", created) == fray::errors::NONE && created);
        assert(history.step("other", false, node) == fray::errors::NONE && node);
        assert(history.step("style", false, node) == fray::errors::NONE && node);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_style_reset BEFORE DELETE ON fray_history_heads "
                "WHEN OLD.domain = 'style' BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(history.resetDomain("style") == fray::errors::FAILED_HISTORY);
        std::optional<fray::history::Step> candidate;
        assert(history.peek("style", true, candidate) == fray::errors::NONE && candidate &&
               candidate->action.payload == "edit");
        assert(history.head("style", node) == fray::errors::NONE && node && node->payload == "old");
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_style_reset", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(history.resetDomain("style") == fray::errors::NONE);
        assert(history.head("style", node) == fray::errors::NONE && !node);
        assert(history.peek("style", true, candidate) == fray::errors::NONE && !candidate);
        assert(history.find("style", 1, node) == fray::errors::NONE && node && node->payload == "edit");
        assert(history.step("", true, node) == fray::errors::NONE && node && node->payload == "other-edit");
        assert(history.record("style", 2, "baseline", created) == fray::errors::NONE && created);
        assert(history.head("style", node) == fray::errors::NONE && node && node->parentId == 0);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "HistoryDomainReset");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::optional<fray::history::Node> node;
        assert(app.applicationHistory().head("style", node) == fray::errors::NONE && node &&
               node->payload == "baseline");
        assert(app.applicationHistory().step("style", false, node) == fray::errors::NONE && !node);
        assert(app.applicationHistory().find("style", 1, node) == fray::errors::NONE && node &&
               node->payload == "edit");
    }
}

/**
 * @brief Exercises guarded style history, recovery, conflicts, and database switches.
 * The shared registry and database must remain consistent without overwriting an externally changed file.
 * This interrupts and resumes work orders around history changes, like recovering an unfinished filing job.
 * See fray::FrayManager::saveNativeComponentVariants and fray::FrayManager::stepApplicationStyles.
 * @param root Existing test directory.
 */
static void testStyleHistory(
    const fs::path& root)
{
    const auto directory = root / "style-history";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "AlternateStyle") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    const auto alternate = directory / "AlternateStyle.sqlite";
    const std::string base = R"({"version":1,"variants":[]})";
    const std::string first = R"({"version":1,"variants":[1]})";
    const std::string second = R"({"version":1,"variants":[2]})";
    fs::path initial;
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "StyleHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        initial = app.applicationStatePath();
        std::uint64_t epoch = 0;
        std::string contents;
        assert(app.loadNativeComponentVariants(contents, &epoch) == fray::errors::NONE && contents == base && epoch);
        assert(app.saveNativeComponentVariants(base, first, epoch) == fray::errors::NONE);
        assert(app.saveNativeComponentVariants(base, second, epoch) == fray::errors::FAILED_HISTORY);
        assert(app.saveNativeComponentVariants(first, second, epoch + 1) == fray::errors::FAILED_HISTORY);
        fray::ApplicationPreferenceChange preference;
        preference.set_package_on_close(true);
        assert(app.changeApplicationPreferences(preference) == fray::errors::NONE);
        assert(app.saveNativeComponentVariants(first, second, epoch) == fray::errors::NONE);
        auto history = app.applicationHistory();
        fray::history::Selection selected;
        std::optional<fray::history::Node> restored;
        assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step &&
               selected.step->action.domain == fray::applicationStyleDomain);
        assert(app.stepApplicationStyles(false, selected, epoch, "", first, restored) == fray::errors::FAILED_HISTORY);
        assert(app.stepApplicationStyles(false, selected, epoch, "", second, restored) == fray::errors::NONE &&
               restored && restored->payload == first);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == first);
        assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step &&
               selected.step->action.domain == fray::applicationPreferencesDomain);
        assert(history.snapshot("", true, selected) == fray::errors::NONE && selected.step);
        assert(app.stepApplicationStyles(true, selected, epoch, "", first, restored) == fray::errors::NONE &&
               restored && restored->payload == second);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == second);

        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_style_intent BEFORE UPDATE ON fray_style_recovery "
                "WHEN NEW.before IS NOT NULL BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.saveNativeComponentVariants(second, first, epoch) == fray::errors::FAILED_HISTORY);
        assert(history.head(fray::applicationStyleDomain, restored) == fray::errors::NONE &&
               restored && restored->payload == second);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == second);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_style_intent", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);

        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_style_completion BEFORE UPDATE ON fray_style_recovery "
                "WHEN OLD.before IS NOT NULL AND NEW.before IS NULL BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.saveNativeComponentVariants(second, first, epoch) == fray::errors::FAILED_HISTORY);
        assert(fray::style::loadStyleFile(directory, fray::style::nativeComponentVariantsFile, base, contents) ==
               fray::errors::NONE && contents == first);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_style_completion", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == first);
        assert(app.saveNativeComponentVariants(first, second, epoch) == fray::errors::NONE);

        assert(history.snapshot(fray::applicationStyleDomain, false, selected) == fray::errors::NONE && selected.step);
        auto& store = app.state("Fray");
        assert(store.withDatabase([&](sqlite3* db)
        {
            if (sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
                return fray::errors::FAILED_HISTORY;
            const auto result = history.apply(*selected.step, false, selected.changes);
            if (result != fray::errors::NONE ||
                fray::style::stageReplacement(store, second, first) != fray::errors::NONE ||
                sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) != SQLITE_OK)
            {
                sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr);
                return fray::errors::FAILED_HISTORY;
            }
            return fray::errors::NONE;
        }) == fray::errors::NONE);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "StyleHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::string contents;
        const auto file = directory / fray::style::basicComponentsDirectory / fray::style::nativeComponentVariantsFile;
        assert(fs::remove(file));
        assert(app.loadNativeComponentVariants(contents) == fray::errors::FAILED_OPEN_STORE);
        assert(!fs::exists(file));
        assert(fray::style::saveStyleFile(directory, fray::style::nativeComponentVariantsFile, "external") == fray::errors::NONE);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::FAILED_HISTORY);
        assert(fray::style::loadStyleFile(directory, fray::style::nativeComponentVariantsFile, base, contents) ==
               fray::errors::NONE && contents == "external");
        assert(fray::style::saveStyleFile(directory, fray::style::nativeComponentVariantsFile, second) == fray::errors::NONE);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == first);
        const auto oldEpoch = app.applicationHistoryEpoch();
        assert(app.switchApplicationState(alternate) == fray::errors::NONE);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == first);
        assert(app.saveNativeComponentVariants(first, second, oldEpoch) == fray::errors::FAILED_HISTORY);
        assert(app.saveNativeComponentVariants(first, second, app.applicationHistoryEpoch()) == fray::errors::NONE);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_style_switch BEFORE DELETE ON fray_history_heads "
                "WHEN OLD.domain = 'application:styles' BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.switchApplicationState(alternate) == fray::errors::FAILED_HISTORY);
        assert(app.applicationStatePath() == initial);
        {
            fray::files::FileManager files;
            fray::state::StateManager state;
            assert(files.openDatabase(alternate) == fray::errors::NONE);
            assert(state.open(files, "Fray", "StyleHistory", true) == fray::errors::NONE);
            fray::style::Recovery recovery;
            std::optional<fray::history::Node> node;
            assert(fray::style::readRecovery(state, recovery) == fray::errors::NONE && recovery.rebase);
            assert(fray::history::HistoryManager(state).head(fray::applicationStyleDomain, node) ==
                   fray::errors::NONE && node && node->payload == second);
            assert(state.withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "DROP TRIGGER reject_style_switch", nullptr, nullptr, nullptr) == SQLITE_OK
                    ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(state.close() == fray::errors::NONE);
            assert(files.close() == fray::errors::NONE);
        }
        assert(app.switchApplicationState(alternate) == fray::errors::NONE);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == second);
        std::optional<fray::history::Node> node;
        assert(app.applicationHistory().head(fray::applicationStyleDomain, node) == fray::errors::NONE && !node);
        assert(app.saveNativeComponentVariants(second, first, app.applicationHistoryEpoch()) == fray::errors::NONE);
        assert(app.applicationHistory().head(fray::applicationStyleDomain, node) == fray::errors::NONE && node &&
               node->payload == first);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "StyleHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::optional<fray::history::Node> node;
        assert(app.applicationHistory().head(fray::applicationStyleDomain, node) == fray::errors::NONE && node &&
               node->payload == first);
        fray::history::Selection selected;
        assert(app.applicationHistory().snapshot(fray::applicationStyleDomain, false, selected) == fray::errors::NONE &&
               selected.step);
        assert(app.stepApplicationStyles(false, selected, app.applicationHistoryEpoch(), "", first, node) == fray::errors::NONE &&
               node && node->payload == second);
        assert(fray::style::updateRecovery(app.state("Fray"), true, false) == fray::errors::NONE);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "StyleHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::string contents;
        std::optional<fray::history::Node> node;
        assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == second);
        assert(app.applicationHistory().head(fray::applicationStyleDomain, node) == fray::errors::NONE && !node);
    }
}

/**
 * @brief Verifies redo follows undo order across domains and survives reopening.
 * Scoped undo can run in a different order from action creation, so creation timestamps are insufficient.
 * The test reverses that order and checks branching, like returning the latest undo ticket first.
 * See fray::history::HistoryManager::redoCandidate.
 * @param root Existing test directory.
 */
static void testRedoOrdering(
    const fs::path& root)
{
    const auto directory = root / "redo-order";
    assert(fs::create_directory(directory));
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "RedoOrder");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        auto history = app.applicationHistory();
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(history.record("a", 0, "a0", created) == fray::errors::NONE && created);
        assert(history.record("a", 1, "a1", created) == fray::errors::NONE && created);
        assert(history.record("b", 0, "b0", created) == fray::errors::NONE && created);
        assert(history.record("b", 1, "b1", created) == fray::errors::NONE && created);
        assert(history.step("a", false, node) == fray::errors::NONE && node && node->payload == "a0");
        assert(history.step("b", false, node) == fray::errors::NONE && node && node->payload == "b0");
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "RedoOrder");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        auto history = app.applicationHistory();
        bool created = false;
        std::optional<fray::history::Node> node;
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_redo_head BEFORE UPDATE ON fray_history_heads "
                "BEGIN SELECT RAISE(ABORT, 'rejected'); END", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(history.step("", true, node) == fray::errors::FAILED_HISTORY && !node);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_redo_head", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(history.step("", true, node) == fray::errors::NONE && node && node->payload == "b1");
        assert(history.step("", true, node) == fray::errors::NONE && node && node->payload == "a1");
        assert(history.step("a", false, node) == fray::errors::NONE && node && node->payload == "a0");
        assert(history.step("b", false, node) == fray::errors::NONE && node && node->payload == "b0");
        assert(history.record("a", 1, "duplicate", created) == fray::errors::NONE && !created);
        std::optional<fray::history::Step> candidate;
        assert(history.peek("a", true, candidate) == fray::errors::NONE && candidate &&
               candidate->action.payload == "a1");
        assert(history.record("a", 2, "a2", created) == fray::errors::NONE && created);
        assert(history.step("", true, node) == fray::errors::NONE && node && node->payload == "b1");
        assert(history.step("", true, node) == fray::errors::NONE && !node);
        assert(history.find("a", 1, node) == fray::errors::NONE && node && node->payload == "a1");
        assert(history.step("a", false, node) == fray::errors::NONE && node && node->payload == "a0");
        assert(history.step("a", true, node) == fray::errors::NONE && node && node->payload == "a2");
    }
}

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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "HistoryApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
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
        fray::history::Selection selection;
        assert(app.applicationHistory().snapshot("workspace", false, selection) == fray::errors::NONE && selection.step);
        bool current = false;
        assert(app.applicationHistory().isCurrent(selection, current) == fray::errors::NONE && current);
        assert(app.applicationHistory().step("workspace", false, node) == fray::errors::NONE && node);
        assert(app.applicationHistory().step("workspace", true, node) == fray::errors::NONE && node);
        assert(app.applicationHistory().isCurrent(selection, current) == fray::errors::NONE && !current);
        assert(app.applicationHistory().apply(*selection.step, false, selection.changes) == fray::errors::FAILED_HISTORY);
        assert(app.applicationHistory().head("workspace", node) == fray::errors::NONE &&
               node && node->payload == "changed");
        assert(app.applicationHistory().snapshot("workspace", false, selection) == fray::errors::NONE && selection.step);
        assert(app.applicationHistory().record("guard-test", 1, "other domain", created) == fray::errors::NONE && created);
        assert(app.applicationHistory().apply(*selection.step, false, selection.changes) == fray::errors::FAILED_HISTORY);
        assert(app.applicationHistory().head("workspace", node) == fray::errors::NONE &&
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "HistoryApplication");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "PreferenceHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "PreferenceHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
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
 * @brief Verifies projectless workspace history is guarded and follows the selected database.
 * Workspace edits must retain their baseline and reject stale edits across database switches.
 * This edits and revisits separate journals, like switching between two workspace notebooks.
 * See fray::FrayManager::recordApplicationWorkspace for guarded recording.
 * @param root Existing test directory.
 */
static void testApplicationWorkspaceHistory(
    const fs::path& root)
{
    const auto directory = root / "application-workspace-history";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "OtherWorkspace") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }
    fs::path initial;
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "WorkspaceHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        initial = app.applicationStatePath();
        std::optional<fray::history::Node> head;
        std::uint64_t epoch = 0;
        assert(app.readApplicationWorkspace(head, epoch) == fray::errors::NONE && !head);

        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_workspace BEFORE INSERT ON fray_history_nodes "
                "WHEN NEW.domain = 'application:workspace' AND NEW.payload = 'bad' "
                "BEGIN SELECT RAISE(ABORT, 'rejected'); END", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.recordApplicationWorkspace("initial", "bad", epoch) != fray::errors::NONE);
        std::uint64_t currentEpoch = 0;
        assert(app.readApplicationWorkspace(head, currentEpoch) == fray::errors::NONE && !head);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_workspace", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);

        assert(app.recordApplicationWorkspace("initial", "edited", epoch) == fray::errors::NONE);
        assert(app.readApplicationWorkspace(head, currentEpoch) == fray::errors::NONE &&
               head && head->revision == 1 && head->payload == "edited");
        assert(app.recordApplicationWorkspace("initial", "stale", epoch) == fray::errors::FAILED_HISTORY);
        fray::history::Selection selected;
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, false, selected) == fray::errors::NONE &&
               selected.step);
        std::optional<fray::history::Node> restored;
        assert(app.stepApplicationWorkspace(false, selected, epoch, "wrong-project", restored) == fray::errors::FAILED_HISTORY &&
               !restored);
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, false, selected) == fray::errors::NONE &&
               selected.step);
        assert(app.stepApplicationWorkspace(false, selected, epoch, "", restored) == fray::errors::NONE &&
               restored && restored->payload == "initial");
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, true, selected) == fray::errors::NONE &&
               selected.step);
        assert(app.stepApplicationWorkspace(true, selected, epoch, "", restored) == fray::errors::NONE &&
               restored && restored->payload == "edited");
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, false, selected) == fray::errors::NONE &&
               selected.step);
        assert(app.stepApplicationWorkspace(false, selected, epoch, "", restored) == fray::errors::NONE &&
               restored && restored->payload == "initial");
        assert(app.recordApplicationWorkspace("initial", "branch", epoch) == fray::errors::NONE);
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, true, selected) == fray::errors::NONE &&
               !selected.step);
        assert(app.applicationHistory().snapshot(fray::applicationWorkspaceDomain, false, selected) == fray::errors::NONE &&
               selected.step);

        assert(app.switchApplicationState(directory / "OtherWorkspace.sqlite") == fray::errors::NONE);
        assert(app.readApplicationWorkspace(head, currentEpoch) == fray::errors::NONE && !head && currentEpoch != epoch);
        assert(app.recordApplicationWorkspace("branch", "wrong database", epoch) == fray::errors::FAILED_HISTORY);
        assert(app.recordApplicationWorkspace("other", "other edit", currentEpoch) == fray::errors::NONE);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.readApplicationWorkspace(head, currentEpoch) == fray::errors::NONE && head && head->payload == "branch");
        assert(app.recordApplicationWorkspace("branch", "stale epoch", epoch) == fray::errors::FAILED_HISTORY);
        assert(app.stepApplicationWorkspace(false, selected, epoch, "", restored) == fray::errors::FAILED_HISTORY && !restored);
        assert(app.readApplicationWorkspace(head, currentEpoch) == fray::errors::NONE && head && head->payload == "branch");
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "WorkspaceHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::optional<fray::history::Node> head;
        std::uint64_t epoch = 0;
        assert(app.readApplicationWorkspace(head, epoch) == fray::errors::NONE && head && head->payload == "branch");
    }
}

/**
 * @brief Verifies persistent comparison columns and independent unfinished drafts.
 * Removing and restoring columns must retain newer scratch text without making typing an undo action.
 * This revisits column bookmarks while preserving notes in a separate drawer.
 * See fray::FrayManager::recordApplicationStyleWorkbench.
 * @param root Existing test directory.
 */
static void testApplicationStyleWorkbenchHistory(
    const fs::path& root)
{
    const auto directory = root / "application-style-workbench-history";
    const std::string colorDraft = R"({"version":1,"properties":[],"colors":[["[\"button\",\"variant\",\"default\",\"color\"]","#123456"]]})";
    assert(fs::create_directory(directory));
    {
        fray::files::FileManager files;
        fray::state::StateManager state;
        assert(files.openDirectory(directory, "OtherWorkbench") == fray::errors::NONE);
        assert(state.open(files) == fray::errors::NONE);
        assert(state.set("application.info.stateKind", "application") == fray::errors::NONE);
        assert(state.close() == fray::errors::NONE);
        assert(files.close() == fray::errors::NONE);
    }

    /**
     * @brief Verifies slot and style edits share undo, rollback, branching, and recovery.
     * Independent journals must never restore half of a layer operation.
     * This interrupts a paired filing job and checks both bookmarks; see FrayManager::stepApplicationStyleGroup.
     */
    const auto testLinkedStyleWorkbenchHistory = [&root]()
    {
        const auto directory = root / "linked-style-workbench";
        assert(fs::create_directory(directory));
        const std::string base = R"({"version":1,"variants":[]})";
        const std::string first = R"({"version":1,"variants":[1]})";
        const std::string second = R"({"version":1,"variants":[2]})";
        {
            fray::threads::ThreadManager appThreads;
            fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
            fray::FrayManager app(appThreads, "LinkedStyleWorkbench");
            app.setTestLogManager(logManager);
            app.setApplicationStateFolder(directory);
            assert(app.init() == fray::errors::NONE);
            assert(app.openApplicationState() == fray::errors::NONE);
            std::string contents;
            std::uint64_t epoch = 0;
            assert(app.loadNativeComponentVariants(contents, &epoch) == fray::errors::NONE && contents == base);
            assert(app.recordApplicationStyleWorkbench("one", "two", "", "draft", epoch, base, first) == fray::errors::NONE);
            auto history = app.applicationHistory();
            fray::history::Selection selected;
            std::optional<fray::history::Node> paired;
            std::vector<fray::history::Node> restored;
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step &&
                   selected.step->action.domain == fray::applicationStyleWorkbenchDomain);
            assert(history.partner(selected.step->action, paired) == fray::errors::NONE && paired &&
                   paired->domain == fray::applicationStyleDomain);
            assert(app.stepApplicationStyleGroup(false, selected, epoch, "", base, "two", restored) == fray::errors::FAILED_HISTORY &&
                   restored.empty());
            assert(fray::style::saveStyleFile(directory, fray::style::nativeComponentVariantsFile, second) == fray::errors::NONE);
            assert(app.stepApplicationStyleGroup(false, selected, epoch, "", second, "two", restored) == fray::errors::FAILED_HISTORY &&
                   restored.empty());
            assert(fray::style::saveStyleFile(directory, fray::style::nativeComponentVariantsFile, first) == fray::errors::NONE);
            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "CREATE TRIGGER reject_linked_second BEFORE UPDATE ON fray_history_heads "
                    "WHEN OLD.domain='application:styles' BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                    nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step);
            assert(app.stepApplicationStyleGroup(false, selected, epoch, "", first, "two", restored) != fray::errors::NONE);
            std::optional<fray::history::Node> head;
            assert(history.head(fray::applicationStyleWorkbenchDomain, head) == fray::errors::NONE && head->payload == "two");
            assert(history.head(fray::applicationStyleDomain, head) == fray::errors::NONE && head->payload == first);
            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "DROP TRIGGER reject_linked_second", nullptr, nullptr, nullptr) == SQLITE_OK
                    ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(app.recordApplicationStyleWorkbench("two", "three", "draft", "latest-draft", epoch) == fray::errors::NONE);
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step &&
                   selected.step->action.payload == "three");
            assert(app.stepApplicationStyleWorkbench(false, selected, epoch, "", "three", head) == fray::errors::NONE &&
                   head->payload == "two");
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step);
            assert(app.stepApplicationStyleGroup(false, selected, epoch, "", first, "two", restored) == fray::errors::NONE &&
                   restored.size() == 2);
            assert(history.head(fray::applicationStyleWorkbenchDomain, head) == fray::errors::NONE && head->payload == "one");
            assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == base);
            std::string drafts;
            std::uint64_t currentEpoch = 0;
            assert(app.readApplicationStyleWorkbench(head, drafts, currentEpoch) == fray::errors::NONE &&
                   drafts == "latest-draft");
            assert(history.snapshot("", true, selected) == fray::errors::NONE && selected.step);
            assert(app.stepApplicationStyleGroup(true, selected, epoch, "", base, "one", restored) == fray::errors::NONE &&
                   restored.size() == 2);
            assert(app.loadNativeComponentVariants(contents) == fray::errors::NONE && contents == first);
            assert(history.head(fray::applicationStyleWorkbenchDomain, head) == fray::errors::NONE && head->payload == "two");

            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "CREATE TRIGGER reject_linked_intent BEFORE UPDATE ON fray_style_recovery "
                    "WHEN NEW.before IS NOT NULL BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                    nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(app.recordApplicationStyleWorkbench("two", "four", "latest-draft", "lost", epoch, first, second) != fray::errors::NONE);
            assert(history.head(fray::applicationStyleWorkbenchDomain, head) == fray::errors::NONE && head->payload == "two");
            assert(history.head(fray::applicationStyleDomain, head) == fray::errors::NONE && head->payload == first);
            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "DROP TRIGGER reject_linked_intent", nullptr, nullptr, nullptr) == SQLITE_OK
                    ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step);
            assert(app.stepApplicationStyleGroup(false, selected, epoch, "", first, "two", restored) == fray::errors::NONE);
            assert(app.saveNativeComponentVariants(base, second, epoch) == fray::errors::NONE);
            assert(history.snapshot("", true, selected) == fray::errors::NONE && !selected.step);
            assert(history.snapshot("", false, selected) == fray::errors::NONE && selected.step);
            assert(app.stepApplicationStyles(false, selected, epoch, "", second, head) == fray::errors::NONE && head->payload == base);
            assert(history.snapshot("", true, selected) == fray::errors::NONE && selected.step &&
                   selected.step->action.payload == second);
            assert(app.stepApplicationStyles(true, selected, epoch, "", base, head) == fray::errors::NONE);

            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "CREATE TRIGGER reject_linked_completion BEFORE UPDATE ON fray_style_recovery "
                    "WHEN OLD.before IS NOT NULL AND NEW.before IS NULL BEGIN SELECT RAISE(ABORT, 'rejected'); END",
                    nullptr, nullptr, nullptr) == SQLITE_OK ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
            assert(app.recordApplicationStyleWorkbench("one", "recovered", "latest-draft", "retained", epoch, second, first) != fray::errors::NONE);
            assert(history.head(fray::applicationStyleWorkbenchDomain, head) == fray::errors::NONE && head->payload == "recovered");
            assert(history.head(fray::applicationStyleDomain, head) == fray::errors::NONE && head->payload == first);
            assert(app.state("Fray").withDatabase([](sqlite3* db)
            {
                return sqlite3_exec(db, "DROP TRIGGER reject_linked_completion", nullptr, nullptr, nullptr) == SQLITE_OK
                    ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
            }) == fray::errors::NONE);
        }
        {
            fray::threads::ThreadManager appThreads;
            fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
            fray::FrayManager app(appThreads, "LinkedStyleWorkbench");
            app.setTestLogManager(logManager);
            app.setApplicationStateFolder(directory);
            assert(app.init() == fray::errors::NONE);
            assert(app.openApplicationState() == fray::errors::NONE);
            std::string contents, drafts;
            std::uint64_t epoch = 0;
            std::optional<fray::history::Node> head;
            assert(app.readApplicationStyleWorkbench(head, drafts, epoch, &contents) == fray::errors::NONE &&
                   head->payload == "recovered" && drafts == "retained" && contents == first);
        }
    };
    testLinkedStyleWorkbenchHistory();
    fs::path initial;
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "WorkbenchHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        initial = app.applicationStatePath();
        std::optional<fray::history::Node> head;
        std::uint64_t epoch = 0;
        std::string drafts;
        assert(app.readApplicationStyleWorkbench(head, drafts, epoch) == fray::errors::NONE &&
               !head && drafts.empty() && epoch);
        assert(app.recordApplicationStyleWorkbench("one", "one", "", "draft-a", epoch) == fray::errors::NONE);
        fray::history::Selection selected;
        assert(app.applicationHistory().snapshot("", false, selected) == fray::errors::NONE && !selected.step);
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "CREATE TRIGGER reject_workbench_drafts BEFORE UPDATE ON fray_style_workbench_drafts "
                "BEGIN SELECT RAISE(ABORT, 'rejected'); END", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("one", "two", "draft-a", "draft-copy", epoch) != fray::errors::NONE);
        std::uint64_t currentEpoch = 0;
        assert(app.readApplicationStyleWorkbench(head, drafts, currentEpoch) == fray::errors::NONE &&
               !head && drafts == "draft-a");
        assert(app.state("Fray").withDatabase([](sqlite3* db)
        {
            return sqlite3_exec(db, "DROP TRIGGER reject_workbench_drafts", nullptr, nullptr, nullptr) == SQLITE_OK
                ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
        }) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("one", "two", "draft-a", "draft-copy", epoch) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("two", "one", "draft-copy", "draft-copy", epoch) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("one", "one", "draft-copy", "draft-newer", epoch) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("one", "wrong", "draft-copy", "lost", epoch) == fray::errors::FAILED_HISTORY);
        assert(app.applicationHistory().snapshot("", false, selected) == fray::errors::NONE && selected.step &&
               selected.step->action.domain == fray::applicationStyleWorkbenchDomain);
        std::optional<fray::history::Node> restored;
        assert(app.stepApplicationStyleWorkbench(false, selected, epoch, "", "stale", restored) == fray::errors::FAILED_HISTORY &&
               !restored);
        assert(app.stepApplicationStyleWorkbench(false, selected, epoch, "", "one", restored) == fray::errors::NONE &&
               restored && restored->payload == "two");
        assert(app.readApplicationStyleWorkbench(head, drafts, currentEpoch) == fray::errors::NONE &&
               head && head->payload == "two" && drafts == "draft-newer");
        assert(app.applicationHistory().snapshot("", true, selected) == fray::errors::NONE && selected.step);
        assert(app.stepApplicationStyleWorkbench(true, selected, epoch, "", "two", restored) == fray::errors::NONE &&
               restored && restored->payload == "one");
        assert(app.applicationHistory().snapshot("", false, selected) == fray::errors::NONE && selected.step);
        assert(app.stepApplicationStyleWorkbench(false, selected, epoch, "", "one", restored) == fray::errors::NONE &&
               restored && restored->payload == "two");
        assert(app.recordApplicationStyleWorkbench("two", "branch", "draft-newer", "draft-newer", epoch) == fray::errors::NONE);
        assert(app.recordApplicationStyleWorkbench("branch", "branch", "draft-newer", colorDraft, epoch) == fray::errors::NONE);
        assert(app.applicationHistory().snapshot("", true, selected) == fray::errors::NONE && !selected.step);
        assert(app.switchApplicationState(directory / "OtherWorkbench.sqlite") == fray::errors::NONE);
        assert(app.readApplicationStyleWorkbench(head, drafts, currentEpoch) == fray::errors::NONE &&
               !head && drafts.empty() && currentEpoch != epoch);
        assert(app.recordApplicationStyleWorkbench("branch", "stale", colorDraft, "bad", epoch) == fray::errors::FAILED_HISTORY);
        assert(app.recordApplicationStyleWorkbench("other", "other", "", "other-draft", currentEpoch) == fray::errors::NONE);
        assert(app.switchApplicationState(initial) == fray::errors::NONE);
        assert(app.readApplicationStyleWorkbench(head, drafts, currentEpoch) == fray::errors::NONE &&
               head && head->payload == "branch" && drafts == colorDraft);
    }
    {
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads, "WorkbenchHistory");
        app.setTestLogManager(logManager);
        app.setApplicationStateFolder(directory);
        assert(app.init() == fray::errors::NONE);
        assert(app.openApplicationState() == fray::errors::NONE);
        std::optional<fray::history::Node> head;
        std::string drafts;
        std::uint64_t epoch = 0;
        assert(app.readApplicationStyleWorkbench(head, drafts, epoch) == fray::errors::NONE &&
               head && head->payload == "branch" && drafts == colorDraft);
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
    fray::threads::ThreadManager appThreads;
    fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
    fray::FrayManager app(appThreads, "SnapshotApplication");
    app.setTestLogManager(logManager);
    app.setApplicationStateFolder(directory);
    assert(app.init() == fray::errors::NONE);
    assert(app.openApplicationState() == fray::errors::NONE);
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
 * @brief Rejects incomplete journals and verifies failed identity writes leave a current journal unchanged.
 * Missing identity or ordering tables cannot safely be reconstructed from journal entries.
 * The test rejects an incomplete journal, then checks a failed write against a current one.
 * See fray::history::HistoryManager::head for journal reads.
 * @param root Existing test directory.
 */
static void testHistoryIdentityValidation(
    const fs::path& root)
{
    const auto directory = root / "history-identity-validation";
    assert(fs::create_directory(directory));
    fray::files::FileManager files;
    fray::state::StateManager state;
    assert(files.openDirectory(directory, "Identity") == fray::errors::NONE);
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
    assert(history.head("layout", node) == fray::errors::FAILED_HISTORY && !node);
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        const char* sql = "CREATE TABLE fray_history_node_uids "
                          "(node_id INTEGER PRIMARY KEY NOT NULL, uid TEXT NOT NULL UNIQUE);"
                          "INSERT INTO fray_history_node_uids VALUES (1, '00000000000000000000000000000001');";
        return sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    assert(history.head("layout", node) == fray::errors::FAILED_HISTORY && !node);
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        const char* sql = "DELETE FROM fray_history_node_uids; DELETE FROM fray_history_heads; "
                          "DELETE FROM fray_history_nodes;";
        return sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    bool created = false;
    assert(history.record("layout", 1, "current", created) == fray::errors::NONE && created);
    assert(history.head("layout", node) == fray::errors::NONE && node &&
           node->payload == "current" && fray::identity::valid(node->uid));
    const auto uid = node->uid;
    assert(state.withDatabase([](sqlite3* db) -> F_err
    {
        return sqlite3_exec(db, "CREATE TRIGGER reject_identity BEFORE INSERT ON fray_history_node_uids "
                                "BEGIN SELECT RAISE(ABORT, 'rejected'); END", nullptr, nullptr, nullptr) == SQLITE_OK
            ? fray::errors::NONE : fray::errors::FAILED_HISTORY;
    }) == fray::errors::NONE);
    created = true;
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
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
        fray::threads::ThreadManager appThreads;
        fray::logs::LogManager logManager(fray::logs::LogManager::Capture::disabled);
        fray::FrayManager app(appThreads);
        app.setTestLogManager(logManager);
        assert(app.init() == fray::errors::NONE);
        assert(openProjectForTest(app, (root / "Renamed").string()) == fray::errors::NONE);
        assert(app.project("Renamed").id().size() == 32);
    }
    testApplicationHistory(root);
    testRedoOrdering(root);
    testHistoryDomainReset(root);
    testStyleHistory(root);
    testPreferenceHistory(root);
    testApplicationWorkspaceHistory(root);
    testApplicationStyleWorkbenchHistory(root);
    testApplicationSnapshotKeepsProject(root);
    testSnapshotHistoryIdentity(root);
    testHistoryIdentityValidation(root);
    return 0;
}
