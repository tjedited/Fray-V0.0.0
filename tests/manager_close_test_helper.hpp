#ifndef FRAY_MANAGER_CLOSE_TEST_HELPER_HPP
#define FRAY_MANAGER_CLOSE_TEST_HELPER_HPP

#include "fray/fray/fray_manager.hpp"

#include <chrono>
#include <stdexcept>
#include <thread>

/**
 * @brief Reads a managed project's completed close state for a test.
 * @param app Manager owning the close state.
 * @param name Project path or unique name.
 * @return Completed close result.
 */
inline F_err managedCloseResultForTest(
    fray::FrayManager& app,
    const std::string& name)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    do
    {
        const auto status = app.closeStatus(name);
        if (status && !status->closing && status->result)
            return *status->result;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    } while (std::chrono::steady_clock::now() < deadline);
    throw std::runtime_error("Managed project close did not finish in the test deadline.");
}

/**
 * @brief Queues a managed close and reads its completed state for a test.
 * @param app Manager owning the project.
 * @param name Project path or unique name.
 * @return Immediate dispatch error or completed close result.
 */
inline F_err closeManagedProjectForTest(
    fray::FrayManager& app,
    const std::string& name)
{
    const F_err queued = app.closeProject(name);
    return queued == fray::errors::NONE ? managedCloseResultForTest(app, name) : queued;
}

/**
 * @brief Reads the completed aggregate close state for a test.
 * @param app Manager owning the close state.
 * @return Completed aggregate close result.
 */
inline F_err closeAllResultForTest(
    fray::FrayManager& app)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    do
    {
        const auto status = app.closeAllStatus();
        if (status && !status->closing && status->result)
            return *status->result;
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    } while (std::chrono::steady_clock::now() < deadline);
    throw std::runtime_error("Aggregate project close did not finish in the test deadline.");
}

/**
 * @brief Queues an aggregate close and reads its completed state for a test.
 * @param app Manager owning the projects.
 * @return Immediate dispatch error or completed aggregate close result.
 */
inline F_err closeAllForTest(
    fray::FrayManager& app)
{
    const F_err queued = app.close();
    return queued == fray::errors::NONE ? closeAllResultForTest(app) : queued;
}

#endif
