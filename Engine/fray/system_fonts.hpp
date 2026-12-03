/**
 * @file
 * @brief Supplies the application with font family names available on the current computer.
 * Native font APIs provide the installed families rather than relying on a bundled list. This header gathers
 * names on macOS and Windows, filters platform-specific hidden names, and sorts the results.
 * Like a catalog assembled from the local shelves, the list reflects the fonts this machine can offer.
 * See fray::fonts::installedFamilies for the platform behavior.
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

/**
 * @brief Collects and orders font families for application font choices.
 * Platform APIs supply local names, while a shared sorting helper gives callers a consistent order.
 * It is like sorting a catalog after collecting titles from different shelves.
 * See fray::fonts::installedFamilies for the collection step.
 */
namespace fray::fonts
{
    /**
     * @brief Orders family names consistently and removes exact duplicates.
     * Case-insensitive ordering groups similarly spelled names for browsing; an original-name tie-breaker makes
     * the ordering deterministic. The helper sorts and removes identical adjacent strings, like alphabetizing
     * a catalog and discarding duplicate cards. See fray::fonts::installedFamilies for its caller.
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
     * @brief Collects a usable family name from each face reported by Windows GDI.
     * GDI supplies wide-character names, so the callback converts them to UTF-8 for the shared list.
     * It skips empty and vertical-writing names, then appends the converted name, like copying eligible catalog
     * entries into a common alphabet. See fray::fonts::sortFamilies for sorting and deduplication.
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
     * @brief Lists font families installed on this computer for the application's font choices.
     * Native enumeration reflects the actual system rather than a fixed bundled list. It queries CoreText on
     * macOS or GDI on Windows, filters hidden names, and sorts the results, like gathering a catalog from local
     * shelves. See fray::fonts::sortFamilies for the ordering step.
     *
     * Safe to call from any thread; it can take a while, so call it off the message thread.
     * Other platforms return an empty list.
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
