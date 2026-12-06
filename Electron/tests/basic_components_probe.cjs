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
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountStatusMenuProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            /** Locates a visible probe element for real pointer input. @param selector CSS selector. @returns Center point. */
            const point = (selector) => window.webContents.executeJavaScript(`(() => {
                const element = document.querySelector(${JSON.stringify(selector)});
                const rect = element.getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            /** Clicks at a previously measured point. @param position Pointer position. */
            const click = async (position) => {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
            };
            const hoverTrigger = '#status-menu-probe [aria-label="Hover menu"]';
            const clickTrigger = '#status-menu-probe [aria-label="Click menu"]';
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await point(hoverTrigger) });
            await new Promise((resolve) => setTimeout(resolve, 350));
            const hoverOpen = await window.webContents.executeJavaScript(`(() => {
                const trigger = document.querySelector(${JSON.stringify(hoverTrigger)});
                const items = trigger.parentElement.querySelector('.fray-status-menu-items');
                return trigger.getAttribute('aria-expanded') === 'true' && !items.inert &&
                    items.getBoundingClientRect().width >= items.firstElementChild.scrollWidth - 1;
            })()`);
            if (!hoverOpen) throw new Error('Hover menu did not unfurl its complete item list.');
            await click(await point('#status-menu-probe button:nth-child(2)'));
            if (await window.webContents.executeJavaScript(`document.querySelector('#status-menu-probe').dataset.activations`) !== '1')
                throw new Error('Hover menu item was not reachable.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await window.webContents.executeJavaScript(`document.activeElement.blur()`);
            await new Promise((resolve) => setTimeout(resolve, 50));
            await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(hoverTrigger)}).focus()`);
            if (await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(hoverTrigger)}).getAttribute('aria-expanded')`) !== 'true')
                throw new Error('Keyboard focus did not open the hover menu.');
            await window.webContents.executeJavaScript(`document.activeElement.blur()`);
            await click(await point(clickTrigger));
            await new Promise((resolve) => setTimeout(resolve, 350));
            const clickOpen = await window.webContents.executeJavaScript(`(() => {
                const trigger = document.querySelector(${JSON.stringify(clickTrigger)});
                const items = trigger.parentElement.querySelector('.fray-status-menu-items');
                return trigger.getAttribute('aria-expanded') === 'true' && !items.inert &&
                    items.getBoundingClientRect().width >= items.firstElementChild.scrollWidth - 1;
            })()`);
            if (!clickOpen) throw new Error('Click menu did not unfurl its complete item list.');
            await click(await point('#status-menu-probe > div:nth-child(2) .fray-status-menu-items button:nth-child(2)'));
            if (await window.webContents.executeJavaScript(`document.querySelector('#status-menu-probe').dataset.activations`) !== '2')
                throw new Error('Click menu item was not reachable.');
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            const escaped = await window.webContents.executeJavaScript(`(() => {
                const trigger = document.querySelector(${JSON.stringify(clickTrigger)});
                return trigger.getAttribute('aria-expanded') === 'false' && document.activeElement === trigger &&
                    trigger.parentElement.querySelector('.fray-status-menu-items').inert;
            })()`);
            if (!escaped) throw new Error('Escape did not close the click menu and restore focus.');
            await click(await point(clickTrigger));
            await click({ x: 1, y: 1 });
            if (await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(clickTrigger)}).getAttribute('aria-expanded')`) !== 'false')
                throw new Error('Clicking outside did not close the click menu.');
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountStatusMenuProbe())`,
            );
        }
        const statusMountError = await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => { try { probe.mountStatusIconPreviewProbe(); return ''; } catch (error) { return error.stack; } })`,
        );
        if (statusMountError) throw new Error(statusMountError);
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const rect = await window.webContents.executeJavaScript(`(() => {
                const icon = document.querySelector('#status-icon-preview-probe .fray-native-status-icon-preview');
                if (!icon || icon.tabIndex !== 0 || getComputedStyle(icon).backgroundColor !== 'rgb(10, 10, 10)')
                    return { error: 'Status Icon default preview is missing or not focusable: ' + (icon ? getComputedStyle(icon).backgroundColor : 'missing') };
                const rect = icon.getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            if (rect.error) throw new Error(rect.error);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
            const hoverOkay = await window.webContents.executeJavaScript(`(() => {
                const icon = document.querySelector('#status-icon-preview-probe .fray-native-status-icon-preview');
                return icon.matches(':hover') && getComputedStyle(icon).backgroundColor === 'rgb(30, 40, 50)';
            })()`);
            if (!hoverOkay) throw new Error('Status Icon real hover did not update the preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
            const pressOkay = await window.webContents.executeJavaScript(`(() => {
                const icon = document.querySelector('#status-icon-preview-probe .fray-native-status-icon-preview');
                return icon.matches(':active') && getComputedStyle(icon).opacity === '0.3' &&
                    getComputedStyle(icon).outlineWidth === '3px';
            })()`);
            if (!pressOkay) throw new Error('Status Icon press and focus did not update the preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountStatusIconPreviewProbe())`,
            );
        }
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
