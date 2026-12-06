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
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.testNativeButtonPresetDefaults())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.mountNativePresetStateProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('DOM.enable');
            await window.webContents.debugger.sendCommand('CSS.enable');
            const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
            for (const appearance of ['outlined', 'text', 'contained']) {
                for (const size of ['small', 'medium', 'large']) {
                    const id = appearance === 'outlined' ? `fray-button-${size}` : `fray-button-${appearance}-${size}`;
                    const nodeIds = [];
                    for (let index = 1; index <= 3; index++) {
                        const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                            nodeId: root.nodeId, selector: `#native-preset-state-probe [data-preset="${id}"] > button:nth-child(${index})`,
                        });
                        if (!nodeId) throw new Error(`Missing preset state probe: ${id}`);
                        nodeIds.push(nodeId);
                    }
                    for (const [label, pseudo] of [['hover', ['hover']], ['pressed', ['hover', 'active']], ['keyboard focus', ['focus-visible']]]) {
                        await window.webContents.executeJavaScript(`(() => {
                            const legacy = document.querySelector('#native-preset-state-probe [data-preset="${id}"] > button');
                            legacy.classList.toggle('Mui-focusVisible', ${label === 'keyboard focus'});
                        })()`);
                        for (const nodeId of nodeIds)
                            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: pseudo });
                        const mismatch = await window.webContents.executeJavaScript(`(() => {
                            const buttons = [...document.querySelectorAll('#native-preset-state-probe [data-preset="${id}"] > button')];
                            for (const property of ['background-color', 'border-color', 'color', 'outline-width', 'outline-color', 'box-shadow', 'opacity']) {
                                const values = buttons.map((button) => getComputedStyle(button).getPropertyValue(property));
                                if (values[0] !== values[1] || values[0] !== values[2])
                                    return property + ': ' + values.join(' / ');
                            }
                            return '';
                        })()`);
                        if (mismatch) throw new Error(`${id} ${label} ${mismatch}`);
                    }
                    for (const nodeId of nodeIds)
                        await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
                }
            }
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(modulePath)}).then((probe) => probe.unmountNativePresetStateProbe())`,
            );
        }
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
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.testNativeTextVariants())`,
        );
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
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountInteractivePreviewProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const rect = await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('#interactive-preview-probe .fray-native-button-preview');
                const rect = button.getBoundingClientRect();
                if (getComputedStyle(button).backgroundColor !== 'rgb(10, 10, 10)' || button.tabIndex !== 0)
                    throw new Error('The default state or keyboard-accessible preview is missing.');
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
            await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('#interactive-preview-probe .fray-native-button-preview');
                if (!button.matches(':hover') || getComputedStyle(button).backgroundColor !== 'rgb(30, 40, 50)')
                    throw new Error('Real hover did not update the default preview.');
                const select = document.querySelector('#interactive-preview-probe [aria-label="Button variant state"]');
                select.value = 'hover';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('#interactive-preview-probe .fray-native-button-preview');
                if (button.matches(':hover') || getComputedStyle(button).backgroundColor !== 'rgb(30, 40, 50)')
                    throw new Error('Selected hover was not retained when the pointer left.');
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
            await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('#interactive-preview-probe .fray-native-button-preview');
                if (!button.matches(':active') || getComputedStyle(button).opacity !== '0.3' ||
                    getComputedStyle(button).backgroundColor !== 'rgb(30, 40, 50)' ||
                    getComputedStyle(button).borderLeftColor !== 'rgb(1, 200, 3)')
                    throw new Error('Real press and focus did not combine with selected hover.');
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await window.webContents.executeJavaScript(`document.querySelector('#interactive-preview-probe .fray-native-button-preview').blur()`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            await window.webContents.executeJavaScript(`document.querySelector('#interactive-preview-probe .fray-native-button-preview').focus()`);
            await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('#interactive-preview-probe .fray-native-button-preview');
                if (!button.matches(':focus-visible') || getComputedStyle(button).outlineWidth !== '3px' ||
                    getComputedStyle(button).backgroundColor !== 'rgb(30, 40, 50)')
                    throw new Error('Keyboard focus did not combine with selected hover.');
            })()`);
            for (const [key, code, windowsVirtualKeyCode] of [['Enter', 'Enter', 13], [' ', 'Space', 32]]) {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', key, code, windowsVirtualKeyCode, text: key === 'Enter' ? '\r' : key });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
            }
            await window.webContents.executeJavaScript(`(() => {
                if (document.getElementById('interactive-preview-probe').dataset.activations !== '3')
                    throw new Error('Preview did not activate by mouse, Enter and Space.');
            })()`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountInteractivePreviewProbe())`,
            );
        }
        if (externalizationWarnings.length)
            throw new Error(`Renderer reported browser externalization warnings:\n${externalizationWarnings.join('\n')}`);
        console.log('BASIC_COMPONENTS:PASS');
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});
