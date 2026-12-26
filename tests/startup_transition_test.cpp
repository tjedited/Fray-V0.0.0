#include "main.hpp"
#include "fray/logs/log_manager.hpp"
#include "fray/logs/log_functions.hpp"

#include <boost/asio.hpp>
#include <array>
#include <cassert>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <mutex>
#include <thread>
#include <vector>

int main(int argc, char* argv[])
{
    using namespace std::chrono_literals;
    assert(fray::message::processInstanceName(fray::PROCESS_KIND_ELECTRON_RENDERER, 0) == "Electron Renderer 0 (Loading)");
    assert(fray::message::processInstanceName(fray::PROCESS_KIND_ELECTRON_RENDERER, 1) == "Electron Renderer 1 (Main window)");
    assert(fray::message::processInstanceName(fray::PROCESS_KIND_ELECTRON_RENDERER, 9) == "Electron Renderer 9");
    assert(fray::message::processInstanceName(fray::PROCESS_KIND_ENGINE_PLUGIN, 9) == "Engine Plugin 9");
    assert(fray::PROCESS_KIND_UI_PLUGIN == 5);
    assert(fray::message::processInstanceName(fray::PROCESS_KIND_UI_PLUGIN, 9) == "UI Plugin 9");
    const bool failDuringIntro = argc > 1 && std::string(argv[1]) == "--failed-during-intro";
    const bool failStartup = failDuringIntro || (argc > 1 && std::string(argv[1]) == "--failed");
    const bool stallStartup = argc > 1 && std::string(argv[1]) == "--stalled";
    const bool earlyFrame = failDuringIntro || (argc > 1 && std::string(argv[1]) == "--early-frame");
    const bool lateLoading = argc > 1 && std::string(argv[1]) == "--late-loading";
    const bool slowFonts = argc > 1 && std::string(argv[1]) == "--slow-fonts";
    const bool stopDuringFonts = argc > 1 && std::string(argv[1]) == "--stop-during-fonts";
    std::atomic<bool> releaseFonts{!slowFonts && !stopDuringFonts};
    std::atomic<bool> fontReaderStarted{false};
    std::atomic<bool> fontReaderFinished{false};
    const char* logFolder = std::getenv("FRAY_TEST_LOG_DIR");
    if (logFolder) fray::logs::enableCapture();
    if (argc > 1 && std::string(argv[1]) == "--local-errors")
    {
        fray::FrayManager app;
        assert(app.startLoading(BUILD_NAME, "test", "{}", "{}") == fray::errors::FAILED_START);
        fray::StartupManager startup;
        const auto send = [](const fray::message::FrameOptions&) {};
        const auto running = [] { return true; };
        assert(startup.start({}, running, BUILD_NAME, "test", "{}", "{}") == fray::errors::FAILED_START);
        assert(startup.start(send, {}, BUILD_NAME, "test", "{}", "{}") == fray::errors::FAILED_START);
        assert(startup.start(send, running, BUILD_NAME, "test", "{}", "{}") == fray::errors::NONE);
        assert(startup.start(send, running, BUILD_NAME, "test", "{}", "{}") == fray::errors::FAILED_START);
        startup.stop();
        assert(startup.start(send, running, BUILD_NAME, "test", "{}", "{}") == fray::errors::FAILED_START);
        return 0;
    }
    if (argc > 1 && std::string(argv[1]) == "--readiness-order")
    {
        fray::StartupManager startup;
        std::mutex mutex;
        std::condition_variable changed;
        unsigned publications = 0;
        startup.setFontReader([] { return std::vector<std::string>{"Early Font"}; });
        startup.observeReadiness(fray::PROCESS_KIND_ELECTRON_MAIN, 0, true);
        startup.observeReadiness(fray::PROCESS_KIND_ELECTRON_RENDERER, fray::message::MAIN_WINDOW_ID, true);
        assert(startup.start(
            [&](const fray::message::FrameOptions& options)
            {
                if (options.operation != fray::COMMAND_SYSTEM_FONTS) return;
                fray::SystemFonts fonts;
                assert(fonts.ParseFromString(options.payload));
                assert(fonts.families_size() == 1 && fonts.families(0) == "Early Font");
                std::lock_guard<std::mutex> lock(mutex);
                ++publications;
                changed.notify_one();
            },
            [] { return true; }, BUILD_NAME, "test", "{}", "{}") == fray::errors::NONE);
        const auto waitForFonts = [&](unsigned count)
        {
            std::unique_lock<std::mutex> lock(mutex);
            assert(changed.wait_for(lock, 2s, [&] { return publications >= count; }));
            assert(publications == count);
        };
        waitForFonts(1);
        assert(!startup.mainPending());
        startup.observeReadiness(fray::PROCESS_KIND_ELECTRON_RENDERER, fray::message::MAIN_WINDOW_ID, false);
        startup.observeReadiness(fray::PROCESS_KIND_ELECTRON_RENDERER, fray::message::MAIN_WINDOW_ID, true);
        startup.observeReadiness(fray::PROCESS_KIND_ELECTRON_RENDERER, fray::message::MAIN_WINDOW_ID, true);
        waitForFonts(2);
        startup.stop();
        return 0;
    }
    fray::FrayManager app;
    app.setStartupFontReader([&]
    {
        fontReaderStarted.store(true);
        while (!releaseFonts.load()) std::this_thread::sleep_for(1ms);
        fontReaderFinished.store(true);
        return std::vector<std::string>{"Startup Test Font"};
    });
    if (logFolder) fray::logs::setApplicationFolder(logFolder);
    fray::ipc::IPCManager ipc(app);
    app.setIPCManager(ipc);
    assert(ipc.init() == fray::errors::NONE);
    assert(app.init() == fray::errors::NONE);
    fray::ipc::TCPServerSP server;
    assert(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server) == fray::errors::NONE);
    const F_ushort port = server->port();
    assert(port != fray::ipc::OS_SELECTED_PORT);
    ipc.start();
    assert(app.startLoading(BUILD_NAME, APPLICATION_VERSION,
        "{\"version\":1,\"variants\":[]}", "{}") == fray::errors::NONE);
    if (stopDuringFonts)
    {
        while (!fontReaderStarted.load()) std::this_thread::sleep_for(1ms);
        std::thread release([&]
        {
            std::this_thread::sleep_for(50ms);
            releaseFonts.store(true);
        });
        ipc.shutdown();
        release.join();
        assert(fontReaderFinished.load());
        return 0;
    }
    if (argc > 1 && std::string(argv[1]) == "--serve")
    {
        ipc.wait();
        return 0;
    }
    if (argc > 1 && std::string(argv[1]) == "--slow-main")
        std::this_thread::sleep_for(11s);
    const auto started = std::chrono::steady_clock::now();

    boost::asio::io_context io;
    boost::asio::ip::tcp::socket socket(io);
    socket.connect({boost::asio::ip::make_address("127.0.0.1"), port});
    fray::message::Prefix prefix;
    prefix.senderKind = fray::PROCESS_KIND_ELECTRON_MAIN;
    prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    prefix.operationId = fray::MSG_READY;
    prefix.category = fray::MESSAGE_CATEGORY_MESSAGE;
    fray::Header header;
    header.set_message_id(1);
    std::vector<F_uchar> ready;
    assert(fray::message::buildFrame(prefix, header, nullptr, 0, ready) == fray::errors::NONE);
    boost::asio::write(socket, boost::asio::buffer(ready));
    auto invalidIntentPrefix = prefix;
    invalidIntentPrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    invalidIntentPrefix.senderId = fray::message::MAIN_WINDOW_ID;
    invalidIntentPrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
    invalidIntentPrefix.operationId = fray::COMMAND_LOADING_READY_TO_SHOW;
    std::vector<F_uchar> invalidIntent;
    assert(fray::message::buildFrame(invalidIntentPrefix, header, nullptr, 0, invalidIntent) == fray::errors::NONE);
    boost::asio::write(socket, boost::asio::buffer(invalidIntent));
    invalidIntentPrefix.operationId = fray::COMMAND_MAIN_FRAME_READY;
    invalidIntent.clear();
    assert(fray::message::buildFrame(invalidIntentPrefix, header, nullptr, 0, invalidIntent) == fray::errors::NONE);
    boost::asio::write(socket, boost::asio::buffer(invalidIntent));
    assert(ipc.sendBuilt({fray::PROCESS_KIND_ELECTRON_RENDERER, fray::COMMAND_TEST, 0}) ==
           fray::errors::NONE);
    assert(ipc.sendBuilt({fray::PROCESS_KIND_ELECTRON_RENDERER, fray::COMMAND_TEST, 1}) ==
           fray::errors::NONE);
    fray::message::FrameOptions multicast{fray::PROCESS_KIND_MULTICAST, fray::COMMAND_TEST};
    multicast.recipients = {{fray::PROCESS_KIND_ENGINE, 0}, {fray::PROCESS_KIND_ELECTRON_RENDERER, 0},
                            {fray::PROCESS_KIND_ELECTRON_RENDERER, 1}};
    assert(ipc.sendBuilt(multicast) == fray::errors::NONE);
    auto rendererReadyPrefix = prefix;
    rendererReadyPrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    std::vector<F_uchar> rendererReady;
    assert(fray::message::buildFrame(rendererReadyPrefix, header, nullptr, 0, rendererReady) == fray::errors::NONE);
    socket.non_blocking(true);

    std::vector<F_uchar> pending;
    std::vector<std::pair<F_ulong, std::uint32_t>> commands;
    std::vector<F_ulong> rendererDestinations;
    std::string multicastUid;
    std::vector<std::uint32_t> receiptProgress;
    std::size_t multicastFrames = 0;
    std::size_t relayedMulticastFrames = 0;
    bool firstReceiptSent = false;
    bool lastReceiptSent = false;
    bool buildInfoReceived = false;
    bool systemFontsReceived = false;
    bool loadingReady = false;
    bool showIntentSent = false;
    bool mainFrameSent = false;
    bool failureSent = false;
    bool failureReported = false;
    bool stallReported = false;
    bool progressBeforeIntro = false;
    bool introLogSent = false;
    bool introLogReceived = false;
    bool routingBeforeReceived = false;
    bool routingAfterReceived = false;
    bool routingBarrierReceived = false;
    std::chrono::steady_clock::time_point loadingIntentAt;
    std::chrono::steady_clock::time_point mainFrameAt;
    std::vector<std::uint32_t> startupProgress;
    std::size_t startupLogs = 0;
    const auto sendLog = [&](fray::ProcessKind sender, F_ulong senderId, const char* text, bool logOnly = false)
    {
        fray::LogEntry entry;
        entry.set_level("INF");
        entry.set_text(text);
        const auto payload = entry.SerializeAsString();
        auto logPrefix = prefix;
        logPrefix.senderKind = sender;
        logPrefix.senderId = senderId;
        logPrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
        logPrefix.operationId = fray::COMMAND_LOG_ENTRY;
        auto logHeader = header;
        logHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        logHeader.set_message_type(fray::MESSAGE_TYPE_LOG_ENTRY);
        if (logOnly) logHeader.set_flags(fray::MESSAGE_FLAG_NO_CONSOLE);
        std::vector<F_uchar> bytes;
        assert(fray::message::buildFrame(logPrefix, logHeader,
            reinterpret_cast<const F_uchar*>(payload.data()), payload.size(), bytes) == fray::errors::NONE);
        boost::asio::write(socket, boost::asio::buffer(bytes));
    };
    const auto sendReceipt = [&](fray::ProcessKind sender, F_ulong senderId,
                                 const fray::Receipt& receipt)
    {
        const auto payload = receipt.SerializeAsString();
        auto receiptPrefix = prefix;
        receiptPrefix.senderKind = sender;
        receiptPrefix.senderId = senderId;
        receiptPrefix.operationId = fray::MSG_RECEIPT;
        receiptPrefix.category = fray::MESSAGE_CATEGORY_MESSAGE;
        auto receiptHeader = header;
        receiptHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        receiptHeader.set_message_type(fray::MESSAGE_TYPE_RECEIPT);
        std::vector<F_uchar> bytes;
        assert(fray::message::buildFrame(receiptPrefix, receiptHeader,
            reinterpret_cast<const F_uchar*>(payload.data()), payload.size(), bytes) == fray::errors::NONE);
        boost::asio::write(socket, boost::asio::buffer(bytes));
    };
    const auto confirm = [&](fray::ProcessKind sender, F_ulong senderId)
    {
        fray::Receipt receipt;
        receipt.set_uid(multicastUid);
        receipt.set_sender(fray::PROCESS_KIND_ENGINE);
        receipt.set_destination(fray::PROCESS_KIND_MULTICAST);
        receipt.set_operation(fray::COMMAND_TEST);
        sendReceipt(sender, senderId, receipt);
    };
    bool secondReady = false;
    const auto deadline = started + (failStartup ? 3s : stallStartup ? 17s : lateLoading ? 22s : 8s);
    auto nextHeartbeat = started;
    uint64_t heartbeat = 0;
    while ((failStartup || stallStartup || commands.size() < 5 || rendererDestinations.size() < 2 ||
            (!lateLoading && receiptProgress.size() < 3) ||
            relayedMulticastFrames < 1 || !buildInfoReceived || !systemFontsReceived || startupLogs < 4 ||
            (earlyFrame && !introLogReceived) || (logFolder && !routingBarrierReceived)) &&
           std::chrono::steady_clock::now() < deadline)
    {
        if (earlyFrame && progressBeforeIntro && !introLogSent)
        {
            sendLog(fray::PROCESS_KIND_ELECTRON_MAIN, 0, "intro-ipc-test");
            introLogSent = true;
        }
        if (!loadingReady && std::chrono::steady_clock::now() - started >= (lateLoading ? 16s : 250ms))
        {
            assert(!buildInfoReceived);
            boost::asio::write(socket, boost::asio::buffer(rendererReady));
            app.recordEngineLog("INF", 0, {}, "startup-engine-test", &ipc);
            if (logFolder)
            {
                fray::logs::engineInfo("routing-before-stop");
                app.stopEngineLogForwarding();
                fray::logs::engineInfo("routing-after-stop");
                app.recordEngineLog("INF", 0, {}, "routing-barrier", &ipc);
            }
            sendLog(fray::PROCESS_KIND_ELECTRON_MAIN, 0, "startup-main-test");
            sendLog(fray::PROCESS_KIND_ELECTRON_RENDERER, 1, "startup-renderer-test");
            sendLog(fray::PROCESS_KIND_ELECTRON_RENDERER, 0, "startup-loading-test");
            sendLog(fray::PROCESS_KIND_ELECTRON_MAIN, 0, "startup-hidden-test", true);
            loadingReady = true;
        }
        if (!secondReady && std::chrono::steady_clock::now() - started >= (lateLoading ? 17s : 1s) &&
            (slowFonts || (!startupProgress.empty() && startupProgress.back() >= 66)))
        {
            assert((rendererDestinations == std::vector<F_ulong>{0}));
            rendererReadyPrefix.senderId = 1;
            rendererReady.clear();
            assert(fray::message::buildFrame(rendererReadyPrefix, header, nullptr, 0, rendererReady) == fray::errors::NONE);
            boost::asio::write(socket, boost::asio::buffer(rendererReady));
            auto relayPrefix = prefix;
            relayPrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
            relayPrefix.senderId = 1;
            relayPrefix.destinationKind = fray::PROCESS_KIND_MULTICAST;
            relayPrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
            relayPrefix.operationId = fray::COMMAND_TEST;
            auto relayHeader = header;
            relayHeader.set_flags(fray::message::SILENT_FLAGS);
            auto* recipient = relayHeader.add_recipients();
            recipient->set_kind(fray::PROCESS_KIND_ELECTRON_RENDERER);
            recipient->set_id(0);
            std::vector<F_uchar> relay;
            assert(fray::message::buildFrame(relayPrefix, relayHeader, nullptr, 0, relay) == fray::errors::NONE);
            boost::asio::write(socket, boost::asio::buffer(relay));
            secondReady = true;
        }
        if (failStartup && !failureSent &&
            std::chrono::steady_clock::now() - started >= (failDuringIntro ? 1300ms : 1500ms))
        {
            fray::StartupFailure failure;
            failure.set_error("test failure");
            const auto payload = failure.SerializeAsString();
            auto failurePrefix = prefix;
            failurePrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
            failurePrefix.operationId = fray::COMMAND_STARTUP_FAILED;
            auto failureHeader = header;
            failureHeader.set_flags(fray::message::SILENT_FLAGS);
            failureHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
            failureHeader.set_message_type(fray::MESSAGE_TYPE_STARTUP_FAILURE);
            std::vector<F_uchar> frame;
            assert(fray::message::buildFrame(failurePrefix, failureHeader,
                reinterpret_cast<const F_uchar *>(payload.data()), payload.size(), frame) == fray::errors::NONE);
            boost::asio::write(socket, boost::asio::buffer(frame));
            failureSent = true;
        }
        if (!stallStartup && !mainFrameSent &&
            std::chrono::steady_clock::now() - started >= (earlyFrame ? 600ms : failStartup ? 2s : lateLoading ? 18s : 5s))
        {
            assert(commands.size() == 3);
            assert(!startupProgress.empty() && startupProgress.back() == (earlyFrame ? 66 : 83));
            auto framePrefix = prefix;
            framePrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
            framePrefix.operationId = fray::COMMAND_MAIN_FRAME_READY;
            auto frameHeader = header;
            frameHeader.set_flags(fray::message::SILENT_FLAGS);
            std::vector<F_uchar> frame;
            assert(fray::message::buildFrame(framePrefix, frameHeader, nullptr, 0, frame) == fray::errors::NONE);
            boost::asio::write(socket, boost::asio::buffer(frame));
            boost::asio::write(socket, boost::asio::buffer(frame));
            mainFrameSent = true;
            mainFrameAt = std::chrono::steady_clock::now();
        }
        if (std::chrono::steady_clock::now() >= nextHeartbeat)
        {
            fray::HealthReport health;
            health.set_heartbeat(++heartbeat);
            const auto payload = health.SerializeAsString();
            auto pongPrefix = prefix;
            pongPrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
            pongPrefix.operationId = fray::COMMAND_PONG;
            auto pongHeader = header;
            pongHeader.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
            pongHeader.set_message_type(fray::MESSAGE_TYPE_HEALTH_REPORT);
            std::vector<F_uchar> pong;
            assert(fray::message::buildFrame(pongPrefix, pongHeader,
                reinterpret_cast<const F_uchar *>(payload.data()), payload.size(), pong) == fray::errors::NONE);
            boost::asio::write(socket, boost::asio::buffer(pong));
            nextHeartbeat = std::chrono::steady_clock::now() + 1s;
        }
        std::array<F_uchar, 8192> data{};
        boost::system::error_code error;
        const auto count = socket.read_some(boost::asio::buffer(data), error);
        assert(!error || error == boost::asio::error::would_block || error == boost::asio::error::try_again);
        pending.insert(pending.end(), data.begin(), data.begin() + count);
        while (pending.size() >= fray::message::PREFIX_SIZE)
        {
            fray::message::Prefix received;
            assert(fray::message::decodePrefix(pending.data(), pending.size(), received) == fray::errors::NONE);
            const auto length = fray::message::PREFIX_SIZE + received.length;
            if (pending.size() < length) break;
            if (received.category == fray::MESSAGE_CATEGORY_MESSAGE && received.operationId == fray::MSG_READY &&
                received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER &&
                received.destinationId == fray::message::MAIN_WINDOW_ID)
                releaseFonts.store(true);
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND && received.operationId == fray::COMMAND_SYSTEM_FONTS)
            {
                assert(!systemFontsReceived);
                assert(secondReady);
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                fray::SystemFonts fonts;
                assert(fonts.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                assert(fonts.families_size() == 1 && fonts.families(0) == "Startup Test Font");
                if (logFolder)
                {
                    fray::Receipt receipt;
                    receipt.set_uid(fray::identity::hex(received.uid));
                    receipt.set_sender(fray::PROCESS_KIND_ENGINE);
                    receipt.set_destination(fray::PROCESS_KIND_ELECTRON_RENDERER);
                    receipt.set_operation(fray::COMMAND_SYSTEM_FONTS);
                    receipt.set_flags(data.header.flags());
                    sendReceipt(fray::PROCESS_KIND_ELECTRON_RENDERER, received.destinationId, receipt);
                }
                systemFontsReceived = true;
            }
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND && received.operationId == fray::COMMAND_LOADING_BUILD_INFO)
            {
                assert(!buildInfoReceived);
                assert(loadingReady);
                assert(received.senderKind == fray::PROCESS_KIND_ENGINE && received.senderId == 0);
                assert(received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER &&
                    received.destinationId == fray::message::LOADING_WINDOW_ID);
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                assert(data.header.payload_type() == fray::PAYLOAD_TYPE_PROTOBUF &&
                    data.header.message_type() == fray::MESSAGE_TYPE_BUILD_INFO);
                fray::BuildInfo info;
                assert(info.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                assert(info.name() == BUILD_NAME);
                assert(info.version() == std::to_string(APPLICATION_VERSION_MAJOR) + "." +
                    std::to_string(APPLICATION_VERSION_MINOR) + "." + std::to_string(APPLICATION_VERSION_BUG));
                buildInfoReceived = true;
                auto intentPrefix = prefix;
                intentPrefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
                intentPrefix.senderId = fray::message::LOADING_WINDOW_ID;
                intentPrefix.category = fray::MESSAGE_CATEGORY_COMMAND;
                intentPrefix.operationId = fray::COMMAND_LOADING_READY_TO_SHOW;
                auto intentHeader = header;
                intentHeader.set_flags(fray::message::SILENT_FLAGS);
                std::vector<F_uchar> intent;
                assert(fray::message::buildFrame(intentPrefix, intentHeader, nullptr, 0, intent) == fray::errors::NONE);
                loadingIntentAt = std::chrono::steady_clock::now();
                boost::asio::write(socket, boost::asio::buffer(intent));
                boost::asio::write(socket, boost::asio::buffer(intent));
                showIntentSent = true;
            }
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND &&
                (received.operationId == fray::COMMAND_WINDOW_LAUNCH || received.operationId == fray::COMMAND_WINDOW_SHOW ||
                 received.operationId == fray::COMMAND_WINDOW_CLOSE))
            {
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                assert(data.header.payload_type() == fray::PAYLOAD_TYPE_PROTOBUF &&
                    data.header.message_type() == fray::MESSAGE_TYPE_WINDOW_TARGET);
                fray::WindowTarget target;
                assert(target.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                if (received.operationId == fray::COMMAND_WINDOW_LAUNCH)
                    assert(target.window_sizes() == "{}");
                if (!commands.empty()) assert(showIntentSent);
                if (received.operationId == fray::COMMAND_WINDOW_CLOSE)
                {
                    assert(mainFrameSent);
                    assert(std::chrono::steady_clock::now() - loadingIntentAt >= 4s);
                    assert(std::chrono::steady_clock::now() - std::max(loadingIntentAt + 4s, mainFrameAt) < 1s);
                }
                commands.emplace_back(received.operationId, target.window_id());
            }
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND &&
                received.operationId == fray::COMMAND_STARTUP_PROGRESS)
            {
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                assert(data.header.payload_type() == fray::PAYLOAD_TYPE_PROTOBUF &&
                    data.header.message_type() == fray::MESSAGE_TYPE_STARTUP_PROGRESS);
                fray::StartupProgress progress;
                assert(progress.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                if (progress.status() == "Startup failed: test failure") failureReported = true;
                if (progress.status() == "Startup is taking longer than expected.") stallReported = true;
                assert(startupProgress.empty() || progress.percent() >= startupProgress.back());
                if (progress.percent() == 100)
                {
                    assert(mainFrameSent);
                    if (std::chrono::steady_clock::now() - loadingIntentAt < 1420ms)
                        progressBeforeIntro = true;
                }
                startupProgress.push_back(progress.percent());
            }
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND && received.operationId == fray::COMMAND_LOG_ENTRY)
            {
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                fray::LogEntry entry;
                assert(entry.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                if (entry.text() == "routing-before-stop") routingBeforeReceived = true;
                if (entry.text() == "routing-after-stop") routingAfterReceived = true;
                if (entry.text() == "routing-barrier") routingBarrierReceived = true;
                assert(entry.text().find("is not ready; the message is waiting.") == std::string::npos);
                if (entry.text() == "intro-ipc-test")
                {
                    assert(commands.size() == 3);
                    assert(std::chrono::steady_clock::now() - loadingIntentAt < 1420ms);
                    introLogReceived = true;
                }
                if (entry.text().find("startup-") == 0)
                {
                    if (entry.text() == "startup-loading-test")
                        assert(received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER &&
                            received.destinationId == fray::message::MAIN_WINDOW_ID);
                    else
                    {
                        assert(received.destinationKind == fray::PROCESS_KIND_MULTICAST);
                        assert(data.header.recipients_size() == 2);
                        assert(data.header.recipients(0).id() == fray::message::LOADING_WINDOW_ID);
                        assert(data.header.recipients(1).id() == fray::message::MAIN_WINDOW_ID);
                    }
                    ++startupLogs;
                }
            }
            if (received.category == fray::MESSAGE_CATEGORY_COMMAND && received.operationId == fray::COMMAND_TEST &&
                received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER)
            {
                assert(received.destinationId == 0 || secondReady);
                rendererDestinations.push_back(received.destinationId);
            }
            if (received.destinationKind == fray::PROCESS_KIND_MULTICAST && received.operationId == fray::COMMAND_TEST)
            {
                if (received.senderKind == fray::PROCESS_KIND_ENGINE)
                {
                    ++multicastFrames;
                    multicastUid = fray::identity::hex(received.uid);
                    assert(multicastUid != std::string(32, '0'));
                }
                else if (received.senderKind == fray::PROCESS_KIND_ELECTRON_RENDERER && received.senderId == 1)
                {
                    ++relayedMulticastFrames;
                    assert(fray::identity::hex(received.uid) != std::string(32, '0'));
                }
            }
            if (received.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER &&
                (received.operationId == fray::COMMAND_CONSOLE_ADD || received.operationId == fray::COMMAND_CONSOLE_UPDATE))
            {
                auto bytes = std::make_shared<const std::vector<F_uchar>>(pending.begin(), pending.begin() + length);
                fray::message::InData data;
                assert(fray::message::parseFrame(bytes, data) == fray::errors::NONE);
                fray::ConsoleEntry entry;
                assert(entry.ParseFromArray(data.payload(), static_cast<int>(data.payloadSize())));
                if (!multicastUid.empty() && entry.uid() == multicastUid && entry.received_count() > 0)
                {
                    if (receiptProgress.empty() || receiptProgress.back() != entry.received_count())
                        receiptProgress.push_back(entry.received_count());
                    assert(entry.received_count() <= 3);
                    assert((entry.status() == fray::CONSOLE_COMMAND_STATUS_RECEIVED) == (entry.received_count() == 3));
                }
            }
            pending.erase(pending.begin(), pending.begin() + length);
        }
        if (!firstReceiptSent && !receiptProgress.empty() && receiptProgress.back() == 1)
        {
            confirm(fray::PROCESS_KIND_ELECTRON_RENDERER, 0);
            confirm(fray::PROCESS_KIND_ELECTRON_RENDERER, 0);
            confirm(fray::PROCESS_KIND_ELECTRON_MAIN, 0);
            firstReceiptSent = true;
        }
        if (!lastReceiptSent && !receiptProgress.empty() && receiptProgress.back() == 2)
        {
            confirm(fray::PROCESS_KIND_ELECTRON_RENDERER, 1);
            lastReceiptSent = true;
        }
        std::this_thread::sleep_for(10ms);
    }
    const std::vector<std::pair<F_ulong, std::uint32_t>> startupCommands{
        {fray::COMMAND_WINDOW_LAUNCH, fray::message::LOADING_WINDOW_ID},
        {fray::COMMAND_WINDOW_SHOW, fray::message::LOADING_WINDOW_ID},
        {fray::COMMAND_WINDOW_LAUNCH, fray::message::MAIN_WINDOW_ID}};
    if (failStartup || stallStartup)
    {
        assert(commands == startupCommands);
        assert(failStartup ? failureReported : stallReported);
        assert(!startupProgress.empty() && startupProgress.back() == (failDuringIntro ? 100 : 83));
    }
    else
    {
        auto expected = startupCommands;
        expected.emplace_back(fray::COMMAND_WINDOW_CLOSE, fray::message::LOADING_WINDOW_ID);
        expected.emplace_back(fray::COMMAND_WINDOW_SHOW, fray::message::MAIN_WINDOW_ID);
        assert(commands == expected);
        assert(!startupProgress.empty() && startupProgress.back() == 100);
    }
    if (earlyFrame) assert(progressBeforeIntro && introLogReceived);
    assert((rendererDestinations == std::vector<F_ulong>{0, 1}));
    assert(multicastFrames == 1);
    assert(buildInfoReceived);
    assert(systemFontsReceived);
    if (lateLoading) assert(stallReported);
    assert(startupLogs == 4);
    if (logFolder) assert(routingBeforeReceived && routingBarrierReceived && !routingAfterReceived);
    assert(relayedMulticastFrames == 1);
    if (!lateLoading) assert((receiptProgress == std::vector<std::uint32_t>{1, 2, 3}));
    socket.close();
    ipc.stop();
    ipc.wait();
    if (logFolder) app.stopEngineLogForwarding();
    app.shutdown();
    if (logFolder)
    {
        fray::logs::LogStore persistedLogs;
        persistedLogs.setApplicationFolder(logFolder);
        fray::logs::Query fonts;
        fonts.contains = "COMMAND_SYSTEM_FONTS";
        const auto commandsOnDisk = persistedLogs.page(fonts);
        assert(commandsOnDisk.entries.size() == 1);
        fonts.contains = commandsOnDisk.entries.front().uid;
        const auto receiptsOnDisk = persistedLogs.page(fonts);
        assert(receiptsOnDisk.entries.size() == 1);
        assert(receiptsOnDisk.entries.front().refUid == fonts.contains);
        fonts.consoleOnly = true;
        assert(persistedLogs.page(fonts).entries.empty());
        fonts.contains = "COMMAND_SYSTEM_FONTS";
        assert(persistedLogs.page(fonts).entries.empty());
        fray::logs::Query routing;
        routing.contains = "routing-after-stop";
        const auto stopped = persistedLogs.page(routing);
        assert(stopped.entries.size() == 1 && stopped.entries[0].consoleVisible);
        fray::logs::Query hidden;
        hidden.contains = "startup-hidden-test";
        const auto persisted = persistedLogs.page(hidden);
        assert(persisted.entries.size() == 1 && !persisted.entries[0].consoleVisible);
        hidden.consoleOnly = true;
        assert(persistedLogs.page(hidden).entries.empty());
        fray::logs::Query waiting;
        waiting.contains = "is not ready; the message is waiting.";
        const auto diagnostics = persistedLogs.page(waiting);
        assert(!diagnostics.entries.empty());
        for (const auto& diagnostic : diagnostics.entries) assert(!diagnostic.consoleVisible);
        waiting.consoleOnly = true;
        assert(persistedLogs.page(waiting).entries.empty());
    }
}
