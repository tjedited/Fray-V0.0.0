#include "fray/fray/fray_manager.hpp"
#include "fray/ipc/ipc_manager.hpp"

#include <boost/asio.hpp>
#include <cassert>
#include <chrono>
#include <filesystem>
#include <future>
#include <thread>

using namespace std::chrono_literals;
using boost::asio::ip::tcp;

/**
 * @brief Sends a test command or readiness notification to the Engine.
 * @param socket Connected socket.
 * @param command Operation identifier.
 * @param payload Optional serialized prompt response.
 */
static void sendFrame(
    tcp::socket& socket,
    F_ulong command,
    const std::string& payload = {})
{
    fray::message::Prefix prefix;
    prefix.destinationKind = fray::PROCESS_KIND_ENGINE;
    prefix.senderKind = fray::PROCESS_KIND_ELECTRON_RENDERER;
    prefix.senderId = fray::message::MAIN_WINDOW_ID;
    prefix.operationId = command;
    if (command == fray::MSG_READY)
        prefix.category = fray::MESSAGE_CATEGORY_MESSAGE;
    fray::Header header;
    header.set_message_id(7);
    if (!payload.empty())
    {
        header.set_payload_type(fray::PAYLOAD_TYPE_PROTOBUF);
        header.set_message_type(fray::MESSAGE_TYPE_PROMPT_RESPONSE);
    }
    std::vector<F_uchar> frame;
    assert(fray::message::buildFrame(prefix, header, reinterpret_cast<const F_uchar*>(payload.data()), payload.size(),
                                     frame) == fray::errors::NONE);
    boost::asio::write(socket, boost::asio::buffer(frame));
}

static fray::message::InData readPrompt(
    tcp::socket& socket)
{
    socket.non_blocking(true);
    std::vector<F_uchar> bytes;
    const auto deadline = std::chrono::steady_clock::now() + 5s;
    while (std::chrono::steady_clock::now() < deadline)
    {
        std::array<F_uchar, 4096> chunk;
        boost::system::error_code error;
        const auto count = socket.read_some(boost::asio::buffer(chunk), error);
        if (!error) bytes.insert(bytes.end(), chunk.begin(), chunk.begin() + count);
        else assert(error == boost::asio::error::would_block || error == boost::asio::error::try_again);
        while (bytes.size() >= fray::message::PREFIX_SIZE)
        {
            fray::message::Prefix prefix;
            assert(fray::message::decodePrefix(bytes.data(), bytes.size(), prefix) == fray::errors::NONE);
            const auto length = fray::message::PREFIX_SIZE + prefix.length;
            if (bytes.size() < length) break;
            auto frame = std::make_shared<const std::vector<F_uchar>>(bytes.begin(), bytes.begin() + length);
            bytes.erase(bytes.begin(), bytes.begin() + length);
            if (prefix.operationId == fray::COMMAND_PROMPT_REQUEST)
            {
                fray::message::InData result;
                assert(fray::message::parseFrame(frame, result) == fray::errors::NONE);
                socket.non_blocking(false);
                return result;
            }
        }
        std::this_thread::sleep_for(10ms);
    }
    assert(false && "Engine prompt did not arrive.");
    return {};
}

int main()
{
    fray::logs::LogManager logManager;
    logManager.setApplicationFolder(std::filesystem::absolute("ApplicationLogs"));
    fray::FrayManager app;
    app.setTestLogManager(logManager);
    assert(app.init() == fray::errors::NONE);
    auto ipc = std::make_unique<fray::ipc::IPCManager>(app);
    assert(ipc->init() == fray::errors::NONE);
    fray::ipc::TCPServerSP server;
    assert(ipc->createTCPServer(fray::ipc::OS_SELECTED_PORT, server) == fray::errors::NONE);
    ipc->start();
    boost::asio::io_context io;
    tcp::socket socket(io);
    socket.connect({boost::asio::ip::make_address("127.0.0.1"), server->port()});
    sendFrame(socket, fray::MSG_READY);

    fray::PromptRequest request;
    request.set_title("Engine choice");
    request.set_dismissible(false);
    auto* button = request.add_buttons();
    button->set_label("Yes");
    button->set_value("yes");
    fray::PromptManager prompts;
    F_ulonglong rejectedId = 0;
    F_ulonglong requestId = 0;
    assert(prompts.request(request, requestId, {}) == fray::errors::NO_PROMPT_SENDER);
    assert(app.requestPrompt(*ipc, {}, requestId) == fray::errors::INVALID_PROMPT_REQUEST);
    assert(prompts.request(request, requestId, [&](fray::ipc::Frame frame)
    {
        fray::message::InData parsed;
        assert(fray::message::parseFrame(frame, parsed) == fray::errors::NONE);
        rejectedId = parsed.header.message_id();
        return fray::errors::NO_MESSAGE_ROUTER;
    }) == fray::errors::NO_MESSAGE_ROUTER);
    assert(requestId == 0);
    prompts.cancel("Disconnected");
    fray::PromptResponse result;
    assert(!prompts.takeResponse(rejectedId, result));

    const auto accept = [](fray::ipc::Frame) { return fray::errors::NONE; };
    assert(prompts.request(request, requestId, accept) == fray::errors::NONE);
    fray::PromptResponse answer;
    answer.set_request_id(requestId);
    answer.set_value("invalid");
    assert(prompts.respond(answer) == fray::errors::INVALID_PROMPT_CHOICE);
    answer.set_value("yes");
    assert(prompts.respond(answer) == fray::errors::NONE);
    assert(prompts.respond(answer) == fray::errors::UNKNOWN_PROMPT_REQUEST);
    prompts.cancel("Shutdown", true);
    assert(prompts.takeResponse(requestId, result) && result.value() == "yes");
    assert(prompts.request(request, requestId, accept) == fray::errors::APPLICATION_SHUTTING_DOWN);

    assert(app.requestPrompt(*ipc, request, requestId) == fray::errors::NONE);
    const auto sent = readPrompt(socket);
    assert(sent.prefix.destinationKind == fray::PROCESS_KIND_ELECTRON_RENDERER);
    assert(sent.prefix.destinationId == fray::message::MAIN_WINDOW_ID);
    assert(sent.header.message_id() == requestId);
    fray::PromptResponse response;
    response.set_request_id(requestId);
    response.set_value("invalid");
    sendFrame(socket, fray::COMMAND_PROMPT_RESPONSE, response.SerializeAsString());
    std::this_thread::sleep_for(100ms);
    assert(!app.takePromptResponse(requestId, result));
    response.set_value("yes");
    sendFrame(socket, fray::COMMAND_PROMPT_RESPONSE, response.SerializeAsString());
    const auto deadline = std::chrono::steady_clock::now() + 5s;
    while (!app.takePromptResponse(requestId, result))
    {
        assert(std::chrono::steady_clock::now() < deadline);
        std::this_thread::sleep_for(10ms);
    }
    assert(result.value() == "yes");
    assert(!app.takePromptResponse(requestId, result));

    F_ulonglong cancelledId = 0;
    assert(app.requestPrompt(*ipc, request, cancelledId) == fray::errors::NONE);
    ipc.reset();
    assert(app.takePromptResponse(cancelledId, result));
    assert(result.error() == "Application is shutting down.");
}
