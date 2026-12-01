const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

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
