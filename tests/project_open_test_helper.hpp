#ifndef FRAY_PROJECT_OPEN_TEST_HELPER_HPP
#define FRAY_PROJECT_OPEN_TEST_HELPER_HPP

#include "fray/fray/fray_manager.hpp"

#include <chrono>
#include <stdexcept>
#include <thread>

/**
 * @brief Reads a queued project's completed open state for a test.
 * @param app Manager owning the project.
 * @param path Project folder or archive.
 * @return Completed open result.
 */
inline F_err projectOpenResultForTest(
    fray::FrayManager& app,
    const std::string& path)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    do
    {
        const auto status = app.openingStatus(path);
        if (status && status->result)
            return *status->result;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    } while (std::chrono::steady_clock::now() < deadline);
    throw std::runtime_error("Project open did not finish in the test deadline.");
}

/**
 * @brief Queues a project open and reads its completed state for a test.
 * @param app Manager owning the project.
 * @param path Project folder or archive.
 * @param choice Folder/archive conflict policy.
 * @param cancelOnDatabaseConflict Whether to cancel a database conflict.
 * @param mode Open/create policy.
 * @return Immediate dispatch error or completed open result.
 */
inline F_err openProjectForTest(
    fray::FrayManager& app,
    const std::string& path,
    fray::files::ConflictChoice choice = fray::files::ConflictChoice::Ask,
    bool cancelOnDatabaseConflict = false,
    fray::files::OpenMode mode = fray::files::OpenMode::OpenOrCreate)
{
    const F_err queued = app.openProject(path, choice, cancelOnDatabaseConflict, mode);
    return queued == fray::errors::NONE ? projectOpenResultForTest(app, path) : queued;
}

#endif
