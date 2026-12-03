/**
 * @file
 * @brief Maintains the Engine's recent Console entries and observed command receipts.
 * A bounded, revisioned list lets the Renderer display current entries without treating older updates as newer.
 * The list indexes entries by UID, tracks distinct multicast receipts, and evicts old entries when full.
 * Like a limited-size dispatch board, it records updates to recent messages.
 * See fray::console::EntryList for the operations and fray::identity::Uid for message identities.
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
    /**
     * @brief Groups the Engine's in-memory Console entry tracking.
     * Centralizing the recent list lets updates share UIDs, revisions, and receipt bookkeeping.
     * The list adds and updates entries under a mutex, like a dispatch board protected while it is edited.
     * See fray::console::EntryList for its bounded storage and receipt handling.
     */
    namespace console
    {
        /**
         * @brief Holds the Engine's recent Console entries so the Renderer can show their latest known state.
         * UID keys correlate updates with the originating message, and revisions let consumers distinguish newer
         * versions. The list stores entries under a mutex and tracks multicast receipts, like a dispatch board
         * with numbered revisions. See fray::console::EntryList::confirm for receipt updates.
         *
         * The UID is the one stamped on the message the entry describes, so the Engine, the disk log and the Renderer all refer
         * to the same thing. Every change bumps the entry's revision, which lets the Renderer ignore anything older than what it has.
         * The list is bounded; the oldest entries are forgotten first. Safe to use from any thread.
         */
        class EntryList
        {
        public:
            /**
             * @brief Creates a bounded list for recent Console entries.
             * A capacity prevents unbounded in-memory growth; zero is normalized to one.
             * It starts with no entries, like an empty dispatch board with a fixed number of slots.
             * See fray::console::EntryList::add for adding entries.
             * @param capacity Most entries kept before the oldest is forgotten; at least one.
             */
            explicit EntryList(
                std::size_t capacity = 5000)
                : _capacity(capacity ? capacity : 1) {}

            /**
             * @brief Adds a Console entry without replacing one already known by its UID.
             * Deduplication preserves the current entry when the same message is encountered again.
             * Under the lock, it returns an existing entry or initializes and stores a new one, like filing one
             * card per tracking number. See fray::console::EntryList::confirm for later receipt updates.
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

            /**
             * @brief Describes the Console entry produced by a receipt update.
             * The caller needs both the current entry and whether it was newly added to publish the right update.
             * This result pairs the entry with an added flag, like a dispatch note marked as new or revised.
             * See fray::console::EntryList::confirm for the operation that returns it.
             */
            struct Confirmation
            {
                /** The entry as held now. */
                ConsoleEntry entry;
                /** True when the entry was unknown and has just been added; false when a held entry was updated. */
                bool added;
            };

            /**
             * @brief Records an observed command receipt against its Console entry.
             * Tracking distinct recipients prevents duplicate multicast receipts from advancing the count twice.
             * Under the lock, it adds a fallback entry or updates the existing status and revision, like checking
             * recipients off a dispatch board. See fray::console::EntryList::add for initial entries.
             *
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

            /**
             * @brief Reports how many recent Console entries are currently held.
             * Locking the list gives a consistent count while other threads update it.
             * It returns the map size, like counting cards on a dispatch board.
             * See fray::console::EntryList::add for insertion.
             * @return Number of entries currently held.
             */
            std::size_t size() const
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _entries.size();
            }

        private:
            /**
             * @brief Stores a new entry while keeping the recent-entry list within its capacity.
             * Evicting the oldest entries bounds memory use. It records the UID in insertion order and removes
             * old entries and their receipts as needed, like clearing the oldest cards from a full board.
             * See fray::console::EntryList::add for one caller.
             *
             * The caller holds the lock.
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
