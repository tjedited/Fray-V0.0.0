const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');

test('Fray basic components and the button Style Editor work in Electron', { timeout: 90000 }, async () => {
    const vite = await import(pathToFileURL(require.resolve('../Electron/node_modules/vite')).href);
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'fray-basic-components-'));
    let server;
    try {
        server = await vite.createServer({
            configFile: path.join(__dirname, '../Electron/vite.config.ts'),
            logLevel: 'silent',
            server: { host: '127.0.0.1', port: 0 },
        });
        await server.listen();
        await fetch(new URL('main.tsx', server.resolvedUrls.local[0]));
        await fetch(new URL(`/@fs${path.join(__dirname, '../Electron/tests/basic_components_probe.tsx')}`, server.resolvedUrls.local[0]));
        await fetch(new URL(`/@fs${path.join(__dirname, '../Electron/tests/style_editor_probe.tsx')}`, server.resolvedUrls.local[0]));
        await fetch(new URL(`/@fs${path.join(__dirname, '../Electron/tests/notification_probe.tsx')}`, server.resolvedUrls.local[0]));
        await server.waitForRequestsIdle();
        const env = {
            ...process.env,
            FRAY_COMPONENT_TEST_URL: server.resolvedUrls.local[0],
            FRAY_COMPONENT_TEST_USER_DATA: userData,
        };
        delete env.ELECTRON_RUN_AS_NODE;
        const { stdout } = await promisify(execFile)(require('../Electron/node_modules/electron'),
            [path.join(__dirname, '../Electron/tests/basic_components_probe.cjs')],
            { env, timeout: 80000, maxBuffer: 1024 * 1024 });
        assert.match(stdout, /BASIC_COMPONENTS:PASS/);
    } finally {
        if (server) await server.close();
        await fs.rm(userData, { recursive: true, force: true });
    }
});
