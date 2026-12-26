#ifndef _FRAY_CONSOLE_LIST_HPP_
#define _FRAY_CONSOLE_LIST_HPP_

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <unordered_map>
#include <utility>
#include "../../core/types.hpp"

#include "fray.pb.h"

namespace fray
{
    namespace console
    {
        class EntryList
        {
            public:
            explicit EntryList(
                F_size capacity = 5000)
                : _capacity(capacity ? capacity : 1)
            {
            }

            ConsoleEntry add(
                ConsoleEntry entry)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(entry.uid());
                if (found != _entries.end())
                    return found->second;
                entry.set_revision(1);
                entry.set_received_count(0);
                remember(entry);
                return entry;
            }

            struct Confirmation
            {
                ConsoleEntry entry;
                F_bool added;
            };

            std::optional<Confirmation> confirm(
                ConsoleEntry fallback,
                ProcessKind sender = PROCESS_KIND_UNSPECIFIED,
                F_ulong senderId = 0)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(fallback.uid());
                if (found == _entries.end())
                {
                    fallback.set_status(fallback.destination() == PROCESS_KIND_MULTICAST
                                            ? CONSOLE_COMMAND_STATUS_PENDING
                                            : CONSOLE_COMMAND_STATUS_RECEIVED);
                    fallback.set_revision(1);
                    remember(fallback);
                    return Confirmation{fallback, true};
                }
                if (found->second.status() == CONSOLE_COMMAND_STATUS_RECEIVED)
                    return std::nullopt;
                if (found->second.destination() == PROCESS_KIND_MULTICAST)
                {
                    F_bool expected = false;
                    for (const auto& recipient : found->second.recipients())
                        if (recipient.kind() == sender && recipient.id() == senderId)
                            expected = true;
                    if (!expected)
                    {
                        std::fprintf(
                            stderr,
                            "Cannot confirm multicast message %s: unexpected recipient %d:%u.\n",
                            fallback.uid().c_str(),
                            static_cast<int>(sender),
                            senderId);
                        return std::nullopt;
                    }
                    if (!_receipts[fallback.uid()].emplace(sender, senderId).second)
                        return std::nullopt;
                    found->second.set_received_count(
                        static_cast<F_ulong>(_receipts[fallback.uid()].size()));
                    if (found->second.received_count() ==
                        static_cast<F_ulong>(found->second.recipients_size()))
                        found->second.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
                    found->second.set_revision(found->second.revision() + 1);
                    return Confirmation{found->second, false};
                }
                found->second.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
                found->second.set_revision(found->second.revision() + 1);
                return Confirmation{found->second, false};
            }

            F_size size() const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _entries.size();
            }

            private:
            F_void remember(
                const ConsoleEntry& entry)
            {
                _entries.emplace(entry.uid(), entry);
                _order.push_back(entry.uid());
                while (_order.size() > _capacity)
                {
                    _entries.erase(_order.front());
                    _receipts.erase(_order.front());
                    _order.pop_front();
                }
            }

            mutable std::mutex _mutex;
            F_size _capacity;
            std::unordered_map<std::string, ConsoleEntry> _entries;
            std::unordered_map<std::string, std::set<std::pair<ProcessKind, F_ulong>>> _receipts;
            std::deque<std::string> _order;
        };
    } // namespace console
} // namespace fray

#endif
