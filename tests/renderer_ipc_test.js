const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const os = require('node:os');
const { crc32 } = require('node:zlib');
const mainDirectory = process.env.FRAY_TEST_ELECTRON_MAIN
    ? path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN)
    : path.join(__dirname, '../Electron/dist-electron');
const message = require(path.join(mainDirectory, 'message'));

function storedZip(name, content) {
    const filename = Buffer.from(name);
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(filename.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + filename.length, 12);
    end.writeUInt32LE(local.length + filename.length + content.length, 16);
    return Buffer.concat([local, filename, content, central, filename, end]);
}

// Requests the renderer entry so Vite finishes optimizing dependencies before Electron loads the page.
// Otherwise a cold cache makes Vite reload the page just after it starts.
async function warmUp(server) {
    await fetch(new URL('main.tsx', server.resolvedUrls.local[0]));
    await server.waitForRequestsIdle();
}

/** Sends an Engine window operation for one window instance.
 * @param {import('node:net').Socket} socket Main's connection to the simulated Engine.
 * @param {number} operationId Window command.
 * @param {number} windowId Target instance.
 */
function sendWindowCommand(socket, operationId, windowId) {
    socket.write(message.buildFrame({
        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
        destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
        operationId,
    }, { messageId: 1, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
    message.WindowTarget.encode(message.WindowTarget.fromObject({
        windowId, styleRegistry: '{"version":1,"variants":[]}', windowSizes: '{}',
    })).finish()));
}

/** Announces simulated Engine readiness to a specific Renderer.
 * @param {import('node:net').Socket} socket Main's connection to the simulated Engine.
 * @param {number} windowId Renderer instance.
 */
function announceEngineReady(socket, windowId) {
    socket.write(message.buildFrame({
        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
        destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
        destinationId: windowId,
        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        operationId: message.MessageNotice.MSG_READY,
    }, { messageId: 2 }));
}

/** Sends the application build information to the loading Renderer.
 * @param {import('node:net').Socket} socket Connection to Main or Engine.
 */
function sendInitialBuildInfo(socket) {
    const schema = require('../Electron/node_modules/protobufjs').loadSync(path.join(__dirname, '../Schemas/fray.proto'));
    const build = schema.lookupType('fray.BuildInfo');
    socket.write(message.buildFrame({
        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
        destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
        destinationId: 0,
        operationId: message.Command.COMMAND_LOADING_BUILD_INFO,
    }, { messageId: 3, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
        messageType: message.MessageType.MESSAGE_TYPE_BUILD_INFO },
    build.encode({ name: 'Alpha Stage', version: '0.0.0' }).finish()));
}

/** Sends the two independent Engine startup commands.
 * @param {import('node:net').Socket} socket Main's connection to the simulated Engine.
 */
function scheduleStartupTransition(socket) {
    sendWindowCommand(socket, message.Command.COMMAND_WINDOW_CLOSE, 0);
    sendWindowCommand(socket, message.Command.COMMAND_WINDOW_SHOW, 1);
}

/** Simulates Engine startup without waiting for any process.
 * @param {import('node:net').Socket} socket Main's connection to the simulated Engine.
 */
function simulateStartup(socket) {
    let pending = Buffer.alloc(0);
    let started = false;
    let mainFrameReady = false;
    let mainRendererReady = false;
    let transitioned = false;
    const announcedRenderers = new Set();
    socket.on('data', (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= message.PREFIX_SIZE) {
            const prefix = message.decodePrefix(pending);
            const length = message.PREFIX_SIZE + prefix.length;
            if (pending.length < length) break;
            if (!announcedRenderers.has(prefix.senderId) && prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
                prefix.category === message.MessageCategory.MESSAGE_CATEGORY_MESSAGE &&
                prefix.operationId === message.MessageNotice.MSG_READY) {
                announcedRenderers.add(prefix.senderId);
                announceEngineReady(socket, prefix.senderId);
                if (prefix.senderId === 1) mainRendererReady = true;
            }
            if (!started && prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
                prefix.senderId === 0 && prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                prefix.operationId === message.Command.COMMAND_LOADING_READY_TO_SHOW) {
                started = true;
                sendWindowCommand(socket, message.Command.COMMAND_WINDOW_SHOW, 0);
                sendWindowCommand(socket, message.Command.COMMAND_WINDOW_LAUNCH, 1);
            }
            if (prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
                prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                prefix.operationId === message.Command.COMMAND_MAIN_FRAME_READY) mainFrameReady = true;
            if (started && mainFrameReady && mainRendererReady && !transitioned) {
                transitioned = true;
                scheduleStartupTransition(socket);
            }
            pending = pending.subarray(length);
        }
    });
    sendWindowCommand(socket, message.Command.COMMAND_WINDOW_LAUNCH, 0);
    socket.write(message.buildFrame({
        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
        destinationKind: message.ProcessKind.PROCESS_KIND_BROADCAST,
        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        operationId: message.MessageNotice.MSG_READY,
    }, { messageId: 2 }));
    sendInitialBuildInfo(socket);
}

test('real Engine milestones drive the loading transition', {
    timeout: 30000, skip: !process.env.FRAY_TEST_STARTUP_ENGINE && 'Set FRAY_TEST_STARTUP_ENGINE to the built startup fixture',
}, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const server = await vite.createServer({ configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
    let engine;
    let child;
    try {
        await server.listen();
        await warmUp(server);
        engine = spawn(process.env.FRAY_TEST_STARTUP_ENGINE, ['--serve'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let engineOutput = '';
        const port = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Engine did not start:\n${engineOutput}`)), 5000);
            for (const stream of [engine.stdout, engine.stderr]) stream.on('data', (data) => {
                engineOutput += data.toString();
                const match = engineOutput.match(/Constructed server on port (\d+)\./);
                if (match) { clearTimeout(timer); resolve(match[1]); }
            });
            engine.once('exit', () => { clearTimeout(timer); reject(new Error(`Engine exited:\n${engineOutput}`)); });
        });
        const env = { ...process.env, FRAY_ENGINE_PORT: port, FRAY_TEST_RENDERER_URL: server.resolvedUrls.local[0] };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let output = '';
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Startup did not finish:\n${output}\n${engineOutput}`)), 15000);
            for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => {
                output += data.toString();
                if (/SHOWN:1:SHOWN_END:\d+/.test(output)) { clearTimeout(timer); resolve(); }
            });
            child.once('exit', () => { clearTimeout(timer); reject(new Error(`Electron exited:\n${output}`)); });
        });
        assert.ok(output.indexOf('LOADING_SHOWN') >= 0, output);
        assert.ok(output.indexOf('LOADING_CLOSED') > output.indexOf('LOADING_SHOWN'), output);
        assert.ok(output.indexOf('SHOWN:1:SHOWN_END') > output.indexOf('LOADING_CLOSED'), output);
    } finally {
        for (const process of [child, engine]) {
            if (process && process.exitCode === null && process.signalCode === null) {
                const exited = once(process, 'exit');
                process.kill('SIGKILL');
                await exited;
            }
        }
        await server.close();
    }
});

for (const [mode, reducedMotion] of [['development', false], ['production', false], ['production', true]])
test(`${mode}${reducedMotion ? ' reduced-motion' : ''} loading window precedes the background-loaded main window`, { timeout: 30000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const configFile = path.join(__dirname, '../Electron/vite.config.ts');
    const tcp = net.createServer();
    let server;
    let outputDirectory;
    let child;
    let socket;
    try {
        if (mode === 'development') {
            server = await vite.createServer({ configFile, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
            await server.listen();
            await warmUp(server);
        } else {
            outputDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'fray-loading-ipc-'));
            await vite.build({ configFile, logLevel: 'silent', build: { outDir: outputDirectory, emptyOutDir: true } });
            server = await vite.preview({ configFile, logLevel: 'silent', build: { outDir: outputDirectory },
                preview: { host: '127.0.0.1', port: 0 } });
        }
        tcp.listen(0, '127.0.0.1');
        await once(tcp, 'listening');
        const connection = once(tcp, 'connection');
        const env = { ...process.env, FRAY_ENGINE_PORT: String(tcp.address().port),
            FRAY_TEST_RENDERER_URL: server.resolvedUrls.local[0] };
        if (reducedMotion) env.FRAY_TEST_REDUCED_MOTION = '1';
        else delete env.FRAY_TEST_REDUCED_MOTION;
        if (!reducedMotion) env.FRAY_TEST_LOADING_INTRO = '1';
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let output = '';
        const waiters = [];
        const waitFor = (text, count = 1, timeout = 5000) => {
            if (output.split(text).length > count) return Promise.resolve();
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${text}:\n${output}`)), timeout);
                waiters.push({ text, count, resolve: () => { clearTimeout(timer); resolve(); } });
            });
        };
        const shown = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error(`Main window was not shown:\n${output}`)), 25000);
            for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => {
                output += data.toString();
                for (const waiter of waiters) if (output.split(waiter.text).length > waiter.count) waiter.resolve();
                if (/SHOWN:1:SHOWN_END:\d+/.test(output)) {
                    clearTimeout(timeout);
                    resolve();
                }
            });
            child.once('exit', () => { clearTimeout(timeout); reject(new Error(`Electron exited early:\n${output}`)); });
        });
        shown.catch(() => {});
        [socket] = await connection;
        const readyRenderers = new Set();
        const repliedRenderers = new Set();
        const multicastReceipts = new Set();
        const multicastUid = 'cd'.repeat(16);
        const announcedRenderers = new Set();
        let probesSent = false;
        let resolveReplies;
        const replies = new Promise((resolve) => { resolveReplies = resolve; });
        let resolveReceipts;
        const receipts = new Promise((resolve) => { resolveReceipts = resolve; });
        let resolveLoadingReady;
        const loadingReady = new Promise((resolve) => { resolveLoadingReady = resolve; });
        let resolveShowIntent;
        const showIntent = new Promise((resolve) => { resolveShowIntent = resolve; });
        let resolveMainFrame;
        const mainFrame = new Promise((resolve) => { resolveMainFrame = resolve; });
        let pending = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= message.PREFIX_SIZE) {
                const prefix = message.decodePrefix(pending);
                const length = message.PREFIX_SIZE + prefix.length;
                if (pending.length < length) break;
                if (prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
                    prefix.category === message.MessageCategory.MESSAGE_CATEGORY_MESSAGE &&
                    prefix.operationId === message.MessageNotice.MSG_READY)
                {
                    if (probesSent && prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE)
                        repliedRenderers.add(prefix.senderId);
                    readyRenderers.add(prefix.senderId);
                    if (!announcedRenderers.has(prefix.senderId)) {
                        announcedRenderers.add(prefix.senderId);
                        announceEngineReady(socket, prefix.senderId);
                    }
                    if (prefix.senderId === 0) {
                        resolveLoadingReady();
                    }
                }
                if (prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
                    prefix.senderId === 0 && prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                    prefix.operationId === message.Command.COMMAND_LOADING_READY_TO_SHOW) resolveShowIntent();
                if (prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
                    prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                    prefix.operationId === message.Command.COMMAND_MAIN_FRAME_READY) resolveMainFrame();
                if (prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
                    prefix.category === message.MessageCategory.MESSAGE_CATEGORY_MESSAGE &&
                    prefix.operationId === message.MessageNotice.MSG_RECEIPT) {
                    const receipt = message.Receipt.decode(message.parseFrame(pending.subarray(0, length)).payload);
                    if (receipt.uid === multicastUid) multicastReceipts.add(prefix.senderId);
                }
                pending = pending.subarray(length);
            }
            if (!probesSent && readyRenderers.has(0) && readyRenderers.has(1)) {
                probesSent = true;
                for (const id of [0, 1]) socket.write(message.buildFrame({
                    senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
                    destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                    destinationId: id,
                    operationId: message.Command.COMMAND_REQUEST_READY,
                }, { messageId: id + 1 }));
            }
            if (repliedRenderers.has(0) && repliedRenderers.has(1)) resolveReplies();
            if (multicastReceipts.has(0) && multicastReceipts.has(1)) resolveReceipts();
        });
        sendWindowCommand(socket, message.Command.COMMAND_WINDOW_LAUNCH, 0);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_BROADCAST,
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 3 }));
        await Promise.race([loadingReady, new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Loading Renderer was not ready:\n${output}`)), 5000))]);
        if (!reducedMotion) await waitFor('LOADING_INTRO_OK');
        const buildInfo = require('../Electron/node_modules/protobufjs')
            .loadSync(path.join(__dirname, '../Schemas/fray.proto')).lookupType('fray.BuildInfo');
        const sendBuildInfo = (info, messageType = message.MessageType.MESSAGE_TYPE_BUILD_INFO, senderId = 0) => socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            senderId,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationId: 0,
            operationId: message.Command.COMMAND_LOADING_BUILD_INFO,
        }, { messageId: 5, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType },
        buildInfo.encode(info).finish()));
        sendBuildInfo({ name: 'Invalid' });
        await waitFor('Build name or version is empty.');
        sendBuildInfo({ name: 'Invalid', version: '1' }, message.MessageType.MESSAGE_TYPE_HEALTH_REPORT);
        await waitFor('Unexpected build information format or sender.');
        sendBuildInfo({ name: 'Invalid', version: '1' }, message.MessageType.MESSAGE_TYPE_BUILD_INFO, 7);
        await waitFor('Unexpected build information format or sender.', 2);
        const checkBuildInfo = (name, version) => child.stdin.write(`loading-build-check ${
            Buffer.from(JSON.stringify({ name, version })).toString('base64')}\n`);
        checkBuildInfo('', '');
        await waitFor('LOADING_BUILD:{"name":"","version":""');
        assert.doesNotMatch(output, /LOADING_SHOWN/);
        sendBuildInfo({ name: 'Alpha Stage', version: '0.0.0' });
        checkBuildInfo('Alpha Stage', 'version 0.0.0');
        await waitFor('LOADING_BUILD:{"name":"Alpha Stage","version":"version 0.0.0"');
        await Promise.race([showIntent, new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Loading show intent was missing:\n${output}`)), 5000))]);
        const build = JSON.parse([...output.matchAll(/LOADING_BUILD:(.+?):LOADING_BUILD_END/g)].at(-1)[1]);
        assert.equal(build.color, 'rgba(255, 255, 255, 0.55)');
        assert.equal(build.versionColor, build.color);
        sendWindowCommand(socket, message.Command.COMMAND_WINDOW_SHOW, 0);
        sendWindowCommand(socket, message.Command.COMMAND_WINDOW_LAUNCH, 1);
        await Promise.race([mainFrame, new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Main frame announcement was missing:\n${output}`)), 5000))]);
        const progressType = require('../Electron/node_modules/protobufjs')
            .loadSync(path.join(__dirname, '../Schemas/fray.proto')).lookupType('fray.StartupProgress');
        const sendProgress = (percent, status = '') => socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationId: 0,
            operationId: message.Command.COMMAND_STARTUP_PROGRESS,
        }, { messageId: 7, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_STARTUP_PROGRESS },
        progressType.encode({ percent, status }).finish()));
        const checkProgress = (percent, status = '') => child.stdin.write(`loading-progress-check ${
            Buffer.from(JSON.stringify({ percent, status })).toString('base64')}\n`);
        sendProgress(40);
        checkProgress(40);
        await waitFor('LOADING_PROGRESS:{"percent":40');
        sendProgress(80, 'Startup is taking longer than expected.');
        checkProgress(80, 'Startup is taking longer than expected.');
        await waitFor('LOADING_PROGRESS:{"percent":80');
        sendProgress(80, 'Startup failed: example');
        checkProgress(80, 'Startup failed: example');
        await waitFor('"status":"Startup failed: example"');
        sendProgress(40);
        await waitFor('Startup progress is invalid or moved backward.');
        sendProgress(100);
        checkProgress(100);
        await waitFor('LOADING_PROGRESS:{"percent":100');
        await Promise.race([replies, new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Renderer probes were not answered:\n${output}`)), 5000))]);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
            operationId: message.Command.COMMAND_TEST,
            uid: multicastUid,
        }, { messageId: 4, recipients: [
            { kind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, id: 0 },
            { kind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, id: 1 },
        ] }));
        await Promise.race([receipts, new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Multicast receipts were missing:\n${output}`)), 5000))]);
        const sendStartupLog = (text, uid) => socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
            operationId: message.Command.COMMAND_LOG_ENTRY,
        }, { messageId: 6, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY, recipients: [
                { kind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, id: 0 },
                { kind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, id: 1 },
            ] }, message.LogEntry.encode(message.LogEntry.fromObject({
                uid, process: message.ProcessKind.PROCESS_KIND_ENGINE,
                level: 'INF', text,
            })).finish()));
        const logText = 'Engine startup log <safe>';
        sendStartupLog(logText, '12'.repeat(16));
        await waitFor('LOADING_SHOWN');
        child.stdin.write(`loading-log-check ${Buffer.from(logText).toString('base64')}\n`);
        await waitFor('LOADING_LOG_FOUND');
        const newerLog = 'Newer startup log';
        sendStartupLog('Newer startup\nlog', '34'.repeat(16));
        child.stdin.write(`loading-log-check ${Buffer.from(newerLog).toString('base64')}\n`);
        await waitFor('LOADING_LOG_FOUND', 2);
        child.stdin.write('loading-logo-check\n');
        if (process.platform === 'darwin') await waitFor('LOADING_TRANSPARENCY_OK');
        await waitFor('LOADING_LOGO_OK', 1, 20000);
        scheduleStartupTransition(socket);
        await shown;
        assert.deepEqual([...readyRenderers].sort(), [0, 1], `Renderer readiness was missing:\n${output}`);
        assert.ok(output.indexOf('LOADING_SHOWN') >= 0);
        assert.ok(output.indexOf('LOADING_CLOSED') > output.indexOf('LOADING_SHOWN'));
        assert.ok(output.indexOf('SHOWN:1:SHOWN_END') > output.indexOf('LOADING_CLOSED'));
        if (process.platform === 'darwin') assert.match(output, /MAIN_VIBRANCY:under-window/);
        assert.match(output, /Electron Renderer 0 \(Loading\) is connected to Electron Main\./);
        assert.match(output, /Electron Renderer 1 \(Main window\) is connected to Electron Main\./);
        const content = JSON.parse(output.match(/LOADING_CONTENT:(.+):LOADING_CONTENT_END/)[1]);
        assert.equal(content.text, 'Fray');
        assert.equal(content.background, 'rgba(0, 0, 0, 0)');
        if (process.platform === 'darwin') assert.match(output, /LOADING_VIBRANCY:under-window/);
        assert.equal(content.startupLog, 'Application starting.');
        assert.ok(content.left > 0 && content.left < 50);
        assert.ok(content.height - content.bottom > 0 && content.height - content.bottom < 50);
    } finally {
        if (child && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill('SIGKILL');
            await exited;
        }
        if (socket) socket.destroy();
        if (tcp.listening) await new Promise((resolve) => tcp.close(resolve));
        if (server && mode === 'development') await server.close();
        if (server && mode === 'production')
            await new Promise((resolve, reject) => server.httpServer.close((err) => err ? reject(err) : resolve()));
        if (outputDirectory) await fs.rm(outputDirectory, { recursive: true, force: true });
    }
});

test('Electron uses the Fray name, process title and Dock icon', { timeout: 15000 }, async () => {
    const tcp = net.createServer();
    let child;
    let socket;
    try {
        tcp.listen(0, '127.0.0.1');
        await once(tcp, 'listening');
        const connection = once(tcp, 'connection');
        const env = { ...process.env, FRAY_ENGINE_PORT: String(tcp.address().port) };
        delete env.ELECTRON_RUN_AS_NODE;
        const executable = require('../Electron/scripts/launch-electron.cjs').electronExecutable();
        child = spawn(executable,
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let output = '';
        const identityOutput = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Timed out waiting for identity:\n${output}`)), 10000);
            for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => {
                output += data.toString();
                const match = output.match(/IDENTITY:(.+):IDENTITY_END/);
                if (match) { clearTimeout(timer); resolve(JSON.parse(match[1])); }
            });
            child.once('exit', () => { clearTimeout(timer); reject(new Error(`Electron exited early:\n${output}`)); });
        });
        [socket] = await Promise.race([connection, identityOutput]);
        child.stdin.write('identity\n');
        const identity = await identityOutput;
        assert.equal(identity.name, 'Fray');
        assert.equal(identity.title, 'Fray');
        assert.equal(identity.iconMatches, true);
        assert.equal(identity.executable, executable);
        if (process.platform === 'darwin') {
            assert.equal(identity.menu, 'Fray');
            assert.equal(execFileSync('ps', ['-p', String(child.pid), '-o', 'comm='], { encoding: 'utf8' }).trim(), 'Fray');
            const plist = path.resolve(executable, '../../../Contents/Info.plist');
            assert.equal(execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleDisplayName', plist], { encoding: 'utf8' }).trim(), 'Fray');
            assert.equal(execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleName', plist], { encoding: 'utf8' }).trim(), 'Fray');
            const iconFile = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIconFile', plist], { encoding: 'utf8' }).trim();
            assert.equal(iconFile, 'fray.icns');
            assert.deepEqual(await fs.readFile(path.join(path.dirname(plist), 'Resources', iconFile)),
                await fs.readFile(path.join(__dirname, '../Electron/assets/fray-icon-macos.icns')));
        }
    } finally {
        if (child && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill('SIGKILL');
            await exited;
        }
        if (socket) socket.destroy();
        if (tcp.listening) await new Promise((resolve) => tcp.close(resolve));
    }
});

for (const mode of ['development', 'production']) test(`real ${mode} renderer exchanges framed messages and stops its worker`, { timeout: 180000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const configFile = path.join(__dirname, '../Electron/vite.config.ts');
    const port = Number(process.env.FRAY_TEST_VITE_PORT || 5173);
    const tcp = net.createServer();
    let server;
    let outputDirectory;
    let child;
    let socket;
    let output = '';
    const waiters = [];
    function waitFor(text) {
        if (output.includes(text)) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${text}:\n${output}`)), 20000);
            waiters.push({ text, timer, resolve: () => { clearTimeout(timer); resolve(); } });
        });
    }
    try {
        if (mode === 'development') {
            server = await vite.createServer({ configFile, logLevel: 'silent', server: { port, strictPort: true } });
            await server.listen();
            await warmUp(server);
        } else {
            outputDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'fray-renderer-ipc-'));
            await vite.build({ configFile, logLevel: 'silent', build: { outDir: outputDirectory, emptyOutDir: true } });
            server = await vite.preview({ configFile, logLevel: 'silent', build: { outDir: outputDirectory },
                preview: { port, strictPort: true } });
        }
        tcp.listen(0, '127.0.0.1');
        await once(tcp, 'listening');
        const connection = once(tcp, 'connection');
        const env = { ...process.env, FRAY_ENGINE_PORT: String(tcp.address().port),
            FRAY_TEST_RENDERER_URL: `http://localhost:${port}/?workspace=preview` };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        const exited = once(child, 'exit');
        for (const stream of [child.stdout, child.stderr]) {
            stream.on('data', (data) => {
                output += data.toString();
                for (const waiter of waiters.splice(0)) {
                    if (output.includes(waiter.text)) waiter.resolve();
                    else waiters.push(waiter);
                }
            });
        }
        [socket] = await Promise.race([
            connection,
            exited.then(() => { throw new Error(`Electron exited before connecting: ${output}`); }),
        ]);
        simulateStartup(socket);
        const received = [];
        let engineReady = false;
        let engineHeartbeat = 0;
        let pending = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= message.PREFIX_SIZE) {
                const prefix = message.decodePrefix(pending);
                const length = message.PREFIX_SIZE + prefix.length;
                if (pending.length < length) break;
                const frame = message.parseFrame(pending.subarray(0, length));
                received.push(frame);
                if (engineReady && prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                    prefix.operationId === message.Command.COMMAND_REQUEST_READY &&
                    (prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE ||
                     prefix.destinationKind === message.ProcessKind.PROCESS_KIND_BROADCAST)) {
                    socket.write(message.buildFrame({
                        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
                        destinationKind: prefix.senderKind,
                        destinationId: prefix.senderId,
                        operationId: message.MessageNotice.MSG_READY,
                        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
                    }, { senderName: 'Engine', messageId: ++engineHeartbeat, flags: 3 }));
                } else if (engineReady && prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
                    prefix.operationId === message.Command.COMMAND_PING &&
                    prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE) {
                    const health = message.HealthReport.encode(message.HealthReport.fromObject({
                        heartbeat: ++engineHeartbeat, processedCount: 0, progressAgeMs: 0, queues: [],
                    })).finish();
                    socket.write(message.buildFrame({
                        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
                        destinationKind: prefix.senderKind,
                        destinationId: prefix.senderId,
                        operationId: message.Command.COMMAND_PONG,
                    }, { senderName: 'Engine', messageId: engineHeartbeat,
                        payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
                        messageType: message.MessageType.MESSAGE_TYPE_HEALTH_REPORT, flags: 3 }, health));
                }
                pending = pending.subarray(length);
            }
        });
        const failOnExit = exited.then(() => { throw new Error(`Electron exited early: ${output}`); });
        await Promise.race([waitFor('STATE:{"state":"ready"'), failOnExit]);
        await Promise.race([waitFor('Electron Main is connected to Electron Renderer 1 (Main window).'), failOnExit]);
        await Promise.race([waitFor('Electron Renderer 1 (Main window) is connected to Electron Main.'), failOnExit]);
        await Promise.race([waitFor(':SHOWN_END'), failOnExit]);
        assert.match(output, /SHOWN:1:SHOWN_END/);
        assert.ok(output.indexOf('LOADING_SHOWN') >= 0);
        assert.ok(output.indexOf('LOADING_CLOSED') > output.indexOf('LOADING_SHOWN'));
        assert.ok(output.indexOf('SHOWN:1:SHOWN_END') > output.indexOf('LOADING_CLOSED'));

        const readyFrom = (kind) => received.some((frame) => frame.prefix.operationId === message.MessageNotice.MSG_READY
            && frame.prefix.senderKind === kind && frame.prefix.destinationKind === message.ProcessKind.PROCESS_KIND_BROADCAST);
        for (let attempt = 0; attempt < 100 && !readyFrom(message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER); attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        assert.ok(readyFrom(message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN), output);
        assert.ok(readyFrom(message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER), output);
        assert.equal(received.some((frame) => frame.prefix.operationId === message.Command.COMMAND_TEST), false);
        assert.doesNotMatch(output, /Renderer received frame: operation=1 message_id=/);
        await Promise.race([waitFor('Message thread: Engine is SUSPECT.'), failOnExit]);
        if (mode === 'development') child.stdin.write('send\n');
        else {
            const frame = message.buildFrame({ destinationKind: 1, senderKind: 4, senderId: 1, operationId: 77 },
                { messageId: { low: -1, high: -1, unsigned: true }, senderName: 'Renderer' },
                Buffer.from([0, 1, 128, 255]));
            child.stdin.write(`sendhex ${frame.toString('hex')}\n`);
        }
        // Verify the Engine-unready queue before making the simulated Engine healthy for the longer UI sequence.
        await Promise.race([waitFor('SEND_FRAME:PASS'), failOnExit]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal(received.some((frame) => frame.prefix.operationId === 77), false, output);
        engineReady = true;
        socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_BROADCAST,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { senderName: 'Engine', messageId: 3 }));
        for (let attempt = 0; attempt < 100 && !received.some((frame) => frame.prefix.operationId === 77); attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        const outgoing = received.find((frame) => frame.prefix.operationId === 77);
        assert.ok(outgoing, output);
        assert.equal(outgoing.prefix.senderKind, message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
        assert.equal(outgoing.header.messageId, '18446744073709551615');
        assert.deepEqual(outgoing.payload, Buffer.from([0, 1, 128, 255]));

        const malformed = Buffer.concat([
            message.encodePrefix({ destinationKind: 4, destinationId: 1, senderKind: 1, length: 1, headerLength: 1 }),
            Buffer.from([0x80]),
        ]);
        const toRenderer = message.buildFrame({
            destinationKind: 4, destinationId: 1, senderKind: 1, operationId: 42,
        }, { messageId: { low: -1, high: -1, unsigned: true } }, Buffer.alloc(65536, 0x7f));
        child.stdin.write(`expect-frame ${toRenderer.toString('base64')}\n`);
        await Promise.race([waitFor('EXPECT_FRAME_READY'), failOnExit]);
        socket.write(Buffer.concat([malformed, toRenderer]));
        await Promise.race([waitFor('RENDERER:Message thread:'), failOnExit]);
        await Promise.race([waitFor('EXPECTED_FRAME_RECEIVED'), failOnExit]);

        child.stdin.write('no-preview-test\n');
        await Promise.race([waitFor(':NO_PREVIEW_END'), failOnExit]);
        const preview = JSON.parse(output.match(/NO_PREVIEW:(.+):NO_PREVIEW_END/)[1]);
        assert.deepEqual(preview.initial, { notifications: 0, prompts: 0 });
        assert.deepEqual(preview.afterShortcuts, { notifications: 0, prompts: 0 });
        child.stdin.write('window\n');
        await Promise.race([waitFor(':WINDOW_END'), failOnExit]);
        const window = JSON.parse(output.match(/WINDOW:(.+):WINDOW_END/)[1]);
        assert.equal(window.fullscreen, false);
        assert.equal(window.page.bodyBackground, process.platform === 'darwin' ? 'rgba(0, 0, 0, 0)' : 'rgb(0, 0, 0)');
        assert.equal(window.page.titleBarBackground, process.platform === 'darwin' ? 'rgba(0, 0, 0, 0)' : 'rgb(26, 26, 26)');
        assert.equal(window.page.dragRegion, 'drag');
        assert.equal(window.page.barTop, 0);
        assert.equal(window.page.barHeight, process.platform === 'darwin' ? 32 : 35);
        assert.equal(window.page.barWidth, window.page.viewportWidth);
        assert.equal(window.page.barText, '');
        assert.ok(window.imageSize.width > 0 && window.imageSize.height > 0);
        assert.deepEqual(window.barPixel, process.platform === 'darwin' ? [0, 0, 0, 0] : [26, 26, 26, 255]);
        assert.deepEqual(window.bodyPixel, process.platform === 'darwin' ? [0, 0, 0, 0] : [0, 0, 0, 255]);
        assert.deepEqual(window.bounds, window.contentBounds);
        child.stdin.write('panel-keyboard-test\n');
        await Promise.race([waitFor('PANEL_KEYBOARD_TEST:PASS'), failOnExit]);
        child.stdin.write('panel-test\n');
        await Promise.race([waitFor('PANEL_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-snap-target-test\n');
        await Promise.race([waitFor('WORKSPACE_SNAP_TARGET_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-handle-release-test\n');
        await Promise.race([waitFor('WORKSPACE_HANDLE_RELEASE_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-overdrag-test\n');
        await Promise.race([waitFor('WORKSPACE_OVERDRAG_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-alt-resize-test\n');
        await Promise.race([waitFor('WORKSPACE_ALT_RESIZE_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-stack-test\n');
        await Promise.race([waitFor('WORKSPACE_STACK_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-mode-test\n');
        await Promise.race([waitFor('WORKSPACE_MODE_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-canvas-test\n');
        await Promise.race([waitFor('WORKSPACE_CANVAS_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-chain-test\n');
        await Promise.race([waitFor('WORKSPACE_CHAIN_TEST:PASS'), failOnExit]);
        child.stdin.write('workspace-test\n');
        await Promise.race([waitFor('WORKSPACE_TEST:PASS'), failOnExit]);
        child.stdin.write('fullscreen-test\n');
        await Promise.race([waitFor('FULLSCREEN_TEST:PASS'), failOnExit]);
        child.stdin.write('panel-menu-test\n');
        await Promise.race([waitFor('PANEL_MENU_TEST:PASS'), failOnExit]);
        if (mode === 'development') {
            child.stdin.write('workspace-resize-observer-test\n');
            await Promise.race([waitFor('WORKSPACE_RESIZE_OBSERVER_TEST:PASS'), failOnExit]);
            child.stdin.write('console-workspace-test\n');
            await Promise.race([waitFor('CONSOLE_WORKSPACE_TEST:PASS'), failOnExit]);
            child.stdin.write('notifications-test\n');
            await Promise.race([waitFor('NOTIFICATIONS_TEST:PASS'), failOnExit]);
            child.stdin.write('prompts-test\n');
            await Promise.race([waitFor('PROMPTS_TEST:PASS'), failOnExit]);
            child.stdin.write('project-creation-test\n');
            await Promise.race([waitFor('PROJECT_CREATION_TEST:PASS'), failOnExit]);
            child.stdin.write('project-opening-test\n');
            await Promise.race([waitFor('PROJECT_OPENING_TEST:PASS'), failOnExit]);
        }
        assert.doesNotMatch(output, /Content Security Policy|PROBE_ERROR:/);
        child.stdin.write('menu\n');
        await Promise.race([waitFor(':MENU_END'), failOnExit]);
        const menu = JSON.parse(output.match(/MENU:(.+):MENU_END/)[1]);
        assert.deepEqual(menu.map((item) => item.label),
            process.platform === 'darwin' ? [menu[0].label, 'File', 'Edit', 'Panel'] : ['File', 'Edit', 'Panel']);
        const fileMenu = menu.find((item) => item.label === 'File').submenu;
        assert.deepEqual(fileMenu.map((item) => item.label),
            ['New Project', 'Open Project', 'Project Preferences', 'Close Project', 'Package Project']);
        assert.equal(fileMenu[0].enabled, true);
        assert.equal(fileMenu[1].enabled, true);
        assert.equal(fileMenu[2].enabled, false);
        assert.ok(fileMenu.slice(3).every((item) => item.enabled));
        const editMenu = menu.find((item) => item.label === 'Edit').submenu;
        assert.deepEqual(editMenu.filter((item) => item.label).map((item) => item.label),
            ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select All']);
        if (process.platform === 'darwin') {
            assert.equal(menu[0].submenu.length, 1);
            assert.match(menu[0].submenu[0].label, /^Quit/);
            assert.equal(menu[0].submenu[0].enabled, true);
        }
        child.stdin.write('close-project\npackage-project\n');
        for (let attempt = 0; attempt < 100 && received.filter((frame) =>
            frame.prefix.operationId === message.Command.COMMAND_CLOSE_PROJECT).length < 2; attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(received.filter((frame) =>
            frame.prefix.operationId === message.Command.COMMAND_CLOSE_PROJECT).length, 2,
        'Renderer must send another project command without waiting for a result.');

        const protobuf = require('../Electron/node_modules/protobufjs');
        const schema = protobuf.loadSync(path.join(__dirname, '../Schemas/fray.proto'));
        const promptRequest = schema.lookupType('fray.PromptRequest');
        const promptResponse = schema.lookupType('fray.PromptResponse');
        const sendPrompt = (id, title) => socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationId: 1,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_PROMPT_REQUEST,
        }, { senderName: 'Engine', messageId: protobuf.util.Long.fromString(id),
            payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROMPT_REQUEST },
        promptRequest.encode(promptRequest.fromObject({ title, buttons: [{ label: 'Proceed', value: 'yes' }] })).finish()));
        sendPrompt('9007199254740993', 'Engine prompt one');
        sendPrompt('9007199254740995', 'Engine prompt two');
        child.stdin.write(`await-ui ${Buffer.from(JSON.stringify({ text: 'Engine prompt one', token: 'prompt-one' })).toString('base64')}\n`);
        await Promise.race([waitFor('UI_FOUND:prompt-one'), failOnExit]);
        child.stdin.write(`answer-prompt ${Buffer.from('Proceed').toString('base64')}\n`);
        await Promise.race([waitFor('ANSWERED:Proceed'), failOnExit]);
        child.stdin.write(`await-ui ${Buffer.from(JSON.stringify({ text: 'Engine prompt two', token: 'prompt-two' })).toString('base64')}\n`);
        await Promise.race([waitFor('UI_FOUND:prompt-two'), failOnExit]);
        child.stdin.write(`dismiss-prompt ${Buffer.from('Engine prompt two').toString('base64')}\n`);
        await Promise.race([waitFor('DISMISSED:Engine prompt two'), failOnExit]);
        for (let attempt = 0; attempt < 100 && received.filter((frame) =>
            frame.prefix.operationId === message.Command.COMMAND_PROMPT_RESPONSE).length < 2; attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        const replies = received.filter((frame) => frame.prefix.operationId === message.Command.COMMAND_PROMPT_RESPONSE);
        assert.equal(replies.length, 2, output);
        const decoded = replies.map((frame) => promptResponse.toObject(promptResponse.decode(frame.payload), { defaults: true, longs: String }));
        assert.deepEqual(decoded.map(({ requestId, dismissed, value }) => ({ requestId, dismissed, value })), [
            { requestId: '9007199254740993', dismissed: false, value: 'yes' },
            { requestId: '9007199254740995', dismissed: true, value: '' },
        ]);
        assert.ok(replies.every((frame) => frame.prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE));

        socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationId: 1,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_PING,
        }, { senderName: 'Engine', messageId: 4 }));
        for (let attempt = 0; attempt < 100 && !received.some((frame) =>
            frame.prefix.operationId === message.Command.COMMAND_PONG &&
            frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER); attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        const rendererPong = received.find((frame) => frame.prefix.operationId === message.Command.COMMAND_PONG &&
            frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER);
        assert.ok(rendererPong, output);
        assert.equal(rendererPong.header.messageType, message.MessageType.MESSAGE_TYPE_HEALTH_REPORT);
        const health = message.HealthReport.toObject(message.HealthReport.decode(rendererPong.payload),
            { defaults: true, longs: String });
        assert.ok(BigInt(health.heartbeat) > 0n);

        if (mode === 'development') {
            child.stdin.write('block-ui\n');
            await Promise.race([waitFor('Electron Renderer is SUSPECT.'), failOnExit]);
            await Promise.race([waitFor('UI_BLOCK_END'), failOnExit]);
        }

        child.stdin.write('quit\n');
        for (let attempt = 0; attempt < 100 && !received.some((frame) =>
            frame.prefix.operationId === message.Command.COMMAND_QUIT &&
            frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN); attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
        assert.ok(received.some((frame) => frame.prefix.operationId === message.Command.COMMAND_QUIT &&
            frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN), output);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 99 }));
        const [code] = await exited;
        assert.equal(code, 0, output);
        assert.match(output, /STATE:{"state":"stopped","threads":\[\]}/);
        const shutdownRequest = output.lastIndexOf('Requesting Engine shutdown.');
        assert.ok(shutdownRequest >= 0 && shutdownRequest < output.lastIndexOf('STATE:{"state":"stopped"'), output);
    } finally {
        for (const waiter of waiters) clearTimeout(waiter.timer);
        if (child && child.exitCode === null && child.signalCode === null) {
            const childExit = once(child, 'exit');
            child.kill('SIGKILL');
            await childExit;
        }
        if (socket) socket.destroy();
        if (tcp.listening) await new Promise((resolve) => tcp.close(resolve));
        if (server && mode === 'development') await server.close();
        if (server && mode === 'production')
            await new Promise((resolve, reject) => server.httpServer.close((err) => err ? reject(err) : resolve()));
        if (outputDirectory) await fs.rm(outputDirectory, { recursive: true, force: true });
    }
});

test('Console displays Engine closing snapshots and clears them after completion', { timeout: 30000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const server = await vite.createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'), logLevel: 'silent', server: { port: 0 },
    });
    const tcp = net.createServer();
    let child, socket, output = '';
    const received = [];
    async function waitFor(condition, description) {
        const deadline = Date.now() + 12000;
        while (!condition()) {
            if (child && child.exitCode !== null) throw new Error(`Electron exited: ${output}`);
            if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}: ${output}`);
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    }
    try {
        await server.listen();
        await warmUp(server);
        tcp.listen(0, '127.0.0.1');
        await once(tcp, 'listening');
        const connection = once(tcp, 'connection');
        const env = { ...process.env, FRAY_ENGINE_PORT: String(tcp.address().port),
            FRAY_TEST_RENDERER_URL: server.resolvedUrls.local[0] };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        const exited = once(child, 'exit');
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data.toString(); });
        [socket] = await Promise.race([
            connection,
            exited.then(() => { throw new Error(`Electron exited before connecting: ${output}`); }),
        ]);
        simulateStartup(socket);
        let buffer = Buffer.alloc(0);
        socket.on('data', (data) => {
            buffer = Buffer.concat([buffer, data]);
            while (buffer.length >= message.PREFIX_SIZE) {
                const length = message.PREFIX_SIZE + message.decodePrefix(buffer).length;
                if (buffer.length < length) break;
                received.push(message.parseFrame(buffer.subarray(0, length)));
                buffer = buffer.subarray(length);
            }
        });
        await waitFor(() => received.some((frame) => frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
            frame.prefix.senderId === 1 && frame.prefix.operationId === message.MessageNotice.MSG_READY), 'application renderer readiness');
        socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_BROADCAST,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { senderName: 'Engine', messageId: 3 }));
        await waitFor(() => received.some((frame) => frame.prefix.operationId === message.Command.COMMAND_PROJECT_CLOSING_REQUEST),
            'closing status subscription');
        const schema = require('../Electron/node_modules/protobufjs').loadSync(path.join(__dirname, '../Schemas/fray.proto'));
        const statuses = schema.lookupType('fray.ProjectClosingStatuses');
        const send = (revision, projects) => socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationId: 1,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_PROJECT_CLOSING_STATUSES,
        }, { senderName: 'Engine', messageId: 81, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CLOSING_STATUSES },
        statuses.encode(statuses.fromObject({ revision, projects })).finish()));
        const check = (present, token) => child.stdin.write(`await-closing ${Buffer.from(JSON.stringify({
            name: 'Pending Project', present, token,
        })).toString('base64')}\n`);
        send(1, [{ id: 'pending-id', name: 'Pending Project', path: '/Pending Project' }]);
        check(true, 'pending');
        await waitFor(() => output.includes('CLOSING_STATUS:pending'), 'pending Console status');
        send(2, []);
        check(false, 'finished');
        await waitFor(() => output.includes('CLOSING_STATUS:finished'), 'cleared Console status');
        child.stdin.write('quit\n');
        await waitFor(() => received.some((frame) => frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
            frame.prefix.operationId === message.Command.COMMAND_QUIT), 'Engine shutdown request');
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 99 }));
        assert.equal((await exited)[0], 0, output);
    } finally {
        if (child && child.exitCode === null && child.signalCode === null) child.kill();
        if (socket) socket.destroy();
        if (tcp.listening) await new Promise((resolve) => tcp.close(resolve));
        await server.close();
    }
});

test('real Engine and renderer exchange frames and project requests', { timeout: 90000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const server = await vite.createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        logLevel: 'silent', server: { host: '127.0.0.1', port: 0 },
    });
    const engineSource = process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine');
    const startupArgument = `--console-startup-${require('node:crypto').randomUUID()}`;
    let engine;
    let electron;
    let engineOutput = '';
    let electronOutput = '';
    const projectDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'fray-project-ui-'));
    const waiters = [];
    function watch(stream, append) {
        stream.on('data', (data) => {
            append(data.toString());
            for (const waiter of waiters.splice(0)) {
                if (waiter.matches()) waiter.resolve();
                else waiters.push(waiter);
            }
        });
    }
    function waitFor(matches, description) {
        if (matches()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(
                `Timed out waiting for ${description}.\nEngine: ${engineOutput}\nElectron: ${electronOutput}`)), 16000);
            waiters.push({ matches, resolve: () => { clearTimeout(timer); resolve(); } });
        });
    }
    try {
        await server.listen();
        await warmUp(server);
        const enginePath = path.join(projectDirectory, path.basename(engineSource));
        await fs.copyFile(engineSource, enginePath);
        engine = spawn(enginePath, ['--no-ui', startupArgument], { cwd: projectDirectory, stdio: ['ignore', 'pipe', 'pipe'] });
        const engineExit = once(engine, 'exit');
        watch(engine.stdout, (data) => { engineOutput += data; });
        watch(engine.stderr, (data) => { engineOutput += data; });
        const engineFailed = engineExit.then(([code]) => {
            throw new Error(`Engine exited early (${code}): ${engineOutput}`);
        });
        await Promise.race([
            waitFor(() => /Constructed server on port (\d+)\./.test(engineOutput), 'Engine port'),
            engineFailed,
        ]);
        const port = engineOutput.match(/Constructed server on port (\d+)\./)[1];
        const env = { ...process.env, FRAY_ENGINE_PORT: port, FRAY_TEST_RENDERER_URL: server.resolvedUrls.local[0] };
        delete env.ELECTRON_RUN_AS_NODE;
        electron = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        const electronExit = once(electron, 'exit');
        watch(electron.stdout, (data) => { electronOutput += data; });
        watch(electron.stderr, (data) => { electronOutput += data; });
        const electronFailed = electronExit.then(([code]) => {
            throw new Error(`Electron exited early (${code}): ${electronOutput}\nEngine: ${engineOutput}`);
        });
        const failures = [engineFailed, electronFailed];
        await Promise.race([
            waitFor(() => electronOutput.includes('Connected to TCP server'), 'TCP connection'),
            ...failures,
        ]);
        const bootstrap = net.createConnection({ host: '127.0.0.1', port: Number(port) });
        await once(bootstrap, 'connect');
        bootstrap.resume();
        sendWindowCommand(bootstrap, message.Command.COMMAND_WINDOW_LAUNCH, 0);
        sendInitialBuildInfo(bootstrap);
        sendWindowCommand(bootstrap, message.Command.COMMAND_WINDOW_SHOW, 0);
        sendWindowCommand(bootstrap, message.Command.COMMAND_WINDOW_LAUNCH, 1);
        sendWindowCommand(bootstrap, message.Command.COMMAND_WINDOW_SHOW, 1);
        bootstrap.end();
        await Promise.race([
            waitFor(() => electronOutput.includes('Engine is connected to Electron Renderer 0 (Loading).') &&
                electronOutput.includes('Engine is connected to Electron Renderer 1 (Main window).'),
                'Engine readiness at both renderers'),
            ...failures,
        ]);
        electron.stdin.write(`startup-log-check ${Buffer.from(startupArgument).toString('base64')}\n`);
        await Promise.race([waitFor(() => electronOutput.includes(':STARTUP_LOG_UIDS_END'), 'startup log in both windows'), ...failures]);
        const startupUids = JSON.parse(electronOutput.match(/STARTUP_LOG_UIDS:(.+):STARTUP_LOG_UIDS_END/)[1]);
        assert.deepEqual(startupUids[0], startupUids[1]);
        assert.equal(startupUids[0].length, 1);
        electron.stdin.write('default-workspace-check\n');
        await Promise.race([waitFor(() => electronOutput.includes('DEFAULT_WORKSPACE_CHECKED'), 'default workspace'), ...failures]);
        if (process.env.FRAY_WINDOW_SIZE_PROBE_ONLY === '1') {
            const sizeFile = path.join(projectDirectory, 'Fray Styles', '01 Basic Components', 'fray_window_sizes.json');
            /** Waits for Engine's independent size file to contain the expected Main dimensions. */
            async function waitForSize(width, height) {
                const deadline = Date.now() + 7000;
                let saved;
                while (Date.now() < deadline) {
                    try {
                        saved = JSON.parse(await fs.readFile(sizeFile, 'utf8'));
                        if (saved.main?.width === width && saved.main?.height === height) return saved;
                    } catch (error) {
                        if (error.code !== 'ENOENT') throw error;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                assert.deepEqual(saved?.main, { width, height });
            }
            electron.stdin.write('window-size-test\n');
            await Promise.race([waitFor(() => electronOutput.includes('WINDOW_SIZE_OBSERVED'), 'native resize in Renderer'), ...failures]);
            await waitForSize(1001, 650);
            electron.stdin.write('window-size-edit-test\n');
            await Promise.race([waitFor(() => electronOutput.includes('WINDOW_SIZE_EDITED'), 'edited native window size'), ...failures]);
            await waitForSize(1060, 660);
            electron.stdin.write('window-size-history-test\n');
            await Promise.race([waitFor(() => electronOutput.includes('WINDOW_SIZE_HISTORY:PASS'), 'resize-independent undo and redo'), ...failures]);
            await waitForSize(1075, 665);
            electron.stdin.write('window-size-quit-test\n');
            const [[electronCode], [engineCode]] = await Promise.all([electronExit, engineExit]);
            assert.equal(electronCode, 0, electronOutput);
            assert.equal(engineCode, 0, engineOutput);
            const saved = JSON.parse(await fs.readFile(sizeFile, 'utf8'));
            assert.equal(saved.main?.width, 1110, 'Final resize was not persisted before shutdown');
            assert.equal(saved.main?.height, 670, 'Final resize was not persisted before shutdown');
            return;
        }
        if (process.env.FRAY_SCRUB_HISTORY_PROBE_ONLY === '1') {
            electron.stdin.write('scrub-history-test\n');
            await Promise.race([waitFor(() => electronOutput.includes('SCRUB_HISTORY_TEST:PASS'), 'scrub undo and redo'), ...failures]);
            electron.stdin.write('quit\n');
            const [[electronCode], [engineCode]] = await Promise.all([electronExit, engineExit]);
            assert.equal(electronCode, 0, electronOutput);
            assert.equal(engineCode, 0, engineOutput);
            return;
        }
        electron.stdin.write('workbench-storage-test\n');
        await Promise.race([waitFor(() => electronOutput.includes('WORKBENCH_STORAGE_TEST:PASS'), 'workbench storage'), ...failures]);
        electron.stdin.write('workbench-responsive-test\n');
        await Promise.race([waitFor(() => electronOutput.includes('WORKBENCH_RESPONSIVE_TEST:PASS'), 'responsive workbench'), ...failures]);
        electron.stdin.write('open-console\n');
        await Promise.race([waitFor(() => electronOutput.includes('CONSOLE_OPEN_REQUESTED'), 'Console open request'), ...failures]);
        electron.stdin.write(`await-console ${Buffer.from(startupArgument).toString('base64')}\n`);
        await Promise.race([waitFor(() => electronOutput.includes('CONSOLE_LOG_FOUND'), 'startup log in Console'), ...failures]);
        let workspaceToken = 0;
        const encodeWorkspace = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
        /** Steps projectless workspace history through the native menu. @param {'undo' | 'redo'} direction History direction. @param {boolean} consoleOpen Expected Console visibility. */
        async function workspaceHistory(direction, consoleOpen) {
            const token = ++workspaceToken;
            electron.stdin.write(`workspace-history ${encodeWorkspace({ direction, consoleOpen, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`WORKSPACE_HISTORY:${token}\n`),
                `workspace ${direction}`), ...failures]);
        }
        /** Selects a database and observes its saved projectless workspace. @param {string} database Database path. @param {boolean} consoleOpen Expected Console visibility. */
        async function workspaceSwitch(database, consoleOpen) {
            const token = ++workspaceToken;
            electron.stdin.write(`workspace-switch ${encodeWorkspace({ database, consoleOpen, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`WORKSPACE_SWITCH:${token}\n`),
                'workspace database switch'), ...failures]);
        }
        await workspaceHistory('undo', false);
        await workspaceHistory('redo', true);
        electron.stdin.write('workspace-late-history\n');
        await Promise.race([waitFor(() => electronOutput.includes('WORKSPACE_LATE_HISTORY:PASS'),
            'late workspace history result'), ...failures]);
        if (process.env.FRAY_STYLE_HISTORY_PROBE_ONLY === '1') {
            for (const [command, result] of [['style-history-create', 'STYLE_HISTORY_CREATED'],
                ['style-history-undo', 'STYLE_HISTORY_UNDO'], ['style-history-redo', 'STYLE_HISTORY_REDO']]) {
                electron.stdin.write(`${command}\n`);
                await Promise.race([waitFor(() => electronOutput.includes(result), command), ...failures]);
            }
            const registry = JSON.parse(await fs.readFile(path.join(projectDirectory, 'Fray Styles',
                '01 Basic Components', 'fray_native_button_variants.json'), 'utf8'));
            assert.ok(registry.variants.some((variant) => variant.name === 'History probe'));
            electron.stdin.write('workspace-database\n');
            await Promise.race([waitFor(() => electronOutput.includes(':WORKSPACE_DATABASE_END'),
                'style database path'), ...failures]);
            const original = JSON.parse(electronOutput.match(/WORKSPACE_DATABASE:(.+):WORKSPACE_DATABASE_END/)[1]);
            const snapshot = path.join(projectDirectory, 'StyleSnapshot.sqlite');
            execFileSync('sqlite3', [original, `.backup '${snapshot.replaceAll("'", "''")}'`]);
            await workspaceSwitch(await fs.realpath(snapshot), true);
            electron.stdin.write('style-history-check\n');
            await Promise.race([waitFor(() => electronOutput.includes('STYLE_HISTORY_SWITCHED'),
                'style synchronization after switch'), ...failures]);
            electron.stdin.write('quit\n');
            const [[electronCode], [engineCode]] = await Promise.all([electronExit, engineExit]);
            assert.equal(electronCode, 0, electronOutput);
            assert.equal(engineCode, 0, engineOutput);
            return;
        }
        if (process.env.FRAY_HISTORY_PROBE_ONLY === '1') {
            electron.stdin.write('quit\n');
            const [[electronCode], [engineCode]] = await Promise.all([electronExit, engineExit]);
            assert.equal(electronCode, 0, electronOutput);
            assert.equal(engineCode, 0, engineOutput);
            return;
        }
        electron.stdin.write('workspace-database\n');
        await Promise.race([waitFor(() => electronOutput.includes(':WORKSPACE_DATABASE_END'),
            'application database path'), ...failures]);
        const originalWorkspaceDatabase = JSON.parse(electronOutput.match(/WORKSPACE_DATABASE:(.+):WORKSPACE_DATABASE_END/)[1]);
        const workspaceSnapshot = path.join(projectDirectory, 'WorkspaceSnapshot.sqlite');
        execFileSync('sqlite3', [originalWorkspaceDatabase, `.backup '${workspaceSnapshot.replaceAll("'", "''")}'`]);
        await workspaceHistory('undo', false);
        electron.stdin.write(`workspace-transition-switch ${Buffer.from(await fs.realpath(workspaceSnapshot)).toString('base64')}\n`);
        await Promise.race([waitFor(() => electronOutput.includes('WORKSPACE_TRANSITION_SWITCHED'),
            'database switch during workspace transition'), ...failures]);
        await workspaceSwitch(originalWorkspaceDatabase, false);
        await workspaceHistory('redo', true);
        electron.stdin.write(`await-console ${Buffer.from('Constructed server on port').toString('base64')}\n`);
        await Promise.race([waitFor(() => (electronOutput.match(/CONSOLE_LOG_FOUND/g) || []).length === 2,
            'Engine log in Console'), ...failures]);
        assert.doesNotMatch(engineOutput, /operation=1 category=0 sender=Electron Renderer destination=Engine /);
        assert.doesNotMatch(electronOutput, /Renderer: Renderer received frame: operation=1 message_id=/);
        let uiToken = 0;
        const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
        electron.stdin.write('prompts-test\n');
        await Promise.race([waitFor(() => electronOutput.includes('PROMPTS_TEST:PASS'), 'prompt UI'), ...failures]);
        electron.stdin.write(`style-editor-check ${encoded({ value: '86px', change: true })}\n`);
        await Promise.race([waitFor(() => electronOutput.includes('STYLE_EDITOR_CHECKED'), 'native button style edit'), ...failures]);
        const buttonRegistry = path.join(projectDirectory, 'Fray Styles', '01 Basic Components', 'fray_native_button_variants.json');
        const deadline = Date.now() + 5000;
        let persisted = '';
        while (Date.now() < deadline && !persisted.includes('min-width: 86px')) {
            persisted = await fs.readFile(buttonRegistry, 'utf8');
            if (!persisted.includes('min-width: 86px'))
                await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.ok(JSON.parse(persisted).builtins.some((entry) =>
            entry.id === 'fray-button-medium' && entry.styles.default.includes('min-width: 86px')));
        electron.stdin.write('style-editor-reload\n');
        await Promise.race([waitFor(() => electronOutput.includes('STYLE_EDITOR_RELOADED'), 'renderer reload'), ...failures]);
        electron.stdin.write('workspace-console-check\n');
        await Promise.race([waitFor(() => electronOutput.includes('WORKSPACE_CONSOLE_RELOADED'),
            'projectless workspace after reload'), ...failures]);
        electron.stdin.write(`style-editor-check ${encoded({ value: '86px', change: false })}\n`);
        await Promise.race([waitFor(() => (electronOutput.match(/STYLE_EDITOR_CHECKED/g) || []).length === 2,
            'reloaded button style'), ...failures]);
        electron.stdin.write(`style-editor-check ${encoded({ value: '0px', change: true })}\n`);
        await Promise.race([waitFor(() => (electronOutput.match(/STYLE_EDITOR_CHECKED/g) || []).length === 3,
            'restored default button style'), ...failures]);
        assert.doesNotMatch(electronOutput, /Module "(?:fs|path|url|source-map-js)" has been externalized/);
        async function waitForUi(text) {
            const token = ++uiToken;
            electron.stdin.write(`await-ui ${encoded({ text, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`UI_FOUND:${token}\n`), `UI ${text}`), ...failures]);
        }
        async function answer(label) {
            electron.stdin.write(`answer-prompt ${Buffer.from(label).toString('base64')}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`ANSWERED:${label}\n`), `choice ${label}`), ...failures]);
        }
        /** Opens one built-in preferences panel. @param {string} label Menu label. */
        async function openPreferences(label) {
            const marker = `PREFERENCES_OPENED:${label}\n`;
            const previous = electronOutput.split(marker).length;
            electron.stdin.write(`preferences-menu ${Buffer.from(label).toString('base64')}\n`);
            await Promise.race([waitFor(() => electronOutput.split(marker).length > previous,
                `${label} menu`), ...failures]);
        }
        /** Changes a checkbox and waits for the Engine's authoritative snapshot.
         * @param {string} kind Application or project hub.
         * @param {string} label Control label.
         * @param {boolean} value Desired value.
         */
        async function checkPreference(kind, label, value) {
            const token = ++uiToken;
            electron.stdin.write(`preference-check ${encoded({ kind, label, value, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`PREFERENCE_CONFIRMED:${token}\n`),
                `${label} preference`), ...failures]);
        }
        /** Runs an Edit-menu step and observes its authoritative application preference.
         * @param {'undo' | 'redo'} direction Requested history direction.
         * @param {boolean} value Expected preference value.
         */
        async function historyPreference(direction, value) {
            const token = ++uiToken;
            electron.stdin.write(`history-preference ${encoded({ direction, value, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`HISTORY_PREFERENCE:${token}\n`),
                `${direction} application preference`), ...failures]);
        }
        await openPreferences('Application Preferences');
        await checkPreference('application', 'Reopen projects on launch', true);
        await checkPreference('application', 'Reopen projects on launch', false);
        await historyPreference('undo', true);
        await historyPreference('redo', false);
        electron.stdin.write('history-text\n');
        await Promise.race([waitFor(() => electronOutput.includes('HISTORY_TEXT:ok\n'),
            'native text undo'), ...failures]);
        electron.stdin.write('preference-path-links\n');
        await Promise.race([waitFor(() => electronOutput.includes('PREFERENCE_PATH_LINKS:'),
            'preference path links'), ...failures]);
        await openPreferences('Application Preferences');
        const selected = path.join(projectDirectory, 'Chosen Location', 'Selected');
        await fs.mkdir(path.dirname(selected));
        electron.stdin.write(`new-project ${encoded([selected])}\n`);
        await waitForUi(selected);
        const database = path.join(selected, 'Selected.sqlite');
        assert.deepEqual((await fs.readFile(database)).subarray(0, 16), Buffer.from('SQLite format 3\0'));

        await workspaceSwitch(await fs.realpath(workspaceSnapshot), false);
        await workspaceSwitch(originalWorkspaceDatabase, false);
        await waitForUi(selected);

        await openPreferences('Application Preferences');
        await checkPreference('application', 'Reopen projects on launch', true);
        await historyPreference('undo', false);
        await historyPreference('redo', true);
        await checkPreference('application', 'Reopen projects on launch', false);
        await openPreferences('Application Preferences');
        await openPreferences('Project Preferences');
        await checkPreference('project', 'Package this project on close', true);
        await checkPreference('project', 'Package this project on close', false);
        /** Commits a name through the panel and waits for the Engine's confirmed snapshot. @param {string} name New name. */
        async function renamePreference(name) {
            const token = ++uiToken;
            electron.stdin.write(`preference-rename ${encoded({ name, token })}\n`);
            await Promise.race([waitFor(() => electronOutput.includes(`PREFERENCE_RENAMED:${token}\n`),
                `project rename to ${name}`), ...failures]);
        }
        await renamePreference('SelectedTemporary');
        assert.ok((await fs.stat(path.join(path.dirname(selected), 'SelectedTemporary', 'SelectedTemporary.sqlite'))).isFile());
        await renamePreference('Selected');
        assert.ok((await fs.stat(database)).isFile());

        const existingFolder = path.join(projectDirectory, 'ExistingPlain');
        const renamed = path.join(projectDirectory, 'Chosen Location', 'Renamed');
        await fs.mkdir(existingFolder);
        await fs.writeFile(path.join(existingFolder, 'marker.txt'), 'preserve');
        electron.stdin.write(`new-project ${encoded([existingFolder, renamed])}\n`);
        await waitForUi('Project already exists');
        await answer('Choose Another Name');
        await waitForUi(renamed);
        const dialogDefaults = [...electronOutput.matchAll(/SAVE_DIALOG_DEFAULT:(.+)\n/g)]
            .map((match) => JSON.parse(match[1]));
        assert.deepEqual(dialogDefaults, [null, null, path.dirname(existingFolder)]);
        assert.ok((await fs.stat(path.join(renamed, 'Renamed.sqlite'))).isFile());
        assert.equal(await fs.readFile(path.join(existingFolder, 'marker.txt'), 'utf8'), 'preserve');

        const validFolder = path.join(projectDirectory, 'ValidExisting');
        await fs.mkdir(validFolder);
        await fs.copyFile(path.join(selected, 'Selected.sqlite'), path.join(validFolder, 'ValidExisting.sqlite'));
        electron.stdin.write(`new-project ${encoded([validFolder])}\n`);
        await waitForUi('Project already exists');
        await answer('Open Existing');
        await waitForUi('Project opened');
        assert.ok((await fs.stat(path.join(validFolder, 'ValidExisting.sqlite'))).isFile());

        electron.stdin.write(`new-project ${encoded([existingFolder])}\n`);
        await waitForUi('Project already exists');
        electron.stdin.write(`answer-prompt ${Buffer.from('Open Existing').toString('base64')}\n`);
        await waitForUi('no valid Fray database');
        assert.equal(await fs.readFile(path.join(existingFolder, 'marker.txt'), 'utf8'), 'preserve');
        assert.equal(await fs.stat(path.join(existingFolder, 'ExistingPlain.sqlite')).then(() => true, () => false), false);

        const openFolder = path.join(projectDirectory, 'OpenFolder');
        await fs.mkdir(openFolder);
        await fs.copyFile(database, path.join(openFolder, 'OpenFolder.sqlite'));
        electron.stdin.write(`choose-open-project ${encoded(openFolder)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Working Folder');
        }
        await waitForUi(openFolder);
        assert.ok((await fs.stat(path.join(openFolder, 'OpenFolder.sqlite'))).isFile());

        const validArchive = path.join(projectDirectory, 'ArchiveOpen.fry');
        await fs.writeFile(validArchive, storedZip('ArchiveOpen.sqlite', await fs.readFile(database)));
        electron.stdin.write(`choose-open-project ${encoded(validArchive)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Archive');
        }
        await waitForUi(path.join(projectDirectory, 'ArchiveOpen'));
        assert.ok((await fs.stat(path.join(projectDirectory, 'ArchiveOpen', 'ArchiveOpen.sqlite'))).isFile());
        assert.equal(await fs.stat(validArchive).then(() => true, () => false), false);

        const createHere = path.join(projectDirectory, 'CreateHere');
        await fs.mkdir(createHere);
        await fs.writeFile(path.join(createHere, 'marker.txt'), 'preserve');
        electron.stdin.write(`choose-open-project ${encoded(createHere)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Working Folder');
        }
        await waitForUi('No valid project database');
        await answer('Create Project');
        await waitForUi(createHere);
        assert.ok((await fs.stat(path.join(createHere, 'CreateHere.sqlite'))).isFile());
        assert.equal(await fs.readFile(path.join(createHere, 'marker.txt'), 'utf8'), 'preserve');

        const occupied = path.join(projectDirectory, 'OccupiedDatabase');
        await fs.mkdir(occupied);
        await fs.writeFile(path.join(occupied, 'OccupiedDatabase.sqlite'), 'preserve invalid database');
        electron.stdin.write(`choose-open-project ${encoded(occupied)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Working Folder');
        }
        await waitForUi('No valid project database');
        await answer('Create Project');
        await waitForUi('it was not overwritten');
        assert.equal(await fs.readFile(path.join(occupied, 'OccupiedDatabase.sqlite'), 'utf8'), 'preserve invalid database');

        const bothFolder = path.join(projectDirectory, 'BothOpen');
        await fs.mkdir(bothFolder);
        await fs.writeFile(path.join(bothFolder, 'marker.txt'), 'preserve');
        await fs.writeFile(`${bothFolder}.fry`, storedZip('BothOpen.sqlite', await fs.readFile(database)));
        electron.stdin.write(`choose-open-project ${encoded(bothFolder)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Working Folder');
        }
        await waitForUi('Choose a project to open');
        await answer('Open Working Folder');
        await waitForUi('No valid project database');
        await answer('Create Project');
        await waitForUi(bothFolder);
        assert.ok((await fs.stat(path.join(bothFolder, 'BothOpen.sqlite'))).isFile());
        assert.ok((await fs.stat(`${bothFolder}-unselected-1.fry`)).isFile());
        assert.equal(await fs.readFile(path.join(bothFolder, 'marker.txt'), 'utf8'), 'preserve');

        const badArchive = path.join(projectDirectory, 'Broken.fry');
        await fs.writeFile(badArchive, 'not an archive');
        electron.stdin.write(`choose-open-project ${encoded(badArchive)}\n`);
        if (process.platform !== 'darwin') {
            await waitForUi('Choose a project archive or working folder');
            await answer('Choose Archive');
        }
        await waitForUi('Could not open project');
        assert.equal(await fs.readFile(badArchive, 'utf8'), 'not an archive');
        await fs.mkdir(`${bothFolder}.fry`);
        electron.stdin.write('package-project\n');
        await waitForUi('Could not package project');
        assert.ok((await fs.stat(path.join(bothFolder, 'BothOpen.sqlite'))).isFile());
        await fs.rmdir(`${bothFolder}.fry`);
        electron.stdin.write('package-project\n');
        await waitForUi('Project packaged');
        assert.ok((await fs.stat(`${bothFolder}.fry`)).isFile());
        assert.equal(await fs.stat(bothFolder).then(() => true, () => false), false);
        electron.stdin.write('close-project\n');
        await waitForUi('Project closed');
        assert.ok((await fs.stat(path.join(createHere, 'CreateHere.sqlite'))).isFile());
        assert.equal(await fs.stat(`${createHere}.fry`).then(() => true, () => false), false);

        const sameNamePaths = ['First', 'Second'].map((parent) => path.join(projectDirectory, parent, 'Shared'));
        for (const project of sameNamePaths) {
            await fs.mkdir(path.dirname(project));
            electron.stdin.write(`new-project ${encoded([project])}\n`);
            await waitForUi(project);
        }
        async function closeTarget(target, success, error) {
            electron.stdin.write(`close-target ${Buffer.from(target).toString('base64')}\n`);
            const result = JSON.stringify({ target, success, error });
            await Promise.race([
                waitFor(() => electronOutput.includes(`CLOSE_TARGET_RESULT:${result}\n`), `close result for ${target}`),
                ...failures,
            ]);
        }
        await closeTarget('Shared', false, 'Multiple projects have this name. Use the full path.');
        await closeTarget(sameNamePaths[0], true, '');
        await closeTarget('Shared', true, '');
        await closeTarget(validFolder, true, '');
        await closeTarget(openFolder, true, '');
        await closeTarget(path.join(projectDirectory, 'ArchiveOpen'), true, '');

        electron.stdin.write('open-console\n');
        await Promise.race([waitFor(() => (electronOutput.match(/CONSOLE_OPEN_REQUESTED/g) || []).length === 2,
            'Console open request after project changes'), ...failures]);
        electron.stdin.write('send\n');
        electron.stdin.write(`await-console ${Buffer.from('COMMAND_77').toString('base64')}\n`);
        await Promise.race([
            waitFor(() => (electronOutput.match(/CONSOLE_LOG_FOUND/g) || []).length === 3,
                'renderer frame at the Engine'),
            ...failures,
        ]);
        await Promise.race([new Promise((resolve) => setTimeout(resolve, 4500)), ...failures]);
        assert.doesNotMatch(engineOutput + electronOutput, / is (?:DEGRADED|SUSPECT|DOWN)\./);
        assert.doesNotMatch(engineOutput + electronOutput, /Sending PING|received frame: operation=(?:5|6) /i);
        assert.doesNotMatch(engineOutput, /Sending health report|Health report from|Health queue /);
        await openPreferences('Application Preferences');
        await checkPreference('application', 'Reopen projects on launch', true);
        electron.stdin.write('workspace-snapshot before-restart\n');
        await Promise.race([waitFor(() => /WORKSPACE_SNAPSHOT:before-restart:([A-Za-z0-9+/=]+)\n/.test(electronOutput),
            'workspace snapshot before restart'), ...failures]);
        const workspaceBeforeRestart = electronOutput.match(/WORKSPACE_SNAPSHOT:before-restart:([A-Za-z0-9+/=]+)\n/)[1];
        assert.match(Buffer.from(workspaceBeforeRestart, 'base64').toString('utf8'), /"panelType":"console"/);
        electron.stdin.write('quit\n');
        const [[electronCode], [engineCode]] = await Promise.all([electronExit, engineExit]);
        assert.equal(electronCode, 0, electronOutput);
        assert.equal(engineCode, 0, engineOutput);
        assert.ok((await fs.stat(database)).isFile());
        assert.match(electronOutput, /STATE:{"state":"stopped","threads":\[\]}/);
        assert.match(engineOutput, /Quit requested by the UI/);
        assert.match(engineOutput, /Electron Main is connected to the Engine\./);
        assert.match(engineOutput, /Electron Renderer 1 \(Main window\) is connected to the Engine\./);
        assert.match(electronOutput, /Engine is connected to Electron Renderer 1 \(Main window\)\./);

        engineOutput = '';
        electronOutput = '';
        engine = spawn(enginePath, ['--no-ui'], { cwd: projectDirectory, stdio: ['ignore', 'pipe', 'pipe'] });
        const restartedEngineExit = once(engine, 'exit');
        watch(engine.stdout, (data) => { engineOutput += data; });
        watch(engine.stderr, (data) => { engineOutput += data; });
        const restartedEngineFailed = restartedEngineExit.then(([code]) => {
            throw new Error(`Restarted Engine exited early (${code}): ${engineOutput}`);
        });
        await Promise.race([waitFor(() => /Constructed server on port (\d+)\./.test(engineOutput), 'restarted Engine port'),
            restartedEngineFailed]);
        const restartedPort = engineOutput.match(/Constructed server on port (\d+)\./)[1];
        electron = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')],
            { env: { ...env, FRAY_ENGINE_PORT: restartedPort }, stdio: ['pipe', 'pipe', 'pipe'] });
        const restartedElectronExit = once(electron, 'exit');
        watch(electron.stdout, (data) => { electronOutput += data; });
        watch(electron.stderr, (data) => { electronOutput += data; });
        const restartedElectronFailed = restartedElectronExit.then(([code]) => {
            throw new Error(`Restarted Electron exited early (${code}): ${electronOutput}\nEngine: ${engineOutput}`);
        });
        const restartFailures = [restartedEngineFailed, restartedElectronFailed];
        await Promise.race([waitFor(() => electronOutput.includes('Connected to TCP server'), 'restarted TCP connection'),
            ...restartFailures]);
        const restartBootstrap = net.createConnection({ host: '127.0.0.1', port: Number(restartedPort) });
        await once(restartBootstrap, 'connect');
        restartBootstrap.resume();
        sendWindowCommand(restartBootstrap, message.Command.COMMAND_WINDOW_LAUNCH, 0);
        sendInitialBuildInfo(restartBootstrap);
        sendWindowCommand(restartBootstrap, message.Command.COMMAND_WINDOW_SHOW, 0);
        sendWindowCommand(restartBootstrap, message.Command.COMMAND_WINDOW_LAUNCH, 1);
        sendWindowCommand(restartBootstrap, message.Command.COMMAND_WINDOW_SHOW, 1);
        restartBootstrap.end();
        await Promise.race([waitFor(() => electronOutput.includes('Engine is connected to Electron Renderer 1 (Main window).'),
            'restarted renderer readiness'), ...restartFailures]);
        electron.stdin.write('workspace-snapshot after-restart\n');
        await Promise.race([waitFor(() => /WORKSPACE_SNAPSHOT:after-restart:([A-Za-z0-9+/=]+)\n/.test(electronOutput),
            'workspace snapshot after restart'), ...restartFailures]);
        assert.equal(electronOutput.match(/WORKSPACE_SNAPSHOT:after-restart:([A-Za-z0-9+/=]+)\n/)[1], workspaceBeforeRestart);
        electron.stdin.write(`preferences-menu ${Buffer.from('Project Preferences').toString('base64')}\n`);
        await Promise.race([waitFor(() => electronOutput.includes('PREFERENCES_OPENED:Project Preferences\n'),
            'restored active project menu'), ...restartFailures]);
        electron.stdin.write(`preference-rename ${encoded({ name: 'RestoredActive', token: 'restart' })}\n`);
        await Promise.race([waitFor(() => electronOutput.includes('PREFERENCE_RENAMED:restart\n'),
            'restored active project rename'), ...restartFailures]);
        assert.ok((await fs.stat(path.join(path.dirname(renamed), 'RestoredActive', 'RestoredActive.sqlite'))).isFile());
        electron.stdin.write(`close-target ${Buffer.from(selected).toString('base64')}\n`);
        const restoredClose = JSON.stringify({ target: selected, success: true, error: '' });
        await Promise.race([waitFor(() => electronOutput.includes(`CLOSE_TARGET_RESULT:${restoredClose}\n`),
            'second restored project'), ...restartFailures]);
        electron.stdin.write('quit\n');
        const [[restartedElectronCode], [restartedEngineCode]] = await Promise.all([restartedElectronExit, restartedEngineExit]);
        assert.equal(restartedElectronCode, 0, electronOutput);
        assert.equal(restartedEngineCode, 0, engineOutput);
    } finally {
        if (electron && electron.exitCode === null && electron.signalCode === null) electron.kill();
        if (engine && engine.exitCode === null && engine.signalCode === null) engine.kill();
        await server.close();
        await fs.rm(projectDirectory, { recursive: true, force: true });
    }
});

test('Main creates windows only after the Engine reconnects and commands startup', { timeout: 30000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const server = await vite.createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        logLevel: 'silent', server: { port: 5173, strictPort: true },
    });
    const tcp = net.createServer();
    let electron;
    let socket;
    let output = '';
    try {
        await server.listen();
        await warmUp(server);
        // Reserve a port, then release it so Electron's first connection attempts are refused.
        tcp.listen(0, '127.0.0.1');
        await once(tcp, 'listening');
        const port = tcp.address().port;
        await new Promise((resolve) => tcp.close(resolve));
        const env = { ...process.env, FRAY_ENGINE_PORT: String(port) };
        delete env.ELECTRON_RUN_AS_NODE;
        electron = spawn(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/ipc_probe_runner.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        const exited = once(electron, 'exit');
        for (const stream of [electron.stdout, electron.stderr]) stream.on('data', (data) => { output += data; });
        const until = async (condition, description) => {
            for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
                if (electron.exitCode !== null) throw new Error(`Electron exited early: ${output}`);
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            assert.ok(condition(), `Timed out waiting for ${description}:\n${output}`);
        };
        await until(() => output.includes('Starting IPC threads.'), 'Main IPC startup');
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.doesNotMatch(output, /STATE:|LOADING_SHOWN/);
        const received = [];
        let pending = Buffer.alloc(0);
        tcp.on('connection', (connection) => {
            socket = connection;
            simulateStartup(connection);
            connection.on('data', (chunk) => {
                pending = Buffer.concat([pending, chunk]);
                while (pending.length >= message.PREFIX_SIZE) {
                    const prefix = message.decodePrefix(pending);
                    const length = message.PREFIX_SIZE + prefix.length;
                    if (pending.length < length) break;
                    received.push(message.parseFrame(pending.subarray(0, length)));
                    pending = pending.subarray(length);
                }
            });
        });
        tcp.listen(port, '127.0.0.1');
        await until(() => received.some((frame) => frame.prefix.operationId === message.MessageNotice.MSG_READY
            && frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && frame.prefix.senderId === 1),
        'the application Renderer announcement at the Engine');
        electron.stdin.write('quit\n');
        await until(() => received.some((frame) => frame.prefix.operationId === message.Command.COMMAND_QUIT &&
            frame.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN), 'the shutdown request');
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 99 }));
        const [code] = await exited;
        assert.equal(code, 0, output);
    } finally {
        if (electron && electron.exitCode === null && electron.signalCode === null) electron.kill();
        if (socket) socket.destroy();
        if (tcp.listening) await new Promise((resolve) => tcp.close(resolve));
        await server.close();
    }
});
