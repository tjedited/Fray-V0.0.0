const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

test('renderer identity is used for local prompts and application-only startup', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, processInstanceName } = await server.ssrLoadModule('/message.ts');
        assert.equal(processInstanceName(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 0), 'Electron Renderer 0 (Loading)');
        assert.equal(processInstanceName(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 1), 'Electron Renderer 1 (Main window)');
        assert.equal(processInstanceName(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 9), 'Electron Renderer 9');
        assert.equal(processInstanceName(ProcessKind.PROCESS_KIND_ENGINE_PLUGIN, 9), 'Engine Plugin 9');
        const mainMessage = require(process.env.FRAY_TEST_ELECTRON_MAIN
            ? path.join(path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN), 'message')
            : '../Electron/dist-electron/message');
        for (const [kind, id] of [[ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 0],
            [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 1], [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 9],
            [ProcessKind.PROCESS_KIND_ENGINE_PLUGIN, 9]])
            assert.equal(mainMessage.processInstanceName(kind, id), processInstanceName(kind, id));
        const frames = [];
        const main = createMessageHandler((frame) => frames.push(parseFrame(frame)), () => {}, undefined, 1);
        main.requestPrompt({ title: 'Choose', buttons: [{ label: 'Yes', value: 'yes' }] });
        assert.equal(frames[0].prefix.senderId, 1);
        assert.equal(frames[0].prefix.destinationId, 1);
        main.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        assert.ok(frames.some((frame) => frame.prefix.operationId === Command.COMMAND_PROJECT_CLOSING_REQUEST));

        frames.length = 0;
        const loading = createMessageHandler((frame) => frames.push(parseFrame(frame)), () => {}, undefined, 0, false);
        loading.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        assert.ok(frames.every((frame) => frame.prefix.senderId === 0));
        assert.ok(frames.every((frame) => frame.prefix.operationId !== Command.COMMAND_PROJECT_CLOSING_REQUEST));
    } finally {
        await server.close();
    }
});

test('renderer queues a log-only diagnostic when its destination is not ready', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    const previousSelf = globalThis.self;
    const events = [];
    const worker = { postMessage: (event) => events.push(event), close() {} };
    globalThis.self = worker;
    try {
        const { buildFrame, parseFrame, Command, ProcessKind } = await server.ssrLoadModule('/message.ts');
        const { LogEntry, MessageCategory, MessageNotice } = await server.ssrLoadModule('/message_schema.ts');
        const { MESSAGE_FLAG_NO_CONSOLE } = await server.ssrLoadModule('/@fs/' +
            path.join(__dirname, '../Electron/shared/receipt.ts'));
        await server.ssrLoadModule('/message_worker.ts');
        worker.onmessage({ data: { type: 'initialize', windowId: 1 } });
        const outgoing = buildFrame({ senderKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1,
            destinationKind: ProcessKind.PROCESS_KIND_ENGINE, operationId: Command.COMMAND_TEST }, {});
        worker.onmessage({ data: { type: 'send', frame: outgoing.buffer } });
        const ready = buildFrame({ senderKind: ProcessKind.PROCESS_KIND_ENGINE,
            destinationKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, destinationId: 1,
            operationId: MessageNotice.MSG_READY, category: MessageCategory.MESSAGE_CATEGORY_MESSAGE }, {});
        worker.onmessage({ data: { type: 'frame', frame: ready.buffer } });
        const diagnostics = events.filter((event) => event.type === 'outgoing')
            .map((event) => parseFrame(new Uint8Array(event.frame)))
            .filter((frame) => frame.prefix.operationId === Command.COMMAND_LOG_ENTRY);
        assert.equal(diagnostics.length, 1);
        assert.equal(diagnostics[0].header.flags & MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_CONSOLE);
        assert.match(LogEntry.decode(diagnostics[0].payload).text, /Engine is not ready; the message is waiting/);
        assert.ok(!events.some((event) => event.type === 'error'));
    } finally {
        worker.onmessage?.({ data: { type: 'shutdown' } });
        if (previousSelf === undefined) delete globalThis.self;
        else globalThis.self = previousSelf;
        await server.close();
    }
});

test('multicast console updates show the observed receipt count', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ConsoleEntry, ConsoleCommandStatus } = await server.ssrLoadModule('/message_schema.ts');
        const { consoleHub } = await server.ssrLoadModule('/console_hub.ts');
        consoleHub.reset();
        const handler = createMessageHandler(() => {}, () => {});
        const recipient = (id) => ({ kind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, id });
        const entry = {
            uid: 'a'.repeat(32), timestampUs: 1, sender: ProcessKind.PROCESS_KIND_ENGINE,
            destination: ProcessKind.PROCESS_KIND_MULTICAST, title: 'COMMAND_TEST',
            recipients: [recipient(0), recipient(1)], receivedCount: 1,
            status: ConsoleCommandStatus.CONSOLE_COMMAND_STATUS_PENDING, revision: 1,
        };
        const prefix = { senderKind: ProcessKind.PROCESS_KIND_ENGINE, operationId: Command.COMMAND_CONSOLE_ADD };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_CONSOLE_ENTRY };
        handler.onMessage({ prefix, header, payload: ConsoleEntry.encode(ConsoleEntry.fromObject(entry)).finish() });
        assert.deepEqual(consoleHub.snapshot().entries[0].receiptProgress, { received: 1, total: 2 });
        handler.onMessage({ prefix: { ...prefix, operationId: Command.COMMAND_CONSOLE_UPDATE }, header,
            payload: ConsoleEntry.encode(ConsoleEntry.fromObject({ ...entry, receivedCount: 2, revision: 2,
                status: ConsoleCommandStatus.CONSOLE_COMMAND_STATUS_RECEIVED })).finish() });
        assert.equal(consoleHub.snapshot().entries[0].status, 'received');
        assert.deepEqual(consoleHub.snapshot().entries[0].receiptProgress, { received: 2, total: 2 });
    } finally {
        await server.close();
    }
});

test('layout changes are logged without Console entries, including history replay', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType } = await server.ssrLoadModule('/message.ts');
        const { LayoutChanged, LogEntry, LogPage, LogEntryKind } = await server.ssrLoadModule('/message_schema.ts');
        const { consoleHub } = await server.ssrLoadModule('/console_hub.ts');
        const { logHub } = await server.ssrLoadModule('/log_hub.ts');
        const { MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_LOG } = await server.ssrLoadModule('/@fs/' +
            path.join(__dirname, '../Electron/shared/receipt.ts'));
        const frames = [];
        const errors = [];
        const handler = createMessageHandler((frame) => frames.push(frame), (error) => errors.push(error));
        handler.sendLayout('/project/path', 7, '{"panels":[]}');
        assert.deepEqual(errors, []);
        assert.equal(frames.length, 1);
        const outgoing = parseFrame(frames[0]);
        assert.equal(outgoing.prefix.operationId, Command.COMMAND_LAYOUT_CHANGED);
        assert.equal(outgoing.header.targetProject, '/project/path');
        assert.equal(outgoing.header.flags & MESSAGE_FLAG_NO_CONSOLE, MESSAGE_FLAG_NO_CONSOLE);
        assert.equal(outgoing.header.flags & MESSAGE_FLAG_NO_LOG, 0);
        const layout = LayoutChanged.decode(outgoing.payload);
        assert.equal(Number(layout.revision), 7);
        assert.equal(layout.layout, '{"panels":[]}');

        const layoutUid = 'a1'.repeat(16);
        const commandUid = 'a2'.repeat(16);
        const liveLayoutUid = 'a3'.repeat(16);
        const base = {
            arrivedUs: 1, process: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
            destination: ProcessKind.PROCESS_KIND_ENGINE, project: 'project-id', kind: LogEntryKind.LOG_ENTRY_KIND_COMMAND,
        };
        let request;
        logHub.setSender((sent) => { request = sent; });
        const prefix = {
            senderKind: ProcessKind.PROCESS_KIND_ENGINE,
            operationId: Command.COMMAND_LOG_PAGE,
        };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF };
        handler.onMessage({
            prefix, header,
            payload: LogPage.encode(LogPage.fromObject({
                requestId: request.requestId, exhausted: true,
                entries: [
                    { ...base, uid: layoutUid, operation: Command.COMMAND_LAYOUT_CHANGED },
                    { ...base, uid: commandUid, operation: Command.COMMAND_TEST },
                ],
            })).finish(),
        });
        handler.onMessage({
            prefix: { ...prefix, operationId: Command.COMMAND_LOG_ENTRY }, header,
            payload: LogEntry.encode(LogEntry.fromObject({
                ...base, uid: liveLayoutUid, operation: Command.COMMAND_LAYOUT_CHANGED,
            })).finish(),
        });
        assert.deepEqual(logHub.snapshot().lines.map((line) => line.uid), [layoutUid, commandUid, liveLayoutUid]);
        assert.deepEqual(consoleHub.snapshot().entries.map((entry) => entry.uid), [commandUid]);
    } finally {
        await server.close();
    }
});
