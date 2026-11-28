const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { once } = require('node:events');
const EventEmitter = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const mainDirectory = process.env.FRAY_TEST_ELECTRON_MAIN
    ? path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN)
    : path.join(__dirname, '../Electron/dist-electron');
const { IPCManager, TCPClient } = require(path.join(mainDirectory, 'ipc_manager'));
const { ThreadManager } = require(path.join(mainDirectory, 'thread_manager'));
const message = require(path.join(mainDirectory, 'message'));
const { createFrameBuilder } = require(path.join(mainDirectory, 'shared/frame_builder'));
const log = require(path.join(mainDirectory, 'log_manager'));

function frame(commandId, payload = Buffer.alloc(0), id = 1, destination = message.ProcessKind.PROCESS_KIND_ENGINE) {
    return message.buildFrame({
        destinationKind: destination,
        senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
        commandId,
    }, {
        protocolVersion: 1,
        messageId: id,
        timestamp: 12345,
        senderName: 'Electron Main',
        destinationName: 'Engine',
        payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM,
    }, payload);
}

async function waitUntil(condition, description, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}.`);
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

function collectFrames(socket) {
    let data = Buffer.alloc(0);
    const frames = [];
    socket.on('data', (chunk) => {
        data = Buffer.concat([data, chunk]);
        while (data.length >= message.PREFIX_SIZE) {
            const prefix = message.decodePrefix(data);
            const size = message.PREFIX_SIZE + prefix.length;
            if (data.length < size) break;
            frames.push(message.parseFrame(data.subarray(0, size)));
            data = data.subarray(size);
        }
    });
    return frames;
}

const BROADCAST = message.ProcessKind.PROCESS_KIND_BROADCAST;

test('frame builders set metadata and keep worker and main message IDs distinct', () => {
    const sender = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
    const main = createFrameBuilder(sender, 1, message.buildFrame, message.processName);
    const worker = createFrameBuilder(sender, 2, message.buildFrame, message.processName);
    const options = { destination: message.ProcessKind.PROCESS_KIND_ENGINE, command: message.Command.COMMAND_TEST,
        destinationId: 7, targetProject: 'Project', ttlMs: 5000,
        payload: Buffer.from('hello'), payloadType: message.PayloadType.PAYLOAD_TYPE_JSON };
    const frame = message.parseFrame(main.build(options));
    assert.equal(frame.prefix.senderKind, sender);
    assert.equal(frame.prefix.destinationId, 7);
    assert.equal(frame.header.messageId, '1');
    assert.equal(frame.header.targetProject, 'Project');
    assert.equal(frame.header.ttlMs, 5000);
    assert.equal(frame.header.payloadType, message.PayloadType.PAYLOAD_TYPE_JSON);
    assert.equal(frame.payload.toString(), 'hello');
    assert.equal(message.parseFrame(worker.build(options)).header.messageId, '2');
    assert.equal(message.parseFrame(main.build(options)).header.messageId, '3');
    const anotherMainBuilder = createFrameBuilder(sender, 1, message.buildFrame, message.processName);
    assert.equal(message.parseFrame(anotherMainBuilder.build(options)).header.messageId, '5');
    assert.throws(() => main.build({ destination: 1, command: 1, payload: Buffer.from('x') }),
        /explicit payload type/);
});

test('Electron workers receive fragmented and combined frames in order', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const received = [];
    let done;
    const complete = new Promise((resolve) => { done = resolve; });
    const threads = new ThreadManager();
    const client = new IPCManager('127.0.0.1', server.address().port, threads);
    const routingErrors = [];
    client.router.on('message', (event) => {
        if (event.type === 'error') routingErrors.push(event.message);
    });
    client.on('message', (incoming) => {
        received.push(incoming);
        if (received.length === 3) done();
    });
    const [socket] = await connection;
    try {
        const data = Buffer.alloc(65536, 0xa5);
        const destination = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
        // These come from the Engine; a frame is never routed back to its own sender.
        const fromEngine = (commandId, payload) => {
            const built = frame(commandId, payload, 1, destination);
            built[6] = message.ProcessKind.PROCESS_KIND_ENGINE;
            return built;
        };
        const first = fromEngine(1, data);
        const unsupported = Buffer.concat([
            message.encodePrefix({ destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                destinationId: 7, senderKind: 1, length: 1, headerLength: 1 }),
            Buffer.from([0x80]),
        ]);
        socket.write(unsupported);
        socket.write(first.subarray(0, 8));
        await new Promise((resolve) => setTimeout(resolve, 20));
        socket.write(first.subarray(8, 100));
        await new Promise((resolve) => setTimeout(resolve, 20));
        socket.write(Buffer.concat([first.subarray(100), fromEngine(2, Buffer.alloc(0)), fromEngine(3, Buffer.from('end'))]));
        await complete;
        assert.deepEqual(threads.runningNames().sort(), ['electron-messages', 'network']);
        assert.notEqual(client.network.threadId, client.router.threadId);
        assert.notEqual(client.network.threadId, 0);
        assert.notEqual(client.router.threadId, 0);
        assert.deepEqual(received.map((item) => item.prefix.commandId), [1, 2, 3]);
        assert.deepEqual(received[0].payload, data);
        assert.equal(received[0].header.senderName, 'Electron Main');
        assert.equal(received[1].payload.length, 0);
        assert.equal(received[2].payload.toString(), 'end');
        assert.deepEqual(routingErrors, ['Cannot route message: unsupported destination kind=4 id=7.']);
    } finally {
        await client.close();
        assert.deepEqual(threads.runningNames(), []);
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('IPC shuts down while connecting', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    const threads = new ThreadManager();
    const client = new IPCManager('127.0.0.1', port, threads);
    await client.close();
    assert.deepEqual(threads.runningNames(), []);
});

test('IPC retries a refused connection without stopping its workers', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    const threads = new ThreadManager();
    const client = new IPCManager('127.0.0.1', port, threads);
    let connections = 0;
    client.on('connected', () => { connections++; });
    const connected = once(client, 'connected');
    try {
        await new Promise((resolve) => setTimeout(resolve, 200));
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        await connected;
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(connections, 1);
        assert.deepEqual(threads.runningNames().sort(), ['electron-messages', 'network']);
    } finally {
        await client.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('Main keeps retrying after the initial connection timeout', { timeout: 16000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    const client = new IPCManager('127.0.0.1', port);
    const timedOut = new Promise((resolve) => client.network.on('message', (event) => {
        if (event.type === 'error') resolve();
    }));
    let socket;
    try {
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('initially offline'), 110));
        await timedOut;
        const connection = once(server, 'connection');
        const connected = once(client, 'connected');
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        [socket] = await connection;
        await connected;
        const frames = collectFrames(socket);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            commandId: message.Command.COMMAND_READY,
        }, { messageId: 111 }));
        await waitUntil(() => frames.some((item) => item.header.messageId === '110'),
            'message queued before initial connection');
    } finally {
        await client.close();
        if (socket) socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('Main and Renderer keep routing and retain Engine messages across reconnect', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    const connection = once(server, 'connection');
    const threads = new ThreadManager();
    const client = new IPCManager('127.0.0.1', port, threads);
    const connected = once(client, 'connected');
    let [socket] = await connection;
    const logs = [];
    client.router.on('message', (event) => {
        if (event.type === 'log') logs.push(event.message);
    });
    try {
        await connected;
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('before disconnect'), 101));
        await waitUntil(() => logs.some((text) => text.includes('Engine is not ready')), 'queued Engine message');
        const disconnected = once(client, 'disconnected');
        const stoppedListening = new Promise((resolve) => server.close(resolve));
        socket.destroy();
        await disconnected;
        await stoppedListening;
        assert.deepEqual(threads.runningNames().sort(), ['electron-messages', 'network']);

        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('during disconnect'), 102));
        client.send(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            commandId: message.Command.COMMAND_TEST,
        }, { messageId: 103, ttlMs: 50, payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM },
        Buffer.from('expired')));

        const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
        const main = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
        const rendererFrame = (commandId) => message.buildFrame({
            senderKind: renderer, destinationKind: main, commandId,
        }, { messageId: 1 });
        const ready = once(client, 'peer-ready');
        client.routeRendererFrame(rendererFrame(message.Command.COMMAND_READY));
        assert.equal((await ready)[0], renderer);

        const receivedByRenderer = once(client, 'renderer-frame');
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('to renderer'), 2, renderer));
        const [rendererBytes] = await receivedByRenderer;
        assert.equal(message.parseFrame(Buffer.from(rendererBytes)).payload.toString(), 'to renderer');

        const receivedByMain = once(client, 'message');
        client.routeRendererFrame(rendererFrame(message.Command.COMMAND_TEST));
        assert.equal((await receivedByMain)[0].prefix.commandId, message.Command.COMMAND_TEST);

        await new Promise((resolve) => setTimeout(resolve, 200));
        const reconnected = once(client, 'connected');
        const nextConnection = once(server, 'connection');
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        [socket] = await nextConnection;
        await reconnected;
        const frames = collectFrames(socket);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(frames.some((item) => item.prefix.commandId === message.Command.COMMAND_TEST), false);
        const readyEngine = once(client, 'peer-ready');
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            commandId: message.Command.COMMAND_READY,
        }, { messageId: 104 }));
        assert.equal((await readyEngine)[0], message.ProcessKind.PROCESS_KIND_ENGINE);
        await waitUntil(() => frames.filter((item) => item.prefix.commandId === message.Command.COMMAND_TEST).length === 2,
            'queued messages after Engine readiness');
        assert.deepEqual(frames.filter((item) => item.prefix.commandId === message.Command.COMMAND_TEST)
            .map((item) => [item.header.messageId, item.payload.toString()]),
        [['101', 'before disconnect'], ['102', 'during disconnect']]);

        const disconnectedAgain = once(client, 'disconnected');
        const reconnectedAgain = once(client, 'connected');
        const thirdConnection = once(server, 'connection');
        socket.destroy();
        await disconnectedAgain;
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('after ready disconnect'), 105));
        [socket] = await thirdConnection;
        await reconnectedAgain;
        const retriedFrames = collectFrames(socket);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            commandId: message.Command.COMMAND_READY,
        }, { messageId: 106 }));
        await waitUntil(() => retriedFrames.some((item) => item.header.messageId === '105'),
            'message queued after ready Engine disconnected');
    } finally {
        await client.close();
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('Main retains Engine messages while the connected Engine is unreachable', { timeout: 15000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const client = new IPCManager('127.0.0.1', server.address().port);
    const connected = once(client, 'connected');
    const unavailable = new Promise((resolve) => client.on('peer-unavailable', (kind) => {
        if (kind === message.ProcessKind.PROCESS_KIND_ENGINE) resolve();
    }));
    const [socket] = await connection;
    try {
        await connected;
        const frames = collectFrames(socket);
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('held'), 107));
        await unavailable;
        assert.equal(frames.some((item) => item.header.messageId === '107'), false);
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            commandId: message.Command.COMMAND_READY,
        }, { messageId: 108 }));
        await waitUntil(() => frames.some((item) => item.header.messageId === '107'),
            'queued message after Engine recovery');
    } finally {
        await client.close();
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('IPC shuts down the remaining worker if the message worker fails', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const threads = new ThreadManager();
    const client = new IPCManager('127.0.0.1', server.address().port, threads);
    const connected = once(client, 'connected');
    const [socket] = await connection;
    try {
        await connected;
        const disconnected = once(client, 'disconnected');
        await client.router.terminate();
        await disconnected;
        await client.close();
        assert.deepEqual(threads.runningNames(), []);
    } finally {
        await client.close();
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('Engine exchanges complete frames and accepts framed quit', { timeout: 15000 }, async () => {
    const executable = process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine');
    const engine = spawn(executable, ['--no-ui'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exit = once(engine, 'exit');
    let output = '';
    let portResolve;
    const portReady = new Promise((resolve) => { portResolve = resolve; });
    engine.stdout.on('data', (data) => {
        output += data.toString();
        const match = output.match(/Constructed server on port (\d+)\./);
        if (match) portResolve(Number(match[1]));
    });
    engine.stderr.on('data', (data) => { output += data.toString(); });
    let client;
    try {
        const port = await Promise.race([
            portReady,
            exit.then(() => { throw new Error(`Engine exited before opening a port: ${output}`); }),
        ]);
        const invalid = net.createConnection(port, '127.0.0.1');
        invalid.on('data', () => {});
        await once(invalid, 'connect');
        const invalidClosed = once(invalid, 'close');
        const badPrefix = Buffer.alloc(message.PREFIX_SIZE);
        badPrefix[0] = 99;
        invalid.write(badPrefix);
        await invalidClosed;
        const malformed = net.createConnection(port, '127.0.0.1');
        malformed.on('data', () => {});
        await once(malformed, 'connect');
        malformed.end(Buffer.concat([
            message.encodePrefix({ destinationKind: 1, senderKind: 3, length: 1, headerLength: 1 }),
            Buffer.from([0x80]),
        ]));
        await once(malformed, 'close');
        const engineFrames = [];
        client = new TCPClient('127.0.0.1', port, 1000, 50, {
            onFrame: (incoming) => engineFrames.push(message.parseFrame(incoming)),
        });
        await once(client.client, 'connect');
        // The Engine says nothing until a peer announces itself.
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(engineFrames, []);
        client.client.write(frame(message.Command.COMMAND_READY, Buffer.alloc(0), 50));
        client.client.write(frame(message.Command.COMMAND_REQUEST_READY, Buffer.alloc(0), 51, BROADCAST));
        await waitUntil(() => engineFrames.some((f) => f.prefix.commandId === message.Command.COMMAND_READY), 'the Engine READY reply');
        assert.equal(engineFrames.some((f) => f.prefix.commandId === message.Command.COMMAND_TEST), false);
        const reply = engineFrames.find((f) => f.prefix.commandId === message.Command.COMMAND_READY);
        assert.equal(reply.prefix.destinationKind, message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN);
        assert.equal(reply.prefix.senderKind, message.ProcessKind.PROCESS_KIND_ENGINE);
        const testFrame = frame(message.Command.COMMAND_TEST, Buffer.alloc(65536, 0x7f), 55);
        client.client.write(testFrame.subarray(0, 5));
        await new Promise((resolve) => setTimeout(resolve, 20));
        const wrongDestination = frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 57);
        wrongDestination[1] = message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN;
        const wrongSender = frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 58);
        wrongSender[6] = message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN;
        const unsupported = Buffer.concat([
            message.encodePrefix({ destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN,
                destinationId: 42, senderKind: 3, length: 1, headerLength: 1 }),
            Buffer.from([0x80]),
        ]);
        client.client.write(Buffer.concat([
            testFrame.subarray(5),
            frame(message.Command.COMMAND_TEST, Buffer.from('second'), 56),
            wrongDestination,
            unsupported,
            wrongSender,
            frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 59),
        ]));
        const [code] = await exit;
        assert.equal(code, 0, output);
        assert.match(output, /message_id=55 .*payload_bytes=65536 /);
        assert.match(output, /message_id=56 .*payload_bytes=6 /);
        assert.doesNotMatch(output, /message_id=57 .*payload_bytes=0 /);
        assert.match(output, /Cannot route message: unsupported destination kind=2 id=42/);
        assert.match(output, /message_id=58 .*payload_bytes=0 /);
        assert.match(output, /message_id=59 .*payload_bytes=0 /);
        assert.match(output, /Invalid message prefix/);
        assert.match(output, /Message processing failed/);
        assert.equal((output.match(/Message processing failed/g) || []).length, 1);
        assert.match(output, /Quit requested by the UI/);
        assert.match(output, /Electron Main is ready\./);
    } finally {
        if (client) client.client.destroy();
        if (engine.exitCode === null && engine.signalCode === null) engine.kill();
    }
});

test('Electron workers exchange frames with the Engine and shut down', { timeout: 15000 }, async () => {
    const executable = process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine');
    const engine = spawn(executable, ['--no-ui'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(engine, 'exit');
    let output = '';
    let resolvePort;
    const portReady = new Promise((resolve) => { resolvePort = resolve; });
    engine.stdout.on('data', (data) => {
        output += data.toString();
        const match = output.match(/Constructed server on port (\d+)\./);
        if (match) resolvePort(Number(match[1]));
    });
    engine.stderr.on('data', (data) => { output += data.toString(); });
    let client;
    try {
        const port = await Promise.race([
            portReady,
            exited.then(() => { throw new Error(`Engine exited before opening a port: ${output}`); }),
        ]);
        const threads = new ThreadManager();
        client = new IPCManager('127.0.0.1', port, threads);
        const received = [];
        client.on('message', (incomingMessage) => received.push(incomingMessage));
        await once(client, 'connected');
        const readyPeers = [];
        client.on('peer-ready', (kind) => readyPeers.push(kind));
        // The router holds this message because the Engine has not said it is ready, and tells nobody.
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('worker test'), 78));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.doesNotMatch(output, /message_id=78 /);
        client.send(frame(message.Command.COMMAND_READY, Buffer.alloc(0), 77));
        await waitUntil(() => readyPeers.includes(message.ProcessKind.PROCESS_KIND_ENGINE), 'the Engine readiness reply');
        assert.equal(received.some((m) => m.prefix.commandId === message.Command.COMMAND_TEST), false);
        // The Engine answers a newly ready neighbor with its own READY, so the held message is delivered without a request.
        await waitUntil(() => /message_id=78 .*payload_bytes=11 /.test(output), 'the queued message to reach the Engine');
        client.send(frame(message.Command.COMMAND_REQUEST_READY, Buffer.alloc(0), 80));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(readyPeers, [message.ProcessKind.PROCESS_KIND_ENGINE]);
        await waitUntil(() => received.some((m) => m.prefix.commandId === message.Command.COMMAND_PING),
            'a periodic Engine PING', 3000);
        await waitUntil(() => received.some((m) => m.prefix.commandId === message.Command.COMMAND_PONG),
            'the Engine health report', 3000);
        const engineHealth = received.find((m) => m.prefix.commandId === message.Command.COMMAND_PONG);
        assert.equal(engineHealth.header.messageType, message.MessageType.MESSAGE_TYPE_HEALTH_REPORT);
        const health = message.HealthReport.toObject(message.HealthReport.decode(engineHealth.payload),
            { defaults: true, longs: String });
        assert.ok(BigInt(health.heartbeat) > 0n);
        assert.doesNotMatch(output, /Sending PING|Received frame: command=(?:5|6) |Sending health report|Health report from|Health queue /);
        assert.match(output, /Electron Main is ready\./);
        const closeStarted = Date.now();
        await client.close(frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 79));
        const [code] = await exited;
        assert.ok(Date.now() - closeStarted < 2000, 'monitoring timers must not delay shutdown');
        assert.equal(code, 0, output);
        assert.match(output, /message_id=79 .*payload_bytes=0 /);
        assert.deepEqual(threads.runningNames(), []);
    } finally {
        if (client) await client.close();
        if (engine.exitCode === null && engine.signalCode === null) engine.kill();
    }
});

test('Electron worker threads disconnect on an invalid prefix or protobuf header', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        for (const bad of [Buffer.alloc(message.PREFIX_SIZE), Buffer.concat([
            message.encodePrefix({ destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                senderKind: 1, length: 1, headerLength: 1 }),
            Buffer.from([0x80]),
        ]), message.encodePrefix({ destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: 1, length: message.MAX_FRAME_LENGTH + 1, headerLength: 1 })]) {
            const connection = once(server, 'connection');
            const threads = new ThreadManager();
            const client = new IPCManager('127.0.0.1', server.address().port, threads);
            const closed = once(client, 'disconnected');
            const reconnected = once(client, 'connected');
            const [socket] = await connection;
            await reconnected;
            const recoveredConnection = once(server, 'connection');
            const recovered = once(client, 'connected');
            socket.write(bad);
            await closed;
            const [recoveredSocket] = await recoveredConnection;
            await recovered;
            const received = once(client, 'message');
            recoveredSocket.write(message.buildFrame({
                senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                commandId: message.Command.COMMAND_TEST,
            }, { messageId: 109 }));
            assert.equal((await received)[0].header.messageId, '109');
            await client.close();
            assert.deepEqual(threads.runningNames(), []);
            socket.destroy();
            recoveredSocket.destroy();
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('frames over the maximum size are refused when built or parsed', () => {
    const header = { messageId: 1, senderName: 'Test' };
    assert.throws(() => message.buildFrame({ destinationKind: 1, senderKind: 3 }, header,
        Buffer.alloc(message.MAX_FRAME_LENGTH)), /maximum/);
    assert.throws(() => message.decodePrefix(message.encodePrefix({ destinationKind: 1, senderKind: 3,
        length: message.MAX_FRAME_LENGTH + 1, headerLength: 1 })), /maximum/);
});

test('Main prompts survive Engine disconnect and remain available afterwards', async () => {
    const app = new EventEmitter();
    app.whenReady = () => Promise.resolve();
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    let ipc;
    class ProbeIPCManager extends EventEmitter {
        constructor() { super(); ipc = this; this.sent = []; }
        send(bytes) { this.sent.push(message.parseFrame(bytes)); }
    }
    class BrowserWindow extends EventEmitter {
        constructor() { super(); this.webContents = new EventEmitter(); }
        setWindowButtonVisibility() {}
        loadURL() {}
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const mainPath = require.resolve(path.join(mainDirectory, 'main'));
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain,
            Menu: { buildFromTemplate: (menu) => menu, setApplicationMenu() {} },
        };
        if (request === './ipc_manager.js' && args[0]?.filename === mainPath)
            return { IPCManager: ProbeIPCManager };
        return originalLoad.call(this, request, ...args);
    };
    process.env.FRAY_ENGINE_PORT = '12345';
    try {
        delete require.cache[mainPath];
        const main = require(mainPath);
        await waitUntil(() => ipc, 'Main IPC initialization');
        const prompt = { title: 'Choose', buttons: [{ label: 'Yes', value: 'yes' }] };
        const first = main.requestPrompt(prompt);
        ipc.emit('disconnected');
        assert.equal(main.takePromptResult(first), undefined);
        const second = main.requestPrompt(prompt);
        assert.equal(ipc.sent.filter((item) => item.prefix.commandId === message.Command.COMMAND_PROMPT_REQUEST).length, 2);
        for (const id of [first, second]) {
            const payload = message.PromptResponse.encode(message.PromptResponse.fromObject({
                requestId: id, value: 'yes',
            })).finish();
            ipc.emit('message', message.parseFrame(message.buildFrame({
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                commandId: message.Command.COMMAND_PROMPT_RESPONSE,
            }, { messageId: 7, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
                messageType: message.MessageType.MESSAGE_TYPE_PROMPT_RESPONSE }, payload)));
            assert.deepEqual(main.takePromptResult(id), { value: 'yes' });
        }
    } finally {
        delete require.cache[mainPath];
        Module._load = originalLoad;
        if (originalPort === undefined) delete process.env.FRAY_ENGINE_PORT;
        else process.env.FRAY_ENGINE_PORT = originalPort;
    }
});

for (const rendererResponds of [true, false]) test(
    `Electron main sends quit independently and ${rendererResponds ? 'accepts renderer shutdown' : 'forces a hung renderer closed'}`,
    { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const app = new EventEmitter();
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    app.whenReady = () => Promise.resolve();
    let resolveQuit;
    let quitCalled = false;
    const quitFinished = new Promise((resolve) => { resolveQuit = resolve; });
    app.quit = () => {
        quitCalled = true;
        app.emit('before-quit', { preventDefault() {} });
        resolveQuit();
    };
    let windowOptions;
    let windowUrl;
    let win;
    class BrowserWindow extends EventEmitter {
        constructor(options) {
            super();
            win = this;
            windowOptions = options;
            this.webContents = new EventEmitter();
            this.sent = [];
            this.webContents.send = (...args) => this.sent.push(args);
        }
        isDestroyed() { return this.destroyed === true; }
        destroy() { this.destroyed = true; this.emit('closed'); }
        setWindowButtonVisibility() {}
        loadURL(url) { windowUrl = url; }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const originalInfo = log.electronInfo;
    let resolveIncoming;
    const incomingLogged = new Promise((resolve) => { resolveIncoming = resolve; });
    log.electronInfo = (format, ...args) => {
        if (format.startsWith('Received frame:') && args[4] === '99') resolveIncoming(args);
        originalInfo(format, ...args);
    };
    process.env.FRAY_ENGINE_PORT = String(server.address().port);
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain,
            Menu: { buildFromTemplate: (menu) => menu, setApplicationMenu() {} },
        };
        return originalLoad.call(this, request, ...args);
    };
    try {
        delete require.cache[require.resolve(path.join(mainDirectory, 'main'))];
        require(path.join(mainDirectory, 'main'));
    } finally {
        Module._load = originalLoad;
        if (originalPort === undefined) delete process.env.FRAY_ENGINE_PORT;
        else process.env.FRAY_ENGINE_PORT = originalPort;
    }
    const [socket] = await connection;
    if (!process.env.FRAY_TEST_ELECTRON_MAIN)
        assert.equal(require.resolve('../Electron'), require.resolve(path.join(mainDirectory, 'main')));
    assert.equal(windowOptions.webPreferences.preload, path.join(mainDirectory, 'preload.js'));
    assert.equal(fs.existsSync(windowOptions.webPreferences.preload), true);
    assert.equal(windowUrl, 'http://localhost:5173');
    let data = Buffer.alloc(0);
    const frames = [];
    let resolveFirst;
    const firstFrame = new Promise((resolve) => { resolveFirst = resolve; });
    let resolveFrames;
    const complete = new Promise((resolve) => { resolveFrames = resolve; });
    socket.on('data', (chunk) => {
        data = Buffer.concat([data, chunk]);
        while (data.length >= message.PREFIX_SIZE) {
            const prefix = message.decodePrefix(data);
            const size = message.PREFIX_SIZE + prefix.length;
            if (data.length < size) break;
            frames.push(message.parseFrame(data.subarray(0, size)));
            data = data.subarray(size);
            if (frames.length === 2) resolveFirst();
            if (frames.at(-1).prefix.commandId === message.Command.COMMAND_QUIT) resolveFrames();
        }
    });
    try {
        await firstFrame;
        // On connecting, Main announces itself and asks everyone else to do the same.
        assert.deepEqual(frames.map((f) => [f.prefix.commandId, f.prefix.destinationKind]), [
            [message.Command.COMMAND_READY, BROADCAST],
            [message.Command.COMMAND_REQUEST_READY, BROADCAST],
        ]);
        assert.equal(frames[0].header.senderName, 'Electron Main');
        ipcMain.emit('fray:renderer-state', { sender: win.webContents },
            { state: 'ready', threads: ['renderer-messages'] });
        assert.equal(win.sent.length, 0);
        const fromRenderer = (commandId, destinationKind) => new Uint8Array(message.buildFrame({
            destinationKind, senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, commandId,
        }, { senderName: 'Electron Renderer', messageId: 5 }));
        ipcMain.emit('fray:frame', { sender: win.webContents },
            fromRenderer(message.Command.COMMAND_READY, BROADCAST));
        // Main answers the renderer's READY without sending an application test frame.
        await waitUntil(() => win.sent.length === 1, 'Main READY to the renderer');
        const toRenderer = win.sent.map(([, bytes]) => message.decodePrefix(Buffer.from(bytes)).commandId).sort();
        assert.deepEqual(toRenderer, [message.Command.COMMAND_READY]);
        // The renderer's broadcast reaches the Engine too, but is not echoed back to the renderer.
        await waitUntil(() => frames.some((f) => f.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER),
            'the renderer broadcast at the Engine');
        assert.equal(win.sent.length, 1);
        assert.equal(frames.some((f) => f.prefix.commandId === message.Command.COMMAND_TEST), false,
            'Main does not send startup test frames.');
        socket.write(message.buildFrame({
            destinationKind: BROADCAST,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            commandId: message.Command.COMMAND_READY,
        }, { senderName: 'Engine', messageId: 98 }));
        await waitUntil(() => frames.some((f) => f.prefix.commandId === message.Command.COMMAND_READY &&
            f.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
            f.prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE), 'Main READY to the Engine');
        assert.equal(frames.some((f) => f.prefix.commandId === message.Command.COMMAND_TEST), false);
        const fromEngine = message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            commandId: message.Command.COMMAND_TEST,
        }, { senderName: 'Engine', messageId: 99 }, Buffer.from('hi'));
        socket.write(fromEngine);
        const logged = await incomingLogged;
        assert.equal(logged[1], 'Engine');
        app.emit('before-quit', { preventDefault() {} });
        assert.equal(win.sent.at(-1)[0], 'fray:shutdown');
        await complete;
        assert.equal(frames.at(-1).prefix.commandId, message.Command.COMMAND_QUIT);
        assert.equal(frames.at(-1).payload.length, 0);
        assert.equal(quitCalled, false, 'Main gives Renderer time to stop.');
        if (rendererResponds) {
            ipcMain.emit('fray:renderer-state', { sender: win.webContents },
                { state: 'stopped', threads: ['renderer-messages'] });
            assert.equal(quitCalled, false);
            ipcMain.emit('fray:renderer-state', { sender: win.webContents },
                { state: 'stopped', threads: [] });
        }
        await quitFinished;
        assert.equal(win.isDestroyed(), !rendererResponds);
    } finally {
        log.electronInfo = originalInfo;
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('uint64 header fields are preserved beyond JavaScript safe integers', () => {
    const source = message.buildFrame({
        destinationKind: 1,
        senderKind: 3,
    }, {
        messageId: { low: -1, high: -1, unsigned: true },
        timestamp: { low: -1, high: -1, unsigned: true },
    });
    const parsed = message.parseFrame(source);
    assert.equal(parsed.header.messageId, '18446744073709551615');
    assert.equal(parsed.header.timestamp, '18446744073709551615');
});

test('Electron log timestamps use three-digit milliseconds', () => {
    const OriginalDate = global.Date;
    const originalConsoleLog = console.log;
    let output;
    global.Date = class extends OriginalDate {
        constructor() { super(2024, 0, 1, 12, 34, 56, 7); }
    };
    console.log = (line) => { output = line; };
    try {
        log.electronInfo('test');
        assert.match(output, /^\[12:34:56\.007\]/);
    } finally {
        global.Date = OriginalDate;
        console.log = originalConsoleLog;
    }
});
