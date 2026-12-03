/**
 * @file
 * @brief Gives messages and stored entries identities that can be carried between processes and written as text.
 * A 128-bit UUID provides a compact shared identifier without requiring a central counter. The helpers generate
 * UUID bytes, render assigned IDs as lowercase hexadecimal, and validate that text representation.
 * Like a parcel tracking number, an ID lets different parts of the application refer to the same entry.
 * See fray::message::assignUid in message.hpp for the Engine's message identity assignment.
 */

#ifndef _FRAY_UID_HPP_
#define _FRAY_UID_HPP_

#include <algorithm>
#include <array>
#include <cstdint>
#include <string>

#include <boost/uuid/uuid_generators.hpp>

namespace fray
{
    /**
     * @brief Provides a common identity format for routing and stored entries.
     * UUID bytes are compact for message prefixes, while hexadecimal text is convenient for storage and display.
     * The namespace supplies generation, formatting, and validation helpers, like a registry's ID desk.
     * See fray::message::assignUid for how the Engine assigns IDs to messages.
     */
    namespace identity
    {
        /** @brief A 128-bit identifier shared by routing and stored entries. */
        using Uid = std::array<std::uint8_t, 16>;

        /**
         * @brief Creates a UUID for an entry that needs its own identity.
         * Random UUID generation avoids coordinating a shared sequence between callers. A thread-local Boost
         * generator produces the UUID and its bytes are copied into a Uid, like issuing a new tracking number.
         * See fray::identity::hex for its text representation.
         * @return A new nonzero UUID.
         */
        inline Uid generate()
        {
            thread_local boost::uuids::random_generator generator;
            const auto uuid = generator();
            Uid result;
            std::copy(uuid.begin(), uuid.end(), result.begin());
            return result;
        }

        /**
         * @brief Converts an assigned UID into a portable text form for storage or display.
         * Fixed-width hexadecimal preserves every byte without separators. Each byte becomes two lowercase digits;
         * an all-zero UID instead becomes an empty string, like leaving an unassigned tracking field blank.
         * See fray::identity::valid for checking the resulting text.
         * @param uid The 128-bit identifier; all zero means unassigned.
         * @return A 32-character identifier, or an empty string when unassigned.
         */
        inline std::string hex(
            const Uid& uid)
        {
            if (std::none_of(uid.begin(), uid.end(), [](std::uint8_t byte) { return byte != 0; }))
                return {};
            static constexpr char digits[] = "0123456789abcdef";
            std::string result;
            result.reserve(32);
            for (const auto byte : uid)
            {
                result.push_back(digits[byte >> 4]);
                result.push_back(digits[byte & 15]);
            }
            return result;
        }

        /**
         * @brief Checks whether text represents an assigned UID in the canonical format.
         * Requiring exactly 32 lowercase hexadecimal digits and at least one nonzero digit excludes malformed and
         * unassigned IDs. The function checks length and characters without decoding the bytes, like checking a
         * tracking number's format before accepting it. See fray::identity::hex for formatting UIDs.
         * @param uid Lowercase hexadecimal identifier to validate.
         * @return True for a nonzero 128-bit identifier.
         */
        inline bool valid(
            const std::string& uid)
        {
            return uid.size() == 32 &&
                   std::all_of(uid.begin(), uid.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }) &&
                   std::any_of(uid.begin(), uid.end(), [](char c) { return c != '0'; });
        }
    }
}

#endif
