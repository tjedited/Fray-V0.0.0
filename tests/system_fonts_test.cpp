#include "fray/utilities/system_fonts.hpp"

#include <cassert>

int main()
{
    std::vector<std::string> families{"zeta", "Alpha", "alpha", "Alpha", "beta"};
    fray::fonts::sortFamilies(families);
    assert((families == std::vector<std::string>{"Alpha", "alpha", "beta", "zeta"}));
#if defined(__APPLE__) || defined(_WIN32)
    const auto installed = fray::fonts::installedFamilies();
    assert(!installed.empty());
    for (const auto& name : installed)
        assert(!name.empty() && name[0] != '.' && name[0] != '@');
#endif
    return 0;
}
