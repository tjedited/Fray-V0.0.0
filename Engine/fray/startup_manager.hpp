/**
 * @file
 * @brief Owns application startup coordination and asynchronous font discovery.
 * Startup needs to combine independent reports without making processes wait for one another.
 * A local event loop tracks the checklist and timers while a separate worker scans fonts, like an office
 * collecting reports from several desks. See fray::StartupManager for the application-owned coordinator.
 */
#ifndef FRAY_STARTUP_MANAGER_HPP
#define FRAY_STARTUP_MANAGER_HPP

#include <boost/asio.hpp>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <new>
#include <string>
#include <system_error>
#include <utility>
#include <vector>

#include "logs/log_functions.hpp"
#include "message.hpp"
#include "thread_manager.hpp"

namespace fray
{
    /**
     * @brief Coordinates the application's startup checklist and installed-font inventory.
     * Startup policy belongs to the application, not its transport.
     * This serializes observations and timers on a local worker and submits outgoing frames independently,
     * like a checklist maintained by an office while a mailroom handles delivery.
     * See fray::FrayManager for the owning application.
     */
    class StartupManager
    {
        /** Local, one-way frame submission. */
        using Sender = std::function<void(const message::FrameOptions&)>;
        /** Worker function that lists installed font families. */
        using FontReader = std::function<std::vector<std::string>()>;
        /** Keeps the local event loop available while startup is active. */
        using Work = boost::asio::executor_work_guard<boost::asio::io_context::executor_type>;

        /** Independent observations in the startup checklist. */
        enum Milestone : unsigned
        {
            engineStarted = 1,       /**< Engine startup began. */
            mainConnected = 2,       /**< Main reported readiness. */
            loadingReady = 4,        /**< Loading window reported readiness. */
            rendererConnected = 8,   /**< Application renderer reported readiness. */
            mainFrameReady = 16,     /**< Main reported the first application frame. */
            systemFontsReady = 32    /**< Font discovery completed. */
        };
        /** Required checklist bits. */
        static constexpr unsigned allMilestones = 63;
        /** Number of required checklist items. */
        static constexpr unsigned milestoneCount = 6;

        /** Application's local worker registry. */
        threads::ThreadManager& _threads;
        /** Event loop serializing startup policy. */
        boost::asio::io_context _io;
        /** Keeps the event loop running until teardown. */
        Work _work{boost::asio::make_work_guard(_io)};
        /** Warns when startup is slow. */
        boost::asio::steady_timer _warningTimer{_io};
        /** Tracks the loading animation's minimum duration. */
        boost::asio::steady_timer _introTimer{_io};
        /** Startup event-loop worker. */
        threads::ThreadManager::Id _worker = 0;
        /** Installed-font discovery worker. */
        threads::ThreadManager::Id _fontsWorker = 0;
        /** Font reader selected before startup. */
        FontReader _fontReader = [] { return std::vector<std::string>(); };
        /** One-way local transport submission. */
        Sender _send;
        /** Checks the application's local shutdown phase. */
        std::function<bool()> _running;
        /** Whether startup has been initiated. */
        std::atomic<bool> _started{false};
        /** Whether local teardown has begun. */
        std::atomic<bool> _stopping{false};
        /** Latest router observation for Main. */
        std::atomic<bool> _mainReady{false};
        /** Renderer readiness in the low bit, with a generation for each change. */
        std::atomic<std::uint64_t> _rendererState{0};
        /** Retains Main's initial startup queue until its first readiness report. */
        std::atomic<bool> _mainPending{false};
        /** Whether loading should receive startup logs. */
        std::atomic<bool> _loadingWindowActive{true};
        /** Remaining fields are owned by the startup worker. */
        bool _active = false;
        /** Whether the loading sequence failed. */
        bool _failed = false;
        /** Whether the loading animation's minimum duration elapsed. */
        bool _introElapsed = false;
        /** Whether font discovery completed, including an empty result. */
        bool _fontsLoaded = false;
        /** Renderer readiness generation last sent the font inventory. */
        std::uint64_t _publishedFontsState = 0;
        /** Completed checklist bits. */
        unsigned _milestones = 0;
        /** Last published, monotonic percentage. */
        unsigned _percent = 0;
        /** Identifies the most recent slow-start timer. */
        unsigned _warningGeneration = 0;
        /** Cached installed families for initial publication and reconnects. */
        std::vector<std::string> _fonts;
        /** Initial style registry for window launches. */
        std::string _styleRegistry;
        /** Initial native window sizes. */
        std::string _windowSizes;

        /**
         * @brief Queues a native window operation with the application's launch data.
         * Main owns native windows, so startup sends an independent operation rather than managing them directly.
         * The payload identifies the window, like a work order addressed to one desk.
         * See fray::StartupManager::loadingReadyToShow for a caller.
         * @param operation Window command.
         * @param windowId Target window instance.
         */
        void sendWindow(
            F_ulong operation,
            std::uint32_t windowId)
        {
            WindowTarget target;
            target.set_window_id(windowId);
            if (operation == COMMAND_WINDOW_LAUNCH)
            {
                target.set_style_registry(_styleRegistry);
                target.set_window_sizes(_windowSizes);
            }
            message::FrameOptions options{PROCESS_KIND_ELECTRON_MAIN, operation};
            options.payload = target.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_WINDOW_TARGET;
            _send(options);
        }

        /**
         * @brief Publishes the cached font inventory to the application renderer.
         * Font controls need the same application-owned inventory after discovery or reconnection.
         * A serialized snapshot is sent like a copy of a completed catalog.
         * See fray::StartupManager::observeReadiness for renderer observations.
         */
        void sendFonts()
        {
            SystemFonts list;
            for (const auto& family : _fonts)
                list.add_families(family);
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_SYSTEM_FONTS, message::MAIN_WINDOW_ID};
            options.payload = list.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_SYSTEM_FONTS;
            options.flags = MESSAGE_FLAG_NO_CONSOLE;
            _send(options);
        }

        /**
         * @brief Publishes a monotonic snapshot of the startup checklist.
         * The loading window needs progress without owning application startup policy.
         * Completed bits become a percentage, like tallying a checklist.
         * See fray::StartupManager::record for milestone updates.
         * @param status Optional warning or error.
         */
        void sendProgress(
            const std::string& status = "")
        {
            unsigned completed = 0;
            for (unsigned bit = engineStarted; bit <= systemFontsReady; bit <<= 1)
                if (_milestones & bit) ++completed;
            const bool ready = !_failed && _mainReady.load() && (_rendererState.load() & 1);
            _percent = std::max(_percent, completed == milestoneCount && !ready ? 80u :
                completed * 100 / milestoneCount);
            StartupProgress progress;
            progress.set_percent(_percent);
            progress.set_status(status);
            message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_STARTUP_PROGRESS,
                message::LOADING_WINDOW_ID};
            options.payload = progress.SerializeAsString();
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_STARTUP_PROGRESS;
            options.flags = message::SILENT_FLAGS;
            _send(options);
        }

        /**
         * @brief Queues the window transition after every requirement and the intro have completed.
         * Showing the application too early would skip required startup or truncate the intro.
         * This checks the current observations and queues both commands, like opening only after every checklist item clears.
         * See fray::StartupManager::record for milestone updates.
         */
        void finishIfReady()
        {
            if (!_active || _failed || !_introElapsed || !_running() || _milestones != allMilestones ||
                !_mainReady.load() || !(_rendererState.load() & 1))
                return;
            _active = false;
            _warningTimer.cancel();
            _loadingWindowActive.store(false);
            sendWindow(COMMAND_WINDOW_CLOSE, message::LOADING_WINDOW_ID);
            sendWindow(COMMAND_WINDOW_SHOW, message::MAIN_WINDOW_ID);
        }

        /**
         * @brief Records one independently observed milestone and checks the transition.
         * Events can arrive in any order and need not be acknowledged by another process.
         * A bit set tracks completed items, like a checklist updated by separate reports.
         * See fray::StartupManager::finishIfReady for the transition.
         * @param milestone Bit identifying the completed item.
         */
        void record(
            unsigned milestone)
        {
            if (!_active || _failed || !_running())
                return;
            const bool changed = !(_milestones & milestone);
            _milestones |= milestone;
            const bool complete = _milestones == allMilestones && _mainReady.load() && (_rendererState.load() & 1);
            if (complete || (changed && _milestones != allMilestones))
                sendProgress();
            finishIfReady();
        }

        /**
         * @brief Marks startup failed and retains the loading window with an error.
         * A failure must not look like a successful transition.
         * Timers are cancelled and an error snapshot is sent, like marking the checklist blocked.
         * See fray::StartupManager::startupFailed for the external event.
         * @param error Human-readable failure.
         */
        void fail(
            const std::string& error)
        {
            if (!_active || _failed) return;
            _failed = true;
            _warningTimer.cancel();
            _introTimer.cancel();
            logs::engineError("Application startup failed: %s", error.c_str());
            sendProgress("Startup failed: " + error);
        }

        /**
         * @brief Arms a generation-checked warning without stopping startup.
         * Slow startup should be visible without assuming a remote failure.
         * A local timer publishes the warning, like an alarm attached to the current checklist.
         * See fray::StartupManager::sendProgress for publication.
         */
        void scheduleWarning()
        {
            const auto generation = ++_warningGeneration;
            _warningTimer.expires_after(std::chrono::seconds(15));
            _warningTimer.async_wait([this, generation](const boost::system::error_code& error)
            {
                if (error == boost::asio::error::operation_aborted) return;
                if (error)
                {
                    logs::engineError("Startup warning timer failed: %s", error.message().c_str());
                    return;
                }
                if (generation != _warningGeneration || !_active || _failed || !_running()) return;
                logs::engineWarn("Application startup is taking longer than expected.");
                sendProgress("Startup is taking longer than expected.");
            });
        }

    public:
        /**
         * @brief Creates an idle startup coordinator using the application's thread registry.
         * The worker is started only if the application launches its UI.
         * The registry supplies local workers, like a shared staff roster.
         * See fray::StartupManager::start for initialization.
         * @param threads Registry that outlives this coordinator.
         */
        explicit StartupManager(
            threads::ThreadManager& threads) : _threads(threads) {}

        /**
         * @brief Stops local startup workers before their resources disappear.
         * Destruction must not leave callbacks referring to application or transport resources.
         * It finishes local cleanup, like closing the startup desk before removing its equipment.
         * See fray::StartupManager::stop for the explicit cleanup path.
         */
        ~StartupManager() { stop(); }

        /**
         * @brief Selects the installed-font reader before startup begins.
         * A substitute reader allows tests to control the asynchronous inventory.
         * The selected function is stored like the catalog used by an inventory clerk.
         * See fray::StartupManager::start for worker creation.
         * @param reader Function run on the font worker.
         */
        void setFontReader(
            FontReader reader)
        {
            if (_started.load() || _stopping.load())
            {
                logs::engineError("Cannot change the font reader after startup has begun or stopped.");
                return;
            }
            _fontReader = std::move(reader);
        }

        /**
         * @brief Starts the application-owned startup checklist and font scan.
         * Independent events are collected on a local worker while outgoing frames are submitted without waiting.
         * Separate workers maintain a checklist and scan fonts, like an office collecting independent reports.
         * See fray::StartupManager::observeReadiness for incoming router observations.
         * @param send Local transport submission function; its target must outlive stop().
         * @param running Reports whether the application still accepts startup work.
         * @param name Public application build name.
         * @param version Application version.
         * @param styleRegistry Initial window style registry.
         * @param windowSizes Initial native window sizes.
         * @return NONE when local setup succeeds, otherwise FAILED_START. Later events are handled independently.
         */
        F_err start(
            Sender send,
            std::function<bool()> running,
            const std::string& name,
            const std::string& version,
            const std::string& styleRegistry,
            const std::string& windowSizes)
        {
            if (!send || !running)
            {
                logs::engineError("Cannot start application startup without a sender and running check.");
                return errors::FAILED_START;
            }
            if (_stopping.load() || _started.exchange(true))
            {
                logs::engineError("Cannot start application startup more than once or after shutdown.");
                return errors::FAILED_START;
            }
            const auto fail = [this](const char* reason)
            {
                logs::engineError("Cannot start application startup: %s", reason);
                _mainPending.store(false);
                stop();
                return errors::FAILED_START;
            };
            try
            {
                _send = std::move(send);
                _running = std::move(running);
                _mainPending.store(true);
                if (_mainReady.load()) _mainPending.store(false);
                boost::asio::post(_io, [this, name, version, styleRegistry, windowSizes]
                {
                    _styleRegistry = styleRegistry;
                    _windowSizes = windowSizes;
                    _active = true;
                    _milestones = engineStarted;
                    if (_mainReady.load()) _milestones |= mainConnected;
                    if (_rendererState.load() & 1) _milestones |= rendererConnected;
                    sendWindow(COMMAND_WINDOW_LAUNCH, message::LOADING_WINDOW_ID);
                    BuildInfo info;
                    info.set_name(name);
                    info.set_version(version);
                    message::FrameOptions options{PROCESS_KIND_ELECTRON_RENDERER, COMMAND_LOADING_BUILD_INFO,
                        message::LOADING_WINDOW_ID};
                    options.payload = info.SerializeAsString();
                    options.payloadType = PAYLOAD_TYPE_PROTOBUF;
                    options.messageType = MESSAGE_TYPE_BUILD_INFO;
                    _send(options);
                    sendProgress();
                    scheduleWarning();
                });
                _worker = _threads.spawn("application-startup", [this](threads::StopToken) { _io.run(); });
                _fontsWorker = _threads.spawn("system-fonts", [this](threads::StopToken)
                {
                    auto families = _fontReader();
                    boost::asio::post(_io, [this, families = std::move(families)]() mutable
                    {
                        _fonts = std::move(families);
                        _fontsLoaded = true;
                        logs::engineInfo("Read %zu installed font families.", _fonts.size());
                        const auto state = _rendererState.load();
                        if ((state & 1) && _publishedFontsState != state)
                        {
                            sendFonts();
                            _publishedFontsState = state;
                        }
                        record(systemFontsReady);
                    });
                });
            }
            catch (const std::system_error& error) { return fail(error.what()); }
            catch (const std::bad_alloc& error) { return fail(error.what()); }
            catch (const boost::system::system_error& error) { return fail(error.what()); }
            return errors::NONE;
        }

        /**
         * @brief Records a transport readiness observation without accessing the router from this worker.
         * Atomic snapshots preserve observations that precede startup; later updates are queued independently.
         * Readiness generations distinguish reconnects, like numbered updates to a directory.
         * See fray::StartupManager::sendFonts for inventory publication.
         * @param kind Neighbor process kind.
         * @param id Neighbor instance.
         * @param ready Whether the router currently considers it ready.
         */
        void observeReadiness(
            ProcessKind kind,
            F_ulong id,
            bool ready)
        {
            const bool main = kind == PROCESS_KIND_ELECTRON_MAIN && id == 0;
            const bool renderer = kind == PROCESS_KIND_ELECTRON_RENDERER && id == message::MAIN_WINDOW_ID;
            if (!main && !renderer) return;
            bool changed = false;
            std::uint64_t state = 0;
            if (main)
                changed = _mainReady.exchange(ready) != ready;
            else
            {
                state = _rendererState.load();
                while (static_cast<bool>(state & 1) != ready)
                {
                    const auto next = ((state & ~std::uint64_t{1}) + 2) | (ready ? 1 : 0);
                    if (_rendererState.compare_exchange_weak(state, next))
                    {
                        state = next;
                        changed = true;
                        break;
                    }
                }
            }
            if (main && ready) _mainPending.store(false);
            if (!changed || !_started.load() || _stopping.load()) return;
            boost::asio::post(_io, [this, main, ready, state]
            {
                if (!ready) return;
                if (!main && _fontsLoaded && _rendererState.load() == state && _publishedFontsState != state)
                {
                    sendFonts();
                    _publishedFontsState = state;
                }
                record(main ? mainConnected : rendererConnected);
            });
        }

        /**
         * @brief Handles the loading window's independent readiness announcement.
         * It starts the intro timer and queues the initial window operations.
         * These independent actions are like starting parallel items on a checklist.
         * See fray::StartupManager::finishIfReady for the transition.
         */
        void loadingReadyToShow()
        {
            if (!_started.load() || _stopping.load()) return;
            boost::asio::post(_io, [this]
            {
                if (!_active || _failed || (_milestones & loadingReady) || !_running()) return;
                sendWindow(COMMAND_WINDOW_SHOW, message::LOADING_WINDOW_ID);
                sendWindow(COMMAND_WINDOW_LAUNCH, message::MAIN_WINDOW_ID);
                _introTimer.expires_after(std::chrono::milliseconds(4000));
                _introTimer.async_wait([this](const boost::system::error_code& error)
                {
                    if (error == boost::asio::error::operation_aborted) return;
                    if (!_active || _failed || !_running()) return;
                    if (error) { fail("Loading intro timer failed: " + error.message()); return; }
                    _introElapsed = true;
                    finishIfReady();
                });
                record(loadingReady);
                scheduleWarning();
            });
        }

        /**
         * @brief Records Main's independent first-frame announcement.
         * The transition needs an observed frame without waiting on Main.
         * An event queues a checklist update, like filing a separate report.
         * See fray::StartupManager::record for milestone processing.
         */
        void mainFrameIsReady()
        {
            if (!_started.load() || _stopping.load()) return;
            boost::asio::post(_io, [this] { record(mainFrameReady); });
        }

        /**
         * @brief Records Main's independent startup failure announcement.
         * A failed window launch must remain visible instead of advancing the checklist.
         * This queues the report locally, like filing a blocked work order.
         * See fray::StartupManager::fail for failure handling.
         * @param error Human-readable failure for the loading window.
         */
        void startupFailed(
            const std::string& error)
        {
            if (!_started.load() || _stopping.load()) return;
            boost::asio::post(_io, [this, error] { fail(error); });
        }

        /**
         * @brief Returns whether Main's initial startup queue must be retained.
         * The router must not discard initial launch messages while Main is still starting.
         * An atomic flag acts like a label on the startup outbox.
         * See fray::StartupManager::observeReadiness for clearing it.
         * @return True until Main first reports readiness.
         */
        bool mainPending() const { return _mainPending.load(); }

        /**
         * @brief Returns whether startup logs should still target the loading window.
         * Console forwarding needs to stop including the loading window after its close command.
         * An atomic flag is like a label marking the desk open or closed.
         * See fray::StartupManager::finishIfReady for the transition.
         * @return True until the loading window is closed.
         */
        bool loadingWindowActive() const { return _loadingWindowActive.load(); }

        /**
         * @brief Stops and joins local startup and font workers before transport teardown.
         * This joins only Engine-owned workers and never waits for a remote process.
         * Stopping the event loop before joining prevents further sends, like closing a desk before its mail slot.
         * See fray::StartupManager::start for worker ownership.
         */
        void stop()
        {
            if (_stopping.exchange(true)) return;
            _work.reset();
            _io.stop();
            _threads.join(_worker);
            _threads.join(_fontsWorker);
        }
    };
}

#endif
