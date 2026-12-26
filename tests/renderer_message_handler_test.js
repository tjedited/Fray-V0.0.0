const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

test('component variant registry operations use independent Engine messages', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ComponentVariants } = await server.ssrLoadModule('/message_schema.ts');
        const frames = [];
        const errors = [];
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), (error) => errors.push(error), undefined, 1);
        handler.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        const load = frames.find((frame) => frame.prefix.operationId === Command.COMMAND_COMPONENT_VARIANTS_REQUEST);
        assert.ok(load);
        assert.equal(load.header.messageType, MessageType.MESSAGE_TYPE_COMPONENT_VARIANTS);
        assert.deepEqual(JSON.parse(ComponentVariants.decode(load.payload).contents), { version: 1, variants: [] });
        const contents = JSON.stringify({ version: 1, variants: [], text: { version: 1, variants: [], builtins: [] } });
        handler.sendComponentVariants({ contents, save: true, edit: 4, before: '{}', epoch: 3 });
        const save = frames.at(-1);
        assert.equal(save.prefix.operationId, Command.COMMAND_COMPONENT_VARIANTS_REQUEST);
        assert.equal(ComponentVariants.decode(save.payload).save, true);
        assert.equal(ComponentVariants.decode(save.payload).contents, contents);
        assert.equal(Number(ComponentVariants.decode(save.payload).edit), 4);
        assert.equal(ComponentVariants.decode(save.payload).before, '{}');
        assert.equal(Number(ComponentVariants.decode(save.payload).epoch), 3);
        handler.onMessage({
            prefix: { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0, operationId: Command.COMMAND_COMPONENT_VARIANTS },
            header: { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_COMPONENT_VARIANTS },
            payload: ComponentVariants.encode(ComponentVariants.fromObject({ error: 'disk error' })).finish(),
        });
        assert.deepEqual(errors, ['Component variants: disk error']);
    } finally {
        await server.close();
    }
});

test('application preferences are synchronized and changes are sent independently', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ApplicationPreferences, ApplicationPreferenceChange } = await server.ssrLoadModule('/message_schema.ts');
        const { applicationPreferencesHub } = await server.ssrLoadModule('/application_preferences_hub.ts');
        const frames = [];
        const errors = [];
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), (error) => errors.push(error), undefined, 1);
        handler.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        assert.ok(frames.some((frame) => frame.prefix.operationId === Command.COMMAND_APPLICATION_PREFERENCES_REQUEST));
        handler.sendApplicationPreference({ packageOnClose: false });
        const change = frames.at(-1);
        assert.equal(change.prefix.operationId, Command.COMMAND_APPLICATION_PREFERENCE_CHANGE);
        assert.equal(change.header.messageType, MessageType.MESSAGE_TYPE_APPLICATION_PREFERENCE_CHANGE);
        assert.equal(ApplicationPreferenceChange.decode(change.payload).packageOnClose, false);
        const prefix = { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0,
            operationId: Command.COMMAND_APPLICATION_PREFERENCES };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_APPLICATION_PREFERENCES };
        const snapshot = { databasePath: '/settings.sqlite', defaultSaveLocation: '/projects', packageOnClose: true };
        handler.onMessage({ prefix, header, payload: ApplicationPreferences.encode(ApplicationPreferences.fromObject(snapshot)).finish() });
        assert.equal(applicationPreferencesHub.current().packageOnClose, true);
        assert.equal(applicationPreferencesHub.current().defaultSaveLocation, '/projects');
        handler.onMessage({ prefix, header, payload: ApplicationPreferences.encode(ApplicationPreferences.fromObject({ error: 'failed' })).finish() });
        assert.equal(applicationPreferencesHub.current().databasePath, '/settings.sqlite');
        assert.deepEqual(errors, ['Application preferences: failed']);
    } finally {
        await server.close();
    }
});

test('projectless workspace messages preserve edit identities and database generations', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ApplicationWorkspace } = await server.ssrLoadModule('/message_schema.ts');
        const { layoutHub } = await server.ssrLoadModule('/layout_hub.ts');
        const frames = [];
        const snapshots = [];
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), () => {}, undefined, 1);
        layoutHub.setApplicationRequester(handler.requestApplicationWorkspace);
        const unsubscribe = layoutHub.subscribeApplication((snapshot) => snapshots.push(snapshot));
        handler.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        assert.ok(frames.some((frame) => frame.prefix.operationId === Command.COMMAND_APPLICATION_WORKSPACE_REQUEST));
        handler.sendApplicationWorkspace('before', 'after', 3, 7);
        const frame = frames.at(-1);
        const edit = ApplicationWorkspace.decode(frame.payload);
        assert.equal(edit.before, 'before');
        assert.equal(edit.layout, 'after');
        assert.equal(Number(edit.epoch), 3);
        assert.equal(Number(edit.edit), 7);
        handler.onMessage({
            prefix: { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0,
                operationId: Command.COMMAND_APPLICATION_WORKSPACE },
            header: { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_APPLICATION_WORKSPACE },
            payload: ApplicationWorkspace.encode(ApplicationWorkspace.fromObject({
                save: true, layout: 'saved', epoch: 3, edit: 7, error: 'Rejected.',
            })).finish(),
        });
        assert.deepEqual(snapshots.at(-1), { layout: 'saved', epoch: 3, edit: 7, error: 'Rejected.' });
        unsubscribe();
        const beforeResubscribe = frames.length;
        const replayed = [];
        const removeReplay = layoutHub.subscribeApplication((snapshot) => replayed.push(snapshot));
        assert.deepEqual(replayed, []);
        assert.equal(frames.length, beforeResubscribe + 1);
        assert.equal(frames.at(-1).prefix.operationId, Command.COMMAND_APPLICATION_WORKSPACE_REQUEST);
        removeReplay();
        layoutHub.setApplicationRequester(null);
    } finally {
        await server.close();
    }
});

test('style workbench messages preserve guarded documents and database generations', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { StyleWorkbench } = await server.ssrLoadModule('/message_schema.ts');
        const { styleWorkbenchHub } = await server.ssrLoadModule('/style_workbench_hub.ts');
        const frames = [];
        const snapshots = [];
        const errors = [];
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), (error) => errors.push(error), undefined, 1);
        styleWorkbenchHub.setRequester(handler.requestStyleWorkbench);
        const unsubscribe = styleWorkbenchHub.subscribe((snapshot) => snapshots.push(snapshot));
        handler.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        assert.ok(frames.some((frame) => frame.prefix.operationId === Command.COMMAND_STYLE_WORKBENCH_REQUEST));
        handler.sendStyleWorkbench({ before: 'one', columns: 'two', draftsBefore: 'old', drafts: 'new', epoch: 3, edit: 7 });
        const frame = frames.at(-1);
        const edit = StyleWorkbench.decode(frame.payload);
        assert.equal(frame.header.flags & 3, 3);
        assert.equal(edit.before, 'one');
        assert.equal(edit.columns, 'two');
        assert.equal(edit.draftsBefore, 'old');
        assert.equal(edit.drafts, 'new');
        assert.equal(Number(edit.epoch), 3);
        assert.equal(Number(edit.edit), 7);
        const prefix = { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0, operationId: Command.COMMAND_STYLE_WORKBENCH };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_STYLE_WORKBENCH };
        handler.onMessage({ prefix, header, payload: StyleWorkbench.encode(StyleWorkbench.fromObject({
            save: true, columns: 'saved', drafts: 'saved drafts', epoch: 3, edit: 7, error: 'Rejected.',
        })).finish() });
        assert.deepEqual(snapshots.at(-1), { columns: 'saved', drafts: 'saved drafts', epoch: 3, edit: 7, snapshotId: 0, error: 'Rejected.' });
        handler.sendStyleWorkbench({ before: 'two', columns: 'slots', draftsBefore: 'old', drafts: 'new', epoch: 3,
            edit: 8, stylesBefore: 'previous-registry', styles: 'new-registry', styleEdit: 9 });
        const coordinated = StyleWorkbench.decode(frames.at(-1).payload);
        assert.equal(coordinated.stylesBefore, 'previous-registry');
        assert.equal(coordinated.styles, 'new-registry');
        assert.equal(Number(coordinated.styleEdit), 9);
        handler.onMessage({ prefix, header, payload: StyleWorkbench.encode(StyleWorkbench.fromObject({
            save: true, columns: 'slots', drafts: 'new', epoch: 3, edit: 8, styles: 'new-registry', styleEdit: 9,
        })).finish() });
        assert.equal(snapshots.at(-1).styles, 'new-registry');
        assert.equal(snapshots.at(-1).styleEdit, 9);
        handler.requestStyleWorkbench(17);
        assert.equal(Number(StyleWorkbench.decode(frames.at(-1).payload).snapshotId), 17);
        handler.onMessage({ prefix, header, payload: StyleWorkbench.encode(StyleWorkbench.fromObject({
            save: true, epoch: 3,
        })).finish() });
        assert.match(errors.at(-1), /Invalid style workbench/);
        unsubscribe();
        const beforeResubscribe = frames.length;
        const replayed = [];
        const removeReplay = styleWorkbenchHub.subscribe((snapshot) => replayed.push(snapshot));
        assert.deepEqual(replayed, []);
        assert.equal(frames.length, beforeResubscribe + 1);
        assert.equal(frames.at(-1).prefix.operationId, Command.COMMAND_STYLE_WORKBENCH_REQUEST);
        removeReplay();
        styleWorkbenchHub.setRequester(null);
    } finally {
        await server.close();
    }
});

test('combined history requests and results preserve their request identity', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { HistoryStep, HistoryRestored, HistoryDirection } = await server.ssrLoadModule('/message_schema.ts');
        const { layoutHub } = await server.ssrLoadModule('/layout_hub.ts');
        const frames = [];
        const restored = [];
        const unsubscribeRestored = layoutHub.subscribeRestored((value) => restored.push(value));
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), () => {}, undefined, 1);
        handler.onPeerReady(ProcessKind.PROCESS_KIND_ENGINE, 0);
        handler.sendHistoryStep('project-id', 'undo', 12, 41, 3, '{"version":1}', 3, '{"columns":[]}');
        const frame = frames.at(-1);
        const step = HistoryStep.decode(frame.payload);
        assert.equal(Number(step.styleEpoch), 3);
        assert.equal(step.styleBefore, '{"version":1}');
        assert.equal(Number(step.workbenchEpoch), 3);
        assert.equal(step.workbenchBefore, '{"columns":[]}');
        assert.equal(frame.prefix.operationId, Command.COMMAND_HISTORY_STEP);
        assert.ok(!frame.header.targetProject);
        assert.equal(step.direction, HistoryDirection.HISTORY_DIRECTION_UNDO);
        assert.equal(step.combined, true);
        assert.equal(step.projectId, 'project-id');
        assert.equal(Number(step.fromRevision), 12);
        assert.equal(Number(step.requestId), 41);
        const deliver = (operationId, messageType, type, value) => handler.onMessage({
            prefix: { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0, operationId },
            header: { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType },
            payload: type.encode(type.fromObject(value)).finish(),
        });
        deliver(Command.COMMAND_HISTORY_RESTORED, MessageType.MESSAGE_TYPE_HISTORY_RESTORED, HistoryRestored,
            { id: 'project-id', fromRevision: 12, error: 'History changed.', requestId: 41 });
        assert.equal(restored[0].error, 'History changed.');
        assert.equal(restored[0].requestId, 41);
        deliver(Command.COMMAND_HISTORY_RESTORED, MessageType.MESSAGE_TYPE_HISTORY_RESTORED, HistoryRestored,
            { id: 'project-id', domain: 'application:style-workbench', changed: true, payload: 'slots',
                styleRegistry: 'registry', workbenchColumns: 'slots', applicationEpoch: 3, requestId: 42 });
        assert.equal(restored[1].styleRegistry, 'registry');
        assert.equal(restored[1].workbenchColumns, 'slots');
        assert.equal(restored[1].applicationEpoch, 3);
        handler.sendHistoryStep('', 'redo', 0, 42, 0, '');
        assert.equal(HistoryStep.decode(frames.at(-1).payload).projectId, '');
        unsubscribeRestored();
    } finally {
        await server.close();
    }
});

test('project preferences follow the active identity and reject stale edits and snapshots', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { parseFrame, Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ProjectPreferences, ProjectPreferenceChange } = await server.ssrLoadModule('/message_schema.ts');
        const { projectPreferencesHub } = await server.ssrLoadModule('/project_preferences_hub.ts');
        const frames = [];
        const handler = createMessageHandler((frame) => frames.push(parseFrame(frame)), () => {}, undefined, 1);
        projectPreferencesHub.setSender(handler.sendProjectPreference);
        projectPreferencesHub.setActive('first');
        assert.equal(frames.at(-1).prefix.operationId, Command.COMMAND_PROJECT_PREFERENCES_REQUEST);
        projectPreferencesHub.change('first', { packageOnClose: false });
        const outgoing = frames.at(-1);
        assert.equal(outgoing.prefix.operationId, Command.COMMAND_PROJECT_PREFERENCE_CHANGE);
        assert.equal(ProjectPreferenceChange.decode(outgoing.payload).id, 'first');
        assert.equal(ProjectPreferenceChange.decode(outgoing.payload).packageOnClose, false);
        projectPreferencesHub.setActive('second');
        assert.throws(() => projectPreferencesHub.change('first', { name: 'Stale' }), /active project changed/);
        const prefix = { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0,
            operationId: Command.COMMAND_PROJECT_PREFERENCES };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_PROJECT_PREFERENCES };
        const deliver = (snapshot) => handler.onMessage({
            prefix, header, payload: ProjectPreferences.encode(ProjectPreferences.fromObject(snapshot)).finish(),
        });
        deliver({ id: 'first', name: 'Old', packageOnClose: true });
        assert.equal(projectPreferencesHub.current(), null);
        deliver({ id: 'second', name: 'Active', packageOnClose: false });
        assert.deepEqual(projectPreferencesHub.current(), { id: 'second', name: 'Active', packageOnClose: false });
        projectPreferencesHub.setSender(null);
    } finally {
        await server.close();
    }
});

test('out-of-order active-project announcements cannot replace the newest project', async () => {
    const { createServer } = await import('../Electron/node_modules/vite/dist/node/index.js');
    const server = await createServer({
        configFile: path.join(__dirname, '../Electron/vite.config.ts'),
        server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
    });
    try {
        const { createMessageHandler } = await server.ssrLoadModule('/message_handler.ts');
        const { Command, ProcessKind, PayloadType, MessageType } = await server.ssrLoadModule('/message.ts');
        const { ActiveProjectChanged } = await server.ssrLoadModule('/message_schema.ts');
        const { layoutHub } = await server.ssrLoadModule('/layout_hub.ts');
        const changes = [];
        const unsubscribe = layoutHub.subscribe((value) => changes.push(value));
        const handler = createMessageHandler(() => {}, () => {}, undefined, 1);
        const prefix = { senderKind: ProcessKind.PROCESS_KIND_ENGINE, senderId: 0,
            operationId: Command.COMMAND_ACTIVE_PROJECT_CHANGED };
        const header = { payloadType: PayloadType.PAYLOAD_TYPE_PROTOBUF, messageType: MessageType.MESSAGE_TYPE_ACTIVE_PROJECT_CHANGED };
        const deliver = (id, revision) => handler.onMessage({
            prefix, header, payload: ActiveProjectChanged.encode(ActiveProjectChanged.fromObject({
                id, path: `/${id}`, name: id, activeRevision: revision,
            })).finish(),
        });
        deliver('newest', 2);
        deliver('stale', 1);
        assert.equal(changes.at(-1).id, 'newest');
        assert.equal(changes.length, 1);
        unsubscribe();
    } finally {
        await server.close();
    }
});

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
        assert.equal(ProcessKind.PROCESS_KIND_UI_PLUGIN, 5);
        assert.equal(processInstanceName(ProcessKind.PROCESS_KIND_UI_PLUGIN, 9), 'UI Plugin 9');
        const mainMessage = require(process.env.FRAY_TEST_ELECTRON_MAIN
            ? path.join(path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN), 'message')
            : '../Electron/dist-electron/message');
        for (const [kind, id] of [[ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 0],
            [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 1], [ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 9],
            [ProcessKind.PROCESS_KIND_ENGINE_PLUGIN, 9], [ProcessKind.PROCESS_KIND_UI_PLUGIN, 9]])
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
            destination: ProcessKind.PROCESS_KIND_ENGINE,
            source: { type: 1, id: 'project-id' }, kind: LogEntryKind.LOG_ENTRY_KIND_COMMAND,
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
