/**
 * @file
 * @brief Starts the Engine and coordinates its local startup and shutdown.
 * The executable needs to assemble application state, logging, transport and workers in a safe lifetime order.
 * It builds the managers, starts IPC and optionally launches Electron, like opening an office before admitting visitors.
 * See fray::ipc::IPCManager for transport and worker coordination.
 */
#include "main.hpp"

/**
 * @brief Engine entry point: builds the managers, starts IPC, and waits for local network shutdown.
 * Application state, logs and worker resources must be initialized and released in a coordinated order.
 * The entry point attaches buffered logging, opens state, starts transport and optionally launches the UI,
 * like opening an office, staffing its desks and closing them after local work ends.
 * See fray::ipc::IPCManager::wait for the controlling thread's local wait and joins.
 * Runs on the main thread. Pass `--no-ui` to skip launching Electron. Engine startup logs are buffered
 * until managers are ready, and shutdown logs are stored until the application log worker stops.
 * The UI launch runs `npm run start` in the Electron folder, three directories above the Engine executable,
 * with the selected port in `FRAY_ENGINE_PORT`. A successful spawn does not confirm that Electron started
 * successfully or connected. See fray::process::spawn for process creation.
 * With `--no-ui`, another client or local shutdown path must stop IPC for the wait to finish.
 * `--help` prints the startup flags and `--version` prints the build identity before exiting.
 * If both are passed, help takes precedence. These exits occur before the log sink is created.
 * @param argc Number of command-line arguments.
 * @param argv Command-line arguments; argv[0] locates the logs folder and the Electron folder.
 * @return fray::errors::NONE on a normal exit, or a manager initialization, application-state, TCP server, or UI startup error.
 */
F_err main(
    F_long argc,
    F_char *argv[])
{
    F_err err = fray::errors::NONE;

    const std::string programName = std::filesystem::path(argv[0]).filename().string();
    const std::string programPath = std::filesystem::absolute(argv[0]).parent_path().string();

    // Startup flags
    F_bool sf_launchUI = true;
    F_bool sf_help = false;
    F_bool sf_version = false;
    for (F_long i = 1; i < argc; i++)
    {
        if (std::string(argv[i]) == "--no-ui")
            sf_launchUI = false;
        else if (std::string(argv[i]) == "--help")
            sf_help = true;
        else if (std::string(argv[i]) == "--version")
            sf_version = true;
    }

    if (sf_help)
    {
        std::printf("Usage: %s [options]\n"
                    "  --help     Show these startup flags.\n"
                    "  --version  Show the build name and version.\n"
                    "  --no-ui    Start the Engine without launching Electron.\n",
                    programName.c_str());
        return err;
    }

    if (sf_version)
    {
        std::printf("%s %s\n", BUILD_NAME, APPLICATION_VERSION.c_str());
        return err;
    }

    /* Engine Startup */
    fray::log::EngineLogSink logSink; // d'Artagnan
    fray::log::engineSession("Fray");
    fray::log::engineInfo("Starting Engine.");

    fray::threads::ThreadManager threads; // Athos
    fray::FrayManager app; // Porthos
    fray::ipc::IPCManager ipc; // Aramis

    app.setApplicationLogFolder(std::filesystem::path(programPath) / "logs");
    app.setStartupFontReader(fray::fonts::installedFamilies);
    app.setThreadManager(threads);
    app.setIPCManager(ipc);
    app.setLogSink(logSink);

    ipc.setThreadManager(threads);
    ipc.setFrayManager(app);

    const auto onStartupFailure = [&](F_err) { // Tous pour un, un pour tous
        app.stopEngineLogForwarding();
        fray::log::engineInfo("Exiting Engine.");
        ipc.shutdown();
        app.shutdown();
    };

    ERR(ipc.init(), onStartupFailure);
    ERR(app.init(), onStartupFailure);

    ERR(app.openApplicationState(programPath), fray::errors::FAILED_OPEN_APPLICATION_STATE, onStartupFailure);

    fray::ipc::TCPServerSP server;
    ERR(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server), onStartupFailure);
    const F_ushort port = server->port();
    ipc.start();
    WRN(app.restoreProjects(), fray::errors::FAILED_RESTORE_PROJECT_SESSION);

    if (sf_launchUI)
    {
        std::string styleRegistry, windowSizes;
        ERR(app.loadNativeButtonVariants("{\"version\":1,\"variants\":[]}", styleRegistry), onStartupFailure);
        ERR(app.loadWindowSizes(windowSizes), onStartupFailure);
        const std::filesystem::path electronDirectory =
            (std::filesystem::path(programPath) / ".." / ".." / ".." / "Electron").lexically_normal();
        ERR(fray::process::spawn({"npm", "run", "start"}, electronDirectory,
                                 {{"FRAY_ENGINE_PORT", std::to_string(port)}}),
            onStartupFailure);
        app.startLoading(
            BUILD_NAME,
            APPLICATION_VERSION,
            styleRegistry,
            windowSizes);
    }

    // The network and message threads do the work;
    // main waits until the UI sends the quit command.
    ipc.wait();
    app.stopEngineLogForwarding();

    fray::log::engineInfo("Exiting Engine.");
    ipc.shutdown();
    app.shutdown();
    return err;
}
