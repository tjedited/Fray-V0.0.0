/**
 * @file
 * @brief Gives Engine code shared names for primitive types and platform checks.
 * Common aliases keep interfaces consistent across the Engine, while the platform macros let code choose
 * OS-specific implementations. The aliases provide shared names for C++ primitives, the platform's size type,
 * and fixed-width integers; a platform macro selects OS-specific code. Think of it as common labels for Engine types.
 * See F_err in errors.hpp for an error type built on these aliases.
 */
#ifndef _FRAY_TYPES_HPP_
#define _FRAY_TYPES_HPP_

#include <cstddef>
#include <cstdint>

/**
 * @brief Platform detection: exactly one of FRAY_WINDOWS, FRAY_MAC, FRAY_LINUX or FRAY_UNKNOWN_OS is defined.
 */
#if defined(_WIN32) || defined(_WIN64)
    #define FRAY_WINDOWS
#elif defined(__APPLE__) || defined(__MACH__)
    #define FRAY_MAC
#elif defined(__linux__)
    #define FRAY_LINUX
#else
    #define FRAY_UNKNOWN_OS
#endif

/** @brief Alias for void. */
typedef void            F_void;
/** @brief Alias for bool. */
typedef bool            F_bool;
/** @brief Alias for char. */
typedef char            F_char;
/** @brief Alias for unsigned char (a byte). */
typedef unsigned char   F_uchar;
/** @brief Alias for the platform's unsigned object-size type. */
typedef std::size_t     F_size;
/** @brief Signed 16-bit integer. */
typedef int16_t         F_short;
/** @brief Unsigned 16-bit integer (used for ports). */
typedef uint16_t        F_ushort;
/** @brief Signed 32-bit integer (also the base of F_err). */
typedef int32_t         F_long;
/** @brief Unsigned 32-bit integer. */
typedef uint32_t        F_ulong;
/** @brief 32-bit floating point. */
typedef float           F_float;
/** @brief Signed 64-bit integer. */
typedef int64_t         F_longlong;
/** @brief Unsigned 64-bit integer. */
typedef uint64_t        F_ulonglong;
/** @brief 64-bit floating point. */
typedef double          F_double;

// String types
#ifdef FRAY_WINDOWS
    /** @brief Platform wide character: wchar_t on Windows, char elsewhere. */
    typedef wchar_t     F_wchar;
    /** @brief Platform C string pointer: wchar_t* on Windows, char* elsewhere. */
    typedef wchar_t*    F_wstring;
#else
    /** @brief Platform wide character: wchar_t on Windows, char elsewhere. */
    typedef char        F_wchar;
    /** @brief Platform C string pointer: wchar_t* on Windows, char* elsewhere. */
    typedef char*       F_wstring;
#endif

#endif