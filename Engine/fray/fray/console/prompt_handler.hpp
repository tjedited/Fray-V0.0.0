#ifndef FRAY_PROMPT_HANDLER_HPP
#define FRAY_PROMPT_HANDLER_HPP

#include "../fray_manager.hpp"
#include "../../ipc/ipc_manager.hpp"

namespace fray
{
    inline F_err FrayManager::handlePromptResponse(
        const message::InData& incoming)
    {
        const auto& prefix = incoming.prefix;
        PromptResponse response;
        if (prefix.destinationKind != PROCESS_KIND_ENGINE ||
            prefix.senderKind != PROCESS_KIND_ELECTRON_RENDERER ||
            prefix.senderId != message::MAIN_WINDOW_ID ||
            incoming.header.payload_type() != PAYLOAD_TYPE_PROTOBUF ||
            incoming.header.message_type() != MESSAGE_TYPE_PROMPT_RESPONSE)
            return errors::INVALID_PROMPT_RESPONSE;
        ERR(response.ParseFromArray(incoming.payload(), static_cast<F_long>(incoming.payloadSize()))
                ? errors::NONE
                : errors::INVALID_PROMPT_RESPONSE);
        ERR(_prompts.respond(std::move(response)));
        return errors::NONE;
    }

    inline F_err FrayManager::requestPrompt(
        ipc::IPCManager& ipc, const PromptRequest& request, F_ulonglong& requestId)
    {
        const auto send = [&ipc](ipc::Frame frame) -> F_err
        { return ipc.send(std::move(frame)) ? errors::NONE : errors::FAILED_SEND_PROMPT; };
        ERR(_prompts.request(request, requestId, send));
        return errors::NONE;
    }
} // namespace fray

#endif
