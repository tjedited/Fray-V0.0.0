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
                    for (let index = 1; index <= 2; index++) {
                        const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                            nodeId: root.nodeId, selector: `#native-preset-state-probe [data-preset="${id}"] > button:nth-child(${index})`,
                        });
                        if (!nodeId) throw new Error(`Missing preset state probe: ${id}`);
                        nodeIds.push(nodeId);
                    }
                    for (const [label, pseudo] of [['hover', ['hover']], ['pressed', ['hover', 'active']], ['keyboard focus', ['focus-visible']]]) {
                        for (const nodeId of nodeIds)
                            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: pseudo });
                        const mismatch = await window.webContents.executeJavaScript(`(() => {
                            const buttons = [...document.querySelectorAll('#native-preset-state-probe [data-preset="${id}"] > button')];
                            for (const property of ['background-color', 'border-color', 'color', 'outline-width', 'outline-color', 'box-shadow', 'opacity']) {
                                const values = buttons.map((button) => getComputedStyle(button).getPropertyValue(property));
                                if (values[0] !== values[1])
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
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testIconButtonVariants())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testColorFieldVariants())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountColorFieldProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Solid probe:"]').click()`);
            const picker = await window.webContents.executeJavaScript(`(() => {
                const area = document.querySelector('[data-colorshot] [data-part="area"]');
                if (!area) throw new Error('Solid picker did not open');
                const rect = area.getBoundingClientRect();
                return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
                    tabs: document.querySelectorAll('[data-colorshot] [data-part="mode-tabs"] [role="radio"]').length,
                    alpha: !!document.querySelector('[data-colorshot] [data-part="alpha"][data-slider]') };
            })()`);
            if (picker.tabs || !picker.alpha) throw new Error(`Solid-only picker modes/alpha: ${JSON.stringify(picker)}`);
            const mouse = (type, x, y, buttons) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type, x, y, button: 'left', buttons });
            await mouse('mousePressed', picker.x + picker.width * 0.3, picker.y + picker.height * 0.3, 1);
            await mouse('mouseMoved', picker.x + picker.width * 0.7, picker.y + picker.height * 0.6, 1);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const during = await window.webContents.executeJavaScript(`(() => {
                const data = document.querySelector('#color-field-probe > div').dataset;
                return { live: Number(data.live), commits: Number(data.commits) };
            })()`);
            if (!during.live || during.commits) throw new Error(`Color drag must be live without committing: ${JSON.stringify({ picker, during })}`);
            await mouse('mouseReleased', picker.x + picker.width * 0.7, picker.y + picker.height * 0.6, 0);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const after = await window.webContents.executeJavaScript(`(() => {
                const data = document.querySelector('#color-field-probe > div').dataset;
                return { commits: Number(data.commits), value: data.value,
                    alpha: document.querySelector('[data-part="alpha"] [role="slider"]').getAttribute('aria-valuenow') };
            })()`);
            if (after.commits !== 1 || after.value === '#33669980') throw new Error('Color drag did not commit once');
            if (after.alpha !== '50') throw new Error(`Color drag changed alpha: ${JSON.stringify(after)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Solid probe:"]').click()`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Gradient probe:"]').click()`);
            const modes = await window.webContents.executeJavaScript(`document.querySelectorAll('[data-colorshot] [data-part="mode-tabs"] [role="radio"]').length`);
            if (modes < 2) throw new Error('Gradient picker modes are missing');
            await window.webContents.executeJavaScript(`document.querySelector('[data-part="mode-tabs"] [data-mode="radial"]').click()`);
            const gradient = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!gradient.startsWith('radial-gradient(')) throw new Error(`Gradient mode did not commit a CSS gradient: ${gradient}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountColorFieldProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testStyleEditor())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountScrollableTextProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const key = async (name, code) => {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code });
            };
            const text = () => window.webContents.executeJavaScript(`document.querySelector('#scrollable-text-probe button')?.textContent`);
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.scrubScrollableTextProbe())`,
            );
            await window.webContents.debugger.sendCommand('Input.insertText', { text: '33%' });
            await key('Enter', 'Enter');
            if (await text() !== '33%') throw new Error('Typing and Enter did not commit the unit.');
            await window.webContents.executeJavaScript(`document.querySelector('#scrollable-text-probe button').focus()`);
            await key('Enter', 'Enter');
            await window.webContents.debugger.sendCommand('Input.insertText', { text: '95px' });
            await key('Escape', 'Escape');
            if (await text() !== '33%') throw new Error('Escape did not cancel the typed value.');
            await window.webContents.executeJavaScript(`document.querySelector('#scrollable-text-probe button').focus()`);
            await key('Enter', 'Enter');
            await window.webContents.debugger.sendCommand('Input.insertText', { text: '4em' });
            await window.webContents.executeJavaScript(`document.querySelector('#scrollable-text-probe input').blur()`);
            if (await text() !== '33%') throw new Error('Invalid units must not be committed on blur.');
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountScrollableTextProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountSliderProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const geometry = await window.webContents.executeJavaScript(`(() => {
                const bounds = (label) => {
                    const rect = document.querySelector('#slider-probe [aria-label="' + label + '"]').getBoundingClientRect();
                    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
                };
                const button = document.querySelector('#slider-probe button').getBoundingClientRect();
                return { filled: bounds('Slider probe'), unfilled: bounds('Unfilled slider probe'), buttonLeft: button.left, width: innerWidth, height: innerHeight };
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 150));
            const image = await window.webContents.capturePage();
            const bitmap = image.toBitmap();
            const size = image.getSize();
            /** Measures the brightest pixel in a short vertical strip across a slider rail. @param box Slider bounds. @param fraction Position along the rail. @returns Pixel brightness. */
            const railBrightness = (box, fraction) => {
                const x = Math.round((box.x + box.width * fraction) * size.width / geometry.width);
                const middle = Math.round((box.y + box.height / 2) * size.height / geometry.height);
                let brightest = 0;
                for (let y = middle - 2; y <= middle + 2; y++) {
                    const index = (y * size.width + x) * 4;
                    brightest = Math.max(brightest, bitmap[index], bitmap[index + 1], bitmap[index + 2]);
                }
                return brightest;
            };
            const filledLeft = railBrightness(geometry.filled, .2);
            const filledRight = railBrightness(geometry.filled, .8);
            const unfilledLeft = railBrightness(geometry.unfilled, .2);
            const unfilledRight = railBrightness(geometry.unfilled, .8);
            if (filledLeft <= filledRight + 25 || Math.abs(unfilledLeft - unfilledRight) > 5)
                throw new Error(`Slider track rendering is incorrect: ${[filledLeft, filledRight, unfilledLeft, unfilledRight].join(', ')} geometry=${JSON.stringify(geometry)} size=${JSON.stringify(size)} bytes=${bitmap.length}`);
            if (Math.abs(geometry.buttonLeft - (geometry.filled.x + geometry.filled.width) - 8) > 1)
                throw new Error('Slider must remain 8px from its adjoining Scrollable Text.');
            await window.webContents.executeJavaScript(`document.querySelector('#slider-probe input').focus()`);
            for (const [key, expected] of [['ArrowRight', '41%'], ['Home', '0%'], ['End', '100%']]) {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
                const actual = await window.webContents.executeJavaScript(`document.querySelector('#slider-probe button').textContent`);
                if (actual !== expected) throw new Error(`Slider ${key} should update the adjoining value to ${expected}, got ${actual}.`);
            }
            const position = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('#slider-probe input').getBoundingClientRect();
                return { x: rect.left + rect.width * .75, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...position });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...position });
            const pointerValue = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('#slider-probe input');
                return { value: Number(input.value), text: document.querySelector('#slider-probe button').textContent };
            })()`);
            if (pointerValue.value < 72 || pointerValue.value > 78 || pointerValue.text !== `${pointerValue.value}%`)
                throw new Error(`Slider pointer input did not update its value: ${JSON.stringify(pointerValue)}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountSliderProbe())`,
            );
        }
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
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountProcessIndicatorPreviewProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const rect = await window.webContents.executeJavaScript(`(() => {
                const indicator = document.querySelector('#process-indicator-preview-probe .fray-native-process-indicator-preview');
                const rect = indicator.getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
            const hoverOkay = await window.webContents.executeJavaScript(`(() => {
                const indicator = document.querySelector('#process-indicator-preview-probe .fray-native-process-indicator-preview');
                return indicator.matches(':hover') && getComputedStyle(indicator).width === '50px';
            })()`);
            if (!hoverOkay) throw new Error('Process Indicator real hover did not update its preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
            const focusOkay = await window.webContents.executeJavaScript(`(() => {
                const indicator = document.querySelector('#process-indicator-preview-probe .fray-native-process-indicator-preview');
                return indicator.matches(':focus') && getComputedStyle(indicator).outlineWidth === '3px';
            })()`);
            if (!focusOkay) throw new Error('Process Indicator real focus did not update its preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountProcessIndicatorPreviewProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountLinkPreviewProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const rect = await window.webContents.executeJavaScript(`(() => {
                const link = document.querySelector('#link-preview-probe .fray-native-link-preview');
                if (!link || link.disabled || getComputedStyle(link).color !== 'rgb(10, 10, 10)')
                    throw new Error('Link default preview is missing or disabled.');
                const rect = link.getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rect });
            const hoverOkay = await window.webContents.executeJavaScript(`(() => {
                const link = document.querySelector('#link-preview-probe .fray-native-link-preview');
                return link.matches(':hover') && getComputedStyle(link).color === 'rgb(30, 40, 50)';
            })()`);
            if (!hoverOkay) throw new Error('Link real hover did not update its preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
            const focusOkay = await window.webContents.executeJavaScript(`(() => {
                const link = document.querySelector('#link-preview-probe .fray-native-link-preview');
                return link.matches(':focus') && getComputedStyle(link).outlineWidth === '3px';
            })()`);
            if (!focusOkay) throw new Error('Link real focus did not update its preview.');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountLinkPreviewProbe())`,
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
        const notificationPath = `/@fs${path.join(__dirname, 'notification_probe.tsx')}`;
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(notificationPath)}).then((probe) => probe.testNotifications())`,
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
