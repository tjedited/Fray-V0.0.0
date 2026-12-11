/**
 * @file
 * @brief Starts the Engine and coordinates its local startup and shutdown.
 * The executable needs to assemble application state, logging, transport and workers in a safe lifetime order.
 * It builds the managers, starts IPC and optionally launches Electron, like opening an office before admitting visitors.
 * See fray::ipc::IPCManager for transport and worker coordination.
 */
#include "main.hpp"

#include <filesystem>
#include <string>

/**
 * @brief Starts the Electron UI (`npm run start` in the Electron folder) without waiting for it.
 * The UI needs the Engine's selected TCP port while remaining an independent process.
 * This resolves the Electron directory and passes the port in the child environment, like sending an office address with a launch order.
 * A successful spawn does not confirm that Electron started successfully or connected.
 * See fray::process::spawn for process creation.
 * The Electron folder is located relative to the Engine executable (three directories up, then "Electron").
 * The UI is told the engine's TCP port through the FRAY_ENGINE_PORT environment variable.
 * @param executable Path of the running Engine executable (argv[0]).
 * @param port TCP port the engine server is listening on.
 * @return fray::errors::NONE on success, otherwise the error from fray::process::spawn (FAILED_SPAWN_PROCESS).
 * @throws std::filesystem::filesystem_error If resolving the executable's absolute path fails.
 */
static F_err launchElectron(
    const char* executable,
    F_ushort port)
{
    const std::filesystem::path electronDirectory =
        (std::filesystem::absolute(executable).parent_path() / ".." / ".." / ".." / "Electron").lexically_normal();
    return fray::process::spawn({"npm", "run", "start"}, electronDirectory,
        {{"FRAY_ENGINE_PORT", std::to_string(port)}});
}

/**
 * @brief Engine entry point: builds the managers, starts IPC, and waits for local network shutdown.
 * Application state, logs and worker resources must be initialized and released in a coordinated order.
 * The entry point attaches buffered logging, opens state, starts transport and optionally launches the UI,
 * like opening an office, staffing its desks and closing them after local work ends.
 * See fray::ipc::IPCManager::wait for the controlling thread's local wait and joins.
 * Runs on the main thread. Pass `--no-ui` to skip launching Electron. Engine startup logs are buffered
 * until managers are ready, and shutdown logs are stored until the application log worker stops.
 * With `--no-ui`, another client or local shutdown path must stop IPC for the wait to finish.
 * @param argc Number of command-line arguments.
 * @param argv Command-line arguments; argv[0] locates the logs folder and the Electron folder.
 * @return fray::errors::NONE on a normal exit, the application-state error on startup failure, or the UI spawn error.
 */
F_err main(
    F_long argc,
    F_char *argv[])
{
    fray::log::EngineLogSink logSink;
    fray::log::engineSession("Fray");
    bool launchUI = true;
    std::string arguments;
    for (F_long i = 0; i < argc; i++)
    {
        arguments += (i ? "\n" : "") + std::string(argv[i]);
        if (std::string(argv[i]) == "--no-ui")
            launchUI = false;
    }
    fray::log::engineInfo("Received the following arguments:\n%s", arguments.c_str());

    fray::log::engineInfo("Starting Engine.");

    // main owns the ThreadManager and declares it first, so it is destroyed last. Every engine thread
    // registers here, and it names any thread still running when the engine exits.
    fray::threads::ThreadManager threads;
    fray::FrayManager app(threads);
    fray::ipc::IPCManager ipc(threads, app);

    app.logStore().setApplicationFolder(std::filesystem::absolute(argv[0]).parent_path() / "logs");

    // Replay startup lines and forward subsequent logs while the managers are alive.
    fray::log::EngineLogSink::Attachment logAttachment(logSink, app, ipc);

    const F_err stateResult = app.openApplicationState(std::filesystem::absolute(argv[0]).parent_path());
    if (stateResult != fray::errors::NONE)
    {
        fray::log::engineError("Cannot open the application database; Engine startup stopped.");
        return stateResult;
    }

    ipc.setFontReader(fray::fonts::installedFamilies);

    // Port 0 lets the OS pick a free port, which Electron is told about when it is launched.
    const auto port = ipc.createTCPServer(0)->port();
    ipc.start();
    const F_err restoreResult = app.restoreProjects(ipc);
    if (restoreResult != fray::errors::NONE)
    {
        fray::log::engineError("Could not restore the previous project session.");
        fray::sendProjectOpenResult(ipc,
            fray::FrayManager::OpeningOrigin{fray::PROCESS_KIND_ELECTRON_RENDERER, fray::message::MAIN_WINDOW_ID, 0, false},
            "", restoreResult);
    }

    F_err result = fray::errors::NONE;
    if (launchUI)
    {
        std::string styleRegistry;
        std::string windowSizes;
        result = app.loadNativeButtonVariants("{\"version\":1,\"variants\":[]}", styleRegistry);
        if (result == fray::errors::NONE)
            result = app.loadWindowSizes(windowSizes);
        if (result != fray::errors::NONE)
            fray::log::engineError("Cannot load application styles or window sizes for startup.");
        else
        {
            result = launchElectron(argv[0], port);
            if (result != fray::errors::NONE)
                fray::log::engineError("%s", fray::errors::description(result));
            else
                ipc.startLoading(BUILD_NAME, std::to_string(APPLICATION_VERSION_MAJOR) + "." +
                    std::to_string(APPLICATION_VERSION_MINOR) + "." + std::to_string(APPLICATION_VERSION_BUG), styleRegistry, windowSizes);
        }
    }

    // The network and message threads do the work; main waits until the UI sends the quit command.
    if (result == fray::errors::NONE)
        ipc.wait();
    logSink.stopForwarding();

    fray::log::engineInfo("Exiting Engine.");
    ipc.finish();
    return result;
}
