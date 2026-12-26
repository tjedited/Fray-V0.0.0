#ifndef FRAY_MANAGER_HPP
#define FRAY_MANAGER_HPP

#include <atomic>
#include <algorithm>
#include <cstdio>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <system_error>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "application/application_style_manager.hpp"
#include "console/console_manager.hpp"
#include "projects/project_registry.hpp"
#include "../logs/log_functions.hpp"
#include "../core/types.hpp"
#include "console/prompt_manager.hpp"
#include "startup/startup_manager.hpp"
#include "../threads/thread.hpp"
#include "fray.pb.h"

namespace fray
{
    namespace ipc
    {
        class IPCManager;
    }
    namespace message
    {
        struct InData;
    }

    class FrayManager
    {
        public:
            using OpeningDecision = projects::ProjectRegistry::OpeningDecision;
            using OpeningDecisionStatus = projects::ProjectRegistry::OpeningDecisionStatus;
            using OpeningOrigin = projects::ProjectRegistry::OpeningOrigin;
            using OpeningStatus = projects::ProjectRegistry::OpeningStatus;
            using RenameNotifier = projects::ProjectRegistry::RenameNotifier;
            using ShutdownPhase = fray::ShutdownPhase;

        private:
            PromptManager _prompts;

            F_err handlePromptResponse(
                const message::InData& incoming);

            inline static std::atomic<F_bool> _active{false};
            std::string _applicationId;
            std::optional<StartupManager> _startup;
            std::optional<std::function<std::vector<std::string>()>> _startupFontReader;
            F_bool _initialized = false;
            F_bool _ownsActiveSlot = false;
            threads::Id _applicationThread = 0;
            std::shared_ptr<threads::TaskQueue> _applicationQueue =
                std::make_shared<threads::TaskQueue>();
            std::atomic<ipc::IPCManager*> _ipcManager{nullptr};
            logs::LogRecorder _engineLogRecorder;
            logs::LogFunctions* _logFunctions = &logs::LogFunctions::instance();
            std::optional<logs::LogFunctions> _testLogFunctions;
            F_bool _shutdown = false; // guarded by _mutex
            ShutdownPhase _shutdownPhase = ShutdownPhase::running;
            F_ulonglong _activeAnnouncementRevision = 0;
            std::mutex _mutex;

            ApplicationStateManager _state{_mutex, _applicationId, _initialized, _shutdownPhase};
            projects::ProjectRegistry _registry{
                _mutex, _state, _applicationId, _logFunctions, _initialized, _shutdown, _shutdownPhase};
            ApplicationHistoryManager _history{_mutex, _state, _registry};
            ApplicationStyleManager _styles{_mutex, _state, _registry, _history};
            ConsoleManager _console{_initialized, _startup, _registry, _logFunctions};

        public:
            explicit FrayManager(
                const std::string& applicationId = "Fray")
                : _applicationId(applicationId)
            {
            }

            FrayManager(
                const FrayManager&) = delete;

            FrayManager& operator=(
                const FrayManager&) = delete;

            ~FrayManager()
            {
                shutdown();
                if (_ownsActiveSlot)
                    _active = false;
            }

            F_void setIPCManager(
                ipc::IPCManager& ipc)
            {
                if (_ipcManager.load() || _initialized || _shutdown)
                    throw std::logic_error(errors::description(errors::IPC_CONFIGURATION_UNAVAILABLE));
                _engineLogRecorder = [this](const logs::CapturedLog& entry)
                {
                    recordEngineLog(entry.level.c_str(),
                                    entry.thread,
                                    entry.source,
                                    entry.text.c_str(),
                                    _console.forwarding() ? _ipcManager.load() : nullptr,
                                    entry.arrivedUs,
                                    entry.consoleVisible);
                };
                _ipcManager.store(&ipc);
            }

            F_void setTestLogManager(
                logs::LogManager& manager)
            {
                if (_testLogFunctions || _initialized || _shutdown)
                    throw std::logic_error(errors::description(errors::LOG_CONFIGURATION_UNAVAILABLE));
                _testLogFunctions.emplace(manager);
                _logFunctions = &*_testLogFunctions;
            }

            F_void setApplicationStateFolder(
                const std::filesystem::path& folder)
            {
                if (_initialized || _shutdown)
                    throw std::logic_error(errors::description(errors::STATE_FOLDER_CONFIGURATION_UNAVAILABLE));
                _state.setFolder(folder);
            }

            F_void setStartupFontReader(
                std::function<std::vector<std::string>()> reader)
            {
                if (_startup)
                    _startup->setFontReader(std::move(reader));
                else if (!_shutdown)
                    _startupFontReader = std::move(reader);
                else
                    throw std::logic_error(errors::description(errors::FONT_CONFIGURATION_UNAVAILABLE));
            }

            F_err init()
            {
                if (_initialized || _shutdown ||
                    (_logFunctions->captureEnabled() && !_engineLogRecorder))
                {
                    logs::engineError("%s",
                        errors::description(errors::INVALID_MANAGER_INITIALIZATION));
                    return errors::FAILED_START;
                }
                F_bool expected = false;
                if (!_active.compare_exchange_strong(expected, true))
                {
                    logs::engineError("%s", errors::description(errors::MANAGER_ALREADY_ACTIVE));
                    return errors::FAILED_START;
                }
                _ownsActiveSlot = true;
                const auto fail = [&](const F_char* reason)
                {
                    _applicationQueue->shutdown();
                    _console.abortStartup();
                    threads::join(_applicationThread);
                    _logFunctions->stop();
                    _startup.reset();
                    _initialized = false;
                    _shutdown = true;
                    _ownsActiveSlot = false;
                    _active = false;
                    logs::engineError("%s %s",
                        errors::description(errors::FAILED_INITIALIZE_MANAGER), reason);
                    return errors::FAILED_START;
                };
                try
                {
                    _startup.emplace();
                    if (_startupFontReader)
                    {
                        _startup->setFontReader(std::move(*_startupFontReader));
                        _startupFontReader.reset();
                    }
                    // Runs application-level work so it never waits on a project or on message routing.
                    _applicationThread = threads::spawn("application",
                                                        [queue = _applicationQueue](threads::StopToken)
                                                        { queue->run(); });
                    _console.start();
                    _logFunctions->start();
                    _initialized = true;
                    _logFunctions->attach(_engineLogRecorder);
                }
                catch (const std::logic_error& error)
                {
                    return fail(error.what());
                }
                catch (const std::system_error& error)
                {
                    return fail(error.what());
                }
                catch (const std::bad_alloc& error)
                {
                    return fail(error.what());
                }
                catch (const boost::system::system_error& error)
                {
                    return fail(error.what());
                }
                return errors::NONE;
            }

            F_bool isInitialized() const
            {
                return _initialized && !_shutdown;
            }

            F_void observeStartupReadiness(
                ProcessKind kind,
                F_ulong id,
                F_bool ready)
            {
                if (!_startup)
                    throw std::logic_error(errors::description(errors::MANAGER_NOT_INITIALIZED));
                _startup->observeReadiness(kind, id, ready);
            }

            F_bool startupMainPending() const
            {
                if (!_startup)
                    throw std::logic_error(errors::description(errors::MANAGER_NOT_INITIALIZED));
                return _startup->mainPending();
            }

            F_void stopStartup()
            {
                if (_startup)
                    _startup->stop();
            }

            F_err startLoading(
                const std::string& name,
                const std::string& version,
                const std::string& styleRegistry,
                const std::string& windowSizes);

            F_void forwardLogEntry(
                const logs::Entry& entry,
                ipc::IPCManager& ipc,
                F_bool includeLoading)
            {
                _console.forwardLogEntry(entry, ipc, includeLoading);
            }

            F_void queueConsoleEntry(
                const logs::Entry& entry,
                ipc::IPCManager* ipc,
                F_bool includeLoading = true)
            {
                _console.queueConsoleEntry(entry, ipc, includeLoading);
            }

            F_void recordCommand(
                const message::InData& incoming,
                ipc::IPCManager& ipc,
                F_bool received)
            {
                _console.recordCommand(incoming, ipc, received);
            }

            F_void handleReceipt(
                const message::InData& incoming,
                ipc::IPCManager& ipc)
            {
                _console.handleReceipt(incoming, ipc);
            }

            F_void handleNotification(
                const message::InData& incoming,
                ipc::IPCManager& ipc)
            {
                _console.handleNotification(incoming, ipc);
            }

            F_void addNotification(
                ProcessKind sender,
                NotificationSeverity severity,
                const std::string& title,
                const std::string& description,
                const std::string& project,
                F_ulong flags,
                ipc::IPCManager& ipc,
                const std::string& uid = "",
                ProcessKind destination = PROCESS_KIND_ENGINE)
            {
                _console.addNotification(
                    sender,
                    severity,
                    title,
                    description,
                    project,
                    flags,
                    ipc,
                    uid,
                    destination);
            }

            ConsoleEntry describeCommand(
                const message::InData& incoming)
            {
                return _console.describeCommand(incoming);
            }

            static F_void sendConsoleEntry(
                Command operation,
                const ConsoleEntry& entry,
                ipc::IPCManager& ipc)
            {
                ConsoleManager::sendConsoleEntry(operation, entry, ipc);
            }

            F_void stopConsoleDelivery()
            {
                _console.stopConsoleDelivery();
            }

            F_void beginConsoleShutdown()
            {
                _console.beginConsoleShutdown();
            }

            F_bool consoleStopped() const
            {
                return _console.consoleStopped();
            }

            F_void recordLogEntry(
                logs::Entry entry,
                ipc::IPCManager* ipc,
                F_bool includeLoading = true)
            {
                _console.recordLogEntry(std::move(entry), ipc, includeLoading);
            }

            F_void stopEngineLogForwarding()
            {
                _console.stopEngineLogForwarding();
            }

            F_void recordEngineLog(
                const F_char* level,
                F_long thread,
                const logs::LogSource& source,
                const F_char* text,
                ipc::IPCManager* ipc,
                F_ulonglong arrivedUs = 0,
                F_bool consoleVisible = true)
            {
                logs::Entry entry;
                entry.arrivedUs = arrivedUs;
                entry.process = static_cast<F_long>(PROCESS_KIND_ENGINE);
                entry.level = level;
                entry.thread = static_cast<F_ulong>(thread);
                entry.source = source;
                entry.text = text;
                entry.consoleVisible = consoleVisible;
                if (std::string(level) == "SES")
                    entry.kind = LOG_ENTRY_KIND_SESSION;
                recordLogEntry(std::move(entry), ipc);
            }

            F_err openApplicationState()
            {
                ERR(_state.openApplicationState());
                return errors::NONE;
            }

            F_err switchApplicationState(
                const std::filesystem::path& path)
            {
                ERR(_state.switchApplicationState(path));
                return errors::NONE;
            }

            std::filesystem::path applicationStatePath()
            {
                return _state.applicationStatePath();
            }

            F_ulonglong applicationHistoryEpoch()
            {
                return _state.applicationHistoryEpoch();
            }

            F_err readApplicationPreferences(
                ApplicationPreferences& output)
            {
                ERR(_state.readApplicationPreferences(output));
                return errors::NONE;
            }

            F_err openState(
                const std::string& name)
            {
                ERR(_state.openState(name));
                return errors::NONE;
            }

            state::StateManager& state(
                const std::string& name)
            {
                return _state.state(name);
            }

            template <typename T>
            F_err set(
                const std::string& key,
                const T& value)
            {
                ERR(_state.set(key, value));
                return errors::NONE;
            }

            template <typename T>
            F_err get(
                const std::string& key,
                T& value)
            {
                ERR(_state.get(key, value));
                return errors::NONE;
            }

            F_err readApplicationWorkspace(
                std::optional<history::Node>& head,
                F_ulonglong& epoch)
            {
                ERR(_history.readApplicationWorkspace(head, epoch));
                return errors::NONE;
            }

            F_err recordApplicationWorkspace(
                const std::string& before,
                const std::string& after,
                F_ulonglong epoch)
            {
                ERR(_history.recordApplicationWorkspace(before, after, epoch));
                return errors::NONE;
            }

            F_err stepApplicationWorkspace(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                std::optional<history::Node>& restored)
            {
                ERR(_history.stepApplicationWorkspace(redo, selected, epoch, projectId, restored));
                return errors::NONE;
            }

            F_err changeApplicationPreferences(
                const ApplicationPreferenceChange& change)
            {
                ERR(_history.changeApplicationPreferences(change));
                return errors::NONE;
            }

            F_err stepApplicationPreferences(
                F_bool redo,
                F_bool& changed,
                const history::Step* selected = nullptr,
                F_ulonglong selectionEpoch = 0,
                const std::optional<F_longlong>& expectedChanges = std::nullopt,
                const std::optional<std::string>& expectedProjectId = std::nullopt)
            {
                ERR(_history.stepApplicationPreferences(
                    redo,
                    changed,
                    selected,
                    selectionEpoch,
                    expectedChanges,
                    expectedProjectId));
                return errors::NONE;
            }

            F_err resetApplicationPreferences()
            {
                ERR(_history.resetApplicationPreferences());
                return errors::NONE;
            }

            history::HistoryManager applicationHistory()
            {
                return _history.applicationHistory();
            }

            F_err loadNativeComponentVariants(
                std::string& contents,
                F_ulonglong* epoch = nullptr)
            {
                ERR(_styles.loadNativeComponentVariants(contents, epoch));
                return errors::NONE;
            }

            F_err loadWindowSizes(
                std::string& contents)
            {
                ERR(_styles.loadWindowSizes(contents));
                return errors::NONE;
            }

            F_err saveWindowSizes(
                const WindowSizes& sizes)
            {
                ERR(_styles.saveWindowSizes(sizes));
                return errors::NONE;
            }

            F_err saveNativeComponentVariants(
                const std::string& before,
                const std::string& contents,
                F_ulonglong epoch)
            {
                ERR(_styles.saveNativeComponentVariants(before, contents, epoch));
                return errors::NONE;
            }

            F_err readApplicationStyleWorkbench(
                std::optional<history::Node>& head,
                std::string& drafts,
                F_ulonglong& epoch,
                std::string* styles = nullptr)
            {
                ERR(_styles.readApplicationStyleWorkbench(head, drafts, epoch, styles));
                return errors::NONE;
            }

            F_err recordApplicationStyleWorkbench(
                const std::string& before,
                const std::string& after,
                const std::string& draftsBefore,
                const std::string& draftsAfter,
                F_ulonglong epoch,
                const std::string& stylesBefore = "",
                const std::string& stylesAfter = "")
            {
                ERR(_styles.recordApplicationStyleWorkbench(
                    before,
                    after,
                    draftsBefore,
                    draftsAfter,
                    epoch,
                    stylesBefore,
                    stylesAfter));
                return errors::NONE;
            }

            F_err stepApplicationStyleGroup(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& stylesBefore,
                const std::string& columnsBefore,
                std::vector<history::Node>& restored)
            {
                ERR(_styles.stepApplicationStyleGroup(
                    redo,
                    selected,
                    epoch,
                    projectId,
                    stylesBefore,
                    columnsBefore,
                    restored));
                return errors::NONE;
            }

            F_err stepApplicationStyleWorkbench(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                ERR(_styles.stepApplicationStyleWorkbench(
                    redo,
                    selected,
                    epoch,
                    projectId,
                    before,
                    restored));
                return errors::NONE;
            }

            F_err stepApplicationStyles(
                F_bool redo,
                const history::Selection& selected,
                F_ulonglong epoch,
                const std::string& projectId,
                const std::string& before,
                std::optional<history::Node>& restored)
            {
                ERR(_styles.stepApplicationStyles(
                    redo,
                    selected,
                    epoch,
                    projectId,
                    before,
                    restored));
                return errors::NONE;
            }

            F_void requestShutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdownPhase == ShutdownPhase::ready)
                        return;
                    if (_shutdownPhase == ShutdownPhase::running)
                    {
                        _shutdownPhase = ShutdownPhase::stopping;
                        _applicationQueue->shutdown();
                    }
                    else
                    {
                        _registry.retryShutdownLocked();
                    }
                }
                cancelPrompts(errors::applicationShuttingDown, true);
                advanceShutdown();
            }

            ShutdownPhase advanceShutdown()
            {
                return _registry.advanceShutdown(_applicationThread);
            }

            ShutdownPhase shutdownPhase()
            {
                std::lock_guard<std::mutex> lock(_mutex);
                return _shutdownPhase;
            }

            F_void shutdown()
            {
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    if (_shutdown)
                        return;
                    if (!_initialized)
                    {
                        _shutdown = true;
                        _ipcManager.store(nullptr);
                        return;
                    }
                }
                _startup->stop();
                cancelPrompts(errors::applicationShuttingDown, true);
                _registry.clearNotifiers();
                _applicationQueue->shutdown();
                threads::join(_applicationThread);
                stopConsoleDelivery();
                {
                    std::lock_guard<std::mutex> lock(_mutex);
                    _shutdown = true;
                }
                _registry.shutdown();
                _state.shutdown();
                _logFunctions->stop();
                _ipcManager.store(nullptr);
            }

            F_void cancelPrompts(
                const std::string& reason,
                F_bool closing = false)
            {
                _prompts.cancel(reason, closing);
            }

            F_bool takePromptResponse(
                F_ulonglong requestId,
                PromptResponse& response)
            {
                return _prompts.takeResponse(requestId, response);
            }

            const std::string& applicationId() const
            {
                return _applicationId;
            }

            F_bool postApplication(
                std::function<F_void()> task)
            {
                std::lock_guard<std::mutex> lock(_mutex);
                if (!_initialized || _shutdownPhase != ShutdownPhase::running)
                {
                    logs::engineError("%s",
                        errors::description(errors::APPLICATION_QUEUE_UNAVAILABLE));
                    return false;
                }
                return _applicationQueue->post(
                    [this, task = std::move(task)]
                    {
                        _registry.runAccepted(task);
                    });
            }

            F_void handleApplicationMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            F_err requestPrompt(
                ipc::IPCManager& ipc,
                const PromptRequest& request,
                F_ulonglong& requestId);

            F_err openProject(
                const std::string& path,
                files::ConflictChoice choice = files::ConflictChoice::Ask,
                F_bool cancelOnDatabaseConflict = false,
                files::OpenMode mode = files::OpenMode::OpenOrCreate,
                std::optional<OpeningOrigin> origin = std::nullopt,
                std::optional<F_size> restoreOrder = std::nullopt,
                const std::string& expectedId = "")
            {
                ERR(_registry.openProject(
                    path,
                    choice,
                    cancelOnDatabaseConflict,
                    mode,
                    origin,
                    restoreOrder,
                    expectedId));
                return errors::NONE;
            }

            std::optional<OpeningStatus> openingStatus(
                const std::string& path)
            {
                return _registry.openingStatus(path);
            }

            F_void setOpeningNotifier(
                std::function<F_void(const OpeningStatus&)> notifier)
            {
                _registry.setOpeningNotifier(std::move(notifier));
            }

            std::vector<std::string> databaseCandidates(
                const std::string& name)
            {
                return _registry.databaseCandidates(name);
            }

            F_err resolveDatabase(
                const std::string& name,
                const projects::DatabaseChoice& choice)
            {
                ERR(_registry.resolveDatabase(name, choice));
                return errors::NONE;
            }

            F_err cancelProject(
                const std::string& name)
            {
                ERR(_registry.cancelProject(name));
                return errors::NONE;
            }

            std::optional<OpeningDecisionStatus> openingDecisionStatus(
                const std::string& path)
            {
                return _registry.openingDecisionStatus(path);
            }

            projects::ProjectManager& project(
                const std::string& name)
            {
                return _registry.project(name);
            }

            F_void setClosingNotifier(
                std::function<F_void(const ProjectClosingStatuses&)> notifier)
            {
                _registry.setClosingNotifier(std::move(notifier));
            }

            F_void setRenameNotifier(
                RenameNotifier notifier)
            {
                _registry.setRenameNotifier(std::move(notifier));
            }

            F_void setRenameFailureNotifier(
                std::function<F_void(const std::string&)> notifier)
            {
                _registry.setRenameFailureNotifier(std::move(notifier));
            }

            F_void setShutdownCloseNotifier(
                std::function<F_void(const std::string& name,
                                   const std::string& id,
                                   F_err result,
                                   F_bool packaged,
                                   const std::string& path)> notifier)
            {
                _registry.setShutdownCloseNotifier(std::move(notifier));
            }

            F_void setLogResolvedNotifier(
                std::function<F_void(const std::string& openingTag, const std::string& id)> notifier)
            {
                _registry.setLogResolvedNotifier(std::move(notifier));
            }

            F_void requestCloseProject(
                const std::string& target,
                F_bool package,
                std::function<F_void(const std::string&, F_err, F_bool)> completion)
            {
                _registry.requestCloseProject(target, package, std::move(completion));
            }

            F_err closeProject(
                const std::string& name)
            {
                ERR(_registry.closeProject(name));
                return errors::NONE;
            }

            std::optional<projects::ProjectManager::CloseStatus> closeStatus(
                const std::string& name)
            {
                return _registry.closeStatus(name);
            }

            F_err close()
            {
                ERR(_registry.close());
                return errors::NONE;
            }

            std::optional<projects::ProjectManager::CloseStatus> closeAllStatus()
            {
                return _registry.closeAllStatus();
            }

            F_err restoreProjects();

        private:
            ipc::IPCManager& configuredIPC() const
            {
                auto* ipc = _ipcManager.load();
                if (!_initialized || !ipc)
                    throw std::logic_error(errors::description(errors::MANAGER_IPC_UNAVAILABLE));
                return *ipc;
            }

            F_void handleProjectMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc);

            F_void dispatchProjectMessage(
                const message::InData& incoming,
                ipc::IPCManager& ipc,
                const std::string& actionUid);

            F_void stepCombinedHistory(
                const HistoryStep& request,
                ipc::IPCManager& ipc,
                F_ulong renderer);

            F_void announceActiveProject(
                ipc::IPCManager& ipc);

            F_void watchProjectOpenings(
                ipc::IPCManager& ipc);

            F_void watchRenames(
                ipc::IPCManager& ipc);
    };
}

#endif
