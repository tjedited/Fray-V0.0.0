/**
 * @file
 * @brief Generates, formats, and validates 128-bit routing and stored-entry identifiers.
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
    /** @brief Generates, formats and validates routing and log entry identities. */
    namespace identity
    {
        /** @brief A 128-bit identifier shared by routing and stored entries. */
        using Uid = std::array<std::uint8_t, 16>;

        /**
         * @brief Generates a random, globally unique identifier.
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
         * @brief Formats a routing UID as lowercase hexadecimal.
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
         * @brief Validates the canonical text form of an assigned UID.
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
