const { app, BrowserWindow } = require('electron');
const path = require('node:path');

app.setPath('userData', process.env.FRAY_COMPONENT_TEST_USER_DATA);

app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false });
    const externalizationWarnings = [];
    window.webContents.on('console-message', (event) => {
        if (/Module "(?:fs|path|url|source-map-js)" has been externalized/.test(event.message))
            externalizationWarnings.push(event.message);
    });
    try {
        await window.loadURL(process.env.FRAY_COMPONENT_TEST_URL);
        await window.webContents.executeJavaScript(`(async () => {
            const { revealConsole } = await import('/notification_bridge.ts');
            const deadline = Date.now() + 5000;
            while (!revealConsole()) {
                if (Date.now() >= deadline) throw new Error('Workspace did not mount.');
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            while (!document.querySelector('.console-entries')) {
                if (Date.now() >= deadline) throw new Error('Console did not open.');
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
        })()`);
        const modulePath = `/@fs${path.join(__dirname, 'basic_components_probe.tsx')}`;
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.testBasicComponents())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(modulePath)}).then((probe) => probe.testNativeButtonVariants())`,
            );
        } finally {
            window.webContents.debugger.detach();
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.mountNativeButtonKeyboardProbe())`,
        );
        await window.webContents.executeJavaScript(`document.querySelector('#native-button-keyboard-probe button').focus()`);
        window.webContents.debugger.attach('1.3');
        try {
            for (const [index, key] of ['Enter', ' '].entries()) {
                const code = key === 'Enter' ? 'Enter' : 'Space';
                const windowsVirtualKeyCode = key === 'Enter' ? 13 : 32;
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                    { type: 'rawKeyDown', key, code, windowsVirtualKeyCode });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                    { type: 'char', key, code, windowsVirtualKeyCode, text: key === 'Enter' ? '\r' : key });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                    { type: 'keyUp', key, code, windowsVirtualKeyCode });
                const activations = await window.webContents.executeJavaScript(
                    `Number(document.querySelector('#native-button-keyboard-probe').dataset.activations)`,
                );
                if (activations !== index + 1) throw new Error(`${code} did not activate the native button`);
            }
        } finally {
            window.webContents.debugger.detach();
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.unmountNativeButtonKeyboardProbe())`,
        );
        const editorPath = `/@fs${path.join(__dirname, 'style_editor_probe.tsx')}`;
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testStyleEditor())`,
        );
        if (externalizationWarnings.length)
            throw new Error(`Renderer reported browser externalization warnings:\n${externalizationWarnings.join('\n')}`);
        console.log('BASIC_COMPONENTS:PASS');
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});
