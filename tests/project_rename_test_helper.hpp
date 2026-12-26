#ifndef FRAY_PROJECT_RENAME_TEST_HELPER_HPP
#define FRAY_PROJECT_RENAME_TEST_HELPER_HPP

#include "fray/fray/projects/project_manager.hpp"

#include <chrono>
#include <stdexcept>
#include <thread>

/**
 * @brief Reads a queued project's completed rename state for a test.
 * @param project Project whose rename was queued.
 * @return Completed rename result.
 */
inline F_err projectRenameResultForTest(
    fray::projects::ProjectManager& project)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    do
    {
        const auto status = project.renameStatus();
        if (status && !status->renaming && status->result)
            return *status->result;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    } while (std::chrono::steady_clock::now() < deadline);
    throw std::runtime_error("Project rename did not finish in the test deadline.");
}

#endif
