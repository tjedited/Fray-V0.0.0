#ifndef FRAY_PROMPT_MANAGER_HPP
#define FRAY_PROMPT_MANAGER_HPP

#include "../../core/errors.hpp"
#include "../../logs/log_functions.hpp"
#include "../../ipc/message.hpp"
#include "../../core/types.hpp"

#include <algorithm>
#include <cctype>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace fray
{
    class PromptManager
    {
        private:
        struct PendingPrompt
        {
            PromptRequest request;
            PromptResponse response;
            F_bool completed = false;
        };

        std::mutex _mutex;
        std::unordered_map<F_ulonglong, PendingPrompt> _pending;
        F_bool _closing = false;

        public:
        using Sender = std::function<F_err(std::shared_ptr<const std::vector<F_uchar>>)>;

        F_err request(
            const PromptRequest& request, F_ulonglong& requestId, const Sender& send)
        {
            if (!send)
                return errors::NO_PROMPT_SENDER;
            const auto blank = [](const std::string& value)
            {
                return std::all_of(
                    value.begin(), value.end(), [](F_uchar ch) { return std::isspace(ch); });
            };
            if (blank(request.title()) || request.buttons().empty() ||
                std::any_of(request.buttons().begin(),
                            request.buttons().end(),
                            [&](const PromptButton& button) { return blank(button.label()); }))
                return errors::INVALID_PROMPT_REQUEST;

            message::FrameOptions options{
                PROCESS_KIND_ELECTRON_RENDERER, COMMAND_PROMPT_REQUEST, message::MAIN_WINDOW_ID};
            ERR(request.SerializeToString(&options.payload) ? errors::NONE
                                                            : errors::FAILED_SERIALIZE_PROMPT);
            options.payloadType = PAYLOAD_TYPE_PROTOBUF;
            options.messageType = MESSAGE_TYPE_PROMPT_REQUEST;
            std::shared_ptr<const std::vector<F_uchar>> frame;
            message::InData parsed;
            ERR(message::FrameBuilder{}.build(options, frame));
            ERR(message::parseFrame(frame, parsed));

            std::lock_guard<std::mutex> lock(_mutex);
            if (_closing)
                return errors::APPLICATION_SHUTTING_DOWN;
            const F_ulonglong id = parsed.header.message_id();
            if (!_pending.emplace(id, PendingPrompt{request, {}, false}).second)
                return errors::DUPLICATE_PROMPT_ID;
            ERR(send(std::move(frame)), [&](F_err) { _pending.erase(id); });
            requestId = id;
            return errors::NONE;
        }

        F_err respond(
            PromptResponse response)
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto found = _pending.find(response.request_id());
            if (found == _pending.end() || found->second.completed)
                return errors::UNKNOWN_PROMPT_REQUEST;
            const auto& request = found->second.request;
            const F_bool validChoice = std::any_of(request.buttons().begin(),
                                                   request.buttons().end(),
                                                   [&](const PromptButton& button)
                                                   { return button.value() == response.value(); });
            if (response.error().empty() &&
                ((response.dismissed() && request.has_dismissible() && !request.dismissible()) ||
                 (!response.dismissed() && !validChoice)))
                return errors::INVALID_PROMPT_CHOICE;
            found->second.response = std::move(response);
            found->second.completed = true;
            return errors::NONE;
        }

        F_bool takeResponse(
            F_ulonglong requestId, PromptResponse& response)
        {
            std::lock_guard<std::mutex> lock(_mutex);
            const auto found = _pending.find(requestId);
            if (found == _pending.end() || !found->second.completed)
                return false;
            response = std::move(found->second.response);
            _pending.erase(found);
            return true;
        }

        F_void cancel(
            const std::string& reason, F_bool closing = false)
        {
            std::lock_guard<std::mutex> lock(_mutex);
            if (closing)
                _closing = true;
            for (auto& entry : _pending)
            {
                if (entry.second.completed)
                    continue;
                entry.second.response.set_request_id(entry.first);
                entry.second.response.set_dismissed(true);
                entry.second.response.set_error(reason);
                entry.second.completed = true;
            }
        }
    };
} // namespace fray

#endif
