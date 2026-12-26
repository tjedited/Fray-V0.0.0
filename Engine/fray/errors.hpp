/**
 * @file
 * @brief Gives Engine operations a shared vocabulary for reporting failures.
 * A common numeric code lets callers distinguish failure causes without parsing log text, while a single list
 * keeps the codes and their descriptions together. The header generates an enumeration and a formatter from that
 * list, like a catalog pairing each issue number with an explanation.
 * See fray::errors::description for formatting a code and fray::process::spawn for one caller.
 */

#ifndef _FRAY_ERRORS_HPP_
#define _FRAY_ERRORS_HPP_

#include <cstdio>

#include "types.hpp"

/**
 * @brief Error return type used across the Engine; the value is a fray::errors::code (0 / NONE means success).
 */
typedef F_long F_err;

namespace fray
{
    /**
     * @brief Groups the Engine's error codes and their human-readable formatting.
     * Shared codes let callers recognize failures across subsystems. An X-macro list supplies both the enum and
     * the formatter, like a catalog that keeps issue numbers and explanations together.
     * See fray::errors::code for the result values.
     */
    namespace errors
    {

/**
 * @brief X-macro list of every error code: X(NAME, "description").
 * Each entry becomes an enumerator of fray::errors::code (values count up from 0 in list order) and a case in
 * description(). The quoted text is the meaning of the code:
 * - NONE: success. GENERAL: unspecified failure. FLAG_1..FLAG_9: generic numbered flag errors.
 * - FAILED_SET_STATE, INVALID_APPLICATION_ID, FAILED_SAVE/LOAD/REMOVE_STATE, STATE_NOT_FOUND, INVALID_STATE_KEY,
 *   STATE_TYPE_MISMATCH, STATE_VALUE_OUT_OF_RANGE, FAILED_RENAME_STATE_TABLE: state store key/value failures.
 * - FAILED_OPEN_STORE, FAILED_CLOSE_STORE, FAILED_HISTORY: store (database) and project history failures.
 * - FAILED_OPEN/SAVE/CLOSE/RENAME_PROJECT, PROJECT_CONFLICT, PROJECT_ALREADY_OPEN, DATABASE_CONFLICT,
 *   PROJECT_FOLDER/ARCHIVE_EXISTS, PROJECT_BOTH_EXIST, PROJECT_NOT_FOUND, INVALID_PROJECT_DATABASE,
 *   PROJECT_DATABASE_OCCUPIED, PROJECT_AMBIGUOUS: project lifecycle and on-disk layout failures.
 * - NO_MESSAGE_ROUTER, INVALID_MESSAGE, MESSAGE_TOO_LARGE, UNSUPPORTED_MESSAGE_VERSION: messaging failures.
 * - FAILED_START, FAILED_SPAWN_PROCESS, FAILED_OPEN_APPLICATION_STATE,
 *   FAILED_RESTORE_PROJECT_SESSION, FAILED_CREATE_TCP_SERVER: process start-up failures.
 * - FAILED_STORE_STARTUP_LOGS: startup log entries could not be stored because the log sink was
 *   never attached.
 */
#define FRAY_ERROR_LIST          \
    X(NONE, "No error.")         \
    X(FLAG_1, "Flag 1 error.")   \
    X(FLAG_2, "Flag 2 error.")   \
    X(FLAG_3, "Flag 3 error.")   \
    X(FLAG_4, "Flag 4 error.")   \
    X(FLAG_5, "Flag 5 error.")   \
    X(FLAG_6, "Flag 6 error.")   \
    X(FLAG_7, "Flag 7 error.")   \
    X(FLAG_8, "Flag 8 error.")   \
    X(FLAG_9, "Flag 9 error.")   \
    X(GENERAL, "General error.") \
    X(FAILED_SET_STATE, "Failed to update the state.") \
    X(INVALID_APPLICATION_ID, "Could not set the state application ID.") \
    X(NO_MESSAGE_ROUTER, "The TCP server's message router has not been set.") \
    X(FAILED_START, "Failed to start the engine process.") \
    X(FAILED_OPEN_STORE, "Failed to open the store.") \
    X(FAILED_SAVE_STATE, "Failed to save the state.") \
    X(FAILED_LOAD_STATE, "Failed to load the state.") \
    X(STATE_NOT_FOUND, "State key does not exist.") \
    X(INVALID_STATE_KEY, "The state key is invalid.") \
    X(STATE_TYPE_MISMATCH, "The state value has a different type.") \
    X(STATE_VALUE_OUT_OF_RANGE, "The state value is outside the supported range.") \
    X(FAILED_REMOVE_STATE, "Failed to remove state.") \
    X(FAILED_CLOSE_STORE, "Failed to close the store.") \
    X(FAILED_HISTORY, "Failed to read or write the project history.") \
    X(FAILED_RENAME_STATE_TABLE, "Failed to rename the state table.") \
    X(FAILED_OPEN_PROJECT, "Failed to open the project.") \
    X(FAILED_SAVE_PROJECT, "Failed to save the project.") \
    X(FAILED_CLOSE_PROJECT, "Failed to close the project.") \
    X(PROJECT_CONFLICT, "Both the project archive and working folder exist.") \
    X(PROJECT_ALREADY_OPEN, "This project is already open.") \
    X(DATABASE_CONFLICT, "Multiple database files could be the project database.") \
    X(FAILED_RENAME_PROJECT, "Failed to rename the project.") \
    X(FAILED_SPAWN_PROCESS, "Failed to spawn the process.") \
    X(INVALID_MESSAGE, "The message is malformed.") \
    X(MESSAGE_TOO_LARGE, "The message exceeds the maximum frame size.") \
    X(UNSUPPORTED_MESSAGE_VERSION, "The message prefix version is not supported.") \
    X(PROJECT_FOLDER_EXISTS, "A project folder already exists.") \
    X(PROJECT_ARCHIVE_EXISTS, "A project archive already exists.") \
    X(PROJECT_BOTH_EXIST, "A project folder and archive already exist.") \
    X(PROJECT_NOT_FOUND, "The selected project does not exist.") \
    X(INVALID_PROJECT_DATABASE, "The selected project has no valid Fray database.") \
    X(PROJECT_DATABASE_OCCUPIED, "A project database path is already occupied.") \
    X(PROJECT_AMBIGUOUS, "Multiple open projects have this name; use the full path.") \
    X(FAILED_OPEN_APPLICATION_STATE, "Cannot open the application database; Engine startup stopped.") \
    X(FAILED_RESTORE_PROJECT_SESSION, "Could not restore the previous project session.") \
    X(FAILED_CREATE_TCP_SERVER, "Could not create the Engine TCP server.") \
    X(FAILED_STORE_STARTUP_LOGS, "Could not store startup log entries because the log sink was never attached.")

        /**
         * @brief All Engine error codes, generated from FRAY_ERROR_LIST. NONE is 0 and means success.
         */
        enum code : F_err
        {
#define X(name, desc) name,
            FRAY_ERROR_LIST
#undef X
        };

        /**
         * @brief Formats a shared error code so a developer can read its number and meaning.
         * The shared list keeps the text aligned with the enum. A switch writes the selected description and
         * numeric value to a thread-local buffer, falling back to "Unknown error" for other values, like looking up an
         * issue number in a catalog. See fray::errors::code for the recognized values.
         *
         * Copy the text before another call on the same thread overwrites it.
         * @param err The error code to describe.
         * @return Pointer to the thread-local buffer, valid until the next call on this thread or thread exit;
         * unknown values give "Error <number>: Unknown error.".
         */
        inline const F_char *description(
            code err)
        {
            static thread_local F_char buffer[128];
            switch (err)
            {
#define X(name, desc)                                                                                      \
    case code::name:                                                                                       \
        snprintf(buffer, sizeof(buffer), "Error %lld: %s", static_cast<F_longlong>(code::name), desc); \
        return buffer;
                FRAY_ERROR_LIST
#undef X
            default:
                snprintf(buffer, sizeof(buffer), "Error %lld: %s", static_cast<F_longlong>(err), "Unknown error.");
                return buffer;
            }
        }

        /**
         * @brief Formats a plain F_err using the same catalog as the enum overload.
         * This overload lets callers use the Engine's common return type without converting it themselves.
         * It casts the value to code and delegates to the enum overload, like forwarding an issue number to the
         * same catalog desk. See fray::errors::code for the known values.
         * @param err Error value, cast to code.
         * @return Same thread-local buffer as description(code); see that overload for its lifetime.
         */
        inline const F_char *description(
            F_err err)
        {
            return description(static_cast<code>(err));
        }

    }
}

#endif