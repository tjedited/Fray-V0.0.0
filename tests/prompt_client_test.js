const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const directory = process.env.FRAY_TEST_ELECTRON_MAIN
    ? path.dirname(process.env.FRAY_TEST_ELECTRON_MAIN)
    : path.join(__dirname, '../Electron/dist-electron');
const message = require(path.join(directory, 'message'));
const { createFrameBuilder } = require(path.join(directory, 'shared/frame_builder'));
const { createMessageHandler, createPromptClient } = require(path.join(directory, 'message_handler'));

test('Main can enqueue a prompt without an Engine connection', () => {
    const sent = [];
    const frames = createFrameBuilder(message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN, 1, message.buildFrame, message.processName);
    const handler = createMessageHandler(frames, (frame) => sent.push(frame));
    const id = handler.requestPrompt({ title: 'Choose', buttons: [{ label: 'Yes', value: 'yes' }] });
    assert.equal(message.parseFrame(sent[0]).header.messageId, id);
    assert.equal(handler.takePromptResult(id), undefined);
});

test('Main correlates prompt responses and rejects invalid choices', () => {
    const sent = [];
    const frames = createFrameBuilder(message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN, 1, message.buildFrame, message.processName);
    const client = createPromptClient(frames, (frame) => sent.push(frame));
    const first = client.request({ title: 'Choose', buttons: [{ label: 'Yes', value: 'yes' }], dismissible: false });
    const request = message.parseFrame(sent[0]);
    assert.equal(request.prefix.operationId, message.Command.COMMAND_PROMPT_REQUEST);
    assert.equal(request.prefix.destinationId, 1);
    const response = (value, dismissed = false, senderKind = message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER) => {
        const payload = message.PromptResponse.encode(message.PromptResponse.fromObject({
            requestId: request.header.messageId, value, dismissed,
        })).finish();
        return message.parseFrame(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN, senderKind, senderId: 1,
            operationId: message.Command.COMMAND_PROMPT_RESPONSE,
        }, { messageId: 7, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROMPT_RESPONSE }, payload));
    };
    assert.throws(() => client.onMessage(response('bad')), /allowed choice/);
    assert.throws(() => client.onMessage(response('', true)), /allowed choice/);
    assert.throws(() => client.onMessage(response('yes', false, message.ProcessKind.PROCESS_KIND_ENGINE)), /sender/);
    const unrelated = response('yes');
    unrelated.prefix.category = message.MessageCategory.MESSAGE_CATEGORY_MESSAGE;
    assert.equal(client.onMessage(unrelated), false);
    assert.equal(client.takeResult(first), undefined);
    assert.equal(client.onMessage(response('yes')), true);
    assert.throws(() => client.onMessage(response('yes')), /Unknown/);
    assert.deepEqual(client.takeResult(first), { value: 'yes' });
    const makeResponse = (requestFrame, value, dismissed) => {
        const requestId = message.parseFrame(requestFrame).header.messageId;
        const payload = message.PromptResponse.encode(message.PromptResponse.fromObject({
            requestId, value, dismissed,
        })).finish();
        return message.parseFrame(message.buildFrame({
            destinationKind: message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN,
            senderKind: message.ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, senderId: 1,
            operationId: message.Command.COMMAND_PROMPT_RESPONSE,
        }, { messageId: 8, payloadType: message.PayloadType.PAYLOAD_TYPE_PROTOBUF,
            messageType: message.MessageType.MESSAGE_TYPE_PROMPT_RESPONSE }, payload));
    };
    const second = client.request({ title: 'First', buttons: [{ label: 'A', value: 'a' }] });
    const third = client.request({ title: 'Second', buttons: [{ label: 'B', value: 'b' }] });
    client.onMessage(makeResponse(sent[2], 'b', false));
    client.onMessage(makeResponse(sent[1], '', true));
    assert.deepEqual(client.takeResult(third), { value: 'b' });
    assert.deepEqual(client.takeResult(second), { value: null });
    const pending = client.request({ title: 'Pending', buttons: [{ label: 'OK', value: 'ok' }] });
    client.cancel('Renderer is unavailable.');
    assert.deepEqual(client.takeResult(pending), { value: null, error: 'Renderer is unavailable.' });
});

test('preference pickers select existing paths and new-project retry takes precedence over the default folder', async () => {
    const Module = require('node:module');
    const fs = require('node:fs/promises');
    const os = require('node:os');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fray-preference-picker-'));
    const database = path.join(root, 'settings.sqlite');
    await fs.writeFile(database, '');
    const resolved = require.resolve(path.join(directory, 'message_handler'));
    const cached = require.cache[resolved];
    const originalLoad = Module._load;
    const calls = [];
    let selected = root;
    let deliver;
    const contents = { send: (...args) => deliver(args) };
    const win = { webContents: contents, isDestroyed: () => false };
    try {
        delete require.cache[resolved];
        Module._load = function (request, ...args) {
            if (request === 'electron') return { dialog: {
                showOpenDialog: async (_win, options) => {
                    calls.push(options);
                    return { canceled: false, filePaths: [selected] };
                },
                showSaveDialog: async (_win, options) => {
                    calls.push(options);
                    return { canceled: false, filePath: path.join(root, 'Project') };
                },
            } };
            return originalLoad.call(this, request, ...args);
        };
        const { createMessageHandler: createWithDialogs } = require(resolved);
        const frames = createFrameBuilder(message.ProcessKind.PROCESS_KIND_ELECTRON_MAIN, 1, message.buildFrame, message.processName);
        const handler = createWithDialogs(frames, () => {}, undefined, () => win);
        const event = { sender: contents };
        const resultOf = (start) => new Promise((resolve) => { deliver = resolve; start(); });
        assert.deepEqual(await resultOf(() => handler.onChooseApplicationPreferencePath(event, 'folder')),
            ['fray:application-preference-path', 'folder', { selection: root }]);
        selected = database;
        assert.deepEqual(await resultOf(() => handler.onChooseApplicationPreferencePath(event, 'database')),
            ['fray:application-preference-path', 'database', { selection: database }]);
        const newProject = await resultOf(() => handler.onChooseNewProjectPath(event, undefined, root));
        assert.equal(calls.at(-1).defaultPath, root);
        assert.deepEqual(newProject, ['fray:new-project-path', { selection: path.join(root, 'Project') }]);
        const previous = path.join(root, 'retry', 'Project');
        await resultOf(() => handler.onChooseNewProjectPath(event, previous, root));
        assert.equal(calls.at(-1).defaultPath, path.dirname(previous));
        const missing = await resultOf(() => handler.onChooseNewProjectPath(event, undefined, path.join(root, 'missing')));
        assert.match(missing[1].error, /ENOENT/);
    } finally {
        Module._load = originalLoad;
        delete require.cache[resolved];
        if (cached) require.cache[resolved] = cached;
        await fs.rm(root, { recursive: true, force: true });
    }
});
