#include "fray/application_style.hpp"

#include <cassert>
#include <filesystem>
#include <fstream>
#include <string>

namespace fs = std::filesystem;

int main(
    int argc,
    char** argv)
{
    assert(argc == 2);
    const fs::path directory = argv[1];
    fs::path location;
    const auto firstDatabase = fs::absolute(directory / "first.sqlite");
    const auto secondDatabase = fs::absolute(directory / "second.sqlite");
    assert(fray::state::readApplicationLocation(directory, location) == fray::errors::NONE && location.empty());
    assert(fray::state::writeApplicationLocation(directory, firstDatabase) == fray::errors::NONE);
    assert(fray::state::writeApplicationLocation(directory, secondDatabase) == fray::errors::NONE);
    assert(fray::state::writeApplicationLocation(directory, "relative.sqlite") == fray::errors::FAILED_SAVE_STATE);
    assert(fray::state::readApplicationLocation(directory, location) == fray::errors::NONE && location == secondDatabase);
    std::string css;
    const std::string defaults = ":root { --example: 1; }\n";
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::NONE);
    assert(css == defaults);
    const auto file = directory / fray::style::buttonDirectory / fray::style::buttonFile;
    assert(fs::is_regular_file(file));

    const std::string edited = "/* retained */\n:root { --example: calc(2 * 3); }\n";
    assert(fray::style::saveButtonStyle(directory, edited) == fray::errors::NONE);
    assert(fray::style::loadButtonStyle(directory, "different defaults", css) == fray::errors::NONE);
    assert(css == edited);
    assert(fray::state::writeApplicationFile(file.parent_path(), fray::style::buttonFile, "racing defaults", false) ==
           fray::errors::NONE);
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::NONE && css == edited);
    assert(fray::style::saveButtonStyle(directory, std::string("bad\0css", 7)) == fray::errors::FAILED_SAVE_STATE);
    assert(fray::style::saveButtonStyle(directory, std::string(fray::style::maximumStyleSize + 1, 'x')) ==
           fray::errors::FAILED_SAVE_STATE);
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::NONE && css == edited);
    assert(fray::style::saveButtonStyle(directory, "") == fray::errors::NONE);
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::NONE && css.empty());

    const std::string initialRegistry = R"({"version":1,"variants":[]})";
    std::string registry;
    assert(fray::style::loadStyleFile(directory, fray::style::nativeButtonVariantsFile, initialRegistry, registry) ==
           fray::errors::NONE && registry == initialRegistry);
    const std::string savedRegistry = R"({"version":1,"variants":[{"id":"custom-test"}],"text":{"version":1,"variants":[{"id":"custom-text"}],"builtins":[]}})";
    assert(fray::style::saveStyleFile(directory, fray::style::nativeButtonVariantsFile, savedRegistry) == fray::errors::NONE);
    assert(fray::style::loadStyleFile(directory, fray::style::nativeButtonVariantsFile, initialRegistry, registry) ==
           fray::errors::NONE && registry == savedRegistry);
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::NONE && css.empty());
    assert(fray::style::saveStyleFile(directory, "../outside", savedRegistry) == fray::errors::FAILED_SAVE_STATE);

    fs::remove(file);
    const auto target = directory / "other.css";
    { std::ofstream output(target); output << "untouched"; }
    fs::create_symlink(target, file);
    assert(fray::style::loadButtonStyle(directory, defaults, css) == fray::errors::FAILED_OPEN_STORE);
    assert(fray::style::saveButtonStyle(directory, "overwrite") == fray::errors::FAILED_SAVE_STATE);
    std::ifstream input(target);
    std::string content;
    input >> content;
    assert(content == "untouched");
}
