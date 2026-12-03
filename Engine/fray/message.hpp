/**
 * @file
 * @brief Defines Fray frame encoding, decoding, and message metadata for the Engine.
 */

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

#include "errors.hpp"
#include "fray.pb.h"
#include "types.hpp"
#include "uid.hpp"

namespace fray
{
    /**
     * @brief Frame encoding, decoding and routing metadata shared by Engine messaging.
     * A frame consists of a fixed binary routing prefix, a protobuf Header and opaque payload bytes.
     * Routers inspect the header for multicast; direct destinations are identified by the prefix.
     */
    namespace message
    {
        /** @brief Wire format version written to, and required in, byte 0 of every prefix. */
        constexpr F_uchar PREFIX_VERSION = 0;
        /** @brief Version written to the protobuf message header. */
        constexpr std::uint32_t PROTOCOL_VERSION = 0;
        /** @brief Renderer instance ID assigned to the loading window. */
        constexpr std::uint32_t LOADING_WINDOW_ID = 0;
        /** @brief Renderer instance ID assigned to the first application window. */
        constexpr std::uint32_t MAIN_WINDOW_ID = 1;
        /** @brief Size in bytes of the fixed binary routing prefix. */
        constexpr size_t PREFIX_SIZE = 40;
        /** @brief Largest allowed value of the prefix length field (header + payload). Checked before any buffer is allocated. */
        constexpr F_ulong MAX_FRAME_LENGTH = 16 * 1024 * 1024;

        /**
         * @brief Fixed-size routing prefix at the start of every frame; routers read only this.
         * All integers are big-endian on the wire. Layout:
         *  0 version | 1 destinationKind | 2-5 destinationId | 6 senderKind | 7-10 senderId
         *  11-14 operationId | 15-18 length | 19-22 headerLength | 23-38 uid | 39 category
         */
        struct Prefix
        {
            /** Wire format version; must equal PREFIX_VERSION to be accepted. */
            F_uchar version = PREFIX_VERSION;
            /** Kind of process the message is addressed to. */
            ProcessKind destinationKind = PROCESS_KIND_UNSPECIFIED;
            /** Destination instance ID; zero is a valid instance. */
            F_ulong destinationId = 0;
            /** Kind of process that sent the message. */
            ProcessKind senderKind = PROCESS_KIND_UNSPECIFIED;
            /** Id of the sending process instance. */
            F_ulong senderId = 0;
            /** Identifier within the namespace selected by category; 0 = none. */
            F_ulong operationId = 0;
            F_ulong length = 0;    // Bytes after the prefix (header + payload)
            /** Bytes of the protobuf Header that follow the prefix; the rest of length is payload. */
            F_ulong headerLength = 0;
            /** Globally unique routing identity; all zero until assigned by the Engine. */
            identity::Uid uid{};
            /** Whether operationId is a command or a protocol notification. */
            MessageCategory category = MESSAGE_CATEGORY_COMMAND;
        };

        /**
         * @brief Tests whether a prefix identifies a command.
         * @param prefix Decoded routing prefix.
         * @param id Command identifier to match.
         * @return True only for the matching command category and identifier.
         */
        inline bool isCommand(
            const Prefix& prefix,
            F_ulong id)
        {
            return prefix.category == MESSAGE_CATEGORY_COMMAND && prefix.operationId == id;
        }

        /**
         * @brief Tests whether a prefix identifies a protocol notification.
         * @param prefix Decoded routing prefix.
         * @param id Notification identifier to match.
         * @return True only for the matching message category and identifier.
         */
        inline bool isNotice(
            const Prefix& prefix,
            F_ulong id)
        {
            return prefix.category == MESSAGE_CATEGORY_MESSAGE && prefix.operationId == id;
        }

        /**
         * @brief Identifies readiness and health control frames.
         * @param prefix Decoded routing prefix.
         * @return True for readiness announcements, probes, pings, and pongs.
         */
        inline bool isControl(
            const Prefix& prefix)
        {
            return isNotice(prefix, MSG_READY) || isCommand(prefix, COMMAND_REQUEST_READY) ||
                   isCommand(prefix, COMMAND_PING) || isCommand(prefix, COMMAND_PONG);
        }

        /**
         * @brief Identifies commands the Console shows as entries.
         * Control traffic and the Console's own log and entry traffic are left out, or every line would produce another entry.
         * @param prefix Decoded routing prefix.
         * @return True for commands that get a Console entry and a disk log record under their UID.
         */
        inline bool isConsoleCommand(
            const Prefix& prefix)
        {
            return prefix.category == MESSAGE_CATEGORY_COMMAND && !isControl(prefix) &&
                   prefix.operationId != COMMAND_LOG_ENTRY && prefix.operationId != COMMAND_LOG_PAGE_REQUEST &&
                   prefix.operationId != COMMAND_LOG_PAGE &&
                   prefix.operationId != COMMAND_CONSOLE_ADD && prefix.operationId != COMMAND_CONSOLE_UPDATE &&
                   prefix.operationId != COMMAND_NOTIFY;
        }

        /**
         * @brief Tests whether a message's header flags leave it in the disk log.
         * @param flags Header flags (MessageFlag bits).
         * @return False when MESSAGE_FLAG_NO_LOG is set.
         */
        inline bool wantsLog(
            std::uint32_t flags)
        {
            return (flags & MESSAGE_FLAG_NO_LOG) == 0;
        }

        /**
         * @brief Tests whether a message's header flags leave it in the Console.
         * @param flags Header flags (MessageFlag bits).
         * @return False when MESSAGE_FLAG_NO_CONSOLE is set.
         */
        inline bool wantsConsole(
            std::uint32_t flags)
        {
            return (flags & MESSAGE_FLAG_NO_CONSOLE) == 0;
        }

        /**
         * @brief Identifies messages the Engine router logs, shows in the Console, or both.
         * @param prefix Decoded routing prefix.
         * @param flags Header flags (MessageFlag bits).
         * @return True for console commands that have not opted out of both the log and the Console.
         */
        inline bool isTracked(
            const Prefix& prefix,
            std::uint32_t flags)
        {
            return isConsoleCommand(prefix) && (wantsLog(flags) || wantsConsole(flags));
        }

        /**
         * @brief A parsed incoming message.
         * The payload is a view into the frame, which this keeps alive via shared ownership.
         */
        struct InData
        {
            /** Decoded routing prefix. */
            Prefix prefix;
            /** Decoded protobuf header (sender, ids, payload type, and so on). */
            Header header;
            /** The complete raw frame (prefix + header + payload), shared and immutable. */
            std::shared_ptr<const std::vector<F_uchar>> frame;

            /** @brief Pointer to the first payload byte inside frame (valid only while frame is held; frame must be non-null). */
            const F_uchar *payload() const { return frame->data() + PREFIX_SIZE + prefix.headerLength; }
            /** @brief Payload length in bytes (prefix.length minus headerLength). */
            size_t payloadSize() const { return prefix.length - prefix.headerLength; }
        };

        /** @brief Internal helpers for big-endian encoding. */
        namespace detail
        {
            /**
             * @brief Writes a 32-bit value as 4 big-endian bytes.
             * @param out Destination; must have room for 4 bytes.
             * @param v Value to write.
             */
            inline void put32(
                F_uchar *out,
                F_ulong v)
            {
                out[0] = static_cast<F_uchar>(v >> 24);
                out[1] = static_cast<F_uchar>(v >> 16);
                out[2] = static_cast<F_uchar>(v >> 8);
                out[3] = static_cast<F_uchar>(v);
            }

            /**
             * @brief Reads 4 big-endian bytes as a 32-bit value.
             * @param in Source; must hold at least 4 bytes.
             * @return The decoded value.
             */
            inline F_ulong get32(
                const F_uchar *in)
            {
                return (static_cast<F_ulong>(in[0]) << 24) | (static_cast<F_ulong>(in[1]) << 16) |
                       (static_cast<F_ulong>(in[2]) << 8) | static_cast<F_ulong>(in[3]);
            }
        }

        /**
         * @brief Serializes a prefix into its PREFIX_SIZE-byte big-endian wire form.
         * @param p Prefix to write.
         * @param out Destination buffer; must hold at least PREFIX_SIZE bytes.
         */
        inline void encodePrefix(
            const Prefix &p,
            F_uchar *out)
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

        /**
         * @brief Parses and validates a prefix from received bytes.
         * @param data Start of the received bytes.
         * @param size Number of bytes available at data.
         * @param out Receives the prefix only when NONE is returned; untouched otherwise.
         * @return errors::NONE on success; INVALID_MESSAGE if the category or lengths are invalid;
         *         UNSUPPORTED_MESSAGE_VERSION if the version byte is not PREFIX_VERSION; MESSAGE_TOO_LARGE if length exceeds MAX_FRAME_LENGTH.
         */
        inline F_err decodePrefix(
            const F_uchar *data,
            size_t size,
            Prefix &out)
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

        /**
         * @brief Assigns a random 128-bit UID to a frame whose prefix does not have one.
         * Existing UIDs are preserved; input frame bytes remain unchanged.
         * @param frame Complete validated frame.
         * @param prefix Decoded prefix, updated with the assigned UID.
         * @return Original frame if already assigned, otherwise a copy with its new UID.
         */
        inline std::shared_ptr<const std::vector<F_uchar>> assignUid(
            const std::shared_ptr<const std::vector<F_uchar>>& frame,
            Prefix& prefix)
        {
            if (std::any_of(prefix.uid.begin(), prefix.uid.end(), [](F_uchar byte) { return byte != 0; }))
                return frame;
            const auto uid = identity::generate();
            auto assigned = std::make_shared<std::vector<F_uchar>>(*frame);
            std::copy(uid.begin(), uid.end(), prefix.uid.begin());
            std::copy(prefix.uid.begin(), prefix.uid.end(), assigned->begin() + 23);
            return assigned;
        }

        /**
         * @brief Builds a complete frame (prefix + protobuf header + payload) into a byte vector.
         * The prefix's length and headerLength fields are filled in from the header and payload.
         * @param prefix Routing prefix, taken by value; its length fields are overwritten.
         * @param header Protobuf header to serialize.
         * @param payload Opaque payload bytes; may be null only when payloadSize is 0.
         * @param payloadSize Number of payload bytes.
         * @param out Receives the frame only on success.
         * @return errors::NONE on success; INVALID_MESSAGE for an invalid category, sizes, payload, or header serialization;
         *         UNSUPPORTED_MESSAGE_VERSION for an unsupported message version, or MESSAGE_TOO_LARGE if the frame exceeds the limit.
         */
        inline F_err buildFrame(
            Prefix prefix,
            const Header &header,
            const F_uchar *payload,
            size_t payloadSize,
            std::vector<F_uchar> &out)
        {
            const size_t headerSize = header.ByteSizeLong();
            if (header.protocol_version() != PROTOCOL_VERSION)
                return errors::UNSUPPORTED_MESSAGE_VERSION;
            if (!MessageCategory_IsValid(prefix.category) ||
                headerSize > static_cast<size_t>(std::numeric_limits<int>::max()) ||
                payloadSize > UINT32_MAX - headerSize || (payloadSize && !payload))
                return errors::INVALID_MESSAGE;
            if (headerSize + payloadSize > MAX_FRAME_LENGTH)
                return errors::MESSAGE_TOO_LARGE;

            prefix.length = static_cast<F_ulong>(headerSize + payloadSize);
            prefix.headerLength = static_cast<F_ulong>(headerSize);

            std::vector<F_uchar> frame(PREFIX_SIZE + headerSize + payloadSize);
            encodePrefix(prefix, frame.data());
            if (!header.SerializeToArray(frame.data() + PREFIX_SIZE, static_cast<int>(headerSize)))
                return errors::INVALID_MESSAGE;
            if (payloadSize > 0)
                std::copy(payload, payload + payloadSize, frame.begin() + PREFIX_SIZE + headerSize);

            out = std::move(frame);
            return errors::NONE;
        }

        /**
         * @brief Human-readable name of a process kind, also used as the header sender/destination name.
         * @param kind Process kind to name.
         * @return Static string such as "Engine" or "Electron Main"; "Unknown" for unlisted kinds.
         */
        inline const char *processName(
            ProcessKind kind)
        {
            switch (kind)
            {
            case PROCESS_KIND_ENGINE: return "Engine";
            case PROCESS_KIND_ENGINE_PLUGIN: return "Engine Plugin";
            case PROCESS_KIND_ELECTRON_MAIN: return "Electron Main";
            case PROCESS_KIND_ELECTRON_RENDERER: return "Electron Renderer";
            case PROCESS_KIND_ELECTRON_PLUGIN: return "Electron Plugin";
            case PROCESS_KIND_BROADCAST: return "Everyone";
            case PROCESS_KIND_MULTICAST: return "Multiple recipients";
            default: return "Unknown";
            }
        }

        /**
         * @brief Names a process instance for readiness diagnostics.
         * @param kind Process kind.
         * @param id Process instance ID.
         * @return Diagnostic label including IDs for renderers and plug-ins.
         */
        inline std::string processInstanceName(
            ProcessKind kind,
            std::uint32_t id)
        {
            std::string name = processName(kind);
            if (kind == PROCESS_KIND_ELECTRON_RENDERER)
            {
                name += " " + std::to_string(id);
                if (id == LOADING_WINDOW_ID) name += " (Loading)";
                else if (id == MAIN_WINDOW_ID) name += " (Main window)";
            }
            else if (kind == PROCESS_KIND_ENGINE_PLUGIN || kind == PROCESS_KIND_ELECTRON_PLUGIN)
                name += " " + std::to_string(id);
            return name;
        }

        /**
         * @brief Returns the next message ID. Message IDs are unique per sender, so every engine message takes its ID from here.
         * Thread-safe (atomic counter); starts at 1.
         * @return A new, never-reused ID.
         */
        inline uint64_t nextMessageId()
        {
            static std::atomic<uint64_t> next{1};
            return next.fetch_add(1);
        }

        /** Flags for frames that are neither logged nor shown in the Console: readiness and health traffic, and the shutdown command. */
        constexpr std::uint32_t SILENT_FLAGS = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;

        /**
         * @brief Everything FrameBuilder needs to build one outgoing Engine message.
         */
        struct FrameOptions
        {
            /** Kind of process the message is addressed to. */
            ProcessKind destination = PROCESS_KIND_UNSPECIFIED;
            /** Identifier written to the prefix in the selected category; 0 = none. */
            F_ulong operation = 0;
            /** Destination instance id written to the prefix; zero is a valid instance. */
            F_ulong destinationId = 0;
            /** Opaque payload bytes. If non-empty, payloadType must not be PAYLOAD_TYPE_NONE. */
            std::string payload;
            /** How the payload is encoded. */
            PayloadType payloadType = PAYLOAD_TYPE_NONE;
            /** Header message type. */
            MessageType messageType = MESSAGE_TYPE_NONE;
            /** Optional project the message targets; set in the header only when present. */
            std::optional<std::string> targetProject;
            /** Time-to-live written to the header in milliseconds; 0 = unset. */
            uint32_t ttlMs = 0;
            /** Namespace of the operation identifier. */
            MessageCategory category = MESSAGE_CATEGORY_COMMAND;
            /**
             * Header flags (MessageFlag bits). 0 logs the message and shows it in the Console, like any other process's message;
             * set MESSAGE_FLAG_NO_LOG or MESSAGE_FLAG_NO_CONSOLE to opt out of one, or both to send it silently.
             */
            std::uint32_t flags = 0;
            /** Explicit process instances addressed by a multicast frame. */
            std::vector<std::pair<ProcessKind, F_ulong>> recipients;
        };

        /**
         * @brief Validates the explicit destinations of a multicast header.
         * @param header Decoded header containing the recipient list.
         * @return True when the list is nonempty, contains valid process kinds, and has no duplicates.
         */
        inline bool validMulticastRecipients(
            const Header& header)
        {
            if (header.recipients().empty())
                return false;
            std::set<std::pair<ProcessKind, F_ulong>> seen;
            for (const auto& recipient : header.recipients())
            {
                if (recipient.kind() < PROCESS_KIND_ENGINE || recipient.kind() > PROCESS_KIND_ELECTRON_PLUGIN ||
                    !seen.emplace(recipient.kind(), recipient.id()).second)
                    return false;
            }
            return true;
        }

        /**
         * @brief Builds outgoing frames sent by the Engine (sender is always the Engine).
         * Stateless; safe to use from any thread.
         */
        class FrameBuilder
        {
        public:
            /**
             * @brief Builds an Engine frame from the options, stamping the protocol version, a new message id and the current time.
             * @param options Destination, operation, category, payload and header fields.
             * @param out Receives the shared immutable frame only on success.
             * @return errors::NONE on success; INVALID_MESSAGE if a payload has no payloadType or the frame cannot be built;
             *         MESSAGE_TOO_LARGE if the frame exceeds MAX_FRAME_LENGTH.
             */
            F_err build(
                const FrameOptions &options,
                std::shared_ptr<const std::vector<F_uchar>> &out) const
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
                    std::chrono::system_clock::now().time_since_epoch()).count());
                header.set_sender_name(processName(PROCESS_KIND_ENGINE));
                header.set_destination_name(processName(options.destination));
                header.set_payload_type(options.payloadType);
                header.set_message_type(options.messageType);
                if (options.targetProject) header.set_target_project(*options.targetProject);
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
                const F_err err = buildFrame(prefix, header, reinterpret_cast<const F_uchar *>(options.payload.data()),
                                             options.payload.size(), *frame);
                if (err != errors::NONE)
                    return err;
                out = std::move(frame);
                return errors::NONE;
            }
        };

        /**
         * @brief Parses the header of a complete frame. The payload is not read or copied.
         * @param frame Complete frame (prefix + header + payload); the result shares ownership of it.
         * @param out Receives the parsed message only on success.
         * @return errors::NONE on success; INVALID_MESSAGE if frame is null, the size does not match the prefix length, or the header fails to parse;
         *         UNSUPPORTED_MESSAGE_VERSION for an unsupported prefix or message version, or MESSAGE_TOO_LARGE from decodePrefix.
         */
        inline F_err parseFrame(
            std::shared_ptr<const std::vector<F_uchar>> frame,
            InData &out)
        {
            if (!frame)
                return errors::INVALID_MESSAGE;

            InData in;
            if (F_err err = decodePrefix(frame->data(), frame->size(), in.prefix))
                return err;
            if (frame->size() != PREFIX_SIZE + static_cast<size_t>(in.prefix.length))
                return errors::INVALID_MESSAGE;
            if (in.prefix.headerLength > static_cast<F_ulong>(std::numeric_limits<int>::max()))
                return errors::INVALID_MESSAGE;
            if (!in.header.ParseFromArray(frame->data() + PREFIX_SIZE, static_cast<int>(in.prefix.headerLength)))
                return errors::INVALID_MESSAGE;
            if (in.header.protocol_version() != PROTOCOL_VERSION)
                return errors::UNSUPPORTED_MESSAGE_VERSION;

            in.frame = std::move(frame);
            out = std::move(in);
            return errors::NONE;
        }
    }
}

#endif
