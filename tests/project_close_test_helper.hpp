#ifndef FRAY_PROJECT_CLOSE_TEST_HELPER_HPP
#define FRAY_PROJECT_CLOSE_TEST_HELPER_HPP

#include "fray/fray/projects/project_manager.hpp"

#include <chrono>
#include <stdexcept>
#include <thread>

/**
 * @brief Reads a queued project's completed close state for a test.
 * @param project Project whose close was queued.
 * @return Completed close result.
 */
inline F_err projectCloseResultForTest(
    fray::projects::ProjectManager& project)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    do
    {
        const auto status = project.closeStatus();
        if (status && !status->closing && status->result)
            return *status->result;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    } while (std::chrono::steady_clock::now() < deadline);
    throw std::runtime_error("Project close did not finish in the test deadline.");
}

/**
 * @brief Queues a project close and reads its completed state for a test.
 * @param project Project to close.
 * @param package Whether to force packaging.
 * @return Immediate dispatch error or completed close result.
 */
inline F_err closeProjectForTest(
    fray::projects::ProjectManager& project,
    bool package = false)
{
    const F_err queued = project.close(package);
    return queued == fray::errors::NONE ? projectCloseResultForTest(project) : queued;
}

#endif
