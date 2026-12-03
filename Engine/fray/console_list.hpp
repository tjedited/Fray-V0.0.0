/**
 * @file
 * @brief Maintains the Engine-owned, revisioned Console entries and their receipt state.
 */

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

#include "fray.pb.h"

namespace fray
{
    /** @brief Engine-owned, revisioned Console entries and their receipt state. */
    namespace console
    {
        /**
         * @brief The Console entries the Engine owns and the Renderer shows, keyed by UID.
         * The UID is the one stamped on the message the entry describes, so the Engine, the disk log and the Renderer all refer
         * to the same thing. Every change bumps the entry's revision, which lets the Renderer ignore anything older than what it has.
         * The list is bounded; the oldest entries are forgotten first. Safe to use from any thread.
         */
        class EntryList
        {
        public:
            /**
             * @brief Creates an empty list.
             * @param capacity Most entries kept before the oldest is forgotten; at least one.
             */
            explicit EntryList(
                std::size_t capacity = 5000)
                : _capacity(capacity ? capacity : 1) {}

            /**
             * @brief Adds an entry, or returns the one already held under the same UID.
             * @param entry Entry to add, in whatever status it already has; its revision is set to 1.
             * @return The entry as held, which is the existing one when the UID was already known.
             */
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

            /** @brief What confirm() changed. */
            struct Confirmation
            {
                /** The entry as held now. */
                ConsoleEntry entry;
                /** True when the entry was unknown and has just been added; false when a held entry was updated. */
                bool added;
            };

            /**
             * @brief Records that a command was received.
             * A direct entry becomes received. A multicast entry becomes received only after all distinct recipients
             * confirm it. If the UID is unknown, the fallback is received for direct messages and pending for multicast.
             * @param fallback Entry describing the command, used only when its UID is unknown.
             * @param sender Process kind that issued the receipt.
             * @param senderId Instance ID that issued the receipt.
             * @return What changed, or nullopt if the entry was already received.
             */
            std::optional<Confirmation> confirm(
                ConsoleEntry fallback,
                ProcessKind sender = PROCESS_KIND_UNSPECIFIED,
                std::uint32_t senderId = 0)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(fallback.uid());
                if (found == _entries.end())
                {
                    fallback.set_status(fallback.destination() == PROCESS_KIND_MULTICAST
                        ? CONSOLE_COMMAND_STATUS_PENDING : CONSOLE_COMMAND_STATUS_RECEIVED);
                    fallback.set_revision(1);
                    remember(fallback);
                    return Confirmation{fallback, true};
                }
                if (found->second.status() == CONSOLE_COMMAND_STATUS_RECEIVED)
                    return std::nullopt;
                if (found->second.destination() == PROCESS_KIND_MULTICAST)
                {
                    bool expected = false;
                    for (const auto& recipient : found->second.recipients())
                        if (recipient.kind() == sender && recipient.id() == senderId)
                            expected = true;
                    if (!expected)
                    {
                        std::fprintf(stderr, "Cannot confirm multicast message %s: unexpected recipient %d:%u.\n",
                            fallback.uid().c_str(), static_cast<int>(sender), senderId);
                        return std::nullopt;
                    }
                    if (!_receipts[fallback.uid()].emplace(sender, senderId).second)
                        return std::nullopt;
                    found->second.set_received_count(static_cast<std::uint32_t>(_receipts[fallback.uid()].size()));
                    if (found->second.received_count() ==
                        static_cast<std::uint32_t>(found->second.recipients_size()))
                        found->second.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
                    found->second.set_revision(found->second.revision() + 1);
                    return Confirmation{found->second, false};
                }
                found->second.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
                found->second.set_revision(found->second.revision() + 1);
                return Confirmation{found->second, false};
            }

            /** @brief Number of entries currently held. */
            std::size_t size() const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _entries.size();
            }

        private:
            /**
             * @brief Stores an entry and forgets the oldest ones beyond capacity. The caller holds the lock.
             * @param entry Entry to store.
             */
            void remember(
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

            /** @brief Guards the entries and their order. */
            mutable std::mutex _mutex;
            /** @brief Most entries kept. */
            std::size_t _capacity;
            /** @brief Entries by UID. */
            std::unordered_map<std::string, ConsoleEntry> _entries;
            /** Distinct multicast recipients whose receipts have been observed. */
            std::unordered_map<std::string, std::set<std::pair<ProcessKind, std::uint32_t>>> _receipts;
            /** @brief UIDs oldest first, used to forget the oldest entry. */
            std::deque<std::string> _order;
        };
    }
}

#endif
