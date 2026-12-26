#ifndef _FRAY_MESSAGE_HPP_
#define _FRAY_MESSAGE_HPP_

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "../core/errors.hpp"
#include "../logs/log_functions.hpp"
#include "fray.pb.h"
#include "../core/types.hpp"
#include "../core/uid.hpp"

namespace fray
{
    namespace ipc
    {
        using Frame = std::shared_ptr<const std::vector<F_uchar>>;
    }

    namespace message
    {
        constexpr F_uchar PREFIX_VERSION = 0;

        constexpr F_ulong PROTOCOL_VERSION = 0;

        constexpr F_ulong LOADING_WINDOW_ID = 0;

        constexpr F_ulong MAIN_WINDOW_ID = 1;

        constexpr F_size PREFIX_SIZE = 40;

        constexpr F_ulong MAX_FRAME_LENGTH = 16 * 1024 * 1024;

        struct Prefix
        {
            F_uchar version = PREFIX_VERSION;

            ProcessKind destinationKind = PROCESS_KIND_UNSPECIFIED;
            F_ulong destinationId = 0;

            ProcessKind senderKind = PROCESS_KIND_UNSPECIFIED;
            F_ulong senderId = 0;
            F_ulong operationId = 0;
            F_ulong length = 0; // Bytes after the prefix (header + payload)
            F_ulong headerLength = 0;

            identity::Uid uid{};

            MessageCategory category = MESSAGE_CATEGORY_COMMAND;
        };

        inline F_bool isCommand(
            const Prefix& prefix,
            F_ulong id)
        {
            return prefix.category == MESSAGE_CATEGORY_COMMAND && prefix.operationId == id;
        }

        inline F_bool isNotice(
            const Prefix& prefix,
            F_ulong id)
        {
            return prefix.category == MESSAGE_CATEGORY_MESSAGE && prefix.operationId == id;
        }

        inline F_bool isControl(
            const Prefix& prefix)
        {
            return isNotice(prefix, MSG_READY) || isCommand(prefix, COMMAND_REQUEST_READY) ||
                   isCommand(prefix, COMMAND_PING) || isCommand(prefix, COMMAND_PONG);
        }

        inline F_bool isConsoleCommand(
            const Prefix& prefix)
        {
            return prefix.category == MESSAGE_CATEGORY_COMMAND && !isControl(prefix) &&
                   prefix.operationId != COMMAND_LOG_ENTRY &&
                   prefix.operationId != COMMAND_LOG_PAGE_REQUEST &&
                   prefix.operationId != COMMAND_LOG_PAGE &&
                   prefix.operationId != COMMAND_CONSOLE_ADD &&
                   prefix.operationId != COMMAND_CONSOLE_UPDATE &&
                   prefix.operationId != COMMAND_NOTIFY;
        }

        inline F_bool wantsLog(
            F_ulong flags)
        {
            return (flags & MESSAGE_FLAG_NO_LOG) == 0;
        }

        inline F_bool wantsConsole(
            F_ulong flags)
        {
            return (flags & MESSAGE_FLAG_NO_CONSOLE) == 0;
        }

        inline F_bool isTracked(
            const Prefix& prefix,
            F_ulong flags)
        {
            return isConsoleCommand(prefix) && (wantsLog(flags) || wantsConsole(flags));
        }

        struct InData
        {
            Prefix prefix;

            Header header;
            std::shared_ptr<const std::vector<F_uchar>> frame;

            const F_uchar* payload() const
            {
                return frame->data() + PREFIX_SIZE + prefix.headerLength;
            }

            F_size payloadSize() const
            {
                return prefix.length - prefix.headerLength;
            }
        };

        namespace detail
        {
            inline F_void put32(
                F_uchar* out,
                F_ulong v)
            {
                out[0] = static_cast<F_uchar>(v >> 24);
                out[1] = static_cast<F_uchar>(v >> 16);
                out[2] = static_cast<F_uchar>(v >> 8);
                out[3] = static_cast<F_uchar>(v);
            }

            inline F_ulong get32(
                const F_uchar* in)
            {
                return (static_cast<F_ulong>(in[0]) << 24) | (static_cast<F_ulong>(in[1]) << 16) |
                       (static_cast<F_ulong>(in[2]) << 8) | static_cast<F_ulong>(in[3]);
            }
        } // namespace detail

        inline F_void encodePrefix(
            const Prefix& p,
            F_uchar* out)
        {
            out[0] = p.version;
            out[1] = static_cast<F_uchar>(p.destinationKind);
            detail::put32(out + 2, p.destinationId);
            out[6] = static_cast<F_uchar>(p.senderKind);
            detail::put32(out + 7, p.senderId);
            detail::put32(out + 11, p.operationId);
            detail::put32(out + 15, p.length);
            detail::put32(out + 19, p.headerLength);
            std::copy(p.uid.begin(), p.uid.end(), out + 23);
            out[39] = static_cast<F_uchar>(p.category);
        }

        inline F_err decodePrefix(
            const F_uchar* data,
            F_size size,
            Prefix& out)
        {
            if (size < PREFIX_SIZE)
                return errors::INVALID_MESSAGE;
            if (data[0] != PREFIX_VERSION)
                return errors::UNSUPPORTED_MESSAGE_VERSION;

            Prefix p;
            p.version = data[0];
            p.destinationKind = static_cast<ProcessKind>(data[1]);
            p.destinationId = detail::get32(data + 2);
            p.senderKind = static_cast<ProcessKind>(data[6]);
            p.senderId = detail::get32(data + 7);
            p.operationId = detail::get32(data + 11);
            p.length = detail::get32(data + 15);
            p.headerLength = detail::get32(data + 19);
            std::copy(data + 23, data + 39, p.uid.begin());
            if (!MessageCategory_IsValid(data[39]))
                return errors::INVALID_MESSAGE;
            p.category = static_cast<MessageCategory>(data[39]);
            if (p.headerLength > p.length)
                return errors::INVALID_MESSAGE;
            if (p.length > MAX_FRAME_LENGTH)
                return errors::MESSAGE_TOO_LARGE;

            out = p;
            return errors::NONE;
        }

        inline std::shared_ptr<const std::vector<F_uchar>> assignUid(
            const std::shared_ptr<const std::vector<F_uchar>>& frame,
            Prefix& prefix)
        {
            if (std::any_of(
                    prefix.uid.begin(), prefix.uid.end(), [](F_uchar byte) { return byte != 0; }))
                return frame;
            const auto uid = identity::generate();
            auto assigned = std::make_shared<std::vector<F_uchar>>(*frame);
            std::copy(uid.begin(), uid.end(), prefix.uid.begin());
            std::copy(prefix.uid.begin(), prefix.uid.end(), assigned->begin() + 23);
            return assigned;
        }

        inline F_err buildFrame(
            Prefix prefix,
            const Header& header,
            const F_uchar* payload,
            F_size payloadSize,
            std::vector<F_uchar>& out)
        {
            const F_size headerSize = header.ByteSizeLong();
            if (header.protocol_version() != PROTOCOL_VERSION)
                return errors::UNSUPPORTED_MESSAGE_VERSION;
            if (!MessageCategory_IsValid(prefix.category) ||
                headerSize > static_cast<F_size>(std::numeric_limits<F_long>::max()) ||
                payloadSize > UINT32_MAX - headerSize || (payloadSize && !payload))
                return errors::INVALID_MESSAGE;
            if (headerSize + payloadSize > MAX_FRAME_LENGTH)
                return errors::MESSAGE_TOO_LARGE;

            prefix.length = static_cast<F_ulong>(headerSize + payloadSize);
            prefix.headerLength = static_cast<F_ulong>(headerSize);

            std::vector<F_uchar> frame(PREFIX_SIZE + headerSize + payloadSize);
            encodePrefix(prefix, frame.data());
            if (!header.SerializeToArray(
                    frame.data() + PREFIX_SIZE, static_cast<F_long>(headerSize)))
                return errors::INVALID_MESSAGE;
            if (payloadSize > 0)
                std::copy(payload, payload + payloadSize, frame.begin() + PREFIX_SIZE + headerSize);

            out = std::move(frame);
            return errors::NONE;
        }

        inline const F_char* processName(
            ProcessKind kind)
        {
            switch (kind)
            {
            case PROCESS_KIND_ENGINE:
                return "Engine";
            case PROCESS_KIND_ENGINE_PLUGIN:
                return "Engine Plugin";
            case PROCESS_KIND_ELECTRON_MAIN:
                return "Electron Main";
            case PROCESS_KIND_ELECTRON_RENDERER:
                return "Electron Renderer";
            case PROCESS_KIND_UI_PLUGIN:
                return "UI Plugin";
            case PROCESS_KIND_BROADCAST:
                return "Everyone";
            case PROCESS_KIND_MULTICAST:
                return "Multiple recipients";
            default:
                return "Unknown";
            }
        }

        inline std::string processInstanceName(
            ProcessKind kind,
            F_ulong id)
        {
            std::string name = processName(kind);
            if (kind == PROCESS_KIND_ELECTRON_RENDERER)
            {
                name += " " + std::to_string(id);
                if (id == LOADING_WINDOW_ID)
                    name += " (Loading)";
                else if (id == MAIN_WINDOW_ID)
                    name += " (Main window)";
            }
            else if (kind == PROCESS_KIND_ENGINE_PLUGIN || kind == PROCESS_KIND_UI_PLUGIN)
                name += " " + std::to_string(id);
            return name;
        }

        inline F_ulonglong nextMessageId()
        {
            static std::atomic<F_ulonglong> next{1};
            return next.fetch_add(1);
        }

        constexpr F_ulong SILENT_FLAGS = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;

        struct FrameOptions
        {
            ProcessKind destination = PROCESS_KIND_UNSPECIFIED;
            F_ulong operation = 0;
            F_ulong destinationId = 0;
            std::string payload;

            PayloadType payloadType = PAYLOAD_TYPE_NONE;

            MessageType messageType = MESSAGE_TYPE_NONE;
            std::optional<std::string> targetProject;
            F_ulong ttlMs = 0;

            MessageCategory category = MESSAGE_CATEGORY_COMMAND;
            F_ulong flags = 0;
            std::vector<std::pair<ProcessKind, F_ulong>> recipients;
        };

        inline F_bool validMulticastRecipients(
            const Header& header)
        {
            if (header.recipients().empty())
                return false;
            std::set<std::pair<ProcessKind, F_ulong>> seen;
            for (const auto& recipient : header.recipients())
            {
                if (recipient.kind() < PROCESS_KIND_ENGINE ||
                    recipient.kind() > PROCESS_KIND_UI_PLUGIN ||
                    !seen.emplace(recipient.kind(), recipient.id()).second)
                    return false;
            }
            return true;
        }

        class FrameBuilder
        {
            public:
            F_err build(
                const FrameOptions& options,
                std::shared_ptr<const std::vector<F_uchar>>& out) const
            {
                if (!options.payload.empty() && options.payloadType == PAYLOAD_TYPE_NONE)
                    return errors::INVALID_MESSAGE;
                Prefix prefix;
                prefix.destinationKind = options.destination;
                prefix.destinationId = options.destinationId;
                prefix.senderKind = PROCESS_KIND_ENGINE;
                prefix.operationId = options.operation;
                prefix.category = options.category;
                Header header;
                header.set_protocol_version(PROTOCOL_VERSION);
                header.set_message_id(nextMessageId());
                header.set_timestamp(std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::system_clock::now().time_since_epoch())
                        .count());
                header.set_sender_name(processName(PROCESS_KIND_ENGINE));
                header.set_destination_name(processName(options.destination));
                header.set_payload_type(options.payloadType);
                header.set_message_type(options.messageType);
                if (options.targetProject)
                    header.set_target_project(*options.targetProject);
                header.set_ttl_ms(options.ttlMs);
                header.set_flags(options.flags);
                for (const auto& recipient : options.recipients)
                {
                    auto* target = header.add_recipients();
                    target->set_kind(recipient.first);
                    target->set_id(recipient.second);
                }
                if (options.destination == PROCESS_KIND_MULTICAST
                        ? options.destinationId != 0 || !validMulticastRecipients(header)
                        : !options.recipients.empty())
                    return errors::INVALID_MESSAGE;
                auto frame = std::make_shared<std::vector<F_uchar>>();
                ERR(buildFrame(prefix,
                    header,
                    reinterpret_cast<const F_uchar*>(options.payload.data()),
                    options.payload.size(),
                    *frame));
                out = std::move(frame);
                return errors::NONE;
            }
        };

        inline F_err parseFrame(
            std::shared_ptr<const std::vector<F_uchar>> frame,
            InData& out)
        {
            if (!frame)
                return errors::INVALID_MESSAGE;

            InData in;
            ERR(decodePrefix(frame->data(), frame->size(), in.prefix));
            if (frame->size() != PREFIX_SIZE + static_cast<F_size>(in.prefix.length))
                return errors::INVALID_MESSAGE;
            if (in.prefix.headerLength > static_cast<F_ulong>(std::numeric_limits<F_long>::max()))
                return errors::INVALID_MESSAGE;
            if (!in.header.ParseFromArray(
                    frame->data() + PREFIX_SIZE, static_cast<F_long>(in.prefix.headerLength)))
                return errors::INVALID_MESSAGE;
            if (in.header.protocol_version() != PROTOCOL_VERSION)
                return errors::UNSUPPORTED_MESSAGE_VERSION;

            in.frame = std::move(frame);
            out = std::move(in);
            return errors::NONE;
        }
    } // namespace message
} // namespace fray

#endif
