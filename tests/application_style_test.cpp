#include "fray/fray/application/application_style.hpp"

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

    const auto filename = fray::style::nativeComponentVariantsFile;
    const std::string defaults = R"({"version":1,"variants":[]})";
    const std::string saved = R"({"version":1,"variants":[{"id":"custom-test"}],"text":{"version":1,"variants":[{"id":"custom-text"}],"builtins":[]}})";
    std::string contents;
    const auto legacy = directory / fray::style::basicComponentsDirectory / "fray_native_button_variants.json";
    fs::create_directories(legacy.parent_path());
    { std::ofstream output(legacy); output << "old registry"; }
    assert(fray::style::loadStyleFile(directory, filename, defaults, contents) == fray::errors::NONE && contents == defaults);
    const auto file = directory / fray::style::basicComponentsDirectory / filename;
    assert(file.filename() == "fray_native_component_variants.json");
    assert(fs::is_regular_file(file));
    { std::ifstream input(legacy); std::string old; std::getline(input, old); assert(old == "old registry"); }
    assert(fray::style::saveStyleFile(directory, filename, saved) == fray::errors::NONE);
    assert(fray::style::loadStyleFile(directory, filename, "different defaults", contents) == fray::errors::NONE && contents == saved);
    assert(fray::state::writeApplicationFile(file.parent_path(), filename, "racing defaults", false) == fray::errors::NONE);
    assert(fray::style::loadStyleFile(directory, filename, defaults, contents) == fray::errors::NONE && contents == saved);
    assert(fray::style::saveStyleFile(directory, filename, std::string("bad\0css", 7)) == fray::errors::FAILED_SAVE_STATE);
    assert(fray::style::saveStyleFile(directory, filename, std::string(fray::style::maximumStyleSize + 1, 'x')) ==
           fray::errors::FAILED_SAVE_STATE);
    assert(fray::style::loadStyleFile(directory, filename, defaults, contents) == fray::errors::NONE && contents == saved);
    assert(fray::style::saveStyleFile(directory, filename, "") == fray::errors::NONE);
    assert(fray::style::loadStyleFile(directory, filename, defaults, contents) == fray::errors::NONE && contents.empty());
    assert(fray::style::saveStyleFile(directory, "../outside", saved) == fray::errors::FAILED_SAVE_STATE);

    fs::remove(file);
    const auto target = directory / "other.json";
    { std::ofstream output(target); output << "untouched"; }
    fs::create_symlink(target, file);
    assert(fray::style::loadStyleFile(directory, filename, defaults, contents) == fray::errors::FAILED_OPEN_STORE);
    assert(fray::style::saveStyleFile(directory, filename, "overwrite") == fray::errors::FAILED_SAVE_STATE);
    std::ifstream input(target);
    std::string content;
    input >> content;
    assert(content == "untouched");
}
