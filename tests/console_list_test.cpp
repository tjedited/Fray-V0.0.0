#include <cassert>
#include <iostream>

#include "fray/console_list.hpp"

/** Builds a pending command entry with the given uid. */
static fray::ConsoleEntry command(
    const std::string& uid)
{
    fray::ConsoleEntry entry;
    entry.set_uid(uid);
    entry.set_status(fray::CONSOLE_COMMAND_STATUS_PENDING);
    return entry;
}

int main()
{
    fray::console::EntryList list(2);
    const auto added = list.add(command("a"));
    assert(added.revision() == 1 && added.status() == fray::CONSOLE_COMMAND_STATUS_PENDING);

    const auto received = list.confirm(command("a"));
    assert(received && !received->added && received->entry.revision() == 2 &&
           received->entry.status() == fray::CONSOLE_COMMAND_STATUS_RECEIVED);
    assert(!list.confirm(command("a")));
    // A late add returns what is held; it never goes back to pending.
    assert(list.add(command("a")).status() == fray::CONSOLE_COMMAND_STATUS_RECEIVED);

    // A receipt for an unknown entry adds it as already received; a repeat changes nothing.
    const auto late = list.confirm(command("b"));
    assert(late && late->added && late->entry.status() == fray::CONSOLE_COMMAND_STATUS_RECEIVED && late->entry.revision() == 1);
    assert(list.size() == 2 && !list.confirm(command("b")));

    // The oldest entry is forgotten beyond capacity.
    list.add(command("c"));
    assert(list.size() == 2);
    assert(list.add(command("a")).revision() == 1);
    std::cout << "console list ok\n";
}
