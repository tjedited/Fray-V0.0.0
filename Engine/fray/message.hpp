/**
 * @file
 * @brief Gives Engine processes a shared way to exchange messages without confusing routing metadata with payload bytes.
 * A fixed-size prefix lets routers inspect destinations without decoding the entire message, while a protobuf header
 * carries extensible metadata. The helpers validate, assemble, and parse the prefix, header, and payload as one frame.
 * Think of a frame as a parcel with an address label, packing slip, and contents. See fray::routing::routeMessage in
 * message_router.hpp for how the Engine uses the prefix to choose where a message goes.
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
     * @brief Provides the Engine's common message format so processes can route and interpret the same bytes.
     * The fixed binary prefix makes direct routing inexpensive; a protobuf Header supplies extensible metadata and
     * multicast recipients, followed by opaque payload bytes. Builders and parsers encode and validate those parts.
     * Like a shipping label and packing slip, the prefix and header tell a router where a parcel belongs.
     * See fray::message::FrameBuilder for outgoing frames and fray::message::parseFrame for incoming frames.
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
         * @brief Stores the fixed routing information needed before a frame's header or payload is parsed.
         * A fixed layout allows routers to read destinations and lengths without decoding protobuf data.
         * Fields occupy the byte offsets below and use big-endian integers on the wire. It is the address label
         * on a message parcel; see fray::message::encodePrefix and fray::message::decodePrefix for its wire format.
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
         * @brief Distinguishes a command from a notification that may use the same numeric identifier.
         * Checking both fields avoids confusing the two identifier namespaces. It compares the prefix category and
         * operation ID, like checking both a form's department and its number. See fray::message::isNotice for notifications.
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
         * @brief Distinguishes a notification from a command that may use the same numeric identifier.
         * Checking both fields avoids confusing the identifier namespaces. It compares the prefix category and
         * operation ID, like checking both a form's department and its number. See fray::message::isCommand for commands.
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
         * @brief Identifies readiness and health control frames so callers can treat housekeeping separately.
         * The explicit list keeps control traffic distinct from ordinary commands. It checks readiness announcements,
         * readiness requests, pings, and pongs, like recognizing maintenance calls before processing regular mail.
         * See fray::message::isConsoleCommand for one consumer of this classification.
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
         * @brief Identifies commands eligible for Console entries without recursively recording Console traffic.
         * Excluding control, log, notification, and Console commands prevents housekeeping and entry creation from
         * producing more entries. It checks the category and operation against those exclusions, like a mailroom
         * keeping its own inventory notes out of the incoming-mail queue. See fray::message::isTracked for flag handling.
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
         * @brief Determines whether a message remains eligible for the disk log.
         * An opt-out flag lets senders suppress logging without changing routing. The function tests the no-log bit,
         * like checking a "do not file" stamp. See fray::message::isTracked for how the log and Console choices combine.
         * @param flags Header flags (MessageFlag bits).
         * @return False when MESSAGE_FLAG_NO_LOG is set.
         */
        inline bool wantsLog(
            std::uint32_t flags)
        {
            return (flags & MESSAGE_FLAG_NO_LOG) == 0;
        }

        /**
         * @brief Determines whether a message remains eligible for the Console.
         * An opt-out flag lets senders suppress display without changing routing. The function tests the no-console bit,
         * like checking a "do not display" stamp. See fray::message::isTracked for how the log and Console choices combine.
         * @param flags Header flags (MessageFlag bits).
         * @return False when MESSAGE_FLAG_NO_CONSOLE is set.
         */
        inline bool wantsConsole(
            std::uint32_t flags)
        {
            return (flags & MESSAGE_FLAG_NO_CONSOLE) == 0;
        }

        /**
         * @brief Identifies commands that need either a disk-log record or a Console entry.
         * Combining eligibility with both opt-out flags keeps unrelated or fully silent traffic out of tracking.
         * It requires a Console-eligible command and at least one enabled destination, like filing a form if either
         * of two departments needs it. See fray::message::isConsoleCommand for the excluded command categories.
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
         * @brief Holds a parsed incoming message while keeping its payload bytes alive.
         * Shared ownership avoids copying the payload while callers inspect it. The parsed prefix and protobuf header
         * accompany a shared immutable frame, and the payload accessors point into that frame.
         * It is like keeping the parcel alongside its opened packing slip. See fray::message::parseFrame for construction.
         */
        struct InData
        {
            /** Decoded routing prefix. */
            Prefix prefix;
            /** Decoded protobuf header (sender, ids, payload type, and so on). */
            Header header;
            /** The complete raw frame (prefix + header + payload), shared and immutable. */
            std::shared_ptr<const std::vector<F_uchar>> frame;

            /**
             * @brief Locates the payload without making another copy of the message.
             * A view avoids allocating for callers that only need to read it. The offset skips the fixed prefix and
             * serialized header, like finding the contents after a parcel's label and packing slip.
             * See fray::message::InData::payloadSize for the length of this view.
             * @return Pointer to the first payload byte; frame must be non-null and held while the pointer is used.
             */
            const F_uchar *payload() const { return frame->data() + PREFIX_SIZE + prefix.headerLength; }
            /**
             * @brief Reports the size of the payload view without decoding the payload.
             * The prefix already records the required lengths, so subtracting the header length avoids scanning.
             * It is like subtracting the packing-slip size from a parcel's contents; see fray::message::InData::payload.
             * @return Payload length in bytes (prefix.length minus headerLength).
             */
            size_t payloadSize() const { return prefix.length - prefix.headerLength; }
        };

        /** @brief Internal helpers for big-endian encoding. */
        namespace detail
        {
            /**
             * @brief Writes a 32-bit value in the common byte order required by the frame format.
             * Explicit shifts avoid depending on the host's byte order. It writes the most significant byte first,
             * like writing the largest place value first in a number. See fray::message::detail::get32 for decoding.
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
             * @brief Reads a 32-bit wire value regardless of the host's byte order.
             * Explicit shifts make the byte order unambiguous. It combines four bytes from most to least significant,
             * like assembling a number from its place values. See fray::message::detail::put32 for encoding.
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
         * @brief Writes routing metadata in a form other processes can interpret consistently.
         * Fixed offsets and big-endian integers make the prefix independent of native struct layout.
         * It writes each field and copies the UID into the output buffer, like filling a preprinted address label.
         * See fray::message::decodePrefix for the reverse operation and validation.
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
         * @brief Rejects malformed or unsupported routing prefixes before callers use their lengths.
         * Decoding into a temporary preserves the caller's output on failure. It checks the version, category, and
         * length bounds before assigning the parsed fields, like checking a shipping label before accepting a parcel.
         * See fray::message::encodePrefix for the matching wire layout.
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
         * @brief Gives an unassigned frame a routing identity while preserving an existing identity.
         * Copying only when needed keeps shared frame bytes immutable. It detects an all-zero UID, generates a UID,
         * updates the prefix and a frame copy, and otherwise returns the original, like adding a tracking number
         * only to parcels that lack one. See fray::identity::generate for UID generation.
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
         * @brief Constructs a complete frame so receivers can separate routing data, metadata, and payload.
         * Validating sizes and versions before allocation and publishing the result only on success protects callers
         * from malformed frames. It fills the prefix lengths, serializes the header, and copies the payload,
         * like packing a parcel after measuring its contents. See fray::message::parseFrame for the inverse operation.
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
         * @brief Gives a process kind a readable name for message headers and diagnostics.
         * A shared mapping keeps these labels consistent instead of exposing numeric enum values.
         * It selects a static name for known kinds and "Unknown" otherwise, like translating a department code
         * on an address label. See fray::message::processInstanceName for instance-specific labels.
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
         * @brief Distinguishes process instances in readiness diagnostics.
         * Including IDs where multiple instances are expected makes reports easier to interpret.
         * It extends the kind name with renderer or plug-in IDs and labels the two known windows, like adding a
         * room number to a department name. See fray::message::processName for the underlying kind names.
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
         * @brief Allocates message IDs for Engine messages, whose IDs must be unique within the sender.
         * A shared atomic counter allows multiple threads to obtain IDs without a separate lock.
         * It increments a counter starting at one, like issuing numbered tickets from one dispenser.
         * See fray::message::FrameBuilder::build for where outgoing messages receive an ID.
         * @return The next counter value, starting at 1.
         */
        inline uint64_t nextMessageId()
        {
            static std::atomic<uint64_t> next{1};
            return next.fetch_add(1);
        }

        /** Flags for frames that are neither logged nor shown in the Console: readiness and health traffic, and the shutdown command. */
        constexpr std::uint32_t SILENT_FLAGS = MESSAGE_FLAG_NO_LOG | MESSAGE_FLAG_NO_CONSOLE;

        /**
         * @brief Collects the routing, payload, and metadata choices for an outgoing Engine message.
         * Grouping these options keeps the builder interface manageable as the message format evolves.
         * Callers fill the fields and FrameBuilder validates and converts them into a frame, like filling out a
         * shipping form before packing a parcel. See fray::message::FrameBuilder::build for validation and serialization.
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
         * @brief Rejects empty, invalid, or repeated multicast destinations before sending a frame.
         * Explicit validation avoids ambiguous or duplicate deliveries. It checks each recipient kind and inserts
         * each kind-and-ID pair into a set, like checking a mailing list for invalid and repeated addresses.
         * See fray::message::FrameBuilder::build for the outgoing multicast checks.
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
         * @brief Builds outgoing Engine frames with consistent sender and protocol metadata.
         * A stateless builder centralizes validation and metadata construction for callers on any thread.
         * It converts FrameOptions into a prefix and protobuf header, then delegates serialization to buildFrame,
         * like a shipping desk that fills in the sender's details before packing a parcel.
         * See fray::message::FrameOptions for the caller-supplied settings.
         */
        class FrameBuilder
        {
        public:
            /**
             * @brief Creates a validated outgoing frame with the Engine identified as its sender.
             * Centralizing the common metadata avoids inconsistent headers across callers.
             * It checks the payload and recipients, fills the prefix and header including an ID and timestamp,
             * and delegates to buildFrame, like a shipping clerk completing a label before sealing a parcel.
             * See fray::message::FrameOptions for the fields callers can supply.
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
         * @brief Validates and parses a received frame so callers can inspect its metadata and payload safely.
         * Keeping a shared immutable frame avoids copying opaque payload bytes while preserving their lifetime.
         * It checks the prefix, exact frame size, protobuf header, and protocol version before publishing InData,
         * like inspecting a parcel and its packing slip before handing it on.
         * See fray::message::buildFrame for the corresponding frame construction.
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
