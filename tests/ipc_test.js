const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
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
const { encodeQueueHealth, parseHealthReport } = require(path.join(mainDirectory, 'shared/health'));
const { neighborKey } = require(path.join(mainDirectory, 'shared/neighbor_key'));
const { receiptDue } = require(path.join(mainDirectory, 'shared/receipt'));
const { MAIN_WINDOW_ID } = require(path.join(mainDirectory, 'shared/window_ids'));
const log = require(path.join(mainDirectory, 'log_functions'));

/** Builds a test frame, selecting the message category for readiness. @param operationId Operation identifier. @param payload Frame body. @param id Sender-local message ID. @param destination Destination process kind. @param flags Header flags; 3 keeps the frame out of the log and Console, so Main delivers it without sending it through the Engine. @returns Encoded frame. */
function frame(operationId, payload = Buffer.alloc(0), id = 1, destination = message.ProcessKind.PROCESS_KIND_ENGINE, flags = 0) {
    return message.buildFrame({
        destinationKind: destination,
        senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
        operationId,
        category: operationId === message.MessageNotice.MSG_READY
            ? message.MessageCategory.MESSAGE_CATEGORY_MESSAGE : message.MessageCategory.MESSAGE_CATEGORY_COMMAND,
    }, {
        protocolVersion: 0,
        messageId: id,
        timestamp: 12345,
        senderName: 'Electron Main',
        destinationName: 'Engine',
        flags,
        payloadType: operationId === message.Command.COMMAND_QUIT
            ? message.PayloadType.PAYLOAD_TYPE_NONE : message.PayloadType.PAYLOAD_TYPE_CUSTOM,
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
    const options = { destination: message.ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_TEST,
        destinationId: 7, targetProject: 'Project', ttlMs: 5000,
        payload: Buffer.from('hello'), payloadType: message.PayloadType.PAYLOAD_TYPE_JSON };
    const frame = message.parseFrame(main.build(options));
    assert.equal(frame.prefix.senderKind, sender);
    assert.equal(frame.prefix.version, 0);
    assert.equal(frame.header.protocolVersion, 0);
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
    assert.throws(() => main.build({ destination: 1, operation: 1, payload: Buffer.from('x') }),
        /explicit payload type/);
});

test('frame builders stamp and validate sender instance IDs', () => {
    const sender = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    const loading = createFrameBuilder(sender, 1, message.buildFrame, message.processName, 0);
    const main = createFrameBuilder(sender, 1, message.buildFrame, message.processName, 1);
    const options = { destination: message.ProcessKind.PROCESS_KIND_ENGINE, operation: message.Command.COMMAND_TEST };
    const loadingFrame = message.parseFrame(loading.build(options));
    const mainFrame = message.parseFrame(main.build(options));
    assert.equal(loadingFrame.prefix.senderId, 0);
    assert.equal(mainFrame.prefix.senderId, 1);
    assert.equal(loadingFrame.header.messageId, mainFrame.header.messageId);
    assert.throws(() => createFrameBuilder(sender, 1, message.buildFrame, message.processName, -1), /senderId/);
    assert.throws(() => createFrameBuilder(sender, 1, message.buildFrame, message.processName, 0x100000000), /senderId/);
});

test('health queue destinations retain their renderer instance IDs', () => {
    const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    const queues = encodeQueueHealth([{ destination: neighborKey(renderer, 1), depth: 2, oldestAgeMs: 42 }]);
    const report = message.HealthReport.fromObject({ processedCount: 0, progressAgeMs: 0, heartbeat: 1, queues });
    const decoded = message.HealthReport.toObject(message.HealthReport.decode(message.HealthReport.encode(report).finish()),
        { defaults: true, longs: String });
    assert.deepEqual(parseHealthReport(decoded).queues, [{
        destination: neighborKey(renderer, 1), depth: '2', oldestAgeMs: '42',
    }]);
});

test('frame builders validate multicast recipients', () => {
    const builder = createFrameBuilder(message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN, 1, message.buildFrame, message.processName);
    const destination = message.ProcessKind.PROCESS_KIND_MULTICAST;
    const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    const recipients = [{ kind: renderer, id: 0 }, { kind: renderer, id: 1 }];
    const options = { destination, operation: message.Command.COMMAND_TEST, recipients };
    assert.deepEqual(message.parseFrame(builder.build(options)).header.recipients, recipients);
    assert.throws(() => builder.build({ ...options, recipients: [] }), /at least one/);
    assert.throws(() => builder.build({ ...options, recipients: [recipients[0], recipients[0]] }), /Duplicate/);
    assert.throws(() => builder.build({ ...options, destinationId: 1 }), /destination ID/);
    assert.throws(() => builder.build({ ...options, destination: renderer }), /multicast destination/);
});

test('multicast receipts are due only for addressed tracked instances', () => {
    const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    const incoming = message.parseFrame(message.buildFrame({
        senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
        destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
        operationId: message.Command.COMMAND_TEST, uid: '12'.repeat(16),
    }, { recipients: [{ kind: renderer, id: 1 }] }));
    assert.ok(receiptDue(incoming.prefix, incoming.header, renderer, false, message.TRACKING, 1));
    assert.equal(receiptDue(incoming.prefix, incoming.header, renderer, false, message.TRACKING, 0), null);
    const logPrefix = { ...incoming.prefix, operationId: message.Command.COMMAND_LOG_ENTRY };
    assert.equal(receiptDue(logPrefix, incoming.header, renderer, false, message.TRACKING, 1), null);
    assert.equal(receiptDue(incoming.prefix, { ...incoming.header, flags: 3 }, renderer, false, message.TRACKING, 1), null);
});

test('Main fans out one multicast frame using independent renderer queues', { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const client = new IPCManager('127.0.0.1', server.address().port, new ThreadManager());
    const connected = once(client, 'connected');
    const [socket] = await connection;
    const sentToEngine = collectFrames(socket);
    const delivered = [];
    const local = [];
    const uid = 'ab'.repeat(16);
    const expiredUid = 'ef'.repeat(16);
    let expiredDelivered = false;
    client.on('renderer-frame', (bytes, _broadcast, id) => {
        const frame = message.parseFrame(Buffer.from(bytes));
        if (frame.prefix.uid === uid) delivered.push({ id, frame });
        if (frame.prefix.uid === expiredUid) expiredDelivered = true;
    });
    client.on('message', (incoming) => local.push(incoming));
    const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
    const main = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
    const engine = message.ProcessKind.PROCESS_KIND_ENGINE;
    const ready = (kind, id, destination) => message.buildFrame({
        senderKind: kind, senderId: id, destinationKind: destination,
        operationId: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
    }, { messageId: 1 });
    try {
        await connected;
        socket.write(ready(engine, 0, main));
        await waitUntil(() => client.connected && sentToEngine.length > 0, 'Engine connection');
        client.routeRendererFrame(ready(renderer, 0, main));
        await waitUntil(() => local.some((item) => item.prefix.senderKind === renderer && item.prefix.senderId === 0),
            'loading renderer readiness');
        const recipients = [{ kind: main, id: 0 }, { kind: renderer, id: 0 }, { kind: renderer, id: 1 }];
        const multicast = message.buildFrame({
            senderKind: engine, destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
            operationId: message.Command.COMMAND_TEST, uid,
        }, { messageId: 45, recipients, ttlMs: 2000 });
        socket.write(multicast);
        await waitUntil(() => delivered.length === 1 && local.some((item) => item.prefix.uid === uid), 'first multicast deliveries');
        assert.equal(delivered[0].id, 0);
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(delivered.length, 1);
        client.routeRendererFrame(ready(renderer, 1, main));
        await waitUntil(() => delivered.length === 2, 'second renderer multicast delivery');
        assert.deepEqual(delivered.map((item) => item.id), [0, 1]);
        assert.ok(delivered.every((item) => item.frame.prefix.uid === uid));
        await waitUntil(() => sentToEngine.some((item) => item.prefix.operationId === message.MessageNotice.MSG_RECEIPT),
            'Main multicast receipt');
        const receipt = sentToEngine.find((item) => item.prefix.operationId === message.MessageNotice.MSG_RECEIPT);
        assert.equal(message.Receipt.decode(receipt.payload).uid, uid);

        const outgoing = message.buildFrame({
            senderKind: main, destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
            operationId: message.Command.COMMAND_TEST,
        }, { messageId: 46, recipients });
        client.send(outgoing);
        await waitUntil(() => sentToEngine.some((item) => item.header.messageId === '46'), 'outgoing multicast at Engine');
        assert.equal(sentToEngine.filter((item) => item.header.messageId === '46').length, 1);
        assert.equal(delivered.length, 2);

        socket.write(message.buildFrame({
            senderKind: engine, destinationKind: message.ProcessKind.PROCESS_KIND_MULTICAST,
            operationId: message.Command.COMMAND_TEST, uid: expiredUid,
        }, { messageId: 47, recipients: [{ kind: renderer, id: 2 }], ttlMs: 50 }));
        await new Promise((resolve) => setTimeout(resolve, 150));
        client.routeRendererFrame(ready(renderer, 2, main));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(expiredDelivered, false);
    } finally {
        await client.close();
        socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('Main preserves routing UIDs and rejects malformed UID input', () => {
    const uid = '00112233445566778899aabbccddeeff';
    const prefix = { destinationKind: 1, senderKind: 3, operationId: 1, uid };
    const decoded = message.parseFrame(message.buildFrame(prefix, { messageId: 1 }, Buffer.from('body')));
    assert.equal(decoded.prefix.uid, uid);
    assert.equal(decoded.payload.toString(), 'body');
    assert.equal(message.parseFrame(message.buildFrame({ destinationKind: 1, senderKind: 3 }, {})).prefix.uid,
        '00000000000000000000000000000000');
    assert.throws(() => message.buildFrame({ ...prefix, uid: 'invalid' }, {}), /UID/);
});

test('message categories separate readiness from commands with overlapping identifiers', () => {
    const notice = message.parseFrame(message.buildFrame({
        destinationKind: 1, senderKind: 3, operationId: message.Command.COMMAND_QUIT,
        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
    }, {})).prefix;
    assert.equal(message.isCommand(notice, message.Command.COMMAND_QUIT), false);
    assert.equal(message.isControl(notice), false);
    const ready = message.parseFrame(message.buildFrame({
        destinationKind: 1, senderKind: 3, operationId: message.MessageNotice.MSG_READY,
        category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
    }, {})).prefix;
    assert.equal(message.isNotice(ready, message.MessageNotice.MSG_READY), true);
    assert.equal(message.isControl(ready), true);
    assert.throws(() => message.encodePrefix({ destinationKind: 1, senderKind: 3, length: 0, headerLength: 0, category: 2 }),
        /category/);
    const malformed = message.encodePrefix({ destinationKind: 1, senderKind: 3, length: 0, headerLength: 0 });
    malformed[39] = 2;
    assert.throws(() => message.decodePrefix(malformed), /category/);
    assert.throws(() => message.buildFrame({ destinationKind: 1, senderKind: 3 },
        { protocolVersion: 1 }), /protocol version/);
    const invalidVersion = Buffer.concat([
        message.encodePrefix({ destinationKind: 1, senderKind: 3, length: 2, headerLength: 2 }),
        Buffer.from([8, 1]),
    ]);
    assert.throws(() => message.parseFrame(invalidVersion), /protocol version/);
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
        const fromEngine = (operationId, payload) => {
            const built = frame(operationId, payload, 1, destination);
            built[6] = message.ProcessKind.PROCESS_KIND_ENGINE;
            return built;
        };
        const first = fromEngine(1, data);
        const unsupported = Buffer.concat([
            message.encodePrefix({ destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN,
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
        assert.deepEqual(received.map((item) => item.prefix.operationId), [1, 2, 3]);
        assert.deepEqual(received[0].payload, data);
        assert.equal(received[0].header.senderName, 'Electron Main');
        assert.equal(received[1].payload.length, 0);
        assert.equal(received[2].payload.toString(), 'end');
        assert.deepEqual(routingErrors, ['Cannot route message: unsupported destination kind=2 id=7.']);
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
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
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
    const forwardedLogs = [];
    log.setSink((level, text, consoleVisible) => forwardedLogs.push({ level, text, consoleVisible }));
    client.router.on('message', (event) => {
        if (event.type === 'log') logs.push(event);
    });
    try {
        await connected;
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('before disconnect'), 101));
        await waitUntil(() => logs.some((event) => event.message.includes('Engine is not ready')), 'queued Engine message');
        assert.ok(logs.some((event) => event.message.includes('Engine is not ready') && event.logOnly));
        assert.ok(forwardedLogs.some((entry) => entry.text.includes('Engine is not ready') && !entry.consoleVisible));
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
            operationId: message.Command.COMMAND_TEST,
        }, { messageId: 103, ttlMs: 50, payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM },
        Buffer.from('expired')));

        const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
        const main = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
        const rendererFrame = (operationId) => message.buildFrame({
            senderKind: renderer, destinationKind: main, operationId,
            category: operationId === message.MessageNotice.MSG_READY
                ? message.MessageCategory.MESSAGE_CATEGORY_MESSAGE : message.MessageCategory.MESSAGE_CATEGORY_COMMAND,
        // Flags 3 keep these out of the log and Console, so Main delivers them itself instead of sending them through the Engine.
        }, { messageId: 1, flags: 3 });
        const ready = once(client, 'peer-ready');
        client.routeRendererFrame(rendererFrame(message.MessageNotice.MSG_READY));
        assert.equal((await ready)[0], renderer);

        const receivedByRenderer = once(client, 'renderer-frame');
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('to renderer'), 2, renderer, 3));
        const [rendererBytes] = await receivedByRenderer;
        assert.equal(message.parseFrame(Buffer.from(rendererBytes)).payload.toString(), 'to renderer');

        const secondWindowFrames = [];
        const collectWindowFrame = (bytes) => secondWindowFrames.push(message.parseFrame(Buffer.from(bytes)));
        client.on('renderer-frame', collectWindowFrame);
        client.send(message.buildFrame({
            senderKind: main, destinationKind: renderer, destinationId: 1,
            operationId: message.Command.COMMAND_TEST,
        }, { messageId: 3, flags: 3 }));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(secondWindowFrames.length, 0);
        const secondReady = once(client, 'peer-ready');
        const secondReadyMessage = once(client, 'message');
        client.routeRendererFrame(message.buildFrame({
            senderKind: renderer, senderId: 1, destinationKind: main,
            operationId: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 1, flags: 3 }));
        assert.deepEqual(await secondReady, [renderer, 1]);
        await secondReadyMessage;
        await waitUntil(() => secondWindowFrames.length === 1, 'second renderer queue');
        assert.equal(secondWindowFrames[0].prefix.destinationId, 1);
        client.off('renderer-frame', collectWindowFrame);

        const receivedByMain = once(client, 'message');
        client.routeRendererFrame(rendererFrame(message.Command.COMMAND_TEST));
        assert.equal((await receivedByMain)[0].prefix.operationId, message.Command.COMMAND_TEST);

        await new Promise((resolve) => setTimeout(resolve, 200));
        const reconnected = once(client, 'connected');
        const nextConnection = once(server, 'connection');
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        [socket] = await nextConnection;
        await reconnected;
        const frames = collectFrames(socket);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(frames.some((item) => item.prefix.operationId === message.Command.COMMAND_TEST), false);
        const readyEngine = once(client, 'peer-ready');
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 104 }));
        assert.equal((await readyEngine)[0], message.ProcessKind.PROCESS_KIND_ENGINE);
        await waitUntil(() => frames.filter((item) => item.prefix.operationId === message.Command.COMMAND_TEST).length === 2,
            'queued messages after Engine readiness');
        assert.deepEqual(frames.filter((item) => item.prefix.operationId === message.Command.COMMAND_TEST)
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
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 106 }));
        await waitUntil(() => retriedFrames.some((item) => item.header.messageId === '105'),
            'message queued after ready Engine disconnected');
    } finally {
        log.setSink(undefined);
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
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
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

test('Engine help and version print information and exit before startup', { timeout: 10000 }, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fray-engine-flags-'));
    const executable = path.join(directory, 'engine');
    try {
        fs.copyFileSync(process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine'), executable);
        fs.chmodSync(executable, 0o755);
        const header = fs.readFileSync(path.join(__dirname, '../Engine/main.hpp'), 'utf8');
        const buildName = header.match(/^inline constexpr const char\s*\*\s*BUILD_NAME = "([^"]+)";$/m)[1];
        const version = ['MAJOR', 'MINOR', 'BUG'].map((part) =>
            header.match(new RegExp(`^inline constexpr int APPLICATION_VERSION_${part} = (\\d+);$`, 'm'))[1]).join('.');
        for (const args of [['--help'], ['--version'], ['--version', '--help'], ['--no-ui', '--version']]) {
            const engine = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
            let output = '';
            let stderr = '';
            engine.stdout.on('data', (data) => { output += data.toString(); });
            engine.stderr.on('data', (data) => { stderr += data.toString(); });
            const [code, signal] = await once(engine, 'close');
            assert.equal(signal, null);
            assert.equal(code, 0, stderr);
            if (args.includes('--help')) {
                assert.match(output, /Usage: engine \[options\]/);
                assert.deepEqual(output.match(/^  --[\w-]+/gm)?.map((flag) => flag.trim()),
                    ['--help', '--version', '--no-ui']);
                assert.ok(!output.includes(`${buildName} ${version}`));
            } else {
                assert.ok(output.includes(`${buildName} ${version}\n`));
            }
        }
        assert.deepEqual(fs.readdirSync(directory), ['engine']);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('Engine shuts down when startup state or style data cannot load', { timeout: 15000 }, async () => {
    const cases = [
        { blocked: ['Fray.sqlite'], error: /Cannot open the application database; Engine startup stopped/, server: false },
        { blocked: ['Fray Styles', '01 Basic Components', 'fray_native_component_variants.json'],
            error: /Cannot load application style file: destination is not a regular file/, server: true },
        { blocked: ['Fray Styles', '01 Basic Components', 'fray_window_sizes.json'],
            error: /Cannot load application style file: destination is not a regular file/, server: true },
    ];
    for (const scenario of cases) {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fray-engine-style-failure-'));
        const executable = path.join(directory, 'engine');
        let engine;
        try {
            fs.copyFileSync(process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine'), executable);
            fs.chmodSync(executable, 0o755);
            fs.mkdirSync(path.join(directory, ...scenario.blocked), { recursive: true });
            engine = spawn(executable, [], { stdio: ['ignore', 'pipe', 'pipe'] });
            let output = '';
            engine.stdout.on('data', (data) => { output += data.toString(); });
            engine.stderr.on('data', (data) => { output += data.toString(); });
            const [code, signal] = await once(engine, 'close');
            assert.equal(signal, null, output);
            assert.notEqual(code, 0, output);
            assert.match(output, scenario.error);
            assert.equal(/Constructed server on port \d+\./.test(output), scenario.server, output);
            assert.match(output, /Exiting Engine\./);
            assert.match(output, /Shutting down IPCManager\./);
            assert.doesNotMatch(output, /Spawned npm\./);
        } finally {
            if (engine && engine.exitCode === null && engine.signalCode === null) {
                const exited = once(engine, 'exit');
                engine.kill();
                await exited;
            }
            fs.rmSync(directory, { recursive: true, force: true });
        }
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
    let closingRoot;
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
        client.client.write(frame(message.MessageNotice.MSG_READY, Buffer.alloc(0), 50));
        client.client.write(frame(message.Command.COMMAND_REQUEST_READY, Buffer.alloc(0), 51, BROADCAST));
        await waitUntil(() => engineFrames.some((f) => f.prefix.operationId === message.MessageNotice.MSG_READY), 'the Engine READY reply');
        assert.equal(engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_TEST), false);
        const reply = engineFrames.find((f) => f.prefix.operationId === message.MessageNotice.MSG_READY);
        assert.equal(reply.prefix.destinationKind, message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN);
        assert.equal(reply.prefix.senderKind, message.ProcessKind.PROCESS_KIND_ENGINE);
        assert.equal(reply.prefix.category, message.MessageCategory.MESSAGE_CATEGORY_MESSAGE);
        assert.match(reply.prefix.uid, /^[0-9a-f]{32}$/);
        assert.notEqual(reply.prefix.uid, '00000000000000000000000000000000');

        const schema = require('../Electron/node_modules/protobufjs').loadSync(path.join(__dirname, '../Schemas/fray.proto'));
        const logPageRequest = schema.lookupType('fray.LogPageRequest');
        const logPage = schema.lookupType('fray.LogPage');
        const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
        const logUid = require('node:crypto').randomUUID().replaceAll('-', '');
        const preservedText = `uid-preserved-test-${logUid}`;
        const generatedText = `uid-generated-test-${logUid}`;
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 61 }));
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_PROJECT_CLOSING_REQUEST,
        }, { messageId: 65 }));
        const closingStatuses = schema.lookupType('fray.ProjectClosingStatuses');
        const statusFrames = () => engineFrames.filter((f) =>
            f.prefix.operationId === message.Command.COMMAND_PROJECT_CLOSING_STATUSES);
        await waitUntil(() => statusFrames().length > 0, 'initial project closing snapshot');
        assert.deepEqual(closingStatuses.decode(statusFrames()[0].payload).projects, []);
        // A command to the Engine is added to the Console as already received: nothing else can confirm it.
        const consoleEntry = schema.lookupType('fray.ConsoleEntry');
        const receiptType = schema.lookupType('fray.Receipt');
        const main = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN;
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_TEST,
        }, { messageId: 66, payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM }, Buffer.from('console')));
        const consoleFrames = (operation) => engineFrames.filter((f) => f.prefix.operationId === operation);
        const entriesOf = (operation) => consoleFrames(operation).map((f) => consoleEntry.decode(f.payload));
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) => e.title === 'COMMAND_TEST'),
            'the Console add');
        const direct = entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((e) => e.title === 'COMMAND_TEST');
        assert.match(direct.uid, /^[0-9a-f]{32}$/);
        assert.equal(direct.status, 2);
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_UPDATE).some((e) => e.uid === direct.uid), false);

        // A command for another process is added as pending and relayed with its UID; the destination's MSG_RECEIPT is what
        // makes the Engine tell the Console it arrived. Flags opt a message out of the Console.
        const relayed = (id) => engineFrames.find((f) => f.header.messageId.toString() === String(id) &&
            f.prefix.destinationKind === main);
        const receipt = (uid, flags, id) => client.client.write(message.buildFrame({
            senderKind: main, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_RECEIPT, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: id, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_RECEIPT },
        receiptType.encode(receiptType.fromObject({ uid, flags, sender: renderer, destination: main,
            operation: message.Command.COMMAND_TEST })).finish()));
        const toMain = (id, flags) => client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: main, operationId: message.Command.COMMAND_TEST,
        }, { messageId: id, flags }));
        toMain(71, 2);
        toMain(72, 0);
        await waitUntil(() => relayed(71) && relayed(72), 'relayed commands');
        assert.match(relayed(72).prefix.uid, /^[0-9a-f]{32}$/);
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) => e.uid === relayed(72).prefix.uid),
            'the pending Console add');
        const pending = entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((e) => e.uid === relayed(72).prefix.uid);
        assert.equal(pending.status, 1);
        assert.equal(pending.destination, main);
        receipt(relayed(71).prefix.uid, 2, 73);
        receipt(relayed(72).prefix.uid, 0, 75);
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_UPDATE).some((e) => e.uid === pending.uid),
            'the Console update');
        const updated = entriesOf(message.Command.COMMAND_CONSOLE_UPDATE).find((e) => e.uid === pending.uid);
        assert.equal(updated.status, 2);
        assert.ok(Number(updated.revision) > Number(pending.revision));
        const quiet = relayed(71).prefix.uid;
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) => e.uid === quiet), false);
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_UPDATE).some((e) => e.uid === quiet), false);
        // A receipt for a UID the Engine does not hold is added to the Console as already received, not dropped.
        const unknown = 'cd'.repeat(16);
        receipt(unknown, 0, 76);
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) => e.uid === unknown),
            'the Console add for an unknown receipt');
        const late = entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((e) => e.uid === unknown);
        assert.equal(late.status, 2);
        assert.equal(late.title, 'COMMAND_TEST');
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_UPDATE).some((e) => e.uid === unknown), false);
        // A notification is logged and added to the Console as a notification entry, not as a command.
        const notificationType = schema.lookupType('fray.Notification');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_NOTIFY,
        }, { messageId: 77, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_NOTIFICATION },
        Buffer.from(notificationType.encode(notificationType.fromObject({ severity: 4, title: 'Nothing left to undo',
            description: 'Start of history.' })).finish())));
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) => e.title === 'Nothing left to undo'),
            'the Console add for a notification');
        const notice = entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((e) => e.title === 'Nothing left to undo');
        assert.equal(notice.kind, 2);
        assert.equal(notice.severity, 4);
        assert.equal(notice.detail, 'Start of history.');
        closingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fray-closing-status-'));
        const projectPath = path.join(closingRoot, 'ClosingProject');
        const createRequest = schema.lookupType('fray.ProjectCreateRequest');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CREATE_PROJECT,
        }, { messageId: 67, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST },
        createRequest.encode(createRequest.fromObject({ path: projectPath })).finish()));
        await waitUntil(() => engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_PROJECT_CREATE_RESULT),
            'project creation');
        const createResult = schema.lookupType('fray.ProjectCreateResult').decode(
            engineFrames.find((f) => f.prefix.operationId === message.Command.COMMAND_PROJECT_CREATE_RESULT).payload);
        assert.equal(createResult.status, 1);
        assert.equal(createResult.requestId.toString(), '67');
        const activeProject = schema.lookupType('fray.ActiveProjectChanged');
        const activeProjects = () => engineFrames
            .filter((f) => f.prefix.operationId === message.Command.COMMAND_ACTIVE_PROJECT_CHANGED)
            .map((f) => activeProject.decode(f.payload));
        await waitUntil(() => activeProjects().some((project) => project.path === fs.realpathSync(projectPath) && project.id),
            'active project identity');
        const projectId = activeProjects().find((project) => project.path === fs.realpathSync(projectPath)).id;
        const layoutUid = 'a1'.repeat(16);
        const receiptUid = 'a2'.repeat(16);
        const notificationUid = 'a3'.repeat(16);
        const archiveTargetUid = 'a4'.repeat(16);
        const silentLayoutUid = 'a5'.repeat(16);
        const layout = schema.lookupType('fray.LayoutChanged');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LAYOUT_CHANGED, uid: layoutUid,
        }, { messageId: 801, targetProject: projectPath, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LAYOUT_CHANGED },
        layout.encode(layout.fromObject({ revision: 1, layout: '{}' })).finish()));
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((entry) => entry.uid === layoutUid),
            'project layout Console entry');
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((entry) => entry.uid === layoutUid).source?.id,
            projectId);

        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LAYOUT_CHANGED, uid: archiveTargetUid,
        }, { messageId: 805, targetProject: `${projectPath}.fry`, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LAYOUT_CHANGED },
        layout.encode(layout.fromObject({ revision: 2, layout: '{}' })).finish()));
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((entry) => entry.uid === archiveTargetUid),
            'archive-targeted layout Console entry');
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((entry) => entry.uid === archiveTargetUid).source?.id,
            projectId);

        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LAYOUT_CHANGED, uid: silentLayoutUid,
        }, { messageId: 806, targetProject: projectPath, flags: schema.lookupEnum('fray.MessageFlag').values.MESSAGE_FLAG_NO_CONSOLE,
            payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: message.MessageType.MESSAGE_TYPE_LAYOUT_CHANGED },
        layout.encode(layout.fromObject({ revision: 3, layout: '{}' })).finish()));

        client.client.write(message.buildFrame({
            senderKind: main, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_RECEIPT, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
            uid: receiptUid,
        }, { messageId: 802, targetProject: 'ClosingProject', payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_RECEIPT },
        receiptType.encode(receiptType.fromObject({ uid: layoutUid, sender: renderer, destination: main,
            operation: message.Command.COMMAND_TEST })).finish()));
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_NOTIFY, uid: notificationUid,
        }, { messageId: 803, targetProject: projectId, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_NOTIFICATION },
        notificationType.encode(notificationType.fromObject({ severity: 1, title: 'Project notification' })).finish()));
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((entry) => entry.uid === notificationUid),
            'project notification Console entry');
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_ADD).find((entry) => entry.uid === notificationUid).source?.id,
            projectId);

        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LOG_PAGE_REQUEST,
        }, { messageId: 804, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LOG_PAGE_REQUEST },
        logPageRequest.encode(logPageRequest.fromObject({
            requestId: 804, source: { type: 1, id: projectId }, limit: 1000,
        })).finish()));
        await waitUntil(() => engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_LOG_PAGE &&
            logPage.decode(f.payload).requestId.toString() === '804'), 'project log page');
        const projectPage = logPage.decode(engineFrames.find((f) => f.prefix.operationId === message.Command.COMMAND_LOG_PAGE &&
            logPage.decode(f.payload).requestId.toString() === '804').payload);
        for (const uid of [layoutUid, archiveTargetUid, silentLayoutUid, receiptUid, notificationUid])
            assert.equal(projectPage.entries.find((entry) => entry.uid === uid)?.source?.id, projectId);
        assert.equal(entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((entry) => entry.uid === silentLayoutUid), false);
        const { DatabaseSync } = require('node:sqlite');
        const logFolder = path.join(projectPath, 'logs');
        const logFiles = fs.readdirSync(logFolder).filter((file) => file.endsWith('.sqlite'));
        assert.ok(logFiles.length > 0, 'project log session must exist');
        const database = new DatabaseSync(path.join(logFolder, logFiles[0]), { readOnly: true });
        try {
            const lookup = database.prepare('SELECT source_kind, source_id FROM log WHERE uid = ?');
            for (const uid of [layoutUid, archiveTargetUid, silentLayoutUid, receiptUid, notificationUid])
                assert.deepEqual({ ...lookup.get(uid) }, { source_kind: 1, source_id: projectId },
                    'entry must be stored with its generic project source');
        } finally {
            database.close();
        }
        // The Engine's own commands are stamped, logged and shown like anyone's, pending until the destination confirms.
        await waitUntil(() => entriesOf(message.Command.COMMAND_CONSOLE_ADD).some((e) =>
            e.title === 'COMMAND_PROJECT_CREATE_RESULT' && e.sender === message.ProcessKind.PROCESS_KIND_ENGINE && e.status === 1),
        'the Console add for an Engine command');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CREATE_PROJECT,
        }, { messageId: 68, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST },
        createRequest.encode(createRequest.fromObject({ path: projectPath })).finish()));
        const createResults = () => engineFrames
            .filter((f) => f.prefix.operationId === message.Command.COMMAND_PROJECT_CREATE_RESULT)
            .map((f) => schema.lookupType('fray.ProjectCreateResult').decode(f.payload));
        await waitUntil(() => createResults().some((result) => result.requestId.toString() === '68'),
            'duplicate project response');
        assert.match(createResults().find((result) => result.requestId.toString() === '68').error, /already open/i);
        const missingPath = path.join(closingRoot, 'Missing');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CREATE_PROJECT,
        }, { messageId: 70, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST },
        createRequest.encode(createRequest.fromObject({ path: missingPath, choice: 'PROJECT_SELECT_FOLDER' })).finish()));
        await waitUntil(() => createResults().some((result) => result.requestId.toString() === '70'),
            'failed project-open response');
        assert.match(createResults().find((result) => result.requestId.toString() === '70').error, /no longer exists/i);
        const closeRequest = schema.lookupType('fray.ProjectCloseRequest');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CLOSE_PROJECT,
        }, { messageId: 69, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CLOSE_REQUEST },
        closeRequest.encode(closeRequest.fromObject({ package: false })).finish()));
        await waitUntil(() => statusFrames().length >= 3, 'pending and completed closing snapshots');
        const closing = closingStatuses.decode(statusFrames()[1].payload);
        const finished = closingStatuses.decode(statusFrames()[2].payload);
        assert.equal(closing.projects[0].name, 'ClosingProject');
        assert.equal(closing.projects[0].path, fs.realpathSync(projectPath));
        assert.ok(closing.projects[0].id);
        assert.deepEqual(finished.projects, []);
        assert.ok(BigInt(finished.revision.toString()) > BigInt(closing.revision.toString()));
        const sendLog = (text, uid) => client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LOG_ENTRY, uid,
        }, { messageId: 62, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY },
        message.LogEntry.encode(message.LogEntry.fromObject({ level: 'INF', text })).finish()));
        sendLog(preservedText, logUid);
        sendLog(generatedText);
        const logs = () => engineFrames.filter((f) => f.prefix.operationId === message.Command.COMMAND_LOG_ENTRY &&
            f.prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND)
            .map((f) => message.LogEntry.decode(f.payload));
        await waitUntil(() => logs().some((entry) => entry.text === preservedText) &&
            logs().some((entry) => entry.text === generatedText), 'live identified log entries');
        const preserved = logs().find((entry) => entry.text === preservedText);
        const generated = logs().find((entry) => entry.text === generatedText);
        assert.equal(preserved.uid, logUid);
        assert.match(generated.uid, /^[0-9a-f]{32}$/);
        assert.notEqual(generated.uid, '00000000000000000000000000000000');
        assert.notEqual(generated.uid, logUid);
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LOG_PAGE_REQUEST,
        }, { messageId: 63, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LOG_PAGE_REQUEST },
        logPageRequest.encode(logPageRequest.fromObject({ requestId: 123, limit: 1000 })).finish()));
        await waitUntil(() => engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_LOG_PAGE &&
            logPage.decode(f.payload).requestId.toString() === '123'),
            'identified log history');
        const history = logPage.decode(engineFrames.find((f) => f.prefix.operationId === message.Command.COMMAND_LOG_PAGE &&
            logPage.decode(f.payload).requestId.toString() === '123').payload);
        assert.equal(history.entries.find((entry) => entry.text === preservedText).uid, logUid);
        assert.equal(history.entries.find((entry) => entry.text === generatedText).uid, generated.uid);
        const ipcStart = history.entries.findLast((entry) => entry.text === 'Constructed IPCManager.');
        assert.ok(ipcStart, 'IPC construction must be persisted');
        assert.match(ipcStart.uid, /^[0-9a-f]{32}$/);
        // The application session opens with its divider row, ahead of every other line.
        const sessionStart = history.entries.findLast((entry) => entry.kind === 4 && entry.text === 'Fray');
        const engineStart = history.entries.findLast((entry) => entry.text === 'Starting Engine.');
        assert.ok(sessionStart, 'application session start must be persisted');
        assert.ok(engineStart, 'Engine startup must be persisted');
        assert.ok(BigInt(sessionStart.arrivedUs.toString()) < BigInt(engineStart.arrivedUs.toString()));
        assert.ok(BigInt(engineStart.arrivedUs.toString()) < BigInt(ipcStart.arrivedUs.toString()));

        const heldPath = path.join(closingRoot, 'HeldDuringShutdown');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CREATE_PROJECT,
        }, { messageId: 71, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST },
        createRequest.encode(createRequest.fromObject({ path: heldPath })).finish()));
        await waitUntil(() => createResults().some((result) => result.requestId.toString() === '71'),
            'shutdown test project creation');
        assert.equal(createResults().find((result) => result.requestId.toString() === '71').status, 1);
        fs.mkdirSync(`${heldPath}.fry`);
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CLOSE_PROJECT,
        }, { messageId: 72, targetProject: heldPath, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CLOSE_REQUEST },
        closeRequest.encode(closeRequest.fromObject({ package: true })).finish()));
        const closeResult = schema.lookupType('fray.ProjectCloseResult');
        const closeResults = () => engineFrames
            .filter((f) => f.prefix.operationId === message.Command.COMMAND_PROJECT_CLOSE_RESULT)
            .map((f) => closeResult.decode(f.payload));
        await waitUntil(() => closeResults().some((result) => result.requestId.toString() === '72'),
            'failed package result');
        assert.equal(closeResults().find((result) => result.requestId.toString() === '72').success, false);
        const plainPath = path.join(closingRoot, 'ClosedWithId');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CREATE_PROJECT,
        }, { messageId: 73, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CREATE_REQUEST },
        createRequest.encode(createRequest.fromObject({ path: plainPath })).finish()));
        await waitUntil(() => createResults().some((result) => result.requestId.toString() === '73'),
            'second project creation');
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_CLOSE_PROJECT,
        }, { messageId: 74, targetProject: plainPath, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROJECT_CLOSE_REQUEST },
        closeRequest.encode(closeRequest.fromObject({ package: false })).finish()));
        await waitUntil(() => closeResults().some((result) => result.requestId.toString() === '74'),
            'successful close result');
        const closed = closeResults().find((result) => result.requestId.toString() === '74');
        assert.equal(closed.success, true);
        assert.match(closed.id, /^[0-9a-f-]+$/, 'a successful close must report the project id');
        const resolvedType = schema.lookupType('fray.LogSourceResolved');
        assert.ok(engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_LOG_SOURCE_RESOLVED &&
            resolvedType.decode(f.payload).source.id === closed.id),
        'the opening source must resolve to the stable project source');

        const testFrame = frame(message.Command.COMMAND_TEST, Buffer.alloc(65536, 0x7f), 55);
        client.client.write(testFrame.subarray(0, 5));
        await new Promise((resolve) => setTimeout(resolve, 20));
        const wrongDestination = frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 57);
        wrongDestination[1] = message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN;
        const wrongSender = frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 58);
        wrongSender[6] = message.ProcessKind.PROCESS_KIND_ENGINE_PLUGIN;
        const wrongPayload = message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 61, payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM }, Buffer.from('invalid'));
        const fakeQuit = message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_QUIT, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 60 });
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
            wrongPayload,
            fakeQuit,
            frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 59),
        ]));
        await waitUntil(() => (output.match(/Cannot create project archive/g) || []).length >= 2,
            'failed shutdown close');
        assert.equal(engine.exitCode, null, 'A failed project close must leave the Engine running.');
        await waitUntil(() => statusFrames().some((item) =>
            closingStatuses.decode(item.payload).projects.some((project) => project.path === fs.realpathSync(heldPath))),
        'failed project remains visible during shutdown');
        client.client.write(frame(message.Command.COMMAND_PING, Buffer.alloc(0), 73));
        await waitUntil(() => engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_PONG),
            'Engine remains responsive during shutdown');
        fs.rmdirSync(`${heldPath}.fry`);
        client.client.write(frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 74));
        const [code] = await exit;
        assert.equal(code, 0, output);
        assert.ok(engineFrames.some((f) => f.prefix.operationId === message.Command.COMMAND_QUIT &&
            f.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ENGINE &&
            f.prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
            f.header.payloadType === message.PayloadType.PAYLOAD_TYPE_NONE && f.payload.length === 0),
        'Engine must send Main its independent close command before stopping IPC');
        // The split and combined frames (55, 56) were each received once; the one for another process (57) was not.
        const engineTests = engineFrames.filter((f) => f.prefix.operationId === message.Command.COMMAND_CONSOLE_ADD)
            .map((f) => schema.lookupType('fray.ConsoleEntry').decode(f.payload))
            .filter((e) => e.title === 'COMMAND_TEST' && e.destination === message.ProcessKind.PROCESS_KIND_ENGINE);
        assert.equal(engineTests.length, 3);
        assert.match(output, /Cannot route message: unsupported destination kind=2 id=42/);
        assert.match(output, /Cannot handle protocol message: unknown id=2/);
        assert.match(output, /Invalid message prefix/);
        assert.match(output, /Message processing failed/);
        assert.equal((output.match(/Message processing failed/g) || []).length, 1);
        assert.match(output, /Quit requested by the UI/);
        assert.match(output, /Electron Main is connected to the Engine\./);
    } finally {
        if (client) client.client.destroy();
        if (engine.exitCode === null && engine.signalCode === null) engine.kill();
        if (closingRoot) fs.rmSync(closingRoot, { recursive: true, force: true });
    }
});

test('Console receives a log even when the Engine cannot create its log database', { timeout: 15000 }, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fray-log-failure-'));
    const executable = path.join(directory, 'engine');
    fs.copyFileSync(process.env.FRAY_TEST_ENGINE || path.join(__dirname, '../Engine/build/Darwin/engine'), executable);
    fs.chmodSync(executable, 0o755);
    fs.writeFileSync(path.join(directory, 'logs'), 'not a directory');
    const engine = spawn(executable, ['--no-ui'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exit = once(engine, 'exit');
    let output = '';
    engine.stdout.on('data', (data) => { output += data.toString(); });
    engine.stderr.on('data', (data) => { output += data.toString(); });
    let client;
    try {
        await waitUntil(() => /Constructed server on port (\d+)\./.test(output), 'Engine port');
        const port = Number(output.match(/Constructed server on port (\d+)\./)[1]);
        const frames = [];
        client = new TCPClient('127.0.0.1', port, 1000, 50, {
            onFrame: (incoming) => frames.push(message.parseFrame(incoming)),
        });
        await once(client.client, 'connect');
        client.client.write(frame(message.MessageNotice.MSG_READY, Buffer.alloc(0), 3));
        const renderer = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER;
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_READY, category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { messageId: 1 }));
        const text = 'Console delivery despite log storage failure';
        client.client.write(message.buildFrame({
            senderKind: renderer, senderId: MAIN_WINDOW_ID, destinationKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_LOG_ENTRY, uid: 'a6'.repeat(16),
        }, { messageId: 2, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_LOG_ENTRY },
        message.LogEntry.encode(message.LogEntry.fromObject({ level: 'INF', text })).finish()));
        await waitUntil(() => frames.some((item) => item.prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
            item.prefix.operationId === message.Command.COMMAND_LOG_ENTRY && message.LogEntry.decode(item.payload).text === text),
        'Console entry despite disk failure');
        await waitUntil(() => frames.some((item) => item.prefix.category === message.MessageCategory.MESSAGE_CATEGORY_COMMAND &&
            item.prefix.operationId === message.Command.COMMAND_LOG_ENTRY &&
            message.LogEntry.decode(item.payload).text === 'Starting Engine.'),
        'buffered startup entry despite disk failure');
        await waitUntil(() => output.includes('Cannot open application log session'), 'explicit disk failure');
        client.client.write(frame(message.Command.COMMAND_QUIT));
        const [code] = await exit;
        assert.equal(code, 0, output);
    } finally {
        if (client) client.client.destroy();
        if (engine.exitCode === null && engine.signalCode === null) {
            engine.kill();
            await exit;
        }
        fs.rmSync(directory, { recursive: true, force: true });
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
        client.send(frame(message.Command.COMMAND_TEST, Buffer.from('worker test'), 78, message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(received.some((m) => m.prefix.operationId === message.Command.COMMAND_TEST), false);
        client.send(frame(message.MessageNotice.MSG_READY, Buffer.alloc(0), 77));
        await waitUntil(() => readyPeers.includes(message.ProcessKind.PROCESS_KIND_ENGINE), 'the Engine readiness reply');
        // The Engine answers a newly ready neighbor with its own READY, so the held message is delivered without a request.
        // It is addressed to Main, so it goes to the Engine first, which stamps it and sends it back.
        await waitUntil(() => received.some((m) => m.prefix.operationId === message.Command.COMMAND_TEST &&
            !/^0+$/.test(m.prefix.uid)), 'the queued message to reach the Engine and come back stamped');
        client.send(frame(message.Command.COMMAND_REQUEST_READY, Buffer.alloc(0), 80));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(readyPeers, [message.ProcessKind.PROCESS_KIND_ENGINE]);
        await waitUntil(() => received.some((m) => m.prefix.operationId === message.Command.COMMAND_PING),
            'a periodic Engine PING', 3000);
        await waitUntil(() => received.some((m) => m.prefix.operationId === message.Command.COMMAND_PONG),
            'the Engine health report', 3000);
        const engineHealth = received.find((m) => m.prefix.operationId === message.Command.COMMAND_PONG);
        assert.equal(engineHealth.header.messageType, message.MessageType.MESSAGE_TYPE_HEALTH_REPORT);
        const health = message.HealthReport.toObject(message.HealthReport.decode(engineHealth.payload),
            { defaults: true, longs: String });
        assert.ok(BigInt(health.heartbeat) > 0n);
        assert.doesNotMatch(output, /Sending PING|Received frame: operation=(?:5|6) |Sending health report|Health report from|Health queue /);
        assert.match(output, /Electron Main is connected to the Engine\./);
        const closeStarted = Date.now();
        await client.close(frame(message.Command.COMMAND_QUIT, Buffer.alloc(0), 79));
        const [code] = await exited;
        assert.ok(Date.now() - closeStarted < 5000, 'monitoring timers must not delay shutdown');
        assert.equal(code, 0, output);
        assert.match(output, /Quit requested/);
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
        const unsupportedVersion = Buffer.alloc(message.PREFIX_SIZE);
        unsupportedVersion[0] = 1;
        for (const bad of [unsupportedVersion, Buffer.concat([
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
                operationId: message.Command.COMMAND_TEST,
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

test('Main distinguishes startup readiness probes from failed renderer delivery', async () => {
    const app = new EventEmitter();
    app.setName = () => {};
    app.dock = { setIcon() {} };
    app.whenReady = () => Promise.resolve();
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    let ipc;
    let win;
    class ProbeIPCManager extends EventEmitter {
        constructor() { super(); ipc = this; }
        send() {}
        markNotReady() {}
        forgetNeighbor() {}
    }
    class BrowserWindow extends EventEmitter {
        constructor() {
            super();
            win = this;
            this.webContents = new EventEmitter();
            this.sent = [];
            this.webContents.send = (...args) => this.sent.push(args);
        }
        isDestroyed() { return false; }
        setVibrancy() {}
        setWindowButtonVisibility() {}
        setBackgroundColor() {}
        setMaximumSize() {}
        setMinimumSize() {}
        setResizable() {}
        setHasShadow() {}
        setOpacity() {}
        getSize() { return [1280, 720]; }
        isMaximized() { return false; }
        isMinimized() { return false; }
        isFullScreen() { return false; }
        loadURL() { return Promise.resolve(); }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const originalTitle = process.title;
    const originalWarn = log.electronWarn;
    const originalInfo = log.electronLogOnlyInfo;
    const warnings = [];
    const diagnostics = [];
    const mainPath = require.resolve(path.join(mainDirectory, 'main'));
    log.electronWarn = (...args) => warnings.push(args);
    log.electronLogOnlyInfo = (...args) => diagnostics.push(args);
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain, nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
            Menu: { buildFromTemplate: (menu) => menu, setApplicationMenu() {} },
        };
        if (request === './ipc_manager.js' && args[0]?.filename === mainPath) return { IPCManager: ProbeIPCManager };
        return originalLoad.call(this, request, ...args);
    };
    process.env.FRAY_ENGINE_PORT = '12345';
    try {
        delete require.cache[mainPath];
        require(mainPath);
        await Promise.resolve();
        ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_LAUNCH,
        }, { payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
        message.WindowTarget.encode(message.WindowTarget.fromObject({ windowId: 1, styleRegistry: '{"version":1,"variants":[]}', windowSizes: '{}' })).finish())));
        assert.ok(win, 'The main window must be created');
        const build = (operationId, senderKind = message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN) =>
            new Uint8Array(message.buildFrame({
                senderKind, destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                destinationId: 1, operationId,
            }, { messageId: 1 }));
        const probe = build(message.Command.COMMAND_REQUEST_READY);
        ipc.emit('renderer-frame', probe, false, 1);
        assert.equal(warnings.length, 0, 'A normal startup probe must not be a warning');
        assert.equal(diagnostics.length, 1, 'A skipped startup probe must remain in the log');
        ipc.emit('renderer-frame', build(message.Command.COMMAND_TEST), false, 1);
        ipc.emit('renderer-frame', build(message.Command.COMMAND_REQUEST_READY, message.ProcessKind.PROCESS_KIND_ENGINE), false, 1);
        assert.equal(warnings.length, 2, 'Other undelivered frames must still be reported');
        ipcMain.emit('fray:renderer-state', { sender: win.webContents }, { state: 'ready', threads: ['renderer-messages'] });
        ipc.emit('renderer-frame', probe, false, 1);
        assert.equal(win.sent.length, 1, 'A ready renderer must receive the probe');
    } finally {
        delete require.cache[mainPath];
        Module._load = originalLoad;
        log.electronWarn = originalWarn;
        log.electronLogOnlyInfo = originalInfo;
        log.setSink(undefined);
        process.title = originalTitle;
        if (originalPort === undefined) delete process.env.FRAY_ENGINE_PORT;
        else process.env.FRAY_ENGINE_PORT = originalPort;
    }
});

test('frames over the maximum size are refused when built or parsed', () => {
    const header = { messageId: 1, senderName: 'Test' };
    assert.throws(() => message.buildFrame({ destinationKind: 1, senderKind: 3 }, header,
        Buffer.alloc(message.MAX_FRAME_LENGTH)), /maximum/);
    assert.throws(() => message.decodePrefix(message.encodePrefix({ destinationKind: 1, senderKind: 3,
        length: message.MAX_FRAME_LENGTH + 1, headerLength: 1 })), /maximum/);
});

for (const scenario of ['ready early', 'ready late', 'load failure', 'loading failure', 'shutdown']) test(
    `Main loading window handles ${scenario}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const app = new EventEmitter();
    app.whenReady = () => Promise.resolve();
    app.quit = () => {};
    app.setName = () => {};
    app.dock = { setIcon() {} };
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    let ipc;
    class ProbeIPCManager extends EventEmitter {
        constructor() { super(); ipc = this; this.sent = []; }
        send(bytes) { this.sent.push(message.parseFrame(bytes)); }
        markNotReady() {}
        forgetNeighbor() {}
        close() { return Promise.resolve(); }
    }
    const windows = [];
    const events = [];
    const dialogs = [];
    class BrowserWindow extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.resizableValues = [];
            this.vibrancyValues = [];
            this.size = [options.width, options.height];
            this.sentToRenderer = [];
            this.webContents = new EventEmitter();
            this.webContents.send = (...args) => this.sentToRenderer.push(args);
            windows.push(this);
        }
        isDestroyed() { return this.destroyed === true; }
        destroy() { this.destroyed = true; events.push(this.options.width === 576 ? 'loading closed' : 'main closed'); this.emit('closed'); }
        show() { events.push(this.options.width === 576 ? 'loading shown' : 'main shown'); }
        hide() { events.push(this.options.width === 576 ? 'loading hidden' : 'main hidden'); }
        setWindowButtonVisibility() {}
        setMaximumSize(width, height) {
            const [currentWidth, currentHeight] = this.size;
            const nextWidth = width ? Math.min(width, currentWidth) : currentWidth;
            const nextHeight = height ? Math.min(height, currentHeight) : currentHeight;
            if (nextWidth !== currentWidth || nextHeight !== currentHeight) this.setSize(nextWidth, nextHeight);
        }
        setMinimumSize(width, height) {
            const [currentWidth, currentHeight] = this.size;
            const nextWidth = Math.max(width, currentWidth);
            const nextHeight = Math.max(height, currentHeight);
            if (nextWidth !== currentWidth || nextHeight !== currentHeight) this.setSize(nextWidth, nextHeight);
        }
        setResizable(value) { this.resizableValues.push(value); }
        setHasShadow() {}
        setBackgroundColor() {}
        setVibrancy(value) { this.vibrancyValues.push(value); }
        setOpacity() {}
        setBackgroundMaterial() {}
        getSize() { return this.size; }
        setSize(width, height) { this.size = [width, height]; this.emit('resize'); }
        isMaximized() { return !!this.maximized; }
        isMinimized() { return false; }
        isFullScreen() { return false; }
        loadURL(url) { this.url = url; return Promise.resolve(); }
        loadFile(file) { this.file = file; return Promise.resolve(); }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const mainPath = require.resolve(path.join(mainDirectory, 'main'));
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain, nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
            Menu: { buildFromTemplate: (menu) => menu, setApplicationMenu() {} },
            dialog: { showMessageBox(options) { dialogs.push(options); return new Promise(() => {}); } },
        };
        if (request === './ipc_manager.js' && args[0]?.filename === mainPath)
            return { IPCManager: ProbeIPCManager };
        return originalLoad.call(this, request, ...args);
    };
    process.env.FRAY_ENGINE_PORT = '12345';
    try {
        delete require.cache[mainPath];
        require(mainPath);
        await Promise.resolve();
        assert.equal(windows.length, 0);
        const defaults = require('../Electron/dist-electron/shared/window_settings').defaultWindowSettings;
        const savedWindowSettings = {
            main: { ...defaults, resizable: false, vibrancy: true, width: 1200, height: 700 },
            loading: { ...defaults, resizable: true, vibrancy: false },
        };
        const styleRegistry = JSON.stringify({ version: 1, variants: [], window: savedWindowSettings });
        const windowSizes = scenario === 'ready late'
            ? JSON.stringify({ main: { width: 1100, height: 710 }, loading: { width: 576, height: 336 } }) : '{}';
        const command = (operationId, windowId) => ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId,
        }, { messageId: 1, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
        message.WindowTarget.encode(message.WindowTarget.fromObject({ windowId, styleRegistry, windowSizes })).finish())));
        command(message.Command.COMMAND_WINDOW_LAUNCH, 0);
        command(message.Command.COMMAND_WINDOW_LAUNCH, 1);
        const [loading, main] = windows;
        assert.equal(windows.length, 2);
        assert.equal(loading.options.width, 576);
        assert.equal(loading.options.height, 336);
        assert.equal(loading.options.backgroundColor, '#000000');
        assert.equal(loading.options.show, false);
        assert.equal(main.options.show, false);
        assert.equal(main.options.width, scenario === 'ready late' ? 1100 : 1200);
        assert.equal(main.options.height, scenario === 'ready late' ? 710 : 700);
        if (scenario === 'ready late') {
            ipcMain.emit('fray:renderer-state', { sender: main.webContents }, { state: 'ready', threads: [] });
            assert.deepEqual(main.sentToRenderer, [
                ['fray:window-size', { variant: 'main', width: 1100, height: 710, revision: 1 }],
                ['fray:window-size', { variant: 'loading', width: 576, height: 336, revision: 1 }],
            ]);
        }
        assert.equal(loading.options.resizable, true);
        assert.equal(main.options.resizable, false);
        if (process.platform === 'darwin') {
            assert.equal(loading.options.vibrancy, undefined);
            assert.equal(main.options.vibrancy, 'under-window');
        }
        ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            senderId: 1,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_SETTINGS,
        }, { messageId: 2, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS },
        message.WindowSettings.encode(message.WindowSettings.fromObject({
            settings: JSON.stringify({ windows: { ...savedWindowSettings,
                main: { ...savedWindowSettings.main, resizable: true, vibrancy: false } },
            sizeVersions: { main: 0, loading: 0 } }),
        })).finish())));
        assert.deepEqual(loading.resizableValues, [true]);
        assert.equal(main.resizableValues.at(-1), true);
        if (process.platform === 'darwin') {
            assert.deepEqual(loading.vibrancyValues, [null]);
            assert.equal(main.vibrancyValues.at(-1), null);
        }
        ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            senderId: 1,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_SETTINGS,
        }, { messageId: 3, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS },
        message.WindowSettings.encode(message.WindowSettings.fromObject({
            settings: JSON.stringify({ windows: {
                main: { ...savedWindowSettings.main, resizable: true, vibrancy: false },
                loading: { ...savedWindowSettings.loading, resizable: false, vibrancy: true },
            }, sizeVersions: { main: 0, loading: 0 } }),
        })).finish())));
        assert.deepEqual(main.resizableValues, [false, true]);
        assert.deepEqual(loading.resizableValues, [true, false]);
        if (process.platform === 'darwin') {
            assert.deepEqual(main.vibrancyValues, ['under-window', null]);
            assert.deepEqual(loading.vibrancyValues, [null, 'under-window']);
        }
        if (scenario === 'ready early') {
            loading.setSize(650, 400);
            const sizeFrame = ipc.sent.find((frame) => frame.prefix.operationId === message.Command.COMMAND_WINDOW_SIZES);
            assert.ok(sizeFrame, 'Native resizing must send independent sizes to Engine');
            assert.deepEqual(message.WindowSizes.toObject(message.WindowSizes.decode(sizeFrame.payload), { defaults: true }),
                { mainWidth: 1200, mainHeight: 700, loadingWidth: 650, loadingHeight: 400 });
            assert.deepEqual(main.sentToRenderer, []);
            ipcMain.emit('fray:renderer-state', { sender: main.webContents }, { state: 'ready', threads: [] });
            assert.deepEqual(main.sentToRenderer.at(-1), ['fray:window-size',
                { variant: 'loading', width: 650, height: 400, revision: 1 }]);
            main.maximized = true;
            main.setSize(1900, 1000);
            assert.equal(main.sentToRenderer.length, 1);
            main.maximized = false;
            main.setSize(1100, 650);
            assert.deepEqual(main.sentToRenderer.at(-1), ['fray:window-size',
                { variant: 'main', width: 1100, height: 650, revision: 1 }]);
            const stale = { windows: {
                main: { ...savedWindowSettings.main, width: 900, height: 600 },
                loading: { ...savedWindowSettings.loading, width: 576, height: 336 },
            }, sizeVersions: { main: 0, loading: 0 } };
            ipc.emit('message', message.parseFrame(message.buildFrame({
                senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1,
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                operationId: message.Command.COMMAND_WINDOW_SETTINGS,
            }, { messageId: 4, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
                messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS },
            message.WindowSettings.encode(message.WindowSettings.fromObject({ settings: JSON.stringify(stale) })).finish())));
            assert.deepEqual(main.getSize(), [1100, 650]);
            assert.deepEqual(loading.getSize(), [650, 400]);
            stale.windows.main.width = 1000;
            stale.windows.main.height = 600;
            stale.sizeVersions = { main: 1, loading: 1 };
            ipc.emit('message', message.parseFrame(message.buildFrame({
                senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1,
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                operationId: message.Command.COMMAND_WINDOW_SETTINGS,
            }, { messageId: 5, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
                messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS },
            message.WindowSettings.encode(message.WindowSettings.fromObject({ settings: JSON.stringify(stale) })).finish())));
            assert.deepEqual(main.getSize(), [1000, 600]);
            assert.deepEqual(loading.getSize(), [576, 336]);
            stale.windows.main.minWidth = 1100;
            ipc.emit('message', message.parseFrame(message.buildFrame({
                senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1,
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                operationId: message.Command.COMMAND_WINDOW_SETTINGS,
            }, { messageId: 6, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
                messageType: message.MessageType.MESSAGE_TYPE_WINDOW_SETTINGS },
            message.WindowSettings.encode(message.WindowSettings.fromObject({ settings: JSON.stringify(stale) })).finish())));
            assert.deepEqual(main.getSize(), [1100, 600]);
            assert.deepEqual(main.sentToRenderer.at(-1), ['fray:window-size',
                { variant: 'main', width: 1100, height: 600, revision: 2 }]);
        }
        assert.equal(main.url, 'http://localhost:5173');
        if (scenario === 'loading failure') {
            loading.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
            const failure = ipc.sent.find((frame) => frame.prefix.operationId === message.Command.COMMAND_STARTUP_FAILED);
            assert.ok(failure);
            assert.match(message.StartupFailure.decode(failure.payload).error, /crashed/);
            assert.match(dialogs[0].message, /crashed/);
            assert.equal(loading.isDestroyed(), true);
            return;
        }
        if (scenario === 'ready early') {
            main.emit('ready-to-show');
            assert.equal(ipc.sent.filter((frame) => frame.prefix.operationId === message.Command.COMMAND_MAIN_FRAME_READY).length, 1);
        }
        if (scenario === 'load failure') {
            main.webContents.emit('did-fail-load', {}, -1, 'test failure', main.url, true);
            const failure = ipc.sent.find((frame) => frame.prefix.operationId === message.Command.COMMAND_STARTUP_FAILED);
            assert.ok(failure);
            assert.match(message.StartupFailure.decode(failure.payload).error, /test failure/);
            main.emit('ready-to-show');
            assert.equal(ipc.sent.some((frame) => frame.prefix.operationId === message.Command.COMMAND_MAIN_FRAME_READY), false);
        }
        if (scenario === 'shutdown') {
            ipc.emit('message', message.parseFrame(message.buildFrame({
                senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                operationId: message.Command.COMMAND_QUIT,
            }, { messageId: 1 })));
            t.mock.timers.tick(1000);
            assert.equal(loading.isDestroyed(), true);
            main.emit('ready-to-show');
            t.mock.timers.tick(4000);
            assert.equal(events.includes('main shown'), false);
            return;
        }
        t.mock.timers.tick(4000);
        assert.equal(loading.isDestroyed(), false);
        assert.deepEqual(events, []);
        command(message.Command.COMMAND_WINDOW_SHOW, 0);
        command(message.Command.COMMAND_WINDOW_HIDE, 0);
        assert.deepEqual(events, ['loading shown', 'loading hidden']);
        events.length = 0;
        ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_CLOSE,
        }, { messageId: 1, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
        message.WindowTarget.encode(message.WindowTarget.fromObject({ windowId: 0 })).finish())));
        assert.equal(loading.isDestroyed(), false);
        command(message.Command.COMMAND_WINDOW_CLOSE, 99);
        assert.equal(loading.isDestroyed(), false);
        command(message.Command.COMMAND_WINDOW_CLOSE, 0);
        t.mock.timers.tick(1000);
        assert.deepEqual(events, ['loading closed']);
        command(message.Command.COMMAND_WINDOW_SHOW, 1);
        if (scenario === 'ready late') {
            assert.deepEqual(events, ['loading closed']);
            main.emit('ready-to-show');
        }
        assert.deepEqual(events, ['loading closed', 'main shown']);
        command(message.Command.COMMAND_WINDOW_SHOW, 1);
        main.emit('ready-to-show');
        assert.deepEqual(events, ['loading closed', 'main shown']);
        command(message.Command.COMMAND_WINDOW_HIDE, 1);
        command(message.Command.COMMAND_WINDOW_SHOW, 1);
        assert.deepEqual(events, ['loading closed', 'main shown', 'main hidden', 'main shown']);
        command(message.Command.COMMAND_WINDOW_CLOSE, 1);
        t.mock.timers.tick(1000);
        assert.equal(main.isDestroyed(), true);
        command(message.Command.COMMAND_WINDOW_LAUNCH, 1);
        assert.equal(windows.length, 3);
        assert.equal(windows[2].options.show, false);
        if (scenario === 'ready early') {
            assert.equal(windows[2].options.width, 1100);
            assert.equal(windows[2].options.height, 600);
        }
    } finally {
        delete require.cache[mainPath];
        Module._load = originalLoad;
        if (originalPort === undefined) delete process.env.FRAY_ENGINE_PORT;
        else process.env.FRAY_ENGINE_PORT = originalPort;
    }
});

test('Style Editor native menu routes clipboard and CSS mode actions to its grid', async () => {
    const app = new EventEmitter();
    app.setName = () => {};
    app.dock = { setIcon() {} };
    app.whenReady = () => Promise.resolve();
    const ipcMain = new EventEmitter();
    ipcMain.handle = () => {};
    let ipc;
    let win;
    let nativeMenu;
    let popupOwner;
    let clipboardText = '12px\n24px';
    const sent = [];
    class ProbeIPCManager extends EventEmitter {
        constructor() { super(); ipc = this; }
        send() {}
        markNotReady() {}
        forgetNeighbor() {}
    }
    class BrowserWindow extends EventEmitter {
        constructor() {
            super();
            win = this;
            this.webContents = new EventEmitter();
            this.webContents.send = (...args) => sent.push(args);
        }
        setWindowButtonVisibility() {}
        setVibrancy() {}
        setBackgroundColor() {}
        setMaximumSize() {}
        setMinimumSize() {}
        setResizable() {}
        setHasShadow() {}
        setOpacity() {}
        getSize() { return [1280, 720]; }
        isMaximized() { return false; }
        isMinimized() { return false; }
        isFullScreen() { return false; }
        loadURL() {}
        loadFile() { return Promise.resolve(); }
        isDestroyed() { return false; }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const originalTitle = process.title;
    const mainPath = require.resolve(path.join(mainDirectory, 'main'));
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain,
            nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
            clipboard: {
                writeText: (text) => { clipboardText = text; },
                readText: () => Promise.resolve(clipboardText),
            },
            Menu: {
                buildFromTemplate: (items) => ({ popup: ({ window }) => { nativeMenu = items; popupOwner = window; } }),
                setApplicationMenu() {},
            },
        };
        if (request === './ipc_manager.js' && args[0]?.filename === mainPath)
            return { IPCManager: ProbeIPCManager };
        return originalLoad.call(this, request, ...args);
    };
    process.env.FRAY_ENGINE_PORT = '12345';
    try {
        delete require.cache[mainPath];
        require(mainPath);
        await waitUntil(() => ipc, 'Main property menu initialization');
        ipc.emit('message', message.parseFrame(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_LAUNCH,
        }, { messageId: 1, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
        message.WindowTarget.encode(message.WindowTarget.fromObject({ windowId: 1, styleRegistry: '{"version":1,"variants":[]}', windowSizes: '{}' })).finish())));
        await waitUntil(() => win, 'Property menu window');
        const event = { sender: win.webContents };
        ipcMain.emit('fray:style-property-menu', event, 'grid-menu', '10px\n20px', true, true, false, true);
        assert.equal(popupOwner, win);
        assert.deepEqual(nativeMenu.map((item) => item.label), ['Copy', 'Paste', 'Select All', undefined, 'Edit CSS', 'Reset']);
        assert.equal(nativeMenu[0].enabled, true);
        assert.equal(nativeMenu[1].enabled, true);
        nativeMenu[0].click();
        assert.equal(clipboardText, '10px\n20px');
        clipboardText = '12px\n24px';
        nativeMenu[1].click();
        await waitUntil(() => sent.some((item) => item[2] === 'paste'), 'Native property paste');
        assert.deepEqual(sent.find((item) => item[2] === 'paste'),
            ['fray:style-property-menu-action', 'grid-menu', 'paste', '12px\n24px']);
        nativeMenu[2].click();
        assert.deepEqual(sent.at(-1), ['fray:style-property-menu-action', 'grid-menu', 'select-all', '']);
        nativeMenu[4].click();
        assert.deepEqual(sent.at(-1), ['fray:style-property-menu-action', 'grid-menu', 'toggle-css', '']);
        assert.equal(nativeMenu[5].enabled, true);
        nativeMenu[5].click();
        assert.deepEqual(sent.at(-1), ['fray:style-property-menu-action', 'grid-menu', 'reset', '']);
        ipcMain.emit('fray:style-property-menu', event, 'text-menu', '', false, false, true, false);
        assert.deepEqual(nativeMenu.slice(0, 7).map((item) => item.role || item.type),
            ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectAll']);
        assert.equal(nativeMenu.at(-2).label, 'Use Graphical Control');
        nativeMenu.at(-2).click();
        assert.deepEqual(sent.at(-1), ['fray:style-property-menu-action', 'text-menu', 'toggle-css', '']);
        ipcMain.emit('fray:style-property-menu', event, 'locked-menu', '', false, true, false, false);
        assert.equal(nativeMenu[0].enabled, false);
        assert.equal(nativeMenu[1].enabled, false);
        assert.equal(nativeMenu.at(-1).enabled, false);
        ipcMain.emit('fray:style-property-menu', event, 'color-menu', '#123456', true, true, false, true,
            { id: 'color-field', format: 'rgb' });
        const formats = nativeMenu.at(-1);
        assert.equal(formats.label, 'Color format');
        assert.deepEqual(formats.submenu.map((item) => [item.label, item.checked]),
            [['RGB', true], ['HSL', false]]);
        formats.submenu[1].click();
        assert.deepEqual(sent.at(-1), ['fray:color-field-format', 'color-field', 'hsl']);
        ipcMain.emit('fray:color-field-format-menu', event, 'window-color', 'hsl');
        assert.equal(nativeMenu[0].label, 'Color format');
        nativeMenu[0].submenu[0].click();
        assert.deepEqual(sent.at(-1), ['fray:color-field-format', 'window-color', 'rgb']);
        ipcMain.emit('fray:drag-drop-list-menu', event, 'layer-menu', true, false, false, 'layer');
        assert.deepEqual(nativeMenu.slice(0, 3).map((item) => item.label),
            ['Add layer above', 'Add layer below', undefined]);
        nativeMenu[0].click();
        assert.deepEqual(sent.at(-1), ['fray:drag-drop-list-menu-action', 'layer-menu', 'insert-before']);
        nativeMenu[1].click();
        assert.deepEqual(sent.at(-1), ['fray:drag-drop-list-menu-action', 'layer-menu', 'insert-after']);
        ipcMain.emit('fray:drag-drop-list-menu', event, 'empty-slot', true, true, false, null);
        assert.ok(!nativeMenu.some((item) => item.label === 'Add layer above' || item.label === 'Add layer below'));
        const previousMenu = nativeMenu;
        const previousLog = log.electronError;
        const errors = [];
        log.electronError = (text) => errors.push(text);
        try {
            ipcMain.emit('fray:style-property-menu', { sender: {} }, 'untrusted', 'text', true, true, false, true);
            ipcMain.emit('fray:style-property-menu', event, '', 'text', true, true, false, true);
            ipcMain.emit('fray:style-property-menu', event, 'bad', {}, true, true, false, true);
            ipcMain.emit('fray:style-property-menu', event, 'bad', 'text', true, 'yes', false, true);
            ipcMain.emit('fray:style-property-menu', event, 'bad', 'text', true, true, false, 'yes');
            ipcMain.emit('fray:style-property-menu', event, 'bad', 'text', true, true, false, true,
                { id: 'color-field', format: 'invalid' });
            ipcMain.emit('fray:color-field-format-menu', { sender: {} }, 'color-field', 'hex');
            ipcMain.emit('fray:color-field-format-menu', event, 'color-field', 'hex');
            ipcMain.emit('fray:color-field-format-menu', event, 'color-field', 'invalid');
            ipcMain.emit('fray:drag-drop-list-menu', event, 'bad', true, false, false, 'invalid');
            assert.equal(nativeMenu, previousMenu);
            assert.equal(errors.length, 10);
        } finally { log.electronError = previousLog; }
    } finally {
        delete require.cache[mainPath];
        Module._load = originalLoad;
        log.setSink(undefined);
        process.title = originalTitle;
        if (originalPort === undefined) delete process.env.FRAY_ENGINE_PORT;
        else process.env.FRAY_ENGINE_PORT = originalPort;
    }
});

test('Main prompts survive Engine disconnect and remain available afterwards', async () => {
    const app = new EventEmitter();
    app.setName = () => {};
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
        loadFile() { return Promise.resolve(); }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    const mainPath = require.resolve(path.join(mainDirectory, 'main'));
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain,
            nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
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
        assert.equal(ipc.sent.filter((item) => item.prefix.operationId === message.Command.COMMAND_PROMPT_REQUEST).length, 2);
        for (const id of [first, second]) {
            const payload = message.PromptResponse.encode(message.PromptResponse.fromObject({
                requestId: id, value: 'yes',
            })).finish();
            ipc.emit('message', message.parseFrame(message.buildFrame({
                destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
                senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                senderId: 1,
                operationId: message.Command.COMMAND_PROMPT_RESPONSE,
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
    `Electron main obeys Engine quit and ${rendererResponds ? 'accepts renderer shutdown' : 'forces a hung renderer closed'}`,
    { timeout: 10000 }, async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const connection = once(server, 'connection');
    const app = new EventEmitter();
    app.setName = () => {};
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
        isMaximized() { return false; }
        isMinimized() { return false; }
        isFullScreen() { return false; }
        destroy() { this.destroyed = true; this.emit('closed'); }
        getSize() { return [1280, 720]; }
        setMaximumSize() {}
        setMinimumSize() {}
        setResizable() {}
        setHasShadow() {}
        setBackgroundColor() {}
        setOpacity() {}
        setVibrancy() {}
        setWindowButtonVisibility() {}
        loadURL(url) { windowUrl = url; return Promise.resolve(); }
        loadFile() { return Promise.resolve(); }
    }
    const originalLoad = Module._load;
    const originalPort = process.env.FRAY_ENGINE_PORT;
    process.env.FRAY_ENGINE_PORT = String(server.address().port);
    Module._load = function (request, ...args) {
        if (request === 'electron') return {
            app, BrowserWindow, ipcMain,
            nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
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
            if (frames.at(-1).prefix.operationId === message.Command.COMMAND_QUIT) resolveFrames();
        }
    });
    try {
        await firstFrame;
        // On connecting, Main announces itself and asks everyone else to do the same.
        assert.deepEqual(frames.map((f) => [f.prefix.operationId, f.prefix.destinationKind]), [
            [message.MessageNotice.MSG_READY, BROADCAST],
            [message.Command.COMMAND_REQUEST_READY, BROADCAST],
        ]);
        assert.equal(frames[0].header.senderName, 'Electron Main');
        socket.write(message.buildFrame({
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            operationId: message.Command.COMMAND_WINDOW_LAUNCH,
        }, { messageId: 97, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_WINDOW_TARGET },
        message.WindowTarget.encode(message.WindowTarget.fromObject({ windowId: 1, styleRegistry: '{"version":1,"variants":[]}', windowSizes: '{}' })).finish()));
        await waitUntil(() => win, 'Engine-commanded application window');
        assert.equal(windowOptions.webPreferences.preload, path.join(mainDirectory, 'preload.js'));
        assert.equal(fs.existsSync(windowOptions.webPreferences.preload), true);
        assert.equal(windowUrl, 'http://localhost:5173');
        ipcMain.emit('fray:renderer-state', { sender: win.webContents },
            { state: 'ready', threads: ['renderer-messages'] });
        assert.equal(win.sent.length, 0);
        const fromRenderer = (operationId, destinationKind) => new Uint8Array(message.buildFrame({
            destinationKind, senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1, operationId,
            category: operationId === message.MessageNotice.MSG_READY
                ? message.MessageCategory.MESSAGE_CATEGORY_MESSAGE : message.MessageCategory.MESSAGE_CATEGORY_COMMAND,
        }, { senderName: 'Electron Renderer', messageId: 5 }));
        ipcMain.emit('fray:frame', { sender: win.webContents },
            fromRenderer(message.MessageNotice.MSG_READY, BROADCAST));
        // Main answers the renderer's READY without sending an application test frame.
        await waitUntil(() => win.sent.length === 1, 'Main READY to the renderer');
        const toRenderer = win.sent.map(([, bytes]) => message.decodePrefix(Buffer.from(bytes)).operationId).sort();
        assert.deepEqual(toRenderer, [message.MessageNotice.MSG_READY]);
        // The renderer's broadcast reaches the Engine too, but is not echoed back to the renderer.
        await waitUntil(() => frames.some((f) => f.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER),
            'the renderer broadcast at the Engine');
        assert.equal(win.sent.length, 1);
        assert.equal(frames.some((f) => f.prefix.operationId === message.Command.COMMAND_TEST), false,
            'Main does not send startup test frames.');
        socket.write(message.buildFrame({
            destinationKind: BROADCAST,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.MessageNotice.MSG_READY,
            category: message.MessageCategory.MESSAGE_CATEGORY_MESSAGE,
        }, { senderName: 'Engine', messageId: 98 }));
        await waitUntil(() => frames.some((f) => f.prefix.operationId === message.MessageNotice.MSG_READY &&
            f.prefix.senderKind === message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN &&
            f.prefix.destinationKind === message.ProcessKind.PROCESS_KIND_ENGINE), 'Main READY to the Engine');
        assert.equal(frames.some((f) => f.prefix.operationId === message.Command.COMMAND_TEST), false);
        const fromEngine = message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_TEST, uid: 'ab'.repeat(16),
        }, { senderName: 'Engine', messageId: 99 }, Buffer.from('hi'));
        socket.write(fromEngine);
        // A stamped message addressed to Main is confirmed to the Engine with a receipt carrying its UID.
        await waitUntil(() => frames.some((f) => f.prefix.operationId === message.MessageNotice.MSG_RECEIPT &&
            message.Receipt.decode(f.payload).uid === 'ab'.repeat(16)), 'the receipt for the Engine message');
        app.emit('before-quit', { preventDefault() {} });
        await complete;
        assert.equal(frames.at(-1).prefix.operationId, message.Command.COMMAND_QUIT);
        assert.equal(frames.at(-1).payload.length, 0);
        assert.equal(win.sent.some(([channel]) => channel === 'fray:shutdown'), false,
            'User close must leave Renderer running until an Engine command arrives.');
        socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 100, payloadType: message.PayloadType.PAYLOAD_TYPE_CUSTOM }, Buffer.from('invalid')));
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(win.sent.some(([channel]) => channel === 'fray:shutdown'), false,
            'Invalid Engine commands must not close Renderer.');
        socket.write(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: message.ProcessKind.PROCESS_KIND_ENGINE,
            operationId: message.Command.COMMAND_QUIT,
        }, { messageId: 101 }));
        await waitUntil(() => win.sent.some(([channel]) => channel === 'fray:shutdown'), 'Engine-directed renderer shutdown');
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
