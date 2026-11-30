#include "project_open_test_helper.hpp"
#include "project_rename_test_helper.hpp"
#include "fray/fray_manager.hpp"

#include <cassert>
#include <filesystem>
#include <optional>

namespace fs = std::filesystem;

int main(int argc, char** argv)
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
    return 0;
}
