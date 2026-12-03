/**
 * @file
 * @brief Enumerates and normalizes installed font family names for the application.
 */
#ifndef FRAY_SYSTEM_FONTS_HPP
#define FRAY_SYSTEM_FONTS_HPP

#include <algorithm>
#include <cctype>
#include <string>
#include <vector>

#if defined(__APPLE__)
#include <CoreFoundation/CoreFoundation.h>
#include <CoreText/CoreText.h>
#elif defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace fray::fonts
{
    /**
     * @brief Sorts family names ignoring case and removes duplicates.
     * @param families Family names in any order; changed in place.
     */
    inline void sortFamilies(
        std::vector<std::string>& families)
    {
        const auto lower = [](const std::string& text)
        {
            std::string folded = text;
            std::transform(folded.begin(), folded.end(), folded.begin(),
                [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            return folded;
        };
        std::sort(families.begin(), families.end(), [&lower](const std::string& a, const std::string& b)
        {
            const std::string foldedA = lower(a);
            const std::string foldedB = lower(b);
            return foldedA == foldedB ? a < b : foldedA < foldedB;
        });
        families.erase(std::unique(families.begin(), families.end()), families.end());
    }

#if defined(_WIN32)
    /**
     * @brief GDI callback that collects each family name once per enumerated face.
     * @param font Logical font of the enumerated face.
     * @param lParam Pointer to the std::vector<std::string> being filled.
     * @return 1 to keep enumerating.
     */
    inline int CALLBACK collectFamily(
        const LOGFONTW* font,
        const TEXTMETRICW*,
        DWORD,
        LPARAM lParam)
    {
        const std::wstring name = font->lfFaceName;
        // Names starting with '@' are the vertical-writing duplicates of real families.
        if (name.empty() || name[0] == L'@') return 1;
        const int size = WideCharToMultiByte(CP_UTF8, 0, name.c_str(), static_cast<int>(name.size()), nullptr, 0, nullptr, nullptr);
        if (size <= 0) return 1;
        std::string utf8(static_cast<std::size_t>(size), '\0');
        WideCharToMultiByte(CP_UTF8, 0, name.c_str(), static_cast<int>(name.size()), utf8.data(), size, nullptr, nullptr);
        reinterpret_cast<std::vector<std::string>*>(lParam)->push_back(std::move(utf8));
        return 1;
    }
#endif

    /**
     * @brief Lists the font families installed on this computer. Safe to call from any thread; it can take a while, so call it off the message thread.
     * macOS asks CoreText and Windows enumerates through GDI; other platforms return an empty list.
     * @return Family names sorted without regard to case, without duplicates and without hidden system families.
     */
    inline std::vector<std::string> installedFamilies()
    {
        std::vector<std::string> families;
#if defined(__APPLE__)
        CFArrayRef names = CTFontManagerCopyAvailableFontFamilyNames();
        if (names)
        {
            const CFIndex count = CFArrayGetCount(names);
            for (CFIndex index = 0; index < count; ++index)
            {
                const auto name = static_cast<CFStringRef>(CFArrayGetValueAtIndex(names, index));
                std::string utf8(static_cast<std::size_t>(CFStringGetMaximumSizeForEncoding(CFStringGetLength(name), kCFStringEncodingUTF8)) + 1, '\0');
                if (!CFStringGetCString(name, utf8.data(), static_cast<CFIndex>(utf8.size()), kCFStringEncodingUTF8)) continue;
                utf8.resize(std::char_traits<char>::length(utf8.c_str()));
                // Names starting with '.' are private system faces that are not meant to be chosen.
                if (!utf8.empty() && utf8[0] != '.') families.push_back(std::move(utf8));
            }
            CFRelease(names);
        }
#elif defined(_WIN32)
        HDC context = GetDC(nullptr);
        if (context)
        {
            LOGFONTW filter{};
            filter.lfCharSet = DEFAULT_CHARSET;
            EnumFontFamiliesExW(context, &filter, reinterpret_cast<FONTENUMPROCW>(collectFamily),
                reinterpret_cast<LPARAM>(&families), 0);
            ReleaseDC(nullptr, context);
        }
#endif
        sortFamilies(families);
        return families;
    }
}

#endif
