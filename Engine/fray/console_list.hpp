/* console_list.hpp */

#ifndef _FRAY_CONSOLE_LIST_HPP_
#define _FRAY_CONSOLE_LIST_HPP_

#include <cstddef>
#include <deque>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>

#include "fray.pb.h"

namespace fray
{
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
             * A held entry becomes received; a duplicate receipt changes nothing. If the list no longer knows the UID
             * (the entry was forgotten, or the Engine restarted), the fallback is added as an already received entry instead.
             * @param fallback Entry describing the command, used only when its UID is unknown; its status is set to received.
             * @return What changed, or nullopt if the entry was already received.
             */
            std::optional<Confirmation> confirm(
                ConsoleEntry fallback)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                const auto found = _entries.find(fallback.uid());
                if (found == _entries.end())
                {
                    fallback.set_status(CONSOLE_COMMAND_STATUS_RECEIVED);
                    fallback.set_revision(1);
                    remember(fallback);
                    return Confirmation{fallback, true};
                }
                if (found->second.status() == CONSOLE_COMMAND_STATUS_RECEIVED)
                    return std::nullopt;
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
                    _order.pop_front();
                }
            }

            /** @brief Guards the entries and their order. */
            mutable std::mutex _mutex;
            /** @brief Most entries kept. */
            std::size_t _capacity;
            /** @brief Entries by UID. */
            std::unordered_map<std::string, ConsoleEntry> _entries;
            /** @brief UIDs oldest first, used to forget the oldest entry. */
            std::deque<std::string> _order;
        };
    }
}

#endif
