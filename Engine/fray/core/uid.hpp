#ifndef _FRAY_UID_HPP_
#define _FRAY_UID_HPP_

#include <algorithm>
#include <array>
#include <cstdint>
#include <string>
#include "types.hpp"

#include <boost/uuid/uuid_generators.hpp>

namespace fray
{
    namespace identity
    {
        using Uid = std::array<F_uchar, 16>;

        inline Uid generate()
        {
            thread_local boost::uuids::random_generator generator;
            const auto uuid = generator();
            Uid result;
            std::copy(uuid.begin(), uuid.end(), result.begin());
            return result;
        }

        inline std::string hex(
            const Uid& uid)
        {
            if (std::none_of(uid.begin(), uid.end(), [](F_uchar byte) { return byte != 0; }))
                return {};
            static constexpr F_char digits[] = "0123456789abcdef";
            std::string result;
            result.reserve(32);
            for (const auto byte : uid)
            {
                result.push_back(digits[byte >> 4]);
                result.push_back(digits[byte & 15]);
            }
            return result;
        }

        inline F_bool valid(
            const std::string& uid)
        {
            return uid.size() == 32 &&
                   std::all_of(uid.begin(),
                               uid.end(),
                               [](F_char c)
                               { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }) &&
                   std::any_of(uid.begin(), uid.end(), [](F_char c) { return c != '0'; });
        }
    } // namespace identity
} // namespace fray

#endif
