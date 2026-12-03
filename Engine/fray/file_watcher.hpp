/**
 * @file
 * @brief Watches filesystem entries and reports changes using stable file identities.
 * Snapshot comparison separates scanning from delivery so project owners can react on their own thread.
 * The watcher matches identities across scans, like tracking a moved item by its serial number rather than its label.
 * See fray::watch::FileWatcher for the polling and dispatch interface.
 */
#ifndef FRAY_FILE_WATCHER_HPP
#define FRAY_FILE_WATCHER_HPP

#include <chrono>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <sys/stat.h>
#endif

#include "thread_manager.hpp"

namespace fray
{
    /**
     * @brief Groups filesystem identities and change observation.
     * Project owners need to notice changes without coupling scans to subscriber delivery.
     * These types compare inventories and queue notices, like an inspector recording updates for later delivery.
     * See fray::watch::FileWatcher for the watcher.
     */
    namespace watch
    {
        /**
         * @brief Filesystem identity surviving renames: device and inode, or volume and file index.
         * Matching these values lets a scan recognize an entry even when its path changes.
         * It acts like a serial number attached to a filesystem entry. See fray::watch::fileId for reading it.
         */
        struct FileId
        {
            /**
             * @brief Device number or volume serial number.
             */
            std::uint64_t device = 0;
            /**
             * @brief Inode number or file index.
             */
            std::uint64_t index = 0;

            /**
             * @brief Returns whether either identity component is nonzero.
             * The watcher needs a usable identity before it can match an entry across snapshots.
             * This checks the two components, like rejecting an empty serial number.
             * See fray::watch::fileId for obtaining an identity.
             * @return True when either component is nonzero.
             */
            bool valid() const { return device != 0 || index != 0; }
            /**
             * @brief Tests two identities for equality.
             * Rename detection compares both components so entries on different devices do not collide.
             * It compares the complete serial number, like checking both a region and an item number.
             * See fray::watch::FileWatcher::diff for a comparison consumer.
             * @param other Identity to compare.
             * @return True if both components match.
             */
            bool operator==(
                const FileId& other) const { return device == other.device && index == other.index; }
            /**
             * @brief Tests two identities for inequality.
             * This identifies replacements at an existing path when their filesystem identities differ.
             * It negates equality, like spotting a different serial number on the same shelf.
             * See fray::watch::FileWatcher::diff for replacement detection.
             * @param other Identity to compare.
             * @return True if either component differs.
             */
            bool operator!=(
                const FileId& other) const { return !(*this == other); }
            /**
             * @brief Orders identities by device and then index.
             * An ordering allows identities to serve as keys when matching moved entries.
             * It sorts the device first and the index second, like ordering records by region and number.
             * See fray::watch::FileWatcher::diff for the identity map.
             * @param other Identity to compare.
             * @return True if this identity sorts before other.
             */
            bool operator<(
                const FileId& other) const
            {
                return device != other.device ? device < other.device : index < other.index;
            }
        };

        /**
         * @brief Reads the entry identity without following a symbolic link.
         * A stable identity distinguishes a rename from an unrelated addition and removal.
         * The platform query reads the link or entry itself, like checking the label on a box rather than its contents.
         * See fray::watch::FileId for the returned identity.
         * @param path Filesystem entry to inspect.
         * @param id Receives the identity when the platform query succeeds.
         * @return True for a valid identity; false on inspection failure or a zero identity.
         */
        inline bool fileId(
            const std::filesystem::path& path,
            FileId& id)
        {
#ifdef _WIN32
            HANDLE handle = CreateFileW(path.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                                        nullptr, OPEN_EXISTING,
                                        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
            if (handle == INVALID_HANDLE_VALUE)
                return false;
            BY_HANDLE_FILE_INFORMATION info;
            const bool ok = GetFileInformationByHandle(handle, &info) != 0;
            CloseHandle(handle);
            if (!ok)
                return false;
            id.device = info.dwVolumeSerialNumber;
            id.index = (static_cast<std::uint64_t>(info.nFileIndexHigh) << 32) | info.nFileIndexLow;
#else
            struct stat status;
            if (::lstat(path.c_str(), &status) != 0)
                return false;
            id.device = static_cast<std::uint64_t>(status.st_dev);
            id.index = static_cast<std::uint64_t>(status.st_ino);
#endif
            return id.valid();
        }

        /**
         * @brief Identifies an added, removed, renamed or modified entry.
         */
        enum class ChangeKind { Added, Removed, Renamed, Modified };

        /**
         * @brief Describes a detected change to the watched root or one of its entries.
         * Subscribers need both the type and location of a change to update their own state.
         * This record carries paths, flags and any available identity, like a small change notice.
         * See fray::watch::FileWatcher::dispatch for delivery.
         */
        struct Change
        {
            /**
             * @brief Kind of change detected.
             */
            ChangeKind kind = ChangeKind::Modified;
            /**
             * @brief Path of the changed entry when detected, based on the watched root.
             */
            std::filesystem::path path;
            /**
             * @brief Previous path for a rename; root removals also record the old root here.
             */
            std::filesystem::path previousPath;
            /**
             * @brief Entry path relative to the watched root, empty for root changes.
             */
            std::string relative;
            /**
             * @brief Previous root-relative entry path for a rename.
             */
            std::string previousRelative;
            /**
             * @brief Whether the changed entry is a directory.
             */
            bool directory = false;
            /**
             * @brief Whether the change describes the watched root itself.
             */
            bool root = false;
            /**
             * @brief Entry identity when available; ordinary entry removals leave it unset.
             */
            FileId id;
        };

        /**
         * @brief Detects folder-tree changes by comparing snapshots and queues them for subscribers.
         * Separating polling from delivery lets owners decide when callbacks run.
         * It compares successive inventories and queues notices, like a stocktake followed by a delivery round.
         * See fray::watch::Change for the notices.
         * poll() scans on its calling thread; dispatch() invokes handlers on its calling thread.
         * run() is intended for a ThreadManager thread. Scan state and queue state have separate mutexes.
         */
        class FileWatcher
        {
            public:
                /**
                 * @brief Predicate receiving a change and returning true to deliver it; an empty filter accepts all changes.
                 * Invoked by dispatch() on its caller’s thread without the queue mutex held.
                 */
                using Filter = std::function<bool(const Change&)>;
                /**
                 * @brief Callback receiving a delivered change on the dispatch() caller’s thread.
                 * It runs without the queue mutex held; the change reference is valid only during the call.
                 */
                using Handler = std::function<void(const Change&)>;
                /**
                 * @brief Identifier used to unregister a subscriber.
                 */
                using Subscription = std::uint64_t;

            private:
                /**
                 * @brief Snapshot metadata for one filesystem entry.
                 * The next scan needs identity and modification metadata to distinguish changes.
                 * This keeps one inventory record per path, like a line in a stocktake.
                 * See fray::watch::FileWatcher::scanFolder for collection.
                 */
                struct Entry
                {
                    /**
                     * @brief Filesystem identity of the entry.
                     */
                    FileId id;
                    /**
                     * @brief File size used for modification detection; zero for directories.
                     */
                    std::uintmax_t size = 0;
                    /**
                     * @brief Last-write time used for non-directory modification detection.
                     */
                    std::filesystem::file_time_type time;
                    /**
                     * @brief Whether the entry is a directory.
                     */
                    bool directory = false;
                };
                /**
                 * @brief Map of root-relative generic paths to scanned entry metadata.
                 */
                using Snapshot = std::map<std::string, Entry>;
                /**
                 * @brief Subscription identifier and callbacks copied for dispatch.
                 * A copied subscription lets delivery run without holding the queue mutex.
                 * It bundles a filter with its handler, like a mailing-list entry with delivery rules.
                 * See fray::watch::FileWatcher::subscribe for registration.
                 */
                struct Subscriber
                {
                    /**
                     * @brief Identifier assigned at subscription.
                     */
                    Subscription id;
                    /**
                     * @brief Optional predicate controlling delivery.
                     */
                    Filter filter;
                    /**
                     * @brief Handler invoked for matching changes.
                     */
                    Handler handler;
                };

                /**
                 * @brief Protects watch state and snapshots; hold() exposes a scoped lock for owner operations.
                 */
                mutable std::recursive_mutex _scan;
                /**
                 * @brief Current watched root path, updated when the root is renamed.
                 */
                std::filesystem::path _root;
                /**
                 * @brief Identity used to detect root removal or sibling rename.
                 */
                FileId _rootId;
                /**
                 * @brief Whether polling has an active baseline.
                 */
                bool _watching = false;
                /**
                 * @brief Most recent tree snapshot, protected by _scan.
                 */
                Snapshot _snapshot;

                /**
                 * @brief Protects the change queue, subscribers, subscription counter and notify callback.
                 */
                std::mutex _queueMutex;
                /**
                 * @brief Pending changes awaiting dispatch, protected by _queueMutex.
                 */
                std::deque<Change> _queue;
                /**
                 * @brief Registered subscribers, protected by _queueMutex.
                 */
                std::vector<Subscriber> _subscribers;
                /**
                 * @brief Next subscription identifier, protected by _queueMutex.
                 */
                Subscription _nextSubscription = 1;
                /**
                 * @brief Optional run-loop notification callback, protected by _queueMutex.
                 */
                std::function<void()> _notify;

                /**
                 * @brief Scans a folder tree, skipping entries whose status or identity cannot be read.
                 * A snapshot supplies the baseline for detecting changes without relying on native event streams.
                 * The scan indexes readable entries by relative path, like making an inventory of a room.
                 * See fray::watch::FileWatcher::diff for comparison.
                 * Iteration stops on an iterator error; permission-denied directories are skipped.
                 * @param root Root folder to scan.
                 * @return Snapshot keyed by paths relative to root; it may be partial on errors.
                 */
                static Snapshot scanFolder(
                    const std::filesystem::path& root)
                {
                    Snapshot snapshot;
                    std::error_code error;
                    std::filesystem::recursive_directory_iterator it(
                        root, std::filesystem::directory_options::skip_permission_denied, error), end;
                    for (; !error && it != end; it.increment(error))
                    {
                        std::error_code entryError;
                        const auto status = it->symlink_status(entryError);
                        if (entryError)
                            continue;
                        Entry entry;
                        entry.directory = std::filesystem::is_directory(status);
                        if (!fileId(it->path(), entry.id))
                            continue;
                        if (!entry.directory)
                        {
                            entry.size = it->is_regular_file(entryError) ? it->file_size(entryError) : 0;
                            entry.time = std::filesystem::last_write_time(it->path(), entryError);
                        }
                        snapshot[it->path().lexically_relative(root).generic_string()] = entry;
                    }
                    return snapshot;
                }

                /**
                 * @brief Tests whether a generic relative path is a strict descendant of a folder path.
                 * Folder moves should not produce redundant rename notices for every carried child.
                 * The boundary check requires a slash after the prefix, like distinguishing a room from a similarly named one.
                 * See fray::watch::FileWatcher::diff for suppression.
                 * @param path Candidate path.
                 * @param folder Folder prefix.
                 * @return True if path is longer than folder and has folder followed by a slash.
                 */
                static bool inside(
                    const std::string& path,
                    const std::string& folder)
                {
                    return path.size() > folder.size() && path.compare(0, folder.size(), folder) == 0 &&
                           path[folder.size()] == '/';
                }

                /**
                 * @brief Moves changes into the pending queue while holding _queueMutex.
                 * Buffering separates filesystem scanning from subscriber callbacks.
                 * It moves each notice into a protected inbox, like collecting mail for a later round.
                 * See fray::watch::FileWatcher::dispatch for draining it.
                 * @param changes Changes to enqueue; elements are moved from when nonempty.
                 */
                void enqueue(
                    std::vector<Change>& changes)
                {
                    if (changes.empty())
                        return;
                    std::lock_guard<std::mutex> lock(_queueMutex);
                    for (auto& change : changes)
                        _queue.push_back(std::move(change));
                }

                /**
                 * @brief Appends changes between snapshots, suppressing child renames carried by a folder rename.
                 * Identity matching makes moves visible without reporting every descendant of a moved folder.
                 * The comparison groups additions, removals, renames and modifications, like reconciling two inventories.
                 * See fray::watch::FileWatcher::poll for the caller.
                 * Uses _root to construct paths; callers must hold _scan.
                 * @param before Previous snapshot.
                 * @param after New snapshot.
                 * @param changes Output vector to append to.
                 */
                void diff(
                    const Snapshot& before,
                    const Snapshot& after,
                    std::vector<Change>& changes) const
                {
                    std::map<FileId, std::string> added;
                    for (const auto& entry : after)
                        if (before.find(entry.first) == before.end())
                            added[entry.second.id] = entry.first;

                    std::vector<std::pair<std::string, std::string>> folderRenames;
                    std::vector<Change> renames, removals, additions, modifications;
                    std::map<std::string, bool> matched;
                    for (const auto& entry : before)
                    {
                        const auto now = after.find(entry.first);
                        if (now != after.end())
                        {
                            const Entry& was = entry.second;
                            const Entry& is = now->second;
                            if (was.id != is.id || (!is.directory && (was.size != is.size || was.time != is.time)))
                            {
                                Change change;
                                change.kind = ChangeKind::Modified;
                                change.relative = entry.first;
                                change.directory = is.directory;
                                change.id = is.id;
                                modifications.push_back(std::move(change));
                            }
                            continue;
                        }
                        const auto moved = added.find(entry.second.id);
                        Change change;
                        change.relative = entry.first;
                        change.directory = entry.second.directory;
                        if (moved == added.end())
                        {
                            change.kind = ChangeKind::Removed;
                            removals.push_back(std::move(change));
                            continue;
                        }
                        change.kind = ChangeKind::Renamed;
                        change.previousRelative = entry.first;
                        change.relative = moved->second;
                        change.id = entry.second.id;
                        matched[moved->second] = true;
                        if (change.directory)
                            folderRenames.emplace_back(change.previousRelative, change.relative);
                        renames.push_back(std::move(change));
                    }
                    for (const auto& entry : after)
                    {
                        if (before.find(entry.first) != before.end() || matched.count(entry.first))
                            continue;
                        Change change;
                        change.kind = ChangeKind::Added;
                        change.relative = entry.first;
                        change.directory = entry.second.directory;
                        change.id = entry.second.id;
                        additions.push_back(std::move(change));
                    }
                    const std::size_t first = changes.size();
                    // Children of a renamed folder moved with it; report only the folder.
                    for (auto& change : renames)
                    {
                        bool carried = false;
                        for (const auto& folder : folderRenames)
                            if (inside(change.previousRelative, folder.first) &&
                                change.relative == folder.second + change.previousRelative.substr(folder.first.size()))
                                carried = true;
                        if (!carried)
                            changes.push_back(std::move(change));
                    }
                    for (auto* group : {&removals, &additions, &modifications})
                        for (auto& change : *group)
                            changes.push_back(std::move(change));
                    for (std::size_t i = first; i < changes.size(); ++i)
                    {
                        Change& change = changes[i];
                        change.path = _root / std::filesystem::path(change.relative);
                        if (change.kind == ChangeKind::Renamed)
                            change.previousPath = _root / std::filesystem::path(change.previousRelative);
                    }
                }

            public:
                /**
                 * @brief Constructs an inactive watcher.
                 * A root must be selected before scans can produce changes.
                 * The default watcher starts without a baseline, like an unopened inventory book.
                 * See fray::watch::FileWatcher::watch to start scanning.
                 */
                FileWatcher() = default;
                /**
                 * @brief Copy construction is disabled for this synchronized watcher.
                 * Copying mutexes and pending subscriptions would give ownership ambiguous meaning.
                 * The deleted constructor keeps the watcher unique, like a single owner of an inbox.
                 * See fray::watch::FileWatcher for its state.
                 */
                FileWatcher(
                    const FileWatcher&) = delete;
                /**
                 * @brief Copy assignment is disabled for this synchronized watcher.
                 * Replacing a live watcher's synchronized state by copying would be unsafe.
                 * Assignment is deleted, like refusing to duplicate an active inbox.
                 * See fray::watch::FileWatcher for its state.
                 */
                FileWatcher& operator=(
                    const FileWatcher&) = delete;

                /**
                 * @brief Starts or restarts watching with a silent baseline, also acknowledging owner-made changes.
                 * A fresh baseline prevents existing entries from being reported as new changes.
                 * It records the root identity and current tree, like taking a starting inventory.
                 * See fray::watch::FileWatcher::poll for subsequent comparisons.
                 * Holds _scan while reading the root identity and scanning; does not clear queued changes.
                 * @param root Folder path to watch.
                 * @return True if the root identity was read; false if it could not be read.
                 */
                bool watch(
                    const std::filesystem::path& root)
                {
                    std::lock_guard<std::recursive_mutex> lock(_scan);
                    FileId id;
                    if (!fileId(root, id))
                        return false;
                    _root = root;
                    _rootId = id;
                    _snapshot = scanFolder(root);
                    _watching = true;
                    return true;
                }

                /**
                 * @brief Stops scanning and clears the snapshot under _scan; queued changes remain available.
                 * Stopping observation does not discard notices already waiting for subscribers.
                 * It closes the inventory book but leaves the outbox intact.
                 * See fray::watch::FileWatcher::dispatch for draining queued changes.
                 */
                void unwatch()
                {
                    std::lock_guard<std::recursive_mutex> lock(_scan);
                    _watching = false;
                    _snapshot.clear();
                }

                /**
                 * @brief Returns an owning _scan lock that blocks polling until released.
                 * Owners can make filesystem changes and refresh the baseline without an intervening scan.
                 * The scoped lock acts like pausing an inventory while shelves are rearranged.
                 * See fray::watch::FileWatcher::watch for refreshing the baseline.
                 * Use around filesystem changes and a baseline refresh to avoid reporting those changes.
                 * @return Scoped lock held until destroyed or unlocked.
                 */
                std::unique_lock<std::recursive_mutex> hold() { return std::unique_lock<std::recursive_mutex>(_scan); }

                /**
                 * @brief Registers callbacks under _queueMutex for future dispatch snapshots.
                 * Subscriptions let independent consumers select and handle relevant notices.
                 * The watcher assigns an identifier and stores both callbacks, like adding a filtered mailing address.
                 * See fray::watch::FileWatcher::unsubscribe for removal.
                 * @param filter Optional predicate; an empty filter matches every change.
                 * @param handler Callback invoked for matching changes; must be callable.
                 * @return Identifier to pass to unsubscribe().
                 */
                Subscription subscribe(
                    Filter filter,
                    Handler handler)
                {
                    std::lock_guard<std::mutex> lock(_queueMutex);
                    const Subscription id = _nextSubscription++;
                    _subscribers.push_back({id, std::move(filter), std::move(handler)});
                    return id;
                }

                /**
                 * @brief Removes a subscription under _queueMutex, if present.
                 * Consumers need to stop future delivery when their interest ends.
                 * The entry is erased from the live list, like removing an address from a mailing list.
                 * See fray::watch::FileWatcher::dispatch for the snapshot caveat.
                 * A dispatch already holding a copied subscriber list may still invoke it.
                 * @param id Subscription identifier to remove.
                 */
                void unsubscribe(
                    Subscription id)
                {
                    std::lock_guard<std::mutex> lock(_queueMutex);
                    for (auto it = _subscribers.begin(); it != _subscribers.end(); ++it)
                        if (it->id == id)
                        {
                            _subscribers.erase(it);
                            return;
                        }
                }

                /**
                 * @brief Replaces the run-loop notification callback under _queueMutex.
                 * A polling worker can signal its owner that notices are waiting without dispatching handlers itself.
                 * The callback is copied before invocation, like ringing a bell after filling an outbox.
                 * See fray::watch::FileWatcher::run for invocation.
                 * run() copies and invokes it on the polling thread after a poll reports changes, without the mutex held.
                 * @param notify Callback to invoke, or empty to disable notification.
                 */
                void setNotify(
                    std::function<void()> notify)
                {
                    std::lock_guard<std::mutex> lock(_queueMutex);
                    _notify = std::move(notify);
                }

                /**
                 * @brief Compares the watched tree with its baseline and enqueues detected changes.
                 * Periodic comparison detects tree updates and root movement independently of callback delivery.
                 * It refreshes the inventory and queues differences, like filing notices after a stocktake.
                 * See fray::watch::FileWatcher::dispatch to deliver them.
                 * Holds _scan during scanning and acquires _queueMutex to enqueue; does not invoke notification.
                 * Detects root renames among siblings and stops watching if the root disappears.
                 * @return Number of changes queued, or zero when inactive or unchanged.
                 */
                std::size_t poll()
                {
                    std::vector<Change> changes;
                    {
                        std::lock_guard<std::recursive_mutex> lock(_scan);
                        if (!_watching)
                            return 0;
                        FileId current;
                        if (!fileId(_root, current) || current != _rootId)
                        {
                            // The folder is gone from this path; look for it under a new name next to it.
                            std::filesystem::path moved;
                            std::error_code error;
                            std::filesystem::directory_iterator it(_root.parent_path(), error), end;
                            for (; !error && it != end; it.increment(error))
                            {
                                FileId candidate;
                                if (fileId(it->path(), candidate) && candidate == _rootId)
                                {
                                    moved = it->path();
                                    break;
                                }
                            }
                            Change change;
                            change.root = true;
                            change.directory = true;
                            change.id = _rootId;
                            change.previousPath = _root;
                            if (moved.empty())
                            {
                                change.kind = ChangeKind::Removed;
                                change.path = _root;
                                _watching = false;
                                changes.push_back(std::move(change));
                                enqueue(changes);
                                return 1;
                            }
                            change.kind = ChangeKind::Renamed;
                            change.path = moved;
                            _root = moved;
                            changes.push_back(std::move(change));
                        }
                        Snapshot after = scanFolder(_root);
                        diff(_snapshot, after, changes);
                        _snapshot = std::move(after);
                        enqueue(changes);
                    }
                    return changes.size();
                }

                /**
                 * @brief Drains queued changes and delivers them to a snapshot of subscribers on the calling thread.
                 * Delivering outside the queue lock lets handlers interact with subscriptions without holding it.
                 * The queue and mailing list are copied out before notices are delivered.
                 * See fray::watch::FileWatcher::subscribe to register handlers.
                 * Copies subscribers and swaps the queue under _queueMutex, then calls filters and handlers unlocked.
                 * @return Number of changes drained, regardless of subscriber matches.
                 */
                std::size_t dispatch()
                {
                    std::deque<Change> changes;
                    std::vector<Subscriber> subscribers;
                    {
                        std::lock_guard<std::mutex> lock(_queueMutex);
                        changes.swap(_queue);
                        subscribers = _subscribers;
                    }
                    for (const auto& change : changes)
                        for (const auto& subscriber : subscribers)
                            if (!subscriber.filter || subscriber.filter(change))
                                subscriber.handler(change);
                    return changes.size();
                }

                /**
                 * @brief Polls repeatedly on the calling thread until the stop token signals.
                 * A managed worker can scan periodically while its owner handles delivery separately.
                 * It polls, ticks and signals changes before waiting for the interval, like a recurring inspection round.
                 * See fray::watch::FileWatcher::poll for a single scan.
                 * Intended for a ThreadManager thread; tick runs after each poll and notify runs when changes were queued.
                 * Callbacks are invoked without _queueMutex held.
                 * @param token Stop token used to interrupt the interval wait.
                 * @param tick Optional callback run after each poll.
                 * @param interval Delay between polls.
                 */
                void run(
                    const threads::StopToken& token,
                    std::function<void()> tick = nullptr,
                    std::chrono::milliseconds interval = std::chrono::milliseconds(1000))
                {
                    while (!token.waitFor(interval))
                    {
                        const std::size_t changes = poll();
                        if (tick)
                            tick();
                        if (changes == 0)
                            continue;
                        std::function<void()> notify;
                        {
                            std::lock_guard<std::mutex> lock(_queueMutex);
                            notify = _notify;
                        }
                        if (notify)
                            notify();
                    }
                }
        };
    }
}

#endif
