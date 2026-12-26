#include "main.hpp"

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

    fray::logs::LogManager& logs = fray::logs::LogManager::instance(); // d'Artagnan
    logs.enableCapture();
    fray::logs::engineSession("Fray");
    fray::logs::engineInfo("Starting Engine.");

    fray::threads::ThreadManager threads; // Athos
    fray::FrayManager app;                // Porthos
    fray::ipc::IPCManager ipc;            // Aramis

    logs.setApplicationFolder(std::filesystem::path(programPath) / "logs");

    app.setApplicationStateFolder(programPath);
    app.setStartupFontReader(fray::fonts::installedFamilies);
    app.setThreadManager(threads);
    app.setIPCManager(ipc);
    app.setLogManager(logs);

    ipc.setThreadManager(threads);
    ipc.setFrayManager(app);

    const auto onShutdown = [&](F_err = fray::errors::NONE) { // Tous pour un, un pour tous
        app.stopEngineLogForwarding();
        fray::logs::engineInfo("Exiting Engine.");
        ipc.shutdown();
        app.shutdown();
    };

    ERR(ipc.init(), onShutdown);
    ERR(app.init(), onShutdown);

    ERR(app.openApplicationState(), fray::errors::FAILED_OPEN_APPLICATION_STATE, onShutdown);
    WRN(app.restoreProjects(), fray::errors::FAILED_RESTORE_PROJECT_SESSION);

    fray::ipc::TCPServerSP server;
    ERR(ipc.createTCPServer(fray::ipc::OS_SELECTED_PORT, server), onShutdown);

    ipc.start();

    if (sf_launchUI)
    {
        std::string styleRegistry, windowSizes;
        ERR(app.loadNativeComponentVariants(styleRegistry), onShutdown);
        ERR(app.loadWindowSizes(windowSizes), onShutdown);

        const std::vector<std::string> command = {"npm", "run", "start"};
        const std::pair<std::string, std::string> portVariable = {
            "FRAY_ENGINE_PORT", std::to_string(server->port())};
        const std::vector<std::pair<std::string, std::string>> environment = {portVariable};

        ERR(fray::process::spawn(command, ELECTRON_DIRECTORY, environment), onShutdown);
        ERR(app.startLoading(BUILD_NAME, APPLICATION_VERSION, styleRegistry, windowSizes), onShutdown);
    }

    ipc.wait();

    onShutdown();
    return err;
}