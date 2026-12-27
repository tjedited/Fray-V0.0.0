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
        await window.webContents.executeJavaScript(`(() => {
            const host = document.createElement('div');
            host.id = 'axis-link-appearance-probe';
            host.className = 'style-editor';
            const row = document.createElement('div');
            row.className = 'style-editor-property-line';
            const title = document.createElement('div');
            title.className = 'style-editor-property-title';
            const propertyLink = document.createElement('button');
            propertyLink.className = 'style-editor-property-link';
            title.appendChild(propertyLink);
            row.appendChild(title);
            for (const state of ['unlinked', 'linked', 'disabled']) {
                const button = document.createElement('button');
                button.className = 'style-editor-axis-link';
                button.dataset.state = state;
                button.setAttribute('aria-pressed', String(state !== 'unlinked'));
                button.disabled = state === 'disabled';
                row.appendChild(button);
            }
            host.appendChild(row);
            const layerList = document.createElement('div');
            layerList.className = 'style-editor-background-list';
            const layerRow = document.createElement('div');
            layerRow.className = 'fray-drag-list-line';
            const layerCell = document.createElement('div');
            layerCell.className = 'fray-native-container fray-drag-list-item';
            layerCell.dataset.frayVariant = 'fray-container-default';
            layerCell.dataset.selected = 'false';
            layerRow.appendChild(layerCell);
            const emptyLayerCell = document.createElement('div');
            emptyLayerCell.className = 'fray-native-container fray-drag-list-item style-editor-property-value';
            emptyLayerCell.dataset.frayVariant = 'fray-container-default';
            emptyLayerCell.dataset.selected = 'false';
            emptyLayerCell.dataset.empty = 'true';
            const emptyAdd = document.createElement('button');
            emptyAdd.className = 'fray-drag-list-add';
            emptyAdd.textContent = '+';
            emptyLayerCell.appendChild(emptyAdd);
            layerRow.appendChild(emptyLayerCell);
            layerList.appendChild(layerRow);
            const emptyListRow = document.createElement('div');
            emptyListRow.className = 'fray-drag-list-line fray-drag-list-empty';
            const emptyListCell = document.createElement('div');
            emptyListCell.setAttribute('role', 'gridcell');
            const emptyListAdd = document.createElement('button');
            emptyListAdd.className = 'fray-drag-list-empty-add';
            emptyListAdd.textContent = '+';
            emptyListCell.appendChild(emptyListAdd);
            emptyListRow.appendChild(emptyListCell);
            layerList.appendChild(emptyListRow);
            host.appendChild(layerList);
            const layerProperties = document.createElement('div');
            layerProperties.className = 'style-editor-layer-properties';
            const layerPropertyRow = document.createElement('div');
            layerPropertyRow.className = 'style-editor-property-line';
            layerPropertyRow.dataset.rowSelected = 'true';
            layerProperties.appendChild(layerPropertyRow);
            host.appendChild(layerProperties);
            for (const disabled of [false, true]) {
                const accordion = document.createElement('div');
                accordion.className = 'fray-native-accordion style-editor-property-group';
                accordion.dataset.frayVariant = 'fray-accordion-default';
                const heading = document.createElement('div');
                heading.className = 'fray-native-accordion-heading';
                const button = document.createElement('button');
                button.className = 'fray-native-accordion-title';
                button.disabled = disabled;
                heading.appendChild(button);
                accordion.appendChild(heading);
                host.appendChild(accordion);
            }
            const segments = document.createElement('div');
            segments.className = 'fray-native-segmented-control';
            segments.dataset.frayVariant = 'fray-segmented-control-default';
            for (const checked of [true, false]) {
                const button = document.createElement('button');
                button.setAttribute('aria-checked', String(checked));
                segments.appendChild(button);
            }
            host.appendChild(segments);
            document.body.appendChild(host);
        })()`);
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('DOM.enable');
            await window.webContents.debugger.sendCommand('CSS.enable');
            const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
            const rowColors = [];
            for (const selector of ['#axis-link-appearance-probe .style-editor-property-line',
                '#axis-link-appearance-probe .fray-drag-list-line']) {
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                    nodeId: root.nodeId, selector,
                });
                if (!nodeId) throw new Error(`Missing row hover probe: ${selector}`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: ['hover'],
                });
                await new Promise((resolve) => setTimeout(resolve, 200));
                rowColors.push(await window.webContents.executeJavaScript(
                    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`,
                ));
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: [],
                });
            }
            if (rowColors[0] !== rowColors[1] || rowColors[0] === 'rgba(0, 0, 0, 0)')
                throw new Error(`Layer row hover does not match property row: ${rowColors.join(', ')}`);
            const emptySelector = '#axis-link-appearance-probe .fray-drag-list-item[data-empty="true"]';
            const { nodeId: emptyNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: root.nodeId, selector: emptySelector,
            });
            if (!emptyNode) throw new Error('Missing empty layer hover probe');
            const emptyIdle = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector(${JSON.stringify(emptySelector)});
                return { border: getComputedStyle(cell).borderTopColor,
                    addOpacity: getComputedStyle(cell.querySelector('.fray-drag-list-add')).opacity };
            })()`);
            if (emptyIdle.border !== 'rgba(0, 0, 0, 0)' || emptyIdle.addOpacity !== '0')
                throw new Error(`Empty layer must remain invisible without hover: ${JSON.stringify(emptyIdle)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: emptyNode, forcedPseudoClasses: ['hover'],
            });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const emptyHover = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector(${JSON.stringify(emptySelector)});
                const style = getComputedStyle(cell);
                return { border: style.borderTopColor, background: style.backgroundColor, shadow: style.boxShadow,
                    addOpacity: getComputedStyle(cell.querySelector('.fray-drag-list-add')).opacity };
            })()`);
            if (emptyHover.border !== 'rgba(255, 255, 255, 0.22)' || emptyHover.background !== 'rgba(0, 0, 0, 0)' ||
                emptyHover.shadow !== 'none' || emptyHover.addOpacity !== '0.7')
                throw new Error(`Empty layer hover must show an outline and add button: ${JSON.stringify(emptyHover)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: emptyNode, forcedPseudoClasses: [],
            });
            const emptyListSelector = '#axis-link-appearance-probe .fray-drag-list-empty-add';
            const { nodeId: emptyListNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: root.nodeId, selector: emptyListSelector,
            });
            if (!emptyListNode) throw new Error('Missing empty list add probe');
            for (const pseudo of ['hover', 'focus-visible']) {
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId: emptyListNode, forcedPseudoClasses: [pseudo],
                });
                const emptyListAppearance = await window.webContents.executeJavaScript(`(() => {
                    const button = document.querySelector(${JSON.stringify(emptyListSelector)});
                    const cell = getComputedStyle(button.parentElement);
                    return { outline: cell.outlineColor, width: cell.outlineWidth,
                        addOpacity: getComputedStyle(button).opacity };
                })()`);
                if (emptyListAppearance.outline !== 'rgba(255, 255, 255, 0.22)' ||
                    emptyListAppearance.width !== '1px' || emptyListAppearance.addOpacity !== '0.7')
                    throw new Error(`Empty list ${pseudo} must show an outline and add button: ${JSON.stringify(emptyListAppearance)}`);
            }
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: emptyListNode, forcedPseudoClasses: [],
            });
            const emptyListIdle = await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector(${JSON.stringify(emptyListSelector)});
                return { outline: getComputedStyle(button.parentElement).outlineStyle,
                    addOpacity: getComputedStyle(button).opacity };
            })()`);
            if (emptyListIdle.outline !== 'none' || emptyListIdle.addOpacity !== '0')
                throw new Error(`Empty list must remain invisible without hover: ${JSON.stringify(emptyListIdle)}`);
            for (const disabled of [false, true]) {
                const selector = `#axis-link-appearance-probe .fray-native-accordion-title:${disabled ? 'disabled' : 'enabled'}`;
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                    nodeId: root.nodeId, selector,
                });
                if (!nodeId) throw new Error(`Missing ${disabled ? 'disabled' : 'enabled'} accordion hover probe`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: ['hover'],
                });
                await new Promise((resolve) => setTimeout(resolve, 200));
                const color = await window.webContents.executeJavaScript(
                    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`,
                );
                const expected = disabled ? 'rgba(0, 0, 0, 0)' : rowColors[0];
                if (color !== expected) throw new Error(`Accordion hover color ${color}, expected ${expected}`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: [],
                });
            }
            const layerPropertySelector = '#axis-link-appearance-probe .style-editor-layer-properties .style-editor-property-line';
            const { nodeId: layerPropertyNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: root.nodeId, selector: layerPropertySelector,
            });
            if (!layerPropertyNode) throw new Error('Missing layer property hover probe');
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: layerPropertyNode, forcedPseudoClasses: ['hover'],
            });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const layerPropertyHover = await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelector(${JSON.stringify(layerPropertySelector)});
                const inset = getComputedStyle(row, '::before');
                return { background: getComputedStyle(row).backgroundColor, insetBackground: inset.backgroundColor,
                    left: inset.left, right: inset.right, shadow: inset.boxShadow, pointerEvents: inset.pointerEvents };
            })()`);
            if (layerPropertyHover.background !== 'rgba(0, 0, 0, 0)' ||
                layerPropertyHover.insetBackground !== rowColors[0] || layerPropertyHover.left !== '20px' ||
                layerPropertyHover.right !== '0px' || layerPropertyHover.shadow === 'none' ||
                layerPropertyHover.pointerEvents !== 'none')
                throw new Error(`Layer property hover does not follow its inset outline: ${JSON.stringify(layerPropertyHover)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: layerPropertyNode, forcedPseudoClasses: [],
            });
            await window.webContents.executeJavaScript(`(() => {
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-line').dataset.rowSelected = 'true';
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const selectedLayerHighlight = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-line')).backgroundColor`);
            if (selectedLayerHighlight !== rowColors[0])
                throw new Error(`Selected layer row lost its hover highlight: ${selectedLayerHighlight}`);
            await window.webContents.executeJavaScript(`(() => {
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-line').dataset.rowSelected = 'false';
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const fadingLayerHighlight = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-line')).backgroundColor`);
            const layerAlpha = Number(fadingLayerHighlight.match(/,\s*([\d.]+)\)$/)?.[1]);
            if (!(layerAlpha > 0 && layerAlpha < 0.08))
                throw new Error(`Deselected layer row did not fade: ${fadingLayerHighlight}`);
            await window.webContents.executeJavaScript(`(() => {
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-item').dataset.selected = 'true';
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const selectedLayerCell = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('#axis-link-appearance-probe .fray-drag-list-item')).boxShadow`);
            if (!selectedLayerCell.includes('rgba(255, 255, 255, 0.08)'))
                throw new Error(`Selected layer value lost its hover highlight: ${selectedLayerCell}`);
            const propertyLinkStyle = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector('#axis-link-appearance-probe .style-editor-property-link'));
                return { color: style.color, opacity: Number(style.opacity) };
            })()`);
            const { nodeId: propertyLinkNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: root.nodeId, selector: '#axis-link-appearance-probe .style-editor-property-link',
            });
            if (!propertyLinkNode) throw new Error('Missing property link appearance probe');
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: propertyLinkNode, forcedPseudoClasses: ['hover'],
            });
            const propertyHoverOpacity = await window.webContents.executeJavaScript(
                `Number(getComputedStyle(document.querySelector('#axis-link-appearance-probe .style-editor-property-link')).opacity)`,
            );
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: propertyLinkNode, forcedPseudoClasses: [],
            });
            for (const state of ['unlinked', 'linked', 'disabled']) {
                const selector = `#axis-link-appearance-probe [data-state="${state}"]`;
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
                if (!nodeId) throw new Error(`Missing ${state} axis link appearance probe`);
                const opacity = () => window.webContents.executeJavaScript(
                    `Number(getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity)`,
                );
                const idle = await opacity();
                const color = await window.webContents.executeJavaScript(
                    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).color`,
                );
                if (color !== propertyLinkStyle.color || (state !== 'disabled' && idle !== propertyLinkStyle.opacity))
                    throw new Error(`${state} axis link does not match the property link's muted appearance`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus-visible'] });
                if (await opacity() !== idle) throw new Error(`${state} axis link brightened on keyboard focus`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
                const hovered = await opacity();
                if (state === 'disabled' ? hovered !== idle : hovered <= idle || hovered !== propertyHoverOpacity)
                    throw new Error(`${state} axis link has incorrect hover opacity`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
            }
            for (const checked of [true, false]) {
                const selector = `#axis-link-appearance-probe .fray-native-segmented-control [aria-checked="${checked}"]`;
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
                if (!nodeId) throw new Error('Missing segment appearance probe');
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
                const color = await window.webContents.executeJavaScript(
                    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).color`,
                );
                const expected = checked ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
                if (color !== expected) throw new Error(`Hovered segment has color ${color}, expected ${expected}`);
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
            }
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(`document.getElementById('axis-link-appearance-probe').remove()`);
        }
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
                        if (appearance === 'outlined' && label === 'pressed') {
                            const colors = await window.webContents.executeJavaScript(`(() => {
                                const button = document.querySelector('#native-preset-state-probe [data-preset="${id}"] > button');
                                const style = getComputedStyle(button);
                                return [style.backgroundColor, style.color];
                            })()`);
                            if (colors[0] !== 'rgb(255, 255, 255)' || colors[1] !== 'rgb(0, 0, 0)')
                                throw new Error(`${id} pressed state is not filled with dark text: ${colors.join(', ')}`);
                        }
                    }
                    for (const nodeId of nodeIds)
                        await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
                }
            }
            await window.webContents.executeJavaScript(`(() => {
                for (const direction of ['horizontal', 'vertical']) {
                    const divider = document.createElement('div');
                    divider.id = 'divider-spacing-' + direction;
                    divider.className = 'workspace-divider workspace-divider-' + direction;
                    divider.style.cssText = 'width: 14px; height: 14px;';
                    document.body.appendChild(divider);
                }
            })()`);
            for (const direction of ['horizontal', 'vertical']) {
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                    nodeId: root.nodeId, selector: `#divider-spacing-${direction}`,
                });
                if (!nodeId) throw new Error(`Missing ${direction} workspace divider fixture`);
                for (const state of ['hover', 'focus-visible']) {
                    await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [state] });
                    const center = await window.webContents.executeJavaScript(`(() => {
                        const line = getComputedStyle(document.getElementById('divider-spacing-${direction}'), '::after');
                        const matrix = new DOMMatrixReadOnly(line.transform);
                        return ${direction === 'horizontal' ? 'parseFloat(line.left) + matrix.m41 + parseFloat(line.width) / 2' :
                            'parseFloat(line.top) + matrix.m42 + parseFloat(line.height) / 2'};
                    })()`);
                    if (Math.abs(center - 7) >= 0.01) throw new Error(`${direction} ${state} divider is not centered: ${center}`);
                }
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
            }
            await window.webContents.executeJavaScript(`document.querySelectorAll('[id^="divider-spacing-"]').forEach((item) => item.remove())`);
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
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testResponsiveColorField())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testSharedRecentColors())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testDropdownVariants())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testDropdownSizing())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testNativeMenuMotion())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testAutocompleteVariants())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testPropertyValueTextStyles())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testMenuSelectionPreviews())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountFontTypingProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            for (const character of 'Open Sans') {
                const code = character === ' ' ? 'Space' : `Key${character.toUpperCase()}`;
                const windowsVirtualKeyCode = character === ' ' ? 32 : character.toUpperCase().charCodeAt(0);
                for (const type of ['rawKeyDown', 'char', 'keyUp']) {
                    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                        type, key: character, code, windowsVirtualKeyCode,
                        ...(type === 'char' ? { text: character } : {}),
                    });
                }
                if (character === ' ') {
                    const partial = await window.webContents.executeJavaScript(
                        `import(${JSON.stringify(editorPath)}).then((probe) => probe.readFontTypingProbe())`,
                    );
                    if (partial.value !== 'Open ' || partial.invalid !== 'true' || partial.saved !== 'Arial' || partial.saves !== 0)
                        throw new Error(`Font space or unsaved draft failed: ${JSON.stringify(partial)}`);
                }
            }
            const complete = await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.readFontTypingProbe())`,
            );
            if (complete.value !== 'Open Sans' || complete.invalid !== 'false' || complete.saved !== '"Open Sans"' || complete.saves !== 0)
                throw new Error(`Matching font did not preview without saving: ${JSON.stringify(complete)}`);
            for (const type of ['rawKeyDown', 'keyUp'])
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape' });
            const committed = await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.readFontTypingProbe())`,
            );
            if (committed.value !== 'Open Sans' || committed.saves !== 1)
                throw new Error(`Closing the font menu did not save once: ${JSON.stringify(committed)}`);
            await window.webContents.executeJavaScript(
                `document.querySelector('#font-typing-probe [aria-label="Fray Button Medium font-family"]').click()`,
            );
            for (const type of ['rawKeyDown', 'keyUp'])
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'ArrowUp', code: 'ArrowUp' });
            const navigated = await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.readFontTypingProbe())`,
            );
            if (navigated.value !== 'Arial' || navigated.saves !== 1)
                throw new Error(`Font arrow key did not preview without saving: ${JSON.stringify(navigated)}`);
            for (const type of ['rawKeyDown', 'keyUp'])
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape' });
            const final = await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.readFontTypingProbe())`,
            );
            if (final.value !== 'Arial' || final.saves !== 2)
                throw new Error(`Font navigation did not commit once on close: ${JSON.stringify(final)}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountFontTypingProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testNativeMenuGeometry())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testColorPickerContentPlacement())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testNativeMenuScrolling())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountNativeMenuScrollProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            for (const [label, menuSelector, fieldSelector] of [
                ['Wheel dropdown', '[role="listbox"][aria-label="Wheel dropdown"]', null],
                ['Wheel autocomplete', '[role="listbox"][aria-label="Wheel autocomplete"]', null],
                ['Wheel color:', '[aria-label="Wheel color picker"]', '.fray-native-color-field'],
            ]) {
                await window.webContents.executeJavaScript(`(() => {
                    document.getElementById('menu-scroll-probe').scrollTop = 0;
                    document.querySelector(${JSON.stringify(`[aria-label^="${label}"]`)}).click();
                })()`);
                await new Promise((resolve) => setTimeout(resolve, 300));
                if (label === 'Wheel dropdown') {
                    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
                    await window.webContents.executeJavaScript(
                        `document.querySelector('[aria-label="Wheel dropdown"][role="combobox"]').focus()`,
                    );
                    for (const key of ['ArrowDown', 'ArrowUp']) {
                        for (const type of ['rawKeyDown', 'keyUp'])
                            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code: key });
                    }
                    const outline = await window.webContents.executeJavaScript(`(() => {
                        const trigger = document.querySelector('[aria-label="Wheel dropdown"][role="combobox"]');
                        return { style: getComputedStyle(trigger).outlineStyle,
                            focused: trigger.matches(':focus-visible'), open: trigger.getAttribute('aria-expanded'),
                            active: document.getElementById(trigger.getAttribute('aria-activedescendant'))?.textContent };
                    })()`);
                    if (!outline.focused || outline.open !== 'true' || outline.active !== 'One' || outline.style !== 'none')
                        throw new Error(`Arrow navigation must not add an outline to the open dropdown: ${JSON.stringify(outline)}`);
                    for (const type of ['rawKeyDown', 'keyUp'])
                        await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter' });
                    await new Promise((resolve) => setTimeout(resolve, 400));
                    const closed = await window.webContents.executeJavaScript(`(() => {
                        const trigger = document.querySelector('[aria-label="Wheel dropdown"][role="combobox"]');
                        return { style: getComputedStyle(trigger).outlineStyle, open: trigger.getAttribute('aria-expanded'),
                            focused: trigger.matches(':focus-visible'), active: document.activeElement?.getAttribute('aria-label'),
                            width: trigger.style.width };
                    })()`);
                    if (closed.open !== 'false' || !closed.focused || closed.style !== 'none')
                        throw new Error(`Closed dropdown must not add a global focus outline: ${JSON.stringify(closed)}`);
                    if (closed.width)
                        throw new Error(`Closing dropdown must release its animated width: ${JSON.stringify(closed)}`);
                    await window.webContents.executeJavaScript(
                        `document.querySelector('[aria-label="Wheel dropdown"][role="combobox"]').click()`,
                    );
                    await new Promise((resolve) => setTimeout(resolve, 300));
                }
                await window.webContents.executeJavaScript(`(() => {
                    const trigger = document.querySelector(${JSON.stringify(`[aria-label^="${label}"]`)});
                    const anchor = ${fieldSelector ? `trigger.closest(${JSON.stringify(fieldSelector)})` : 'trigger'};
                    const menu = document.querySelector(${JSON.stringify(menuSelector)});
                    window.frayScrollSamples = { active: true, frames: [] };
                    const sample = () => {
                        if (!window.frayScrollSamples.active) return;
                        const field = anchor.getBoundingClientRect(), popup = menu.getBoundingClientRect();
                        const gap = anchor.dataset.menuSide === 'above' ? popup.bottom - field.top - 1 : popup.top - field.bottom + 1;
                        window.frayScrollSamples.frames.push({ gap, top: document.getElementById('menu-scroll-probe').scrollTop });
                        requestAnimationFrame(sample);
                    };
                    requestAnimationFrame(sample);
                })()`);
                for (let step = 0; step < 4; step++) {
                    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                        { type: 'mouseWheel', x: 320, y: 100, deltaX: 0, deltaY: 15 });
                    await new Promise((resolve) => setTimeout(resolve, 35));
                }
                await new Promise((resolve) => setTimeout(resolve, 100));
                const result = await window.webContents.executeJavaScript(`(() => {
                    window.frayScrollSamples.active = false;
                    return window.frayScrollSamples.frames;
                })()`);
                if (!result.some((frame) => frame.top > 0) || result.some((frame) => Math.abs(frame.gap) > 1.5))
                    throw new Error(`${label} menu lagged during wheel scrolling: ${JSON.stringify(result)}`);
                await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(`[aria-label^="${label}"]`)}).click()`);
                await new Promise((resolve) => setTimeout(resolve, 200));
            }
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountNativeMenuScrollProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testAccordionVariants())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountAccordionProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            await window.webContents.executeJavaScript(`document.querySelector('#accordion-probe .fray-native-accordion-title').focus()`);
            const key = async (value, code, windowsVirtualKeyCode) => {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: value, code, windowsVirtualKeyCode });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', key: value, code, windowsVirtualKeyCode, text: value === 'Enter' ? '\r' : value });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code, windowsVirtualKeyCode });
            };
            const click = async (position) => {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
            };
            await key('Enter', 'Enter', 13);
            const openingError = await window.webContents.executeJavaScript(`(() => {
                const title = document.querySelector('#accordion-probe .fray-native-accordion-title');
                const panel = document.getElementById(title.getAttribute('aria-controls'));
                if (title.getAttribute('aria-expanded') !== 'true' || panel.inert || panel.getAttribute('aria-hidden') !== 'false')
                    return 'Keyboard expansion did not expose accordion content: ' + title.outerHTML + ', panel=' + panel.outerHTML.slice(0, 180);
                return '';
            })()`);
            if (openingError) throw new Error(openingError);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const point = await window.webContents.executeJavaScript(`(() => {
                const titles = document.querySelectorAll('#accordion-probe .fray-native-accordion-title');
                const panel = document.getElementById(titles[0].getAttribute('aria-controls'));
                const rect = titles[1].getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, height: panel.getBoundingClientRect().height, style: panel.style.height, overflow: panel.style.overflow };
            })()`);
            if (point.height <= 0 || point.style !== 'auto' || point.overflow !== 'visible') throw new Error(`Accordion expansion did not finish: ${JSON.stringify(point)}`);
            await click({ x: point.x, y: point.y });
            const independent = await window.webContents.executeJavaScript(`(() => {
                const titles = document.querySelectorAll('#accordion-probe .fray-native-accordion-title');
                if (titles[0].getAttribute('aria-expanded') !== 'true' || titles[1].getAttribute('aria-expanded') !== 'true' || !titles[2].disabled)
                    return false;
                titles[0].focus();
                return true;
            })()`);
            if (!independent) throw new Error('Accordion groups did not remain independent or disabled');
            await key(' ', 'Space', 32);
            const collapsed = await window.webContents.executeJavaScript(`(() => {
                const title = document.querySelector('#accordion-probe .fray-native-accordion-title');
                const panel = document.getElementById(title.getAttribute('aria-controls'));
                return title.getAttribute('aria-expanded') === 'false' && panel.inert && panel.getAttribute('aria-hidden') === 'true';
            })()`);
            if (!collapsed) throw new Error('Keyboard collapse did not hide accordion content');
            await new Promise((resolve) => setTimeout(resolve, 300));
            if (await window.webContents.executeJavaScript(`document.getElementById(document.querySelector('#accordion-probe .fray-native-accordion-title').getAttribute('aria-controls')).getBoundingClientRect().height`) !== 0)
                throw new Error('Accordion collapse did not finish');
            await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
                features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
            });
            await key('Enter', 'Enter', 13);
            await new Promise((resolve) => setTimeout(resolve, 50));
            if (await window.webContents.executeJavaScript(`document.getElementById(document.querySelector('#accordion-probe .fray-native-accordion-title').getAttribute('aria-controls')).style.height`) !== 'auto')
                throw new Error('Accordion did not respect reduced motion');
            await window.webContents.executeJavaScript(`document.querySelector('#accordion-probe .fray-native-accordion-content button').focus()`);
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.closeAccordionProbe())`,
            );
            if (!await window.webContents.executeJavaScript(`document.activeElement === document.querySelector('#accordion-probe .fray-native-accordion-title')`))
                throw new Error('Closing a controlled accordion did not restore focus from its content');
        } finally {
            await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountAccordionProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountDropdownProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const point = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Dropdown probe"]').getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            const click = async (position) => {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
            };
            await click(point);
            await new Promise((resolve) => setTimeout(resolve, 550));
            const option = await window.webContents.executeJavaScript(`(() => {
                const trigger = document.querySelector('[aria-label="Dropdown probe"]');
                const list = document.querySelector('[role="listbox"][aria-label="Dropdown probe"]');
                if (!list || list.getBoundingClientRect().bottom > trigger.getBoundingClientRect().top + 1)
                    throw new Error('Dropdown did not flip above the viewport edge');
                const target = Array.from(list.querySelectorAll('[role="option"]')).find((item) => item.textContent === 'Two');
                const rect = target.getBoundingClientRect();
                if (!target.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)))
                    throw new Error('Dropdown option is clipped or obscured');
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            await click(option);
            const selected = await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Dropdown probe"]').textContent`);
            if (!selected.includes('Two')) throw new Error('Pointer selection failed');
            await click(point);
            await click({ x: 1, y: 1 });
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Dropdown probe"]').getAttribute('aria-expanded')`) !== 'false')
                throw new Error('Outside pointer did not close the dropdown');
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountDropdownProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountAutocompleteProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const point = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Autocomplete probe"]').getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            const click = async (position) => {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
            };
            await click(point);
            const focusStyle = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector('[aria-label="Autocomplete probe"]'));
                return { outline: style.outlineStyle, border: style.borderColor };
            })()`);
            if (focusStyle.outline !== 'none' || focusStyle.border !== 'rgb(255, 255, 255)')
                throw new Error(`Autocomplete editing must use the simple Text Field focus style: ${JSON.stringify(focusStyle)}`);
            await window.webContents.debugger.sendCommand('Input.insertText', { text: 'rob' });
            for (const [key, code, windowsVirtualKeyCode] of [['ArrowDown', 'ArrowDown', 40], ['Enter', 'Enter', 13]]) {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
            }
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Autocomplete probe"]').value`) !== 'Roboto')
                throw new Error('Autocomplete keyboard selection failed');
            await click(point);
            await new Promise((resolve) => setTimeout(resolve, 550));
            const option = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Autocomplete probe"]');
                const list = document.getElementById(input.getAttribute('aria-controls'));
                if (!list || list.getBoundingClientRect().bottom > input.getBoundingClientRect().top + 1)
                    throw new Error('Autocomplete did not flip above the viewport edge');
                const target = Array.from(list.querySelectorAll('[role="option"]')).find((item) => item.textContent === 'Verdana');
                const rect = target.getBoundingClientRect();
                if (document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== target)
                    throw new Error('Autocomplete option is clipped or obscured');
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            await click(option);
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Autocomplete probe"]').value`) !== 'Verdana')
                throw new Error('Autocomplete pointer selection failed');
            const controlPoint = async (arrow) => window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Autocomplete probe"]').getBoundingClientRect();
                return { x: ${arrow ? 'rect.left + 10' : 'rect.right - 8'}, y: rect.y + rect.height / 2 };
            })()`);
            const expanded = async () => window.webContents.executeJavaScript(
                `document.querySelector('[aria-label="Autocomplete probe"]').getAttribute('aria-expanded')`,
            );
            for (const arrow of [true, false]) {
                await click(await controlPoint(arrow));
                if (await expanded() !== 'true') throw new Error(`Autocomplete ${arrow ? 'arrow' : 'text'} did not open the list`);
                await click(await controlPoint(arrow));
                if (await expanded() !== 'false') throw new Error(`Autocomplete ${arrow ? 'arrow' : 'text'} did not close the list`);
            }
            await click(await controlPoint(false));
            await new Promise((resolve) => setTimeout(resolve, 300));
            const drag = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Autocomplete probe"]').getBoundingClientRect();
                return { start: { x: rect.right - 8, y: rect.y + rect.height / 2 },
                    end: { x: rect.left + 20, y: rect.y + rect.height / 2 } };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...drag.start });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...drag.start });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...drag.end });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...drag.end });
            const selection = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Autocomplete probe"]');
                return { value: input.value, start: input.selectionStart, end: input.selectionEnd, open: input.getAttribute('aria-expanded') };
            })()`);
            if (selection.start === selection.end || selection.open !== 'true')
                throw new Error(`Dragging must select text without toggling suggestions: ${JSON.stringify(selection)}`);
            await window.webContents.debugger.sendCommand('Input.insertText', { text: 'Test' });
            const edited = await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Autocomplete probe"]').value`);
            if (edited !== selection.value.slice(0, selection.start) + 'Test' + selection.value.slice(selection.end))
                throw new Error('Autocomplete did not edit the selected text');
            await click({ x: 1, y: 1 });
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Autocomplete probe"]').getAttribute('aria-expanded')`) !== 'false')
                throw new Error('Outside pointer did not close autocomplete');
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountAutocompleteProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountColorFieldProbe('linear-gradient(#000000, #ffffff)'))`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Gradient probe:"]').click()`);
            await new Promise((resolve) => setTimeout(resolve, 250));
            for (const width of [360, 600]) {
                await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Gradient probe:"]').closest('.fray-native-color-field').style.width = '${width}px'`);
                await new Promise((resolve) => setTimeout(resolve, 100));
                const spacing = await window.webContents.executeJavaScript(`(() => {
                    const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                    const bounds = (element) => { const r = element.getBoundingClientRect();
                        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
                    const children = [...picker.children].map((element) => ({ name: element.className, ...bounds(element) }));
                    const plane = bounds(picker.querySelector('.fray-color-picker-plane'));
                    const palettes = [...picker.querySelectorAll('.fray-color-picker-palette')].map(bounds);
                    const channels = bounds(picker.querySelector('.fray-color-picker-channels'));
                    const opacity = bounds(picker.querySelector('.fray-color-picker-opacity'));
                    const hex = bounds(picker.querySelector('.fray-color-picker-hex-row'));
                    const panel = bounds(picker);
                    return { children, plane, palettes, channels, opacity, hex, panel };
                })()`);
                const tolerance = 0.1;
                if (Math.abs(spacing.children[0].top - spacing.panel.top - 9) > tolerance ||
                    Math.abs(spacing.panel.bottom - spacing.children.at(-1).bottom - 9) > tolerance ||
                    spacing.children.slice(1).some((item, index) =>
                        Math.abs(item.top - spacing.children[index].bottom - 8) > tolerance) ||
                    Math.abs(spacing.palettes[1].top - spacing.palettes[0].bottom - 8) > tolerance ||
                    Math.abs(spacing.channels.top - spacing.palettes[1].bottom - 8) > tolerance ||
                    Math.abs(spacing.channels.bottom - spacing.opacity.bottom) > tolerance ||
                    Math.abs(spacing.hex.top - spacing.channels.bottom - 8) > tolerance ||
                    (width < 420 && Math.abs(spacing.palettes[0].top - spacing.plane.bottom - 8) > tolerance) ||
                    (width >= 420 && Math.abs(spacing.plane.bottom - spacing.hex.bottom) > tolerance))
                    throw new Error(`Picker elements must have consistent visible spacing at ${width}px: ${JSON.stringify(spacing)}`);
            }
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Gradient probe:"]').closest('.fray-native-color-field').style.width = ''`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe channel format"]').click()`);
            await new Promise((resolve) => setTimeout(resolve, 150));
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"][aria-label="Gradient probe channel format"] [data-value="hsl"]').click()`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe hue channel"]').click()`);
            const editingLabel = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('input[aria-label="Gradient probe hue channel"]');
                return { focused: input === document.activeElement, color: getComputedStyle(input.parentElement).color };
            })()`);
            if (!editingLabel.focused || editingLabel.color !== 'rgb(255, 255, 255)')
                throw new Error(`An edited channel label must stay bright: ${JSON.stringify(editingLabel)}`);
            await window.webContents.executeJavaScript(`document.querySelector('input[aria-label="Gradient probe hue channel"]').blur()`);
            for (const [channel, amount] of [['hue channel', 120], ['saturation', 50]]) {
                const point = await window.webContents.executeJavaScript(`(() => {
                    const input = document.querySelector('[aria-label="Gradient probe ${channel}"]');
                    input.scrollIntoView({ block: 'center' });
                    const rect = input.getBoundingClientRect();
                    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
                })()`);
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                    { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...point });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                    { type: 'mouseMoved', button: 'left', buttons: 1, x: point.x + amount, y: point.y });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                    { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: point.x + amount, y: point.y });
                const labelState = await window.webContents.executeJavaScript(`(() => {
                    const control = document.querySelector('[aria-label="Gradient probe ${channel}"]');
                    const label = control.parentElement;
                    return { color: getComputedStyle(label).color, hovered: label.matches(':hover'),
                        focused: control.matches(':focus'), focusVisible: control.matches(':focus-visible') };
                })()`);
                if (labelState.hovered || labelState.color !== 'rgb(138, 138, 138)')
                    throw new Error(`Released ${channel} label must dim after dragging away: ${JSON.stringify(labelState)}`);
            }
            const blackHsl = await window.webContents.executeJavaScript(`(() => {
                const area = document.querySelector('[aria-label="Gradient probe saturation and brightness"]');
                const marker = area.querySelector('span');
                const rect = area.getBoundingClientRect();
                return { hue: document.querySelector('[aria-label="Gradient probe hue"]').value,
                    color: getComputedStyle(area).backgroundColor, left: marker.style.left, top: marker.style.top,
                    x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            if (blackHsl.hue !== '120' || blackHsl.color !== 'rgb(0, 255, 0)' ||
                blackHsl.left !== '50%' || blackHsl.top !== '100%')
                throw new Error(`HSL edits must move the black stop's hue and saturation indicators: ${JSON.stringify(blackHsl)}`);
            const alphaPoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Gradient probe opacity"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...alphaPoint });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseMoved', button: 'left', buttons: 1, x: alphaPoint.x - 10, y: alphaPoint.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: alphaPoint.x - 10, y: alphaPoint.y });
            const blackAlpha = await window.webContents.executeJavaScript(`({
                hue: document.querySelector('[aria-label="Gradient probe hue channel"]').textContent,
                saturation: document.querySelector('[aria-label="Gradient probe saturation"]').textContent,
                opacity: document.querySelector('[aria-label="Gradient probe opacity"]').textContent
            })`);
            if (Number(blackAlpha.hue) !== 120 || Number(blackAlpha.saturation) !== 50 || blackAlpha.opacity !== '90%')
                throw new Error(`Opacity must preserve the black stop's HSL values: ${JSON.stringify(blackAlpha)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe hue"]').focus()`);
            for (const [key, expected] of [['ArrowRight', 121], ['ArrowLeft', 120]]) {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                    { type: 'keyDown', key, code: key, windowsVirtualKeyCode: key === 'ArrowRight' ? 39 : 37 });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                    { type: 'keyUp', key, code: key, windowsVirtualKeyCode: key === 'ArrowRight' ? 39 : 37 });
                const channels = await window.webContents.executeJavaScript(`({
                    hue: document.querySelector('[aria-label="Gradient probe hue channel"]').textContent,
                    saturation: document.querySelector('[aria-label="Gradient probe saturation"]').textContent
                })`);
                if (Number(channels.hue) !== expected || Number(channels.saturation) !== 50)
                    throw new Error(`Hue slider must retain the black stop's HSL values: ${JSON.stringify(channels)}`);
            }
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: blackHsl.x, y: blackHsl.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: blackHsl.x, y: blackHsl.y });
            const lifted = await window.webContents.executeJavaScript(`({
                hue: document.querySelector('[aria-label="Gradient probe hue channel"]').textContent,
                gradient: document.querySelector('#color-field-probe > div').dataset.gradient
            })`);
            if (Number(lifted.hue) !== 120 || !lifted.gradient.includes('#408040'))
                throw new Error(`Moving the plane off black must retain the chosen hue: ${JSON.stringify(lifted)}`);
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => { probe.unmountColorFieldProbe(); probe.mountColorFieldProbe(); })`,
            );
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Solid probe:"]').click()`);
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.testColorPickerContainer())`,
            );
            await new Promise((resolve) => setTimeout(resolve, 200));
            let narrowSlotWidth = 0;
            for (const width of [140, 360]) {
                await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = '${width}px'`);
                await new Promise((resolve) => setTimeout(resolve, 100));
                const geometry = await window.webContents.executeJavaScript(`(() => {
                    const field = document.querySelector('#color-field-probe .fray-native-color-field');
                    const panel = document.querySelector('[aria-label="Solid probe picker"]');
                    const fieldRect = field.getBoundingClientRect();
                    const panelRect = panel.getBoundingClientRect();
                    const side = panel.dataset.menuSide;
                    const fieldStyle = getComputedStyle(field);
                    const panelStyle = getComputedStyle(panel);
                    const rows = [...panel.querySelectorAll('.fray-color-picker-swatches')].map((row) => {
                        const children = [...row.children];
                        const first = children[0]?.getBoundingClientRect();
                        const last = children.at(-1)?.getBoundingClientRect();
                        const bounds = row.getBoundingClientRect();
                        return { label: row.getAttribute('aria-label'), count: children.length,
                            size: first?.width, height: first?.height, start: first && Math.abs(first.left - bounds.left),
                            end: last && Math.abs(last.right - bounds.right),
                            labelLeft: row.previousElementSibling?.getBoundingClientRect().right <= bounds.left,
                            labelColor: getComputedStyle(row.previousElementSibling).color,
                            labelSelection: getComputedStyle(row.previousElementSibling).userSelect,
                            placeholders: children.every((child) => child.classList.contains('fray-color-picker-empty-swatch') &&
                                child.getAttribute('aria-hidden') === 'true') };
                    });
                    return { fieldWidth: fieldRect.width, panelWidth: panelRect.width,
                        leftDifference: Math.abs(fieldRect.left - panelRect.left), side,
                        fieldJoin: field.dataset.menuJoin, panelJoin: panel.dataset.menuJoin,
                        fieldRadius: side === 'above' ? fieldStyle.borderTopLeftRadius : fieldStyle.borderBottomLeftRadius,
                        panelRadius: side === 'above' ? panelStyle.borderBottomLeftRadius : panelStyle.borderTopLeftRadius,
                        fieldOuter: side === 'above' ? [fieldStyle.borderBottomLeftRadius, fieldStyle.borderBottomRightRadius] :
                            [fieldStyle.borderTopLeftRadius, fieldStyle.borderTopRightRadius],
                        panelOuter: side === 'above' ? [panelStyle.borderTopLeftRadius, panelStyle.borderTopRightRadius] :
                            [panelStyle.borderBottomLeftRadius, panelStyle.borderBottomRightRadius], rows };
                })()`);
                if (Math.abs(geometry.fieldWidth - width) > 1 || Math.abs(geometry.panelWidth - geometry.fieldWidth) > 1 ||
                    geometry.leftDifference > 1 || geometry.fieldJoin !== 'both' || geometry.panelJoin !== 'both' ||
                    geometry.fieldRadius !== '0px' || geometry.panelRadius !== '0px' ||
                    geometry.fieldOuter.join(',') !== geometry.panelOuter.join(','))
                    throw new Error(`Color picker must follow and join its field: ${JSON.stringify(geometry)}`);
                if (geometry.rows.length !== 2 ||
                    geometry.rows[0].label !== 'Solid probe recent colors' ||
                    geometry.rows[1].label !== 'Solid probe theme colors' ||
                    geometry.rows.some((row) => row.count !== 6 || row.height !== 16 ||
                        row.start > 1 || row.end > 1 || !row.labelLeft || !row.placeholders ||
                        row.labelColor !== 'rgb(138, 138, 138)' || row.labelSelection !== 'none'))
                    throw new Error(`Palette rows must fill the picker with six empty slots: ${JSON.stringify(geometry.rows)}`);
                if (width === 140) narrowSlotWidth = geometry.rows[0].size;
                else if (geometry.rows[0].size <= narrowSlotWidth)
                    throw new Error(`Palette slots did not stretch: ${JSON.stringify(geometry.rows)}`);
            }
            for (const width of [390, 420, 600, 390]) {
                await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = '${width}px'`);
                await new Promise((resolve) => setTimeout(resolve, 100));
                const layout = await window.webContents.executeJavaScript(`(() => {
                    const picker = document.querySelector('[aria-label="Solid probe picker"]');
                    const rect = (selector) => {
                        const box = picker.querySelector(selector).getBoundingClientRect();
                        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width };
                    };
                    return { picker: picker.getBoundingClientRect().width, plane: rect('.fray-color-picker-plane'),
                        area: rect('.fray-color-picker-area'), hue: rect('.fray-color-picker-hue'),
                        channels: rect('.fray-color-picker-channels'), palettes: rect('.fray-color-picker-palettes'),
                        details: rect('.fray-color-picker-details'), hex: rect('[aria-label="Solid probe hex"]'),
                        opacity: rect('[aria-label="Solid probe opacity"]'),
                        swatches: rect('.fray-color-picker-swatches'), hexRow: rect('.fray-color-picker-hex-row'),
                        spacing: {
                            padding: getComputedStyle(picker).padding,
                            plane: getComputedStyle(picker.querySelector('.fray-color-picker-plane')).gap,
                            columns: getComputedStyle(picker.querySelector('.fray-color-picker-details')).columnGap,
                            palettes: getComputedStyle(picker.querySelector('.fray-color-picker-palette')).gap,
                            swatches: getComputedStyle(picker.querySelector('.fray-color-picker-swatches')).gap,
                            content: getComputedStyle(picker.querySelector('.fray-color-picker-content')).columnGap
                        },
                        order: !!(picker.querySelector('.fray-color-picker-palettes').compareDocumentPosition(
                            picker.querySelector('.fray-color-picker-channels')) & Node.DOCUMENT_POSITION_FOLLOWING),
                        labelFits: (() => { const text = picker.querySelector('[aria-label="Solid probe channel format"] .fray-native-dropdown-value');
                            return text.scrollWidth <= text.clientWidth; })(),
                        format: rect('[aria-label="Solid probe channel format"]') };
                })()`);
                const wide = width >= 420;
                if (Math.abs(layout.picker - width) > 1 || !layout.order || !layout.labelFits ||
                    Math.abs(layout.hex.left - layout.swatches.left) > 1 ||
                    Math.abs(layout.hex.right - layout.swatches.right) > 1 ||
                    Math.abs(layout.hexRow.top - layout.channels.bottom - 8) > 1 ||
                    layout.spacing.padding !== '8px' || layout.spacing.plane !== '8px' ||
                    layout.spacing.columns !== '16px' || layout.spacing.palettes !== '8px 16px' ||
                    layout.spacing.swatches !== '8px' || (wide && layout.spacing.content !== '16px') ||
                    layout.swatches.left - layout.format.right < 15.9 ||
                    (wide && (layout.plane.right > layout.details.left || layout.channels.left !== layout.palettes.left ||
                        Math.abs(layout.plane.top - layout.palettes.top) > 1 ||
                        layout.palettes.bottom > layout.channels.top ||
                        Math.abs(layout.plane.bottom - layout.hexRow.bottom) > 1 ||
                        Math.abs(layout.area.bottom - layout.hexRow.bottom) > 1 ||
                        Math.abs(layout.hue.bottom - layout.hexRow.bottom) > 1)) ||
                    (!wide && (layout.plane.bottom > layout.palettes.top || layout.palettes.bottom > layout.channels.top)))
                    throw new Error(`Picker must adapt its lower layout at ${width}px: ${JSON.stringify(layout)}`);
            }
            await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = '200px'`);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const hexRow = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Solid probe picker"]');
                const controls = ['channel format', 'hex', 'opacity']
                    .map((name) => picker.querySelector('[aria-label="Solid probe ' + name + '"]'));
                const bounds = picker.getBoundingClientRect();
                const input = controls[1];
                const style = getComputedStyle(input);
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d');
                context.font = style.font;
                return { controls: controls.map((control) => {
                    const rect = control.getBoundingClientRect();
                    return { height: rect.height, left: rect.left - bounds.left, right: rect.right - bounds.right,
                        top: rect.top - bounds.top, bottom: rect.bottom - bounds.bottom,
                        absoluteTop: rect.top, absoluteBottom: rect.bottom };
                }), textWidth: context.measureText(input.value).width,
                    inputWidth: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
            })()`);
            if (hexRow.controls.some((item) => item.left < -1 || item.right > 1 || item.top < -1 || item.bottom > 1) ||
                hexRow.textWidth > hexRow.inputWidth + 1 || hexRow.controls[1].absoluteTop < hexRow.controls[2].absoluteBottom ||
                Math.abs(hexRow.controls[1].right + 9) > 1)
                throw new Error(`HEX must fit beneath the channels at 200px: ${JSON.stringify(hexRow)}`);
            const hexPoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Solid probe hex"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...hexPoint });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...hexPoint });
            const hexSelection = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Solid probe hex"]');
                return { focused: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd, length: input.value.length };
            })()`);
            if (!hexSelection.focused || hexSelection.start !== 0 || hexSelection.end !== hexSelection.length)
                throw new Error(`Clicking HEX must select its entire value: ${JSON.stringify(hexSelection)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe hex"]').blur()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            const hexAlphaLabel = await window.webContents.executeJavaScript(`(() => {
                const wrapper = document.querySelector('[aria-label="Solid probe opacity"]').parentElement;
                return { text: wrapper.firstElementChild.innerText.trim(), color: getComputedStyle(wrapper).color };
            })()`);
            if (hexAlphaLabel.text !== 'Alpha' || hexAlphaLabel.color !== 'rgb(138, 138, 138)')
                throw new Error(`HEX opacity must have a dim Alpha label: ${JSON.stringify(hexAlphaLabel)}`);
            const closedFormatColor = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('[aria-label="Solid probe channel format"]')).color`);
            if (closedFormatColor !== 'rgb(138, 138, 138)')
                throw new Error(`Closed channel dropdown must be dim: ${closedFormatColor}`);
            const formatPoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Solid probe channel format"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...formatPoint });
            const hoveredFormat = await window.webContents.executeJavaScript(`(() => {
                const control = document.querySelector('[aria-label="Solid probe channel format"]');
                const style = getComputedStyle(control);
                return { hovered: control.matches(':hover'), color: style.color, border: style.borderColor };
            })()`);
            if (!hoveredFormat.hovered || hoveredFormat.color !== 'rgb(138, 138, 138)' || hoveredFormat.border === 'rgb(255, 255, 255)')
                throw new Error(`Hovering a closed channel dropdown must not brighten it: ${JSON.stringify(hoveredFormat)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe channel format"]').click()`);
            const openFormatStyle = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector('[aria-label="Solid probe channel format"]'));
                return { color: style.color, border: style.borderColor };
            })()`);
            if (openFormatStyle.color !== 'rgb(255, 255, 255)' || openFormatStyle.border !== 'rgb(255, 255, 255)')
                throw new Error(`Open channel dropdown must brighten: ${JSON.stringify(openFormatStyle)}`);
            const channelOptions = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[role="listbox"][aria-label="Solid probe channel format"] [role="option"]'),
                (option) => option.dataset.value).join(',')`);
            if (channelOptions !== 'rgb,hsl') throw new Error(`Channel menu must offer RGB and HSL: ${channelOptions}`);
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"][aria-label="Solid probe channel format"] [data-value="rgb"]').click()`);
            if (await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('[aria-label="Solid probe channel format"]')).color`) !== 'rgb(138, 138, 138)')
                throw new Error('Closing a hovered channel dropdown must restore its dim appearance');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            for (const width of [200, 360, 420]) {
                await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = '${width}px'`);
                await new Promise((resolve) => setTimeout(resolve, 100));
                const channels = await window.webContents.executeJavaScript(`(() => {
                    const row = document.querySelector('.fray-color-picker-channels');
                    const controls = ['channel format', 'red', 'green', 'blue', 'opacity']
                        .map((name) => row.querySelector('[aria-label="Solid probe ' + name + '"]'));
                    const bounds = row.getBoundingClientRect();
                    return { alignment: row.querySelector('.fray-color-picker-channel-values').getBoundingClientRect().left -
                        document.querySelector('.fray-color-picker-swatches').getBoundingClientRect().left,
                        formatFits: (() => { const text = controls[0].querySelector('.fray-native-dropdown-value');
                            return text.scrollWidth <= text.clientWidth; })(),
                        labels: controls.slice(1).map((control) => ({
                            text: [...control.parentElement.children].find((child) =>
                                child.tagName === 'SPAN' && getComputedStyle(child).display !== 'none').textContent.trim(),
                            color: getComputedStyle(control.parentElement).color,
                            left: control.parentElement.getBoundingClientRect().left - bounds.left,
                            right: control.parentElement.getBoundingClientRect().right - bounds.right,
                            absoluteLeft: control.parentElement.getBoundingClientRect().left,
                            absoluteRight: control.parentElement.getBoundingClientRect().right,
                            valueGap: control.getBoundingClientRect().left -
                                control.parentElement.querySelector('span').getBoundingClientRect().right,
                            top: control.parentElement.getBoundingClientRect().top,
                            bottom: control.parentElement.getBoundingClientRect().bottom
                        })),
                        controls: controls.map((control) => {
                        const rect = control.getBoundingClientRect();
                        return { left: rect.left - bounds.left, right: rect.right - bounds.right,
                            top: rect.top - bounds.top, bottom: rect.bottom - bounds.bottom,
                            width: control.clientWidth, content: control.scrollWidth };
                    }) };
                })()`);
                if (Math.abs(channels.alignment) > 0.1 || !channels.formatFits ||
                    channels.labels.map((item) => item.text).join(',') !== 'Red,Green,Blue,Alpha' ||
                    channels.labels[3].top < channels.labels[2].bottom - 1 ||
                    Math.abs(channels.labels[3].right) > 1 ||
                    (channels.labels.some((item, index) => index > 0 &&
                        (Math.abs(item.left - channels.labels[0].left) > 1 ||
                        Math.abs(item.top - channels.labels[index - 1].bottom - 4) > 0.1)) ||
                        channels.controls.slice(1).some((item) => Math.abs(item.right) > 1)) ||
                    channels.labels.some((item) => item.color !== 'rgb(138, 138, 138)' || item.left < -1 ||
                        item.right > 1 || item.valueGap < 15.9) ||
                    channels.controls.some((item) => item.left < -1 || item.right > 1 || item.top < -1 || item.bottom > 1 ||
                    item.content > item.width + 1))
                    throw new Error(`Channel controls must fit without clipping at ${width}px: ${JSON.stringify(channels)}`);
            }
            const redLabelPoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Solid probe red"]').parentElement.getBoundingClientRect();
                return { x: rect.left + 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...redLabelPoint });
            const hoveredChannelColor = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('[aria-label="Solid probe red"]').parentElement).color`);
            if (hoveredChannelColor !== 'rgb(138, 138, 138)')
                throw new Error(`A hovered channel label must stay dim: ${hoveredChannelColor}`);
            const redValuePoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Solid probe red"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...redValuePoint });
            if (await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('[aria-label="Solid probe red"]')).color`) !== 'rgb(138, 138, 138)')
                throw new Error('A hovered channel value must stay dim');
            const alphaValuePoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Solid probe opacity"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...alphaValuePoint });
            if (await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('[aria-label="Solid probe opacity"]')).color`) !== 'rgb(138, 138, 138)')
                throw new Error('A hovered Alpha value must stay dim');
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...formatPoint });
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe channel format"]').focus()`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            const focusedChannel = await window.webContents.executeJavaScript(`(() => {
                const control = document.querySelector('[aria-label="Solid probe red"]');
                const result = { focused: control.matches(':focus-visible'), color: getComputedStyle(control.parentElement).color };
                control.blur();
                return result;
            })()`);
            if (!focusedChannel.focused || focusedChannel.color !== 'rgb(255, 255, 255)')
                throw new Error(`A keyboard-focused channel label must brighten: ${JSON.stringify(focusedChannel)}`);
            await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = ''`);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const picker = await window.webContents.executeJavaScript(`(() => {
                const area = document.querySelector('.fray-native-color-picker .fray-color-picker-area');
                if (!area) throw new Error('Solid picker did not open');
                const rect = area.getBoundingClientRect();
                return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
                    tabs: document.querySelectorAll('.fray-native-color-picker [aria-label="Solid probe fill type"]').length,
                    alpha: !!document.querySelector('.fray-native-color-picker [aria-label="Solid probe opacity"]') };
            })()`);
            if (picker.tabs || !picker.alpha) throw new Error(`Solid-only picker modes/alpha: ${JSON.stringify(picker)}`);
            const mouse = (type, x, y, buttons) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type, x, y, button: 'left', buttons, clickCount: 1 });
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
                    alpha: document.querySelector('.fray-native-color-picker [aria-label="Solid probe opacity"]').textContent };
            })()`);
            if (after.commits !== 1 || after.value === '#33669980') throw new Error('Color drag did not commit once');
            if (after.alpha !== '50%') throw new Error(`Color drag changed alpha: ${JSON.stringify(after)}`);
            const red = await window.webContents.executeJavaScript(`(() => {
                const control = document.querySelector('button[aria-label="Solid probe red"]');
                if (!control?.classList.contains('fray-scrubbing-value')) throw new Error('Red channel is not Scrollable Text');
                const rect = control.getBoundingClientRect();
                const x = rect.left + rect.width / 2;
                const y = rect.top + rect.height / 2;
                return { x, y, endX: Math.min(innerWidth - 1, x + 150), endY: Math.max(1, y - 200) };
            })()`);
            await mouse('mousePressed', red.x, red.y, 1);
            await mouse('mouseMoved', red.endX, red.endY, 1);
            await new Promise((resolve) => setTimeout(resolve, 50));
            const channelDuring = await window.webContents.executeJavaScript(`({
                value: document.querySelector('[aria-label="Solid probe red"]').textContent,
                commits: Number(document.querySelector('#color-field-probe > div').dataset.commits)
            })`);
            if (channelDuring.value !== '255' || channelDuring.commits !== 1)
                throw new Error(`RGB channel drag must clamp and remain live until release: ${JSON.stringify(channelDuring)}`);
            await mouse('mouseReleased', red.endX, red.endY, 0);
            await new Promise((resolve) => setTimeout(resolve, 50));
            const channelAfter = await window.webContents.executeJavaScript(`({
                commits: Number(document.querySelector('#color-field-probe > div').dataset.commits),
                alpha: document.querySelector('[aria-label="Solid probe opacity"]').textContent
            })`);
            if (channelAfter.commits !== 2 || channelAfter.alpha !== '50%')
                throw new Error(`RGB channel drag must commit once and preserve alpha: ${JSON.stringify(channelAfter)}`);
            const redMinimum = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('button[aria-label="Solid probe red"]').getBoundingClientRect();
                const x = rect.left + rect.width / 2;
                const y = rect.top + rect.height / 2;
                return { x, y, endX: Math.max(1, x - 200), endY: Math.min(innerHeight - 1, y + 240) };
            })()`);
            await mouse('mousePressed', redMinimum.x, redMinimum.y, 1);
            await mouse('mouseMoved', redMinimum.endX, redMinimum.endY, 1);
            await mouse('mouseReleased', redMinimum.endX, redMinimum.endY, 0);
            const minimum = await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe red"]').textContent`);
            if (minimum !== '0') throw new Error(`RGB channel must clamp at zero: ${minimum}`);
            const opacity = await window.webContents.executeJavaScript(`(() => {
                const control = document.querySelector('button[aria-label="Solid probe opacity"]');
                if (!control?.classList.contains('fray-scrubbing-value')) throw new Error('Opacity is not Scrollable Text');
                const rect = control.getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
                    color: document.querySelector('#color-field-probe > div').dataset.value.slice(0, 7),
                    commits: Number(document.querySelector('#color-field-probe > div').dataset.commits) };
            })()`);
            await mouse('mousePressed', opacity.x, opacity.y, 1);
            await mouse('mouseMoved', opacity.x, opacity.y - 100, 1);
            const opacityDuring = await window.webContents.executeJavaScript(`({
                value: document.querySelector('[aria-label="Solid probe opacity"]').textContent,
                commits: Number(document.querySelector('#color-field-probe > div').dataset.commits)
            })`);
            if (opacityDuring.value !== '100%' || opacityDuring.commits !== opacity.commits)
                throw new Error(`Opacity must clamp at 100% and remain live until release: ${JSON.stringify(opacityDuring)}`);
            await mouse('mouseReleased', opacity.x, opacity.y - 100, 0);
            const opacityAfter = await window.webContents.executeJavaScript(`({
                color: document.querySelector('#color-field-probe > div').dataset.value.slice(0, 7),
                commits: Number(document.querySelector('#color-field-probe > div').dataset.commits)
            })`);
            if (opacityAfter.color !== opacity.color || opacityAfter.commits !== opacity.commits + 1)
                throw new Error(`Opacity drag must preserve color and commit once: ${JSON.stringify(opacityAfter)}`);
            await mouse('mousePressed', opacity.x, opacity.y, 1);
            await mouse('mouseMoved', opacity.x - 150, opacity.y, 1);
            await mouse('mouseReleased', opacity.x - 150, opacity.y, 0);
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe opacity"]').textContent`) !== '0%')
                throw new Error('Opacity must clamp at 0%');
            await mouse('mousePressed', opacity.x, opacity.y, 1);
            await mouse('mouseMoved', opacity.x, opacity.y - 50, 1);
            await mouse('mouseReleased', opacity.x, opacity.y - 50, 0);
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe opacity"]').textContent`) !== '50%')
                throw new Error('Opacity drag did not update to 50%');
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe channel format"]').click()`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const option = await window.webContents.executeJavaScript(`(() => {
                const item = document.querySelector('[role="listbox"][aria-label="Solid probe channel format"] [data-value="hsl"]');
                if (!item) throw new Error('HSL option is missing');
                const rect = item.getBoundingClientRect();
                const x = rect.left + rect.width / 2;
                const y = rect.top + rect.height / 2;
                const hit = document.elementFromPoint(x, y);
                return { x, y, visible: !!hit && item.contains(hit), target: hit?.outerHTML.slice(0, 200) };
            })()`);
            if (!option.visible) throw new Error(`Channel menu is obscured: ${JSON.stringify(option)}`);
            await mouse('mousePressed', option.x, option.y, 1);
            await mouse('mouseReleased', option.x, option.y, 0);
            if (!await window.webContents.executeJavaScript(`!!document.querySelector('[aria-label="Solid probe saturation"]')`))
                throw new Error('Clicking the visible HSL option did not change channels');
            const hslLabels = await window.webContents.executeJavaScript(`['hue channel', 'saturation', 'lightness', 'opacity']
                .map((name) => [...document.querySelector('[aria-label="Solid probe ' + name + '"]').parentElement.children]
                    .find((child) => child.tagName === 'SPAN' && getComputedStyle(child).display !== 'none').textContent.trim()).join(',')`);
            if (hslLabels !== 'Hue,Saturation,Lightness,Alpha') throw new Error(`HSL channel labels are incorrect: ${hslLabels}`);
            for (const width of [200, 420]) {
                await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = '${width}px'`);
                await new Promise((resolve) => setTimeout(resolve, 100));
                const hslSpacing = await window.webContents.executeJavaScript(`['hue channel', 'saturation', 'lightness', 'opacity']
                    .map((name) => {
                        const value = document.querySelector('[aria-label="Solid probe ' + name + '"]');
                        const label = value.parentElement.querySelector('span');
                        return { gap: value.getBoundingClientRect().left - label.getBoundingClientRect().right,
                            valueWidth: value.clientWidth, valueContent: value.scrollWidth,
                            labelWidth: label.clientWidth, labelContent: label.scrollWidth };
                    })`);
                if (hslSpacing.some((item) => item.gap < 15.9 || item.valueContent > item.valueWidth + 1 ||
                    item.labelContent > item.labelWidth + 1))
                    throw new Error(`HSL labels and values must fit with at least 16px between them at ${width}px: ${JSON.stringify(hslSpacing)}`);
            }
            await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe .fray-native-color-field').style.width = ''`);
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!await window.webContents.executeJavaScript(`(() => {
                const text = document.querySelector('[aria-label="Solid probe channel format"] .fray-native-dropdown-value');
                return text.scrollWidth <= text.clientWidth;
            })()`)) throw new Error('The HSL format label must not be truncated');
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe channel format"]').click()`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const outsideOption = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Solid probe picker"]');
                const item = document.querySelector('[role="listbox"][aria-label="Solid probe channel format"] [data-value="rgb"]');
                const trigger = document.querySelector('[aria-label="Solid probe channel format"]');
                picker.style.maxHeight = (trigger.getBoundingClientRect().bottom - picker.getBoundingClientRect().top + 2) + 'px';
                const rect = item.getBoundingClientRect();
                const bounds = picker.getBoundingClientRect();
                const x = rect.left + rect.width / 2;
                const y = rect.top + rect.height / 2;
                return { x, y, outside: x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom,
                    visible: item.contains(document.elementFromPoint(x, y)) };
            })()`);
            if (!outsideOption.outside || !outsideOption.visible)
                throw new Error(`RGB option must be visible outside the picker: ${JSON.stringify(outsideOption)}`);
            await mouse('mousePressed', outsideOption.x, outsideOption.y, 1);
            await mouse('mouseReleased', outsideOption.x, outsideOption.y, 0);
            if (!await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Solid probe:"]')?.getAttribute('aria-expanded') === 'true' &&
                !!document.querySelector('[aria-label="Solid probe picker"] [aria-label="Solid probe red"]') &&
                !!document.querySelector('[aria-label="Solid probe picker"] [aria-label="Solid probe hex"]')`))
                throw new Error('Clicking an option outside the picker must select it without closing the picker');
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Solid probe picker"]').style.maxHeight = ''`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Solid probe:"]').click()`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label^="Gradient probe:"]').click()`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const linearAngle = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                const position = picker.querySelector('[aria-label="Gradient probe selected stop position"]');
                const angle = picker.querySelector('[aria-label="Gradient probe angle"]');
                const reverse = picker.querySelector('[aria-label="Gradient probe reverse gradient"]');
                angle.scrollIntoView({ block: 'center' });
                const rect = angle.getBoundingClientRect();
                return { button: angle.tagName, row: angle.closest('.fray-color-picker-row') === position.parentElement,
                    beforeReverse: rect.right <= reverse.getBoundingClientRect().left,
                    width: rect.width, rowWidth: position.parentElement.clientWidth, cursor: getComputedStyle(angle).cursor,
                    x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            if (linearAngle.button !== 'BUTTON' || !linearAngle.row || !linearAngle.beforeReverse ||
                linearAngle.width > linearAngle.rowWidth / 4 || linearAngle.cursor !== 'ew-resize')
                throw new Error(`Linear angle must be a compact scrollable value beside gradient actions: ${JSON.stringify(linearAngle)}`);
            await mouse('mousePressed', linearAngle.x, linearAngle.y, 1);
            await mouse('mouseMoved', linearAngle.x + 10, linearAngle.y, 1);
            await mouse('mouseReleased', linearAngle.x + 10, linearAngle.y, 0);
            const scrubbedAngle = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!scrubbedAngle.includes('100deg')) throw new Error(`Scrubbing the linear angle failed: ${scrubbedAngle}`);
            const dial = await window.webContents.executeJavaScript(`(() => {
                const dial = document.querySelector('[aria-label="Gradient probe angle dial"]');
                const rect = dial.getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
                    radius: rect.width / 2 - 2, role: dial.getAttribute('role') };
            })()`);
            if (dial.role !== 'slider') throw new Error('Angle dial must expose slider semantics');
            await mouse('mousePressed', dial.x, dial.y - dial.radius, 1);
            await mouse('mouseMoved', dial.x + dial.radius, dial.y, 1);
            await mouse('mouseReleased', dial.x + dial.radius, dial.y, 0);
            const dialGradient = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!dialGradient.includes('90deg'))
                throw new Error(`Dragging the angle dial clockwise to the right must set 90 degrees: ${dialGradient}; ${JSON.stringify(dial)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe angle dial"]')
                .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))`);
            if (!await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient.includes('91deg')`))
                throw new Error('Angle dial keyboard arrows must adjust the gradient');
            const dropdownPadding = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                return ['fill type', 'channel format'].map((name) => {
                    const style = getComputedStyle(picker.querySelector('[aria-label="Gradient probe ' + name + '"]'));
                    return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
                });
            })()`);
            if (dropdownPadding[0].join(',') !== dropdownPadding[1].join(','))
                throw new Error(`Channel and gradient dropdowns must have matching padding: ${JSON.stringify(dropdownPadding)}`);
            const modePoint = await window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('[aria-label="Gradient probe fill type"]').getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...modePoint });
            /** Reads a gradient dropdown's appearance. @param {string} name Accessible name suffix. @returns {Promise<object>} Rendered state. */
            const modeStyle = (name = 'fill type') => window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('[aria-label="Gradient probe ' + ${JSON.stringify(name)} + '"]');
                const style = getComputedStyle(button);
                return { color: style.color, border: style.borderColor, expanded: button.getAttribute('aria-expanded'),
                    hovered: button.matches(':hover') };
            })()`);
            const closedMode = await modeStyle();
            if (closedMode.color !== 'rgb(138, 138, 138)' || closedMode.border === 'rgb(255, 255, 255)' || closedMode.expanded !== 'false')
                throw new Error(`A closed gradient mode dropdown must stay dim on hover: ${JSON.stringify(closedMode)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe fill type"]').click()`);
            const openMode = await modeStyle();
            if (openMode.color !== 'rgb(255, 255, 255)' || openMode.border !== 'rgb(255, 255, 255)' || openMode.expanded !== 'true')
                throw new Error(`An open gradient mode dropdown must brighten: ${JSON.stringify(openMode)}`);
            const modes = await window.webContents.executeJavaScript(`document.querySelectorAll('[role="listbox"] [role="option"]').length`);
            if (modes < 2) throw new Error('Gradient picker modes are missing');
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"] [data-value="radial"]').click()`);
            const chosenMode = await modeStyle();
            if (chosenMode.color !== 'rgb(138, 138, 138)' || chosenMode.border === 'rgb(255, 255, 255)' || chosenMode.expanded !== 'false')
                throw new Error(`Selecting a gradient mode must dim the dropdown: ${JSON.stringify(chosenMode)}`);
            const gradient = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!gradient.startsWith('radial-gradient(')) throw new Error(`Gradient mode did not commit a CSS gradient: ${gradient}`);
            const radialLayout = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                const controls = ['fill type', 'radial shape', 'radial size'].map(
                    (label) => picker.querySelector('[aria-label="Gradient probe ' + label + '"]'));
                controls[0].scrollIntoView({ block: 'center' });
                const row = controls[0].parentElement.getBoundingClientRect();
                return { width: picker.clientWidth, content: picker.scrollWidth,
                    controls: controls.map((control) => {
                        const rect = control.getBoundingClientRect();
                        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
                    }), rowLeft: row.left };
            })()`);
            if (radialLayout.content > radialLayout.width + 1 ||
                radialLayout.controls.some((rect) => Math.abs(rect.top - radialLayout.controls[0].top) > 1 ||
                    Math.abs(rect.bottom - radialLayout.controls[0].bottom) > 1) ||
                radialLayout.controls[0].right > radialLayout.controls[1].left ||
                radialLayout.controls[1].right > radialLayout.controls[2].left ||
                Math.abs(radialLayout.controls[0].left - radialLayout.rowLeft) > 1)
                throw new Error(`Radial controls overflowed the picker: ${JSON.stringify(radialLayout)}`);
            for (const [index, name] of [[1, 'radial shape'], [2, 'radial size']]) {
                const bounds = radialLayout.controls[index];
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
                    type: 'mouseMoved', x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2
                });
                const state = await modeStyle(name);
                if (!state.hovered || state.color !== 'rgb(138, 138, 138)' ||
                    state.border === 'rgb(255, 255, 255)' || state.expanded !== 'false')
                    throw new Error(`A closed ${name} dropdown must remain dim on hover: ${JSON.stringify(state)}`);
            }
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe radial shape"]').click()`);
            const openShape = await modeStyle('radial shape');
            if (openShape.color !== 'rgb(255, 255, 255)' || openShape.border !== 'rgb(255, 255, 255)' || openShape.expanded !== 'true')
                throw new Error(`An open radial shape dropdown must brighten: ${JSON.stringify(openShape)}`);
            const shapeOptions = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[role="listbox"][aria-label="Gradient probe radial shape"] [role="option"]'),
                (option) => option.dataset.value)`);
            if (shapeOptions.join(',') !== 'circle,ellipse')
                throw new Error(`Radial shapes must list circle first: ${shapeOptions}`);
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"][aria-label="Gradient probe radial shape"] [data-value="ellipse"]').click()`);
            const chosenShape = await modeStyle('radial shape');
            if (chosenShape.color !== 'rgb(138, 138, 138)' || chosenShape.border === 'rgb(255, 255, 255)' || chosenShape.expanded !== 'false')
                throw new Error(`Selecting a radial shape must dim its dropdown: ${JSON.stringify(chosenShape)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe radial size"]').click()`);
            const openSize = await modeStyle('radial size');
            if (openSize.color !== 'rgb(255, 255, 255)' || openSize.border !== 'rgb(255, 255, 255)' || openSize.expanded !== 'true')
                throw new Error(`An open radial size dropdown must brighten: ${JSON.stringify(openSize)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"] [data-value="closest-side"]').click()`);
            const chosenSize = await modeStyle('radial size');
            if (chosenSize.color !== 'rgb(138, 138, 138)' || chosenSize.border === 'rgb(255, 255, 255)' || chosenSize.expanded !== 'false')
                throw new Error(`Selecting a radial size must dim its dropdown: ${JSON.stringify(chosenSize)}`);
            const centerValues = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                const x = picker.querySelector('[aria-label="Gradient probe center x"]');
                const y = picker.querySelector('[aria-label="Gradient probe center y"]');
                y.scrollIntoView({ block: 'center' });
                const rect = y.getBoundingClientRect();
                const position = picker.querySelector('[aria-label="Gradient probe selected stop position"]');
                const reverse = picker.querySelector('[aria-label="Gradient probe reverse gradient"]');
                const repeat = picker.querySelector('[aria-label="Gradient probe repeat gradient"]');
                const row = position.parentElement.getBoundingClientRect();
                return { tags: [x.tagName, y.tagName],
                    cursors: [x, y, picker.querySelector('[aria-label="Gradient probe selected stop position"]'),
                        picker.querySelector('[aria-label="Gradient probe opacity"]')].map((item) => getComputedStyle(item).cursor),
                    row: [position, x, y, reverse, repeat].map((item) => {
                        const bounds = item.getBoundingClientRect();
                        return { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right, width: bounds.width };
                    }), rowWidth: row.width, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            if (centerValues.tags.some((tag) => tag !== 'BUTTON') ||
                centerValues.cursors.some((cursor) => cursor !== 'ew-resize') ||
                centerValues.row.some((item) => item.top < centerValues.row[0].top - 10 ||
                    item.bottom > centerValues.row[0].bottom + 10) ||
                centerValues.row[1].right > centerValues.row[2].left ||
                centerValues.row[2].right > centerValues.row[3].left ||
                centerValues.row[1].width > centerValues.rowWidth / 4 ||
                centerValues.row[2].width > centerValues.rowWidth / 4)
                throw new Error(`Gradient values must use scrollable controls and resize cursors: ${JSON.stringify(centerValues)}`);
            const centerText = await window.webContents.executeJavaScript(`['x', 'y'].map((axis) =>
                document.querySelector('[aria-label="Gradient probe center ' + axis + '"]').textContent)`);
            if (centerText.join(',') !== '50%,50%')
                throw new Error(`Gradient centers must display percentages: ${centerText}`);
            await mouse('mouseMoved', centerValues.row[0].left, centerValues.row[0].top, 0);
            const centerColors = () => window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                return ['x', 'y'].map((axis) => getComputedStyle(
                    picker.querySelector('[aria-label="Gradient probe center ' + axis + '"]').closest('label')).color);
            })()`);
            const dimCenters = await centerColors();
            if (dimCenters.some((color) => color !== 'rgb(138, 138, 138)'))
                throw new Error(`Center labels must be dim by default: ${dimCenters}`);
            await mouse('mouseMoved', centerValues.x, centerValues.y, 0);
            const hoveredCenters = await centerColors();
            if (hoveredCenters[0] !== 'rgb(138, 138, 138)' || hoveredCenters[1] !== 'rgb(255, 255, 255)')
                throw new Error(`Hovering a center value must brighten only its label: ${hoveredCenters}`);
            await mouse('mousePressed', centerValues.x, centerValues.y, 1);
            await mouse('mouseMoved', centerValues.x + 30, centerValues.y + 20, 1);
            await mouse('mouseReleased', centerValues.x + 30, centerValues.y + 20, 0);
            const releasedCenters = await centerColors();
            if (releasedCenters[1] !== 'rgb(138, 138, 138)')
                throw new Error(`A center label must dim after dragging away: ${releasedCenters}`);
            const scrubbedCenter = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!scrubbedCenter.includes('60%')) throw new Error(`Scrubbing the gradient center failed: ${scrubbedCenter}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe center x"]').click()`);
            await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('input[aria-label="Gradient probe center x"]');
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '25');
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
            })()`);
            const radial = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!radial.includes('closest-side') || !radial.includes('25%'))
                throw new Error(`Radial size and center were not saved: ${radial}`);
            /**
             * Edits a gradient center through its actual Scrollable Text input.
             * @param {string} axis Center axis.
             * @param {string} value Typed value.
             * @returns {Promise<void>} Completed edit.
             */
            const editCenter = async (axis, value) => {
                await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe center ${axis}"]').click()`);
                await window.webContents.executeJavaScript(`(() => {
                    const input = document.querySelector('input[aria-label="Gradient probe center ${axis}"]');
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
                })()`);
            };
            await editCenter('x', '200');
            await editCenter('y', '-40%');
            const clampedRadial = await window.webContents.executeJavaScript(`({
                x: document.querySelector('[aria-label="Gradient probe center x"]').textContent,
                y: document.querySelector('[aria-label="Gradient probe center y"]').textContent,
                gradient: document.querySelector('#color-field-probe > div').dataset.gradient
            })`);
            if (clampedRadial.x !== '100%' || clampedRadial.y !== '0%' || !clampedRadial.gradient.includes('at 100% 0%'))
                throw new Error(`Radial center entries must clamp to percentages: ${JSON.stringify(clampedRadial)}`);
            const emptyRail = await window.webContents.executeJavaScript(`(() => {
                const rail = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops');
                rail.scrollIntoView({ block: 'center' });
                const rect = rail.getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
                    cursor: getComputedStyle(rail).cursor,
                    target: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === rail };
            })()`);
            if (emptyRail.cursor !== 'copy' || !emptyRail.target)
                throw new Error(`Empty gradient rail must show the add cursor: ${JSON.stringify(emptyRail)}`);
            await mouse('mousePressed', emptyRail.x, emptyRail.y, 1);
            await mouse('mouseReleased', emptyRail.x, emptyRail.y, 0);
            if (await window.webContents.executeJavaScript(`document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input').length`) !== 3)
                throw new Error('Adding a gradient stop failed');
            const addedStop = await window.webContents.executeJavaScript(`document.querySelector(
                '[aria-label="Gradient probe picker"] .fray-color-picker-stops input[data-selected="true"]').value`);
            if (addedStop !== '50') throw new Error(`A click must add a stop at its position: ${addedStop}`);
            const stopStyles = await window.webContents.executeJavaScript(`(() => {
                const stops = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops');
                const inputs = [...stops.querySelectorAll('input')];
                const selected = inputs.find((input) => input.dataset.selected === 'true');
                const other = inputs.find((input) => input.dataset.selected === 'false');
                return { track: getComputedStyle(stops, '::before').height,
                    selected: getComputedStyle(selected).getPropertyValue('--fray-stop-border').trim(),
                    other: getComputedStyle(other).getPropertyValue('--fray-stop-border').trim(),
                    stopLayer: getComputedStyle(selected).zIndex,
                    trackLayer: getComputedStyle(stops, '::before').zIndex,
                    position: document.querySelector('[aria-label="Gradient probe selected stop position"]').tagName };
            })()`);
            if (stopStyles.track !== '1px' || stopStyles.selected !== '#fff' || stopStyles.other !== '#777' ||
                Number(stopStyles.stopLayer) <= (Number(stopStyles.trackLayer) || 0) || stopStyles.position !== 'BUTTON')
                throw new Error(`Gradient stops must have a thin track and selected-only bright thumb: ${JSON.stringify(stopStyles)}`);
            const hoverStop = await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops input[data-selected="false"]');
                const rect = input.getBoundingClientRect();
                return { x: rect.left + 4.75 + Number(input.value) / 100 * (rect.width - 9.5),
                    y: rect.top + rect.height / 2 };
            })()`);
            await mouse('mouseMoved', hoverStop.x, hoverStop.y, 0);
            const hoveredBorder = await window.webContents.executeJavaScript(`(() => {
                const inputs = [...document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input')];
                const hovered = inputs.find((input) => input.matches(':hover'));
                return hovered && { selected: hovered.dataset.selected, border: getComputedStyle(hovered).getPropertyValue('--fray-stop-border').trim() };
            })()`);
            if (!hoveredBorder || hoveredBorder.selected !== 'false' || hoveredBorder.border !== '#fff')
                throw new Error(`Hovering an unselected gradient stop must brighten its border: ${JSON.stringify(hoveredBorder)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe selected stop position"]').click()`);
            await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('input[aria-label="Gradient probe selected stop position"]');
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '30%');
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
            })()`);
            const moved = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!moved.includes('30%')) throw new Error(`Gradient stop position was not saved: ${moved}`);
            const stopPosition = await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('button[aria-label="Gradient probe selected stop position"]');
                const bounds = button.getBoundingClientRect();
                return { x: bounds.left + 8, y: bounds.top + bounds.height / 2,
                    left: bounds.left - button.parentElement.getBoundingClientRect().left,
                    align: getComputedStyle(button).textAlign, width: bounds.width,
                    parentWidth: button.parentElement.clientWidth };
            })()`);
            if (Math.abs(stopPosition.left) > 0.1 || stopPosition.align !== 'left' || stopPosition.width > stopPosition.parentWidth / 2)
                throw new Error(`Gradient stop position must be left-aligned: ${JSON.stringify(stopPosition)}`);
            await mouse('mousePressed', stopPosition.x, stopPosition.y, 1);
            await mouse('mouseMoved', stopPosition.x + 10, stopPosition.y, 1);
            await mouse('mouseReleased', stopPosition.x + 10, stopPosition.y, 0);
            const scrubbedStop = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!scrubbedStop.includes('40%')) throw new Error(`Scrubbing the gradient stop position failed: ${scrubbedStop}`);
            const repeatState = await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('[aria-label="Gradient probe repeat gradient"]');
                const rect = button.getBoundingClientRect();
                return { color: getComputedStyle(button).color, pressed: button.getAttribute('aria-pressed'),
                    icon: !!button.querySelector('[data-testid="RepeatIcon"]'), x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            if (repeatState.color !== 'rgb(138, 138, 138)' || repeatState.pressed !== 'false' || !repeatState.icon)
                throw new Error(`Repeat button must start dim with the Repeat icon: ${JSON.stringify(repeatState)}`);
            await mouse('mouseMoved', repeatState.x, repeatState.y, 0);
            if (await window.webContents.executeJavaScript(`getComputedStyle(document.querySelector('[aria-label="Gradient probe repeat gradient"]')).color`) !== 'rgb(255, 255, 255)')
                throw new Error('Hovering the repeat button must brighten it');
            await mouse('mousePressed', repeatState.x, repeatState.y, 1);
            await mouse('mouseReleased', repeatState.x, repeatState.y, 0);
            await mouse('mouseMoved', emptyRail.x, emptyRail.y, 0);
            const repeating = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            const activeRepeat = await window.webContents.executeJavaScript(`(() => {
                const button = document.querySelector('[aria-label="Gradient probe repeat gradient"]');
                return { color: getComputedStyle(button).color, pressed: button.getAttribute('aria-pressed') };
            })()`);
            if (!repeating.startsWith('repeating-radial-gradient(') || activeRepeat.color !== 'rgb(255, 255, 255)' ||
                activeRepeat.pressed !== 'true')
                throw new Error(`Gradient repeat did not commit: ${repeating}`);
            const targetStop = await window.webContents.executeJavaScript(`(() => {
                const stop = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops input[data-selected="false"]');
                const rect = stop.getBoundingClientRect();
                return { x: rect.left + 4.75 + Number(stop.value) / 100 * (rect.width - 9.5),
                    y: rect.top + rect.height / 2, value: stop.value };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'right', buttons: 2, clickCount: 1, x: targetStop.x, y: targetStop.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'right', buttons: 0, clickCount: 1, x: targetStop.x, y: targetStop.y });
            const remainingStops = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input'),
                (item) => ({ value: item.value, selected: item.dataset.selected }))`);
            if (remainingStops.length !== 2 || remainingStops.some((stop) => stop.value === targetStop.value) ||
                !remainingStops.some((stop) => stop.value === '40' && stop.selected === 'true'))
                throw new Error(`Right-click must remove only the hovered stop: ${JSON.stringify({ targetStop, remainingStops })}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'right', buttons: 2, clickCount: 1, x: emptyRail.x, y: emptyRail.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'right', buttons: 0, clickCount: 1, x: emptyRail.x, y: emptyRail.y });
            if (await window.webContents.executeJavaScript(`document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input').length`) !== 2)
                throw new Error('Right-clicking empty rail must not remove a stop');
            await window.webContents.executeJavaScript(`(() => {
                const rail = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops');
                rail.querySelector('input').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
                if (rail.querySelectorAll('input').length !== 2) throw new Error('A gradient must retain at least two stops');
                rail.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Insert' }));
            })()`);
            const keyboardAdded = await window.webContents.executeJavaScript(`document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input').length`);
            if (keyboardAdded !== 3) throw new Error('Insert must add a gradient stop for keyboard users');
            await window.webContents.executeJavaScript(`(() => {
                const rail = document.querySelector('[aria-label="Gradient probe picker"] .fray-color-picker-stops');
                rail.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Insert' }));
                const rect = rail.getBoundingClientRect();
                rail.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1,
                    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
            })()`);
            if (await window.webContents.executeJavaScript(`document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input').length`) !== 3)
                throw new Error('Adding a stop at an occupied percentage must be ignored');
            await window.webContents.executeJavaScript(`document.querySelector(
                '[aria-label="Gradient probe picker"] .fray-color-picker-stops input[data-selected="true"]')
                .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' }))`);
            if (await window.webContents.executeJavaScript(`document.querySelectorAll('[aria-label="Gradient probe picker"] .fray-color-picker-stops input').length`) !== 2)
                throw new Error('Delete must remove the focused gradient stop for keyboard users');
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe gradient stops"]')
                .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Insert' }))`);
            const crossing = await window.webContents.executeJavaScript(`(() => {
                const rail = document.querySelector('[aria-label="Gradient probe gradient stops"]');
                const dragged = [...rail.querySelectorAll('input')].find((item) => item.value === '40');
                const crossed = [...rail.querySelectorAll('input')].find((item) => item.value === '50');
                if (!dragged || !crossed) throw new Error('Crossing fixture is missing its stops');
                window.__crossingGradientStop = dragged;
                window.__crossedGradientStop = crossed;
                const rect = dragged.getBoundingClientRect();
                return { left: rect.left + 4.75, width: rect.width - 9.5, y: rect.top + rect.height / 2 };
            })()`);
            await mouse('mousePressed', crossing.left + crossing.width * .4, crossing.y, 1);
            await mouse('mouseMoved', crossing.left + crossing.width * .6, crossing.y, 1);
            await mouse('mouseMoved', crossing.left + crossing.width * .7, crossing.y, 1);
            const crossingState = await window.webContents.executeJavaScript(`({
                value: window.__crossingGradientStop.value,
                selected: window.__crossingGradientStop.dataset.selected,
                crossed: window.__crossedGradientStop.isConnected && window.__crossedGradientStop.value === '50',
                count: document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input').length
            })`);
            if (crossingState.value !== '70' || crossingState.selected !== 'true' || !crossingState.crossed || crossingState.count !== 3)
                throw new Error(`Dragging must continue after crossing another stop: ${JSON.stringify(crossingState)}`);
            await mouse('mouseReleased', crossing.left + crossing.width * .7, crossing.y, 0);
            const reorderedStops = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input'), (item) => item.value)`);
            if (reorderedStops.join(',') !== '50,70,100')
                throw new Error(`Stop tab order must follow positions after release: ${reorderedStops}`);
            await mouse('mousePressed', crossing.left + crossing.width * .7, crossing.y, 1);
            await mouse('mouseMoved', crossing.left + crossing.width * .45, crossing.y, 1);
            await mouse('mouseMoved', crossing.left + crossing.width * .4, crossing.y, 1);
            if (await window.webContents.executeJavaScript(`window.__crossingGradientStop.value`) !== '40')
                throw new Error('Dragging must also continue after crossing a stop leftward');
            await mouse('mouseReleased', crossing.left + crossing.width * .4, crossing.y, 0);
            await window.webContents.executeJavaScript(`window.__crossingGradientStop.addEventListener('pointerdown',
                (event) => { window.__gradientPointerId = event.pointerId; }, { once: true })`);
            await mouse('mousePressed', crossing.left + crossing.width * .4, crossing.y, 1);
            await mouse('mouseMoved', crossing.left + crossing.width * .5, crossing.y, 1);
            await window.webContents.executeJavaScript(`window.__crossingGradientStop.dispatchEvent(
                new PointerEvent('pointercancel', { bubbles: true, pointerId: window.__gradientPointerId }))`);
            await mouse('mouseReleased', crossing.left + crossing.width * .5, crossing.y, 0);
            const cancelledStops = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input'), (item) => item.value)`);
            if (cancelledStops.join(',') !== '40,50,100')
                throw new Error(`Cancelling an overlapping drag must restore its position without merging: ${cancelledStops}`);
            await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input'))
                .find((item) => item.value === '50').focus()`);
            const stopDrag = await window.webContents.executeJavaScript(`(() => {
                const rail = document.querySelector('[aria-label="Gradient probe gradient stops"]');
                const selected = rail.querySelector('input[data-selected="true"]');
                const target = [...rail.querySelectorAll('input')].find((item) => item !== selected && Number(item.value) === 100);
                if (!selected || !target) throw new Error('Gradient collision test stops are missing');
                window.__draggedGradientStop = selected;
                window.__targetGradientStop = target;
                const rect = selected.getBoundingClientRect();
                return { x: rect.left + 4.75 + Number(selected.value) / 100 * (rect.width - 9.5),
                    targetX: rect.left + rect.width - 4.75, y: rect.top + rect.height / 2 };
            })()`);
            await mouse('mousePressed', stopDrag.x, stopDrag.y, 1);
            await mouse('mouseMoved', stopDrag.targetX, stopDrag.y, 1);
            const duringStopDrag = await window.webContents.executeJavaScript(`({
                count: document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input').length,
                value: window.__draggedGradientStop.value,
                target: window.__targetGradientStop.isConnected
            })`);
            if (duringStopDrag.count !== 3 || duringStopDrag.value !== '100' || !duringStopDrag.target)
                throw new Error(`Stops must remain separate until release: ${JSON.stringify(duringStopDrag)}`);
            await mouse('mouseReleased', stopDrag.targetX, stopDrag.y, 0);
            const mergedStops = await window.webContents.executeJavaScript(`({
                count: document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input').length,
                dragged: window.__draggedGradientStop.isConnected && window.__draggedGradientStop.dataset.selected === 'true',
                target: window.__targetGradientStop.isConnected,
                values: Array.from(document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input'), (item) => item.value)
            })`);
            if (mergedStops.count !== 2 || !mergedStops.dragged || mergedStops.target || new Set(mergedStops.values).size !== 2)
                throw new Error(`Releasing an overlapping stop must keep the dragged stop: ${JSON.stringify(mergedStops)}`);
            const twoStopDrag = await window.webContents.executeJavaScript(`(() => {
                const selected = window.__draggedGradientStop;
                const other = [...selected.parentElement.querySelectorAll('input')].find((item) => item !== selected);
                const rect = selected.getBoundingClientRect();
                return { x: rect.left + 4.75 + Number(selected.value) / 100 * (rect.width - 9.5),
                    targetX: rect.left + 4.75 + Number(other.value) / 100 * (rect.width - 9.5),
                    y: rect.top + rect.height / 2 };
            })()`);
            await mouse('mousePressed', twoStopDrag.x, twoStopDrag.y, 1);
            await mouse('mouseMoved', twoStopDrag.targetX, twoStopDrag.y, 1);
            await mouse('mouseReleased', twoStopDrag.targetX, twoStopDrag.y, 0);
            const protectedStops = await window.webContents.executeJavaScript(`Array.from(
                document.querySelectorAll('[aria-label="Gradient probe gradient stops"] input'), (item) => item.value)`);
            if (protectedStops.length !== 2 || new Set(protectedStops).size !== 2)
                throw new Error(`The last two stops must remain distinct: ${protectedStops}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe fill type"]').click()`);
            await window.webContents.executeJavaScript(`document.querySelector('[role="listbox"] [data-value="conic"]').click()`);
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe radial size"]') !== null ||
                CSS.supports('background-image', 'conic-gradient(closest-side, red, blue)')`))
                throw new Error('Conic gradients must not expose radial extent controls');
            const conicLayout = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('[aria-label="Gradient probe picker"]');
                const position = picker.querySelector('[aria-label="Gradient probe selected stop position"]');
                const angle = picker.querySelector('.fray-angle-control');
                const x = picker.querySelector('[aria-label="Gradient probe center x"]').closest('label');
                const y = picker.querySelector('[aria-label="Gradient probe center y"]').closest('label');
                const reverse = picker.querySelector('[aria-label="Gradient probe reverse gradient"]');
                const repeat = picker.querySelector('[aria-label="Gradient probe repeat gradient"]');
                const row = position.parentElement;
                const rects = [position, angle, x, y, reverse, repeat].map((element) => {
                    const rect = element.getBoundingClientRect();
                    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
                });
                return { sameRow: [angle, x, y, reverse, repeat].every((element) => element.parentElement === row),
                    ordered: rects.every((rect, index) => !index || rects[index - 1].right <= rect.left + 1),
                    withinRow: rects[0].left >= row.getBoundingClientRect().left - 1 &&
                        rects[rects.length - 1].right <= row.getBoundingClientRect().right + 1,
                    rects };
            })()`);
            if (!conicLayout.sameRow || !conicLayout.ordered || !conicLayout.withinRow)
                throw new Error(`Conic angle and center controls must fit on the action row: ${JSON.stringify(conicLayout)}`);
            await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe angle"]').click()`);
            await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Gradient probe angle"]');
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '45');
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
            })()`);
            const conic = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.gradient`);
            if (!conic.includes('conic-gradient(') || !conic.includes('45deg'))
                throw new Error(`Conic angle was not saved: ${conic}`);
            if (await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Gradient probe angle"]').textContent`) !== '45°')
                throw new Error('Unitless angle entry must display a degree symbol');
            await editCenter('x', '200');
            await editCenter('y', '-40%');
            const clampedConic = await window.webContents.executeJavaScript(`({
                x: document.querySelector('[aria-label="Gradient probe center x"]').textContent,
                y: document.querySelector('[aria-label="Gradient probe center y"]').textContent,
                gradient: document.querySelector('#color-field-probe > div').dataset.gradient
            })`);
            if (clampedConic.x !== '100%' || clampedConic.y !== '0%' || !clampedConic.gradient.includes('at 100% 0%'))
                throw new Error(`Conic center entries must clamp to percentages: ${JSON.stringify(clampedConic)}`);
            await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('[aria-label="Gradient probe hex"]');
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#11223300');
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
            })()`);
            const rgbaGradient = await window.webContents.executeJavaScript(`({
                hex: document.querySelector('[aria-label="Gradient probe hex"]').value,
                alpha: document.querySelector('[aria-label="Gradient probe opacity"]').textContent,
                gradient: document.querySelector('#color-field-probe > div').dataset.gradient
            })`);
            if (rgbaGradient.hex !== '#112233' || rgbaGradient.alpha !== '0%' || rgbaGradient.gradient === clampedConic.gradient)
                throw new Error(`RGBA HEX must update the selected gradient stop: ${JSON.stringify(rgbaGradient)}`);
            await window.webContents.executeJavaScript(`(() => {
                Object.defineProperty(window, 'EyeDropper', { configurable: true, value: class {
                    async open() { window.__eyeOpened = true; return { sRGBHex: '#abcdef' }; }
                } });
                document.querySelector('[aria-label="Gradient probe pick screen color"]').click();
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 50));
            const gradientPick = await window.webContents.executeJavaScript(`({
                hex: document.querySelector('[aria-label="Gradient probe hex"]')?.value,
                value: document.querySelector('#color-field-probe > div').dataset.gradient
            })`);
            if (gradientPick.hex !== '#ABCDEF' || gradientPick.value === rgbaGradient.gradient)
                throw new Error(`Eyedropper did not update the selected gradient stop: ${JSON.stringify(gradientPick)}`);
            await window.webContents.executeJavaScript(`(() => {
                document.querySelector('[aria-label="Solid probe pick screen color"]').click();
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 50));
            const picked = await window.webContents.executeJavaScript(`document.querySelector('#color-field-probe > div').dataset.value`);
            if (!picked.toLowerCase().includes('abcdef')) {
                const detail = await window.webContents.executeJavaScript(`JSON.stringify({
                    opened: window.__eyeOpened,
                    alert: document.querySelector('[aria-label="Solid probe picker"] [role="alert"]')?.textContent,
                    expanded: document.querySelector('[aria-label^="Solid probe:"]')?.getAttribute('aria-expanded')
                })`);
                throw new Error(`Eyedropper color was not applied: ${picked}; ${detail}`);
            }
            if (!picked.toLowerCase().endsWith('80'))
                throw new Error(`Eyedropper did not preserve opacity: ${picked}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountColorFieldProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountNativeDragDropListProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            const point = async (id, handle = false, zone = .5) => window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('[data-drag-list-item="${id}"]');
                const element = ${handle ? 'cell.querySelector(".fray-drag-list-handle")' : 'cell'};
                if (!element) throw new Error('Native list interaction target is missing.');
                const bounds = element.getBoundingClientRect();
                return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height * ${zone} };
            })()`);
            const mouse = (type, position, buttons = 0, modifiers = 0) =>
                window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
                    type, ...position, button: buttons || type === 'mouseReleased' ? 'left' : 'none',
                    buttons, modifiers, clickCount: 1,
                });
            const indicator = () => window.webContents.executeJavaScript(`(() => {
                const svg = document.querySelector('[data-drag-list-item="0:0"] .fray-drag-list-handle svg');
                return { width: svg.getBoundingClientRect().width, height: svg.getBoundingClientRect().height,
                    dots: Array.from(svg.querySelectorAll('mask circle'), (dot) =>
                        [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy')), Number(dot.getAttribute('r'))]) };
            })()`);
            const idleIndicator = await indicator();
            if (idleIndicator.width !== 19 || idleIndicator.height !== 19 || idleIndicator.dots.length !== 6 ||
                idleIndicator.dots.some(([x, y, radius]) => x !== 12 || y !== 12 || radius !== 6))
                throw new Error(`List status must match the panel's circle geometry: ${JSON.stringify(idleIndicator)}`);
            await mouse('mouseMoved', await point('0:0', true));
            await new Promise((resolve) => setTimeout(resolve, 75));
            const openingIndicator = await indicator();
            if (!openingIndicator.dots.some(([, , radius]) => radius > 2 && radius < 6))
                throw new Error(`List status must animate into the grip: ${JSON.stringify(openingIndicator)}`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const openIndicator = await indicator();
            if (openIndicator.dots.some(([x, y, radius], index) =>
                x !== [9, 15][index % 2] || y !== [6, 12, 18][Math.floor(index / 2)] || radius !== 2))
                throw new Error(`List grip must match the panel's dot geometry: ${JSON.stringify(openIndicator)}`);
            await mouse('mouseMoved', { x: 2, y: 2 });
            await new Promise((resolve) => setTimeout(resolve, 75));
            const closingIndicator = await indicator();
            if (!closingIndicator.dots.some(([, , radius]) => radius > 2 && radius < 6))
                throw new Error(`List grip must animate back into the status: ${JSON.stringify(closingIndicator)}`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const closedIndicator = await indicator();
            if (closedIndicator.dots.some(([x, y, radius]) => x !== 12 || y !== 12 || radius !== 6))
                throw new Error(`List grip did not return to its status circle: ${JSON.stringify(closedIndicator)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            const keyboardFocus = await window.webContents.executeJavaScript(`(() => {
                const handle = document.querySelector('[data-drag-list-item="0:0"] .fray-drag-list-handle');
                handle.focus();
                return handle.matches(':focus-visible');
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 350));
            const focusedIndicator = await indicator();
            if (!keyboardFocus || focusedIndicator.dots.some(([, , radius]) => radius !== 2))
                throw new Error(`Keyboard focus must reveal the drag grip: ${JSON.stringify(focusedIndicator)}`);
            await window.webContents.executeJavaScript(`document.activeElement.blur()`);
            const read = () => window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.readNativeDragDropListProbe())`,
            );
            await window.webContents.debugger.sendCommand('Input.setInterceptDrags', { enabled: true });
            const nativeDrag = async (source, target, copy = false) => {
                let timer;
                let listener;
                const intercepted = new Promise((resolve, reject) => {
                    listener = (_event, method, params) => {
                        if (method === 'Input.dragIntercepted') resolve(params.data);
                    };
                    window.webContents.debugger.on('message', listener);
                    timer = setTimeout(() => reject(new Error('Chromium did not begin the native list drag.')), 3000);
                });
                try {
                    await mouse('mouseMoved', source);
                    await mouse('mousePressed', source, 1);
                    await mouse('mouseMoved', { x: source.x + 10, y: source.y + 8 }, 1);
                    await mouse('mouseMoved', target, 1, copy ? 1 : 0);
                    const data = await intercepted;
                    for (const type of ['dragEnter', 'dragOver', 'drop'])
                        await window.webContents.debugger.sendCommand('Input.dispatchDragEvent',
                            { type, ...target, data, modifiers: copy ? 1 : 0 });
                    await mouse('mouseReleased', target, 0, copy ? 1 : 0);
                } finally {
                    clearTimeout(timer);
                    window.webContents.debugger.removeListener('message', listener);
                }
            };
            const start = await point('0:0');
            const end = await point('1:1');
            await mouse('mouseMoved', start);
            await mouse('mousePressed', start, 1);
            await mouse('mouseMoved', end, 1);
            await mouse('mouseReleased', end);
            const selected = await read();
            if (selected.mode !== 'box' || selected.selected.join(',') !== '0:0,0:1,1:0,1:1' || selected.error)
                throw new Error(`Native pointer selection did not preserve its rectangle: ${JSON.stringify(selected)}`);
            const handle = await point('0:1', true);
            const target = await point('2:0', false, .1);
            await nativeDrag(handle, target);
            const moved = await read();
            if (moved.drops.length !== 1 || moved.drops[0].sourceIds.join(',') !== '0:0,0:1,1:1' ||
                moved.drops[0].targetId !== '2:0' || moved.drops[0].placement !== 'before' || moved.drops[0].copy || moved.error)
                throw new Error(`Native grouped drag did not file its insertion: ${JSON.stringify(moved)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
                { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            const source = await point('0:0', true);
            const empty = await point('1:0');
            await nativeDrag(source, empty, true);
            const copied = await read();
            if (copied.drops.length !== 2 || copied.drops[1].sourceIds.join(',') !== '0:0' ||
                copied.drops[1].targetId !== '1:0' || copied.drops[1].placement !== 'on' || !copied.drops[1].copy || copied.error)
                throw new Error(`Native Alt-drag did not request an individual copy: ${JSON.stringify(copied)}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountNativeDragDropListProbe())`,
            );
        }
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.testStyleEditor())`,
        );
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(editorPath)}).then((probe) => probe.mountPropertySelectionProbe())`,
        );
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
            /** Checks newly mounted property containers for the Console's blue flash. */
            async function checkPropertyFlash() {
                await new Promise((resolve) => setTimeout(resolve, 200));
                const flashing = await window.webContents.executeJavaScript(`(() =>
                    [...document.querySelectorAll('#property-selection-probe .style-editor-property-value')]
                        .map((cell) => {
                            const style = getComputedStyle(cell);
                            return { animation: style.animationName, overlay: getComputedStyle(cell, '::before').display };
                        }).filter((style) => style.animation !== 'none' || style.overlay !== 'none'))()`);
                if (flashing.length) throw new Error(`Property containers flashed: ${JSON.stringify(flashing[0])}`);
            }
            await checkPropertyFlash();
            await window.webContents.executeJavaScript(`(() => {
                const category = [...document.querySelectorAll('#property-selection-probe .style-editor-property-categories button')]
                    .find((button) => button.textContent === 'Borders');
                if (!category) throw new Error('Borders category is missing.');
                category.click();
            })()`);
            await checkPropertyFlash();
            await window.webContents.executeJavaScript(`(() => {
                const category = [...document.querySelectorAll('#property-selection-probe .style-editor-property-categories button')]
                    .find((button) => button.textContent === 'Dimensions');
                if (!category) throw new Error('Dimensions category is missing.');
                category.click();
            })()`);
            await checkPropertyFlash();
            const point = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe .style-editor-property-value');
                const rect = cell.getBoundingClientRect();
                const x = rect.right - 4, y = rect.top + rect.height / 2;
                const target = document.elementFromPoint(x, y);
                if (!target || !cell.contains(target) || target.closest('button, input'))
                    throw new Error('Property value blank area is obscured.');
                return { x, y };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
            const immediateOutline = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe .style-editor-property-value');
                const style = getComputedStyle(cell);
                return { selected: cell.dataset.selected, border: style.borderTopColor,
                    transitions: cell.getAnimations().filter((animation) =>
                        animation instanceof CSSTransition && animation.transitionProperty.startsWith('border-'))
                        .map((animation) => animation.transitionProperty) };
            })()`);
            if (immediateOutline.selected !== 'true' || immediateOutline.border !== 'rgb(255, 255, 255)' ||
                immediateOutline.transitions.length)
                throw new Error(`Property selection outline must appear immediately: ${JSON.stringify(immediateOutline)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
            await new Promise((resolve) => setTimeout(resolve, 350));
            const result = await window.webContents.executeJavaScript(`(() => {
                const cells = [...document.querySelectorAll('#property-selection-probe .style-editor-property-row')][0]
                    .querySelectorAll('.style-editor-property-value');
                const style = getComputedStyle(cells[0]);
                return { selected: cells[0].dataset.selected, other: cells[1].dataset.selected,
                    hover: cells[0].matches(':hover'), border: style.borderColor };
            })()`);
            if (result.selected !== 'true' || result.other !== 'false' || !result.hover || result.border !== 'rgb(255, 255, 255)')
                throw new Error(`Property container click or hovered selection appearance failed: ${JSON.stringify(result)}`);
            await window.webContents.debugger.sendCommand('DOM.enable');
            await window.webContents.debugger.sendCommand('CSS.enable');
            const { root: selectionRoot } = await window.webContents.debugger.sendCommand('DOM.getDocument');
            const { nodeId: selectedNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: selectionRoot.nodeId, selector: '#property-selection-probe .style-editor-property-value',
            });
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: selectedNode, forcedPseudoClasses: ['focus', 'focus-visible'],
            });
            const outline = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector('#property-selection-probe .style-editor-property-value'));
                return { width: style.outlineWidth, style: style.outlineStyle, border: style.borderStyle };
            })()`);
            if (outline.style !== 'none' || outline.border !== 'solid')
                throw new Error(`Selected property has an additional focus outline: ${JSON.stringify(outline)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId: selectedNode, forcedPseudoClasses: [] });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
            });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
            });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const escaped = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe .style-editor-property-value');
                const grid = cell.closest('.style-editor-native-properties');
                const style = getComputedStyle(cell);
                return { selected: cell.dataset.selected, focused: cell === document.activeElement,
                    gridFocused: grid === document.activeElement, gridOutline: getComputedStyle(grid).outlineStyle,
                    outline: style.outlineStyle, border: style.borderStyle };
            })()`);
            if (escaped.selected !== 'false' || escaped.focused || !escaped.gridFocused ||
                escaped.gridOutline !== 'none' || escaped.outline !== 'none' || escaped.border !== 'solid')
                throw new Error(`Escape must deselect without leaving a container focus border: ${JSON.stringify(escaped)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            for (const [states, expected] of [[[], 'rgb(138, 138, 138)'], [['hover'], 'rgb(255, 255, 255)'], [[], 'rgb(138, 138, 138)']]) {
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId: selectedNode, forcedPseudoClasses: states,
                });
                const color = await window.webContents.executeJavaScript(`getComputedStyle(document.querySelector(
                    '#property-selection-probe .style-editor-property-value .fray-scrubbing-value')).color`);
                if (color !== expected) throw new Error(`Property scrollable hover appearance failed: ${color}, expected ${expected}`);
            }
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
            const secondPoint = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelectorAll('#property-selection-probe .style-editor-property-row')[0]
                    .querySelectorAll('.style-editor-property-value')[1];
                const rect = cell.getBoundingClientRect();
                return { x: rect.right - 4, y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...secondPoint });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, modifiers: 8, ...secondPoint });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, modifiers: 8, ...secondPoint });
            const shiftSelection = await window.webContents.executeJavaScript(`(() => {
                const cells = document.querySelectorAll('#property-selection-probe .style-editor-property-row')[0]
                    .querySelectorAll('.style-editor-property-value');
                const line = cells[0].closest('.style-editor-property-line');
                return { selected: [...cells].map((cell) => cell.dataset.selected), text: window.getSelection().toString(),
                    row: line.dataset.rowSelected, shadow: getComputedStyle(line).boxShadow,
                    borders: [...cells].map((cell) => getComputedStyle(cell).borderColor) };
            })()`);
            if (shiftSelection.selected.some((selected) => selected !== 'true') || shiftSelection.text ||
                shiftSelection.row !== 'true' || shiftSelection.shadow === 'none' ||
                shiftSelection.borders.some((border) => border !== 'rgba(0, 0, 0, 0)'))
                throw new Error(`Shift-click selection failed: ${JSON.stringify(shiftSelection)}`);
            const gridPoints = await window.webContents.executeJavaScript(`(() =>
                [...document.querySelectorAll('#property-selection-probe .style-editor-property-row')].slice(0, 3).map((row) =>
                    [...row.querySelectorAll('.style-editor-property-value')].map((cell) => {
                        const rect = cell.getBoundingClientRect();
                        return { x: rect.right - 4, y: rect.top + rect.height / 2 };
                    })))()`);
            /** Reads the first three rows of property selection. @returns {Promise<string[][]>} Selected flags. */
            async function propertySelection() {
                return window.webContents.executeJavaScript(`(() =>
                    [...document.querySelectorAll('#property-selection-probe .style-editor-property-row')].slice(0, 3)
                        .map((row) => [...row.querySelectorAll('.style-editor-property-value')].map((cell) => cell.dataset.selected)))()`);
            }
            /** Clicks a grid position, optionally extending the selection. @param {object} position Pointer coordinates. @param {number} modifiers Modifier mask. */
            async function clickGrid(position, modifiers = 0) {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, modifiers, ...position });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, modifiers, ...position });
            }
            await clickGrid(gridPoints[0][1], 4);
            const partialRow = await window.webContents.executeJavaScript(`(() => {
                const line = document.querySelector('#property-selection-probe .style-editor-property-line');
                return { row: line.dataset.rowSelected, cells: [...line.querySelectorAll('.style-editor-property-value')]
                    .map((cell) => cell.dataset.selected) };
            })()`);
            if (partialRow.row !== 'false' || JSON.stringify(partialRow.cells) !== JSON.stringify(['true', 'false']))
                throw new Error(`Deselecting one value must return to individual selection: ${JSON.stringify(partialRow)}`);
            await clickGrid(gridPoints[0][0]);
            await clickGrid(gridPoints[2][0], 8);
            let gridSelection = await propertySelection();
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['true', 'false']]))
                throw new Error(`Vertical Shift-click selected other columns: ${JSON.stringify(gridSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const columnHighlights = await window.webContents.executeJavaScript(`(() =>
                [...document.querySelectorAll('#property-selection-probe .style-editor-property-row')].slice(0, 3)
                    .map((row) => getComputedStyle(row.querySelector('.style-editor-property-value')).boxShadow))()`);
            if (columnHighlights.some((shadow) => !shadow.includes('rgba(255, 255, 255, 0.08)')))
                throw new Error(`Selected column values lost their hover highlight: ${JSON.stringify(columnHighlights)}`);
            await escapeSelection();
            await new Promise((resolve) => setTimeout(resolve, 300));
            const fadingCell = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector('#property-selection-probe .style-editor-property-value')).boxShadow`);
            const cellAlpha = Number(fadingCell.match(/,\s*([\d.]+)\)/)?.[1]);
            if (!(cellAlpha > 0 && cellAlpha < 0.08))
                throw new Error(`Deselected property value did not fade: ${fadingCell}`);
            await clickGrid(gridPoints[0][0]);
            const scrubPoint = await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelectorAll('#property-selection-probe .style-editor-property-row')[2];
                const button = row.querySelector('.style-editor-property-value .fray-scrubbing-value');
                const rect = (button.querySelector('.fray-native-dropdown-value') || button).getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await clickGrid(scrubPoint, 8);
            gridSelection = await propertySelection();
            const openedEditor = await window.webContents.executeJavaScript(`!!document.querySelectorAll(
                '#property-selection-probe .style-editor-property-row')[2].querySelector('.fray-scrubbing-value-input')`);
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['true', 'false']]) || openedEditor)
                throw new Error(`Shift-clicking a value failed selection or opened its editor: ${JSON.stringify(gridSelection)}, ${openedEditor}`);
            await clickGrid(gridPoints[2][1], 8);
            gridSelection = await propertySelection();
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Diagonal Shift-click did not select a rectangle: ${JSON.stringify(gridSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...gridPoints[0][0] });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...gridPoints[0][0] });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...gridPoints[2][0] });
            gridSelection = await propertySelection();
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['true', 'false']]))
                throw new Error(`Vertical drag did not select the column: ${JSON.stringify(gridSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...gridPoints[2][1] });
            gridSelection = await propertySelection();
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Diagonal drag did not select a rectangle: ${JSON.stringify(gridSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...gridPoints[1][0] });
            gridSelection = await propertySelection();
            if (JSON.stringify(gridSelection) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['false', 'false']]))
                throw new Error(`Reversing a drag did not shrink the selection: ${JSON.stringify(gridSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: 1, y: 1 });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: 1, y: 1 });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...gridPoints[2][1] });
            const releasedSelection = await propertySelection();
            if (JSON.stringify(releasedSelection) !== JSON.stringify(gridSelection))
                throw new Error(`Releasing outside the list did not end the drag: ${JSON.stringify(releasedSelection)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
            /** Clicks an element using actual pointer input. @param {string} selector Probe element selector. */
            async function clickPropertyElement(selector) {
                const coordinates = await window.webContents.executeJavaScript(`(() => {
                    const element = document.querySelector(${JSON.stringify(selector)});
                    if (!element) return null;
                    const target = element.matches('button[data-has-keywords]')
                        ? element.querySelector('.fray-native-dropdown-value') : element;
                    const rect = target.getBoundingClientRect();
                    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
                })()`);
                if (!coordinates) throw new Error(`Property probe control is missing: ${selector}`);
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...coordinates });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...coordinates });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...coordinates });
            }
            const firstRow = '#property-selection-probe .style-editor-property-row[data-current="true"]';
            await clickPropertyElement(`${firstRow} .style-editor-short-wide-row:nth-child(2) .fray-scrubbing-value`);
            await window.webContents.executeJavaScript(`(() => {
                const cells = document.querySelectorAll(${JSON.stringify(firstRow + ' .style-editor-property-value')});
                if (cells[0].dataset.selected !== 'false' || cells[1].dataset.selected !== 'true')
                    throw new Error('Editing a property control must select its value.');
            })()`);
            await clickPropertyElement(`${firstRow} .style-editor-property-link`);
            await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelector(${JSON.stringify(firstRow)});
                const cells = row.querySelectorAll('.style-editor-property-value');
                if (row.querySelector('.style-editor-property-link').getAttribute('aria-pressed') !== 'true' ||
                    cells[0].dataset.selected !== 'false' || cells[1].dataset.selected !== 'true')
                    throw new Error('Link toggle changed the selection or failed to activate.');
            })()`);
            await clickPropertyElement(`${firstRow} .style-editor-property-name`);
            await window.webContents.executeJavaScript(`(() => {
                const cells = document.querySelectorAll(${JSON.stringify(firstRow + ' .style-editor-property-value')});
                const line = document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-line')});
                if (![...cells].every((cell) => cell.dataset.selected === 'true') ||
                    line.dataset.rowSelected !== 'true' || getComputedStyle(line).boxShadow === 'none' ||
                    [...cells].some((cell) => getComputedStyle(cell).borderColor !== 'rgba(0, 0, 0, 0)'))
                    throw new Error('Property title did not select the whole row: ' + JSON.stringify({
                        selected: [...cells].map((cell) => cell.dataset.selected), row: line.dataset.rowSelected,
                        shadow: getComputedStyle(line).boxShadow, borders: [...cells].map((cell) => getComputedStyle(cell).borderColor),
                    }));
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await new Promise((resolve) => setTimeout(resolve, 200));
            const selectedRowBackground = await window.webContents.executeJavaScript(`getComputedStyle(
                document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-line')})).backgroundColor`);
            if (selectedRowBackground !== 'rgba(255, 255, 255, 0.08)')
                throw new Error(`Selected rows must retain the hover highlight: ${selectedRowBackground}`);
            const rowPoints = await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelector(${JSON.stringify(firstRow)});
                const title = row.querySelector('.style-editor-property-title').getBoundingClientRect();
                const cells = [...row.querySelectorAll('.style-editor-property-value')].map((cell) => cell.getBoundingClientRect());
                const bounds = row.getBoundingClientRect();
                return [
                    { x: title.left + 3, y: title.top + title.height / 2 },
                    { x: (cells[0].right + cells[1].left) / 2, y: cells[0].top + cells[0].height / 2 },
                    { x: bounds.left + 3, y: bounds.top + 1 },
                ];
            })()`);
            for (const rowPoint of rowPoints) {
                await clickGrid(rowPoint);
                const selected = await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-line')}).dataset.rowSelected`);
                if (selected !== 'true') throw new Error(`Clicking a selected property background deselected it: ${JSON.stringify(rowPoint)}`);
            }
            /** Clears the selection through the real keyboard handler. */
            async function escapeSelection() {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                    type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
                });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                    type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27,
                });
            }
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
            await escapeSelection();
            await new Promise((resolve) => setTimeout(resolve, 300));
            const fadingRow = await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-line')});
                const style = getComputedStyle(row);
                return { selected: row.dataset.rowSelected, color: style.backgroundColor,
                    duration: style.transitionDuration };
            })()`);
            const fadingAlpha = Number(fadingRow.color.match(/,\s*([\d.]+)\)$/)?.[1]);
            if (fadingRow.selected !== 'false' || fadingRow.duration !== '3s' ||
                !(fadingAlpha > 0 && fadingAlpha < 0.08))
                throw new Error(`Deselected row did not fade like a console entry: ${JSON.stringify(fadingRow)}`);
            const rowDragPoints = await window.webContents.executeJavaScript(`(() =>
                [...document.querySelectorAll('#property-selection-probe .style-editor-property-row')].slice(0, 3).map((row) => {
                    const name = row.querySelector('.style-editor-property-name').getBoundingClientRect();
                    const title = row.querySelector('.style-editor-property-title').getBoundingClientRect();
                    return { name: { x: name.left + name.width / 2, y: name.top + name.height / 2 },
                        background: { x: title.left + 3, y: title.top + title.height / 2 } };
                }))()`);
            await escapeSelection();
            await clickGrid(rowDragPoints[0].name);
            await clickGrid(rowDragPoints[2].background, 8);
            let rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Shift-click did not select the intervening properties: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[1].name);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['false', 'false'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`Clicking a selected property did not isolate it: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[0].background, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`Shift-click did not use the isolated property as the anchor: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[0].background);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'false'], ['false', 'false']]))
                throw new Error(`Clicking a selected property background did not isolate it: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[2].name, 8);
            await clickGrid(gridPoints[1][0], 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'true'], ['true', 'true']]))
                throw new Error(`Command-click did not remove only the chosen value: ${JSON.stringify(rows)}`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const partialAppearance = await window.webContents.executeJavaScript(`(() => {
                const line = document.querySelectorAll('#property-selection-probe .style-editor-property-line')[1];
                const cells = [...line.querySelectorAll('.style-editor-property-value')];
                return { row: line.dataset.rowSelected, focused: cells[0].matches(':focus-visible'),
                    borders: cells.map((cell) => getComputedStyle(cell).borderColor) };
            })()`);
            if (partialAppearance.row !== 'false' || partialAppearance.borders[0] === 'rgb(255, 255, 255)' ||
                partialAppearance.borders[1] !== 'rgb(255, 255, 255)')
                throw new Error(`Partial property selection is not visually distinct: ${JSON.stringify(partialAppearance)}`);
            await clickGrid(rowDragPoints[1].name);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['false', 'false'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`Clicking a partially selected property did not isolate the whole property: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[0].name);
            await clickGrid(rowDragPoints[2].name, 8);
            await clickGrid(gridPoints[1][0], 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'true'], ['true', 'true']]))
                throw new Error(`Command-click did not deselect the chosen value: ${JSON.stringify(rows)}`);
            await clickGrid(gridPoints[1][0], 4);
            const middleScrub = await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelectorAll('#property-selection-probe .style-editor-property-row')[1];
                const button = row.querySelector('.style-editor-property-value .fray-scrubbing-value');
                const rect = (button.querySelector('.fray-native-dropdown-value') || button).getBoundingClientRect();
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            })()`);
            await clickGrid(middleScrub, 4);
            rows = await propertySelection();
            const openedMiddleEditor = await window.webContents.executeJavaScript(`!!document.querySelectorAll(
                '#property-selection-probe .style-editor-property-row')[1].querySelector('.fray-scrubbing-value-input')`);
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'true'], ['true', 'true']]) || openedMiddleEditor)
                throw new Error(`Command-click on a value control did not just toggle selection: ${JSON.stringify(rows)}`);
            await clickGrid(middleScrub, 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Command-click on a value control did not reselect it: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[1].background, 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'false'], ['true', 'true']]))
                throw new Error(`Command-click did not deselect the whole property: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[1].name, 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Command-click did not reselect the whole property: ${JSON.stringify(rows)}`);
            await clickGrid(gridPoints[1][0], 4);
            await clickGrid(rowDragPoints[1].name, 4);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'false'], ['true', 'true']]))
                throw new Error(`Command-click did not clear a partially selected property: ${JSON.stringify(rows)}`);
            const clearedNameOutline = await window.webContents.executeJavaScript(`(() => {
                const name = document.querySelectorAll('#property-selection-probe .style-editor-property-name')[1];
                return { focused: name === document.activeElement, outline: getComputedStyle(name).outlineStyle };
            })()`);
            if (clearedNameOutline.focused || clearedNameOutline.outline !== 'none')
                throw new Error(`Command-deselect left a property-name focus box: ${JSON.stringify(clearedNameOutline)}`);
            await clickGrid(rowDragPoints[0].name);
            await clickGrid(rowDragPoints[1].name, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`A subsequent Shift-click did not shrink the property range: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[2].name);
            await clickGrid(rowDragPoints[0].name, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Reverse Shift-click did not select the intervening properties: ${JSON.stringify(rows)}`);
            await clickGrid(gridPoints[1][1]);
            await clickGrid(rowDragPoints[2].name, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['false', 'false'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Shift-clicking a property did not use the value-cell anchor: ${JSON.stringify(rows)}`);
            const selectedText = await window.webContents.executeJavaScript('window.getSelection().toString()');
            if (selectedText) throw new Error(`Shift-clicking property rows selected text: ${JSON.stringify(selectedText)}`);
            await escapeSelection();
            await clickGrid(rowDragPoints[1].name, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['false', 'false'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`Shift-click without an anchor did not select the property: ${JSON.stringify(rows)}`);
            await escapeSelection();
            await clickGrid(rowDragPoints[0].name);
            await clickGrid(rowDragPoints[0].name);
            rows = await propertySelection();
            if (JSON.stringify(rows[0]) !== JSON.stringify(['true', 'true']))
                throw new Error(`Clicking a selected property name deselected it: ${JSON.stringify(rows)}`);
            await clickGrid(rowDragPoints[1].name);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['false', 'false'], ['true', 'true'], ['false', 'false']]))
                throw new Error(`Clicking another property did not replace the selection: ${JSON.stringify(rows)}`);
            await window.webContents.executeJavaScript(`(() => {
                const button = document.createElement('button');
                button.id = 'property-outside-probe';
                button.textContent = 'Outside';
                button.style.cssText = 'position:fixed;left:0;top:0;z-index:10000';
                button.addEventListener('pointerdown', (event) => event.stopPropagation());
                document.body.appendChild(button);
            })()`);
            await clickPropertyElement('#property-outside-probe');
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            rows = await propertySelection();
            if (rows.some((row) => row.some((value) => value === 'true')))
                throw new Error(`Clicking outside the editor did not clear the property selection: ${JSON.stringify(rows)}`);
            await window.webContents.executeJavaScript(`document.querySelector('#property-outside-probe').remove()`);
            await escapeSelection();
            await clickGrid(rowDragPoints[2].name);
            await clickGrid(rowDragPoints[0].name, 4);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rowDragPoints[0].name });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...rowDragPoints[0].name });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...rowDragPoints[1].name });
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Dragging a property name did not add whole rows: ${JSON.stringify(rows)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...rowDragPoints[0].name });
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['false', 'false'], ['true', 'true']]))
                throw new Error(`Reversing a row drag did not shrink it while preserving earlier selection: ${JSON.stringify(rows)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: 0, y: 0 });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rowDragPoints[1].name });
            if (JSON.stringify(await propertySelection()) !== JSON.stringify(rows))
                throw new Error('Row drag continued after release outside the property list.');
            await escapeSelection();
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rowDragPoints[0].background });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...rowDragPoints[0].background });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...rowDragPoints[2].background });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...rowDragPoints[2].background });
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'true'], ['true', 'true'], ['true', 'true']]))
                throw new Error(`Dragging property backgrounds did not select whole rows: ${JSON.stringify(rows)}`);
            await escapeSelection();
            await clickGrid(rowDragPoints[0].name);
            const { nodeId: nameNode } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                nodeId: selectionRoot.nodeId, selector: `${firstRow} .style-editor-property-name`,
            });
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: nameNode, forcedPseudoClasses: ['focus', 'focus-visible'],
            });
            const nameFocus = await window.webContents.executeJavaScript(`(() => {
                const name = document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-name')});
                const line = name.closest('.style-editor-property-line');
                return { selected: line.dataset.rowSelected, outline: getComputedStyle(name).outlineStyle,
                    shadow: getComputedStyle(line).boxShadow };
            })()`);
            if (nameFocus.selected !== 'true' || nameFocus.outline !== 'none' || nameFocus.shadow === 'none')
                throw new Error(`Reselection after Escape left an extra focus outline: ${JSON.stringify(nameFocus)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId: nameNode, forcedPseudoClasses: [] });
            await escapeSelection();
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                nodeId: nameNode, forcedPseudoClasses: ['focus', 'focus-visible'],
            });
            const keyboardFocus = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-name')}));
                return { style: style.outlineStyle, color: style.outlineColor };
            })()`);
            if (keyboardFocus.style !== 'none')
                throw new Error(`Escape left a property-name focus box: ${JSON.stringify(keyboardFocus)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9,
            });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9,
            });
            const resumedFocus = await window.webContents.executeJavaScript(`(() => {
                const style = getComputedStyle(document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-name')}));
                return { style: style.outlineStyle, color: style.outlineColor };
            })()`);
            if (resumedFocus.style !== 'none')
                throw new Error(`Keyboard navigation added a global property-name outline: ${JSON.stringify(resumedFocus)}`);
            await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId: nameNode, forcedPseudoClasses: [] });
            await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(firstRow + ' .style-editor-property-name')}).focus()`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
            });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'char', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r',
            });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
            });
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            rows = await propertySelection();
            if (rows[0].some((selected) => selected !== 'true'))
                throw new Error(`Keyboard activation did not select the property row: ${JSON.stringify(rows)}`);
            await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                probe.togglePropertySelectionProbeMode('Fray Button Medium width'))`);
            await clickPropertyElement('#property-selection-probe .style-editor-property-row[data-property-name="width"] .style-editor-property-value input');
            await window.webContents.executeJavaScript(`document.querySelector('.fray-native-autocomplete-list').style.zIndex = '10001'`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            await clickPropertyElement('.fray-native-autocomplete-list [role="option"]');
            rows = await propertySelection();
            if (rows[0].some((selected) => selected !== 'true'))
                throw new Error(`A portaled property autocomplete cleared its selection: ${JSON.stringify(rows)}`);
            await window.webContents.executeJavaScript(`document.querySelector(
                '#property-selection-probe [data-property-name="width"] .style-editor-property-value').focus()`);
            await escapeSelection();
            if ((await propertySelection()).some((row) => row.some((value) => value === 'true')))
                throw new Error(`Escape failed after autocomplete selection; focus: ${await window.webContents.executeJavaScript('document.activeElement?.outerHTML')}`);
            for (const index of [0, 1]) {
                await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                    probe.togglePropertySelectionProbeMode('Fray Button Medium width', ${index}))`);
                await escapeSelection();
            }
            await window.webContents.executeJavaScript(`document.querySelectorAll('#property-selection-probe .style-editor-property-row')
                .forEach((row) => { row.querySelectorAll('.style-editor-property-value')[1].style.display = 'none'; })`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rowDragPoints[0].name });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...rowDragPoints[0].name });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...rowDragPoints[2].name });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...rowDragPoints[2].name });
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['true', 'false']]))
                throw new Error(`Row drag selected hidden property values: ${JSON.stringify(rows)}`);
            await escapeSelection();
            await clickGrid(rowDragPoints[0].name);
            await clickGrid(rowDragPoints[2].name, 8);
            rows = await propertySelection();
            if (JSON.stringify(rows) !== JSON.stringify([['true', 'false'], ['true', 'false'], ['true', 'false']]))
                throw new Error(`Shift-click selected hidden property values: ${JSON.stringify(rows)}`);
            await escapeSelection();
            await window.webContents.executeJavaScript(`document.querySelectorAll('#property-selection-probe .style-editor-property-row')
                .forEach((row) => { row.querySelectorAll('.style-editor-property-value')[1].style.display = ''; })`);
            await clickGrid(rowDragPoints[1].name);
            await window.webContents.executeJavaScript(`document.querySelectorAll('#property-selection-probe .style-editor-property-row')
                .forEach((row) => { row.querySelectorAll('.style-editor-property-value')[1].style.display = 'none'; })`);
            await clickGrid(rowDragPoints[1].name, 4);
            rows = await propertySelection();
            if (JSON.stringify(rows[1]) !== JSON.stringify(['false', 'false']))
                throw new Error(`Command-click left hidden property values selected: ${JSON.stringify(rows)}`);
            await escapeSelection();
            await window.webContents.executeJavaScript(`(() => {
                const host = document.querySelector('#property-selection-probe');
                for (const id of ['fray-link-default', 'fray-link-notification-description', 'fray-link-notification-console']) {
                    const link = document.createElement('a');
                    link.className = 'fray-native-link';
                    link.dataset.frayVariant = id;
                    host.appendChild(link);
                }
                const checkbox = document.createElement('label');
                checkbox.className = 'fray-native-checkbox';
                checkbox.innerHTML = '<input type="checkbox"><span class="fray-native-checkbox-mark"></span>';
                host.appendChild(checkbox);
                const invalid = document.createElement('span');
                invalid.className = 'style-editor-property-input';
                invalid.innerHTML = '<input aria-invalid="true">';
                host.appendChild(invalid);
            })()`);
            const linkNodes = [];
            for (const id of ['fray-link-default', 'fray-link-notification-description', 'fray-link-notification-console']) {
                const selector = `#property-selection-probe .fray-native-link[data-fray-variant="${id}"]`;
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                    nodeId: selectionRoot.nodeId, selector,
                });
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: ['focus-visible'],
                });
                linkNodes.push({ id, selector });
                const focus = await window.webContents.executeJavaScript(`(() => {
                    const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
                    return { style: style.outlineStyle, color: style.outlineColor };
                })()`);
                if (focus.style !== 'none')
                    throw new Error(`${id} retained a focus box after Escape: ${JSON.stringify(focus)}`);
            }
            for (const selector of ['#property-selection-probe .fray-native-checkbox input',
                '#property-selection-probe .style-editor-property-input input[aria-invalid="true"]']) {
                const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
                    nodeId: selectionRoot.nodeId, selector,
                });
                await window.webContents.debugger.sendCommand('CSS.forcePseudoState', {
                    nodeId, forcedPseudoClasses: ['focus-visible'],
                });
            }
            const escapeStyles = await window.webContents.executeJavaScript(`(() => {
                const checkbox = getComputedStyle(document.querySelector('#property-selection-probe .fray-native-checkbox-mark'));
                const invalid = getComputedStyle(document.querySelector('#property-selection-probe .style-editor-property-input input[aria-invalid="true"]'));
                return { checkbox: checkbox.outlineStyle, invalid: invalid.outlineColor, invalidStyle: invalid.outlineStyle };
            })()`);
            if (escapeStyles.checkbox !== 'none' || escapeStyles.invalidStyle !== 'solid' || escapeStyles.invalid !== 'rgb(242, 5, 5)')
                throw new Error(`Escape focus suppression affected checkbox or error styling: ${JSON.stringify(escapeStyles)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9,
            });
            await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9,
            });
            for (const { id, selector } of linkNodes) {
                const focus = await window.webContents.executeJavaScript(`(() => {
                    const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
                    return { style: style.outlineStyle, color: style.outlineColor };
                })()`);
                if (focus.style !== 'solid' || focus.color !== 'rgb(255, 255, 255)')
                    throw new Error(`${id} keyboard focus is not monochrome: ${JSON.stringify(focus)}`);
            }
            await window.webContents.executeJavaScript(`document.querySelectorAll('#property-selection-probe .style-editor-property-row')
                .forEach((row) => { row.querySelectorAll('.style-editor-property-value')[1].style.display = ''; })`);
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            for (const index of [0, 1]) {
                await escapeSelection();
                const valueSelector = `#property-selection-probe [data-input-selection-probe="${index}"]`;
                const found = await window.webContents.executeJavaScript(`(() => {
                    const cell = document.querySelectorAll('#property-selection-probe [data-property-name="width"] .style-editor-property-value')[${index}];
                    if (!cell) return false;
                    cell.dataset.inputSelectionProbe = '${index}';
                    cell.scrollIntoView({ block: 'center' });
                    return true;
                })()`);
                if (!found) throw new Error(`Input-selection probe cell ${index} is missing`);
                await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                    probe.togglePropertySelectionProbeMode('Fray Button Medium width', ${index}))`);
                if (index === 1) await window.webContents.executeJavaScript(`document.querySelector(
                    '#property-selection-probe [data-property-name="width"] .style-editor-property-name').click()`);
                if (index === 0) await clickPropertyElement(`${valueSelector} input`);
                else await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(valueSelector + ' input')}).click()`);
                await new Promise((resolve) => setTimeout(resolve, 300));
                const editing = await window.webContents.executeJavaScript(`(() => {
                    const cell = document.querySelector(${JSON.stringify(valueSelector)});
                    const input = cell.querySelector('input');
                    if (!input) return { error: 'Missing editing input', cell: cell.outerHTML.slice(0, 500) };
                    const row = cell.closest('.style-editor-property-line');
                    const menu = document.getElementById(input.getAttribute('aria-controls'));
                    const side = input.dataset.menuSide;
                    const style = getComputedStyle(row);
                    const cellStyle = getComputedStyle(cell);
                    const reachesRight = menu && Math.abs(menu.getBoundingClientRect().right - row.getBoundingClientRect().right) < 2;
                    return { selected: cell.dataset.selected, rowSelected: row.dataset.rowSelected,
                        background: getComputedStyle(cell.querySelector('.style-editor-property-input')).backgroundColor,
                        open: input.getAttribute('aria-expanded'), right: input.hasAttribute('data-menu-row-right'),
                        reachesRight,
                        corner: side === 'above' ? style.borderTopRightRadius : style.borderBottomRightRadius,
                        leftBorder: cellStyle.borderLeftColor, rightBorder: cellStyle.borderRightColor,
                        outerCorner: side === 'above' ? cellStyle.borderTopRightRadius : cellStyle.borderBottomRightRadius,
                        innerCorner: side === 'above' ? cellStyle.borderBottomLeftRadius : cellStyle.borderTopLeftRadius,
                        border: menu && getComputedStyle(menu).borderLeftColor };
                })()`);
                if (editing.selected !== 'true' || editing.open !== 'true' ||
                    editing.background !== 'rgba(0, 0, 0, 0)' || editing.right !== editing.reachesRight ||
                    (index === 1 && editing.rowSelected !== 'true') ||
                    (editing.reachesRight ? editing.corner !== '0px' : editing.corner === '0px') ||
                    (index === 1 && !editing.reachesRight && editing.outerCorner === '0px') ||
                    editing.leftBorder !== 'rgb(255, 255, 255)' || editing.rightBorder !== 'rgb(255, 255, 255)' ||
                    (editing.rowSelected === 'true' && editing.innerCorner !== '0px') ||
                    editing.border !== 'rgb(255, 255, 255)')
                    throw new Error(`Editing must preserve the selection outline without a fill and flatten only the joined row edge: ${JSON.stringify(editing)}`);
                await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(valueSelector + ' input')})
                    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
                await new Promise((resolve) => setTimeout(resolve, 250));
                const closedCorners = await window.webContents.executeJavaScript(`(() => {
                    const row = document.querySelector(${JSON.stringify(valueSelector)}).closest('.style-editor-property-line');
                    const style = getComputedStyle(row);
                    return [style.borderTopRightRadius, style.borderBottomRightRadius];
                })()`);
                if (closedCorners.some((corner) => corner !== '8px'))
                    throw new Error(`Closing the menu must restore the row corners: ${JSON.stringify(closedCorners)}`);
                await escapeSelection();
                await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                    probe.togglePropertySelectionProbeMode('Fray Button Medium width', ${index}))`);
                await escapeSelection();
            }
            await window.webContents.executeJavaScript(`[...document.querySelectorAll('#property-selection-probe .style-editor-property-categories button')]
                .find((button) => button.textContent === 'Padding and margin').click()`);
            await escapeSelection();
            await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                probe.togglePropertySelectionProbeMode('Fray Button Medium padding-right', 1))`);
            await window.webContents.executeJavaScript(`document.querySelector(
                '#property-selection-probe [data-property-name="padding-right"] .style-editor-property-name').click()`);
            await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelectorAll('#property-selection-probe [data-property-name="padding-right"] .style-editor-property-value')[1];
                cell.dataset.inputSelectionProbe = 'padding-right';
                cell.scrollIntoView({ block: 'center' });
                cell.querySelector('input').click();
            })()`);
            await window.webContents.executeJavaScript(`(() => {
                const input = document.querySelector('#property-selection-probe [data-input-selection-probe="padding-right"] input');
                if (input.getAttribute('aria-expanded') !== 'true') input.click();
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const paddingEdges = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe [data-input-selection-probe="padding-right"]');
                const input = cell.querySelector('input');
                const list = document.getElementById(input.getAttribute('aria-controls'));
                const style = getComputedStyle(cell);
                return { selected: cell.dataset.selected, open: input.getAttribute('aria-expanded'),
                    left: style.borderLeftColor, right: style.borderRightColor,
                    listWidth: list.getBoundingClientRect().width, cellWidth: cell.getBoundingClientRect().width };
            })()`);
            if (paddingEdges.selected !== 'true' || paddingEdges.open !== 'true' ||
                paddingEdges.left !== 'rgb(255, 255, 255)' || paddingEdges.right !== 'rgb(255, 255, 255)' ||
                Math.abs(paddingEdges.listWidth - paddingEdges.cellWidth) > 1)
                throw new Error(`CSS suggestions must fill their selected value container: ${JSON.stringify(paddingEdges)}`);
            await window.webContents.executeJavaScript(`document.querySelector(
                '#property-selection-probe [data-input-selection-probe="padding-right"] input')
                .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
            await window.webContents.executeJavaScript(`(() => {
                [...document.querySelectorAll('#property-selection-probe .style-editor-property-categories button')]
                    .find((button) => button.textContent === 'Background').click();
            })()`);
            await escapeSelection();
            await window.webContents.executeJavaScript(`import(${JSON.stringify(editorPath)}).then((probe) =>
                probe.togglePropertySelectionProbeMode('Fray Button Medium background-attachment', 1))`);
            await window.webContents.executeJavaScript(`(() => {
                const row = document.querySelector('#property-selection-probe [data-property-name="background-attachment"]');
                row.scrollIntoView({ block: 'start' });
                const cell = row.querySelector('.style-editor-property-value[data-property-mode="css"]');
                if (!cell) throw new Error('Background attachment CSS field is missing');
                cell.dataset.deselectionProbe = '';
                cell.style.transition = 'none';
            })()`);
            await clickPropertyElement('#property-selection-probe [data-property-name="background-attachment"] .style-editor-property-name');
            await clickPropertyElement('#property-selection-probe [data-deselection-probe] input');
            await new Promise((resolve) => setTimeout(resolve, 200));
            const selectedMenuEdge = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe [data-deselection-probe]');
                const control = cell.querySelector('input');
                const style = getComputedStyle(cell);
                return { selected: cell.dataset.selected, side: control.dataset.menuSide,
                    left: style.borderLeftColor, right: style.borderRightColor };
            })()`);
            if (selectedMenuEdge.selected !== 'true' || !selectedMenuEdge.side ||
                selectedMenuEdge.left !== 'rgb(255, 255, 255)' || selectedMenuEdge.right !== 'rgb(255, 255, 255)')
                throw new Error(`Selected open dropdown edges must be bright: ${JSON.stringify(selectedMenuEdge)}`);
            await clickPropertyElement('#property-selection-probe [data-property-name="background-color"] .style-editor-property-name');
            const deselectedMenuEdge = await window.webContents.executeJavaScript(`(() => {
                const cell = document.querySelector('#property-selection-probe [data-deselection-probe]');
                const control = cell.querySelector('input');
                const style = getComputedStyle(cell);
                return { selected: cell.dataset.selected, side: control.dataset.menuSide,
                    top: style.borderTopColor, left: style.borderLeftColor, right: style.borderRightColor };
            })()`);
            if (deselectedMenuEdge.selected !== 'false' || !deselectedMenuEdge.side ||
                deselectedMenuEdge.left !== deselectedMenuEdge.top || deselectedMenuEdge.right !== deselectedMenuEdge.top ||
                deselectedMenuEdge.left === 'rgb(255, 255, 255)')
                throw new Error(`Deselected dropdown edges must dim during closing: ${JSON.stringify(deselectedMenuEdge)}`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const shorthandTrigger = await window.webContents.executeJavaScript(`(() => {
                const trigger = document.querySelector('#property-selection-probe [data-property-name="background-color"] .style-editor-property-value .fray-color-picker-trigger');
                if (!trigger) return [...document.querySelectorAll('#property-selection-probe [data-property-name="background-color"] .style-editor-property-value')]
                    .map((item) => item.getAttribute('aria-label'));
                trigger.scrollIntoView({ block: 'center' });
                trigger.click();
                return null;
            })()`);
            if (shorthandTrigger) throw new Error(`Background shorthand color picker is missing: ${JSON.stringify(shorthandTrigger)}`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const shorthandFormat = await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('.fray-native-color-picker');
                const format = picker.querySelector('[aria-label$="channel format"]');
                format.click();
                return format.getAttribute('aria-label');
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 350));
            await window.webContents.executeJavaScript(`(() => {
                const picker = document.querySelector('.fray-native-color-picker');
                const trigger = picker.querySelector('[aria-label$="channel format"]');
                picker.style.maxHeight = (trigger.getBoundingClientRect().bottom - picker.getBoundingClientRect().top + 2) + 'px';
                trigger.focus();
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const shorthandOption = await window.webContents.executeJavaScript(`(() => {
                const item = [...document.querySelectorAll('[role="listbox"]')].find(
                    (list) => list.getAttribute('aria-label') === ${JSON.stringify(shorthandFormat)}).querySelector('[data-value="hsl"]');
                const picker = document.querySelector('.fray-native-color-picker');
                const list = item.closest('[role="listbox"]');
                list.style.transform = 'translateY(' + (picker.getBoundingClientRect().top - 5 -
                    item.getBoundingClientRect().bottom) + 'px)';
                const rect = item.getBoundingClientRect();
                const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
                const bounds = picker.getBoundingClientRect();
                return { x, y, outside: x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom,
                    visible: item.contains(document.elementFromPoint(x, y)) };
            })()`);
            if (!shorthandOption.outside || !shorthandOption.visible)
                throw new Error(`Shorthand option must be visible outside the picker: ${JSON.stringify(shorthandOption)}`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'left', clickCount: 1, x: shorthandOption.x, y: shorthandOption.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'left', clickCount: 1, x: shorthandOption.x, y: shorthandOption.y });
            const shorthandResult = await window.webContents.executeJavaScript(`({
                hsl: document.querySelector('.fray-native-color-picker [aria-label$=" saturation"]') !== null,
                expanded: document.querySelector('#property-selection-probe [data-property-name="background-color"] .style-editor-property-value .fray-color-picker-trigger')
                    ?.getAttribute('aria-expanded'),
                format: document.querySelector('.fray-native-color-picker [aria-label$="channel format"]')?.textContent,
                hit: document.elementFromPoint(${shorthandOption.x}, ${shorthandOption.y})?.outerHTML.slice(0, 250)
            })`);
            if (!shorthandResult.hsl || shorthandResult.expanded !== 'true')
                throw new Error(`Choosing a shorthand picker dropdown option must keep the picker open and change the format: ${JSON.stringify(shorthandResult)}`);
            await window.webContents.executeJavaScript(`document.querySelector('.fray-native-color-picker').style.maxHeight = ''`);
            await window.webContents.executeJavaScript(`document.querySelector('#property-selection-probe [data-property-name="background-color"] .style-editor-property-value .fray-color-picker-trigger').click()`);
            await clickPropertyElement('#property-selection-probe [data-property-name="background-image"] .style-editor-property-value .fray-color-picker-trigger');
            await new Promise((resolve) => setTimeout(resolve, 200));
            const gradientField = await window.webContents.executeJavaScript(`(() => {
                const field = document.querySelector('#property-selection-probe [data-property-name="background-image"] .style-editor-property-value');
                const picker = document.querySelector('.fray-native-color-picker');
                picker.querySelector('.fray-color-picker-stops').scrollIntoView({ block: 'center' });
                const stop = picker.querySelector('.fray-color-picker-stops input[data-selected="false"]');
                stop.dataset.stopProbe = 'target';
                stop.addEventListener('pointerdown', () => { stop.dataset.stopProbeHit = 'true'; }, { once: true });
                const rect = stop.getBoundingClientRect();
                const before = field.getBoundingClientRect();
                return { selected: field.dataset.selected, left: before.left, width: before.width, stop: !!rect.width,
                    x: rect.left + 4.75 + Number(stop.value) / 100 * (rect.width - 9.5), y: rect.top + rect.height / 2 };
            })()`);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: gradientField.x, y: gradientField.y });
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: gradientField.x, y: gradientField.y });
            await new Promise((resolve) => setTimeout(resolve, 30));
            const afterGradient = await window.webContents.executeJavaScript(`(() => {
                const field = document.querySelector('#property-selection-probe [data-property-name="background-image"] .style-editor-property-value');
                const rect = field.getBoundingClientRect();
                const stop = document.querySelector('.fray-native-color-picker [data-stop-probe="target"]');
                return { selected: field.dataset.selected, left: rect.left, width: rect.width,
                    stopHit: stop?.dataset.stopProbeHit, stopSelected: stop?.dataset.selected };
            })()`);
            if (!gradientField.stop || gradientField.selected !== 'true' || afterGradient.selected !== 'true' ||
                afterGradient.stopHit !== 'true' || afterGradient.stopSelected !== 'true' ||
                Math.abs(gradientField.left - afterGradient.left) > 0.1 || Math.abs(gradientField.width - afterGradient.width) > 0.1)
                throw new Error(`Clicking a gradient stop must preserve the selected color field and its geometry: ${JSON.stringify({ gradientField, afterGradient })}`);
        } finally {
            window.webContents.debugger.detach();
            await window.webContents.executeJavaScript(
                `import(${JSON.stringify(editorPath)}).then((probe) => probe.unmountPropertySelectionProbe())`,
            );
        }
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
            })()`);
            await window.webContents.executeJavaScript(`document.querySelector('#interactive-preview-probe [aria-label="Button variant state"]').focus()`);
            for (const [key, code, windowsVirtualKeyCode] of [['ArrowDown', 'ArrowDown', 40], ['ArrowDown', 'ArrowDown', 40], ['Enter', 'Enter', 13]]) {
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode });
                await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
            }
            if (await window.webContents.executeJavaScript(`document.querySelector('#interactive-preview-probe [aria-label="Button variant state"]').value`) !== 'hover')
                throw new Error('Keyboard selection did not change the editor state');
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
        window.webContents.debugger.attach('1.3');
        try {
            await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
                features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
            });
            await window.webContents.executeJavaScript(`(async () => {
                const { workspaceHub } = await import('/workspace_hub.ts');
                workspaceHub.requestMode('canvas');
                const deadline = Date.now() + 5000;
                while (!document.querySelector('.workspace-viewport-canvas .workspace-panel .panel-side')) {
                    if (Date.now() >= deadline) throw new Error('Canvas scroll fixture did not initialize.');
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
                await new Promise(resolve => setTimeout(resolve, 400));
                const panelSide = document.querySelector('.workspace-viewport-canvas .workspace-panel .panel-side');
                const scroller = document.createElement('div');
                scroller.id = 'canvas-scroll-probe';
                scroller.style.cssText = 'position:absolute;z-index:100;left:30px;top:20px;width:160px;height:120px;overflow:auto;background:black';
                const content = document.createElement('div');
                content.style.cssText = 'width:400px;height:600px';
                const child = document.createElement('span');
                child.textContent = 'Scroll probe';
                content.appendChild(child);
                scroller.appendChild(content);
                panelSide.appendChild(scroller);
            })()`);
            const probePoint = () => window.webContents.executeJavaScript(`(() => {
                const rect = document.querySelector('#canvas-scroll-probe').getBoundingClientRect();
                const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
                if (!document.querySelector('#canvas-scroll-probe').contains(document.elementFromPoint(x, y)))
                    throw new Error('Canvas scroll fixture is not under the pointer.');
                return { x, y };
            })()`);
            let point = await probePoint();
            const wheel = async (deltaX, deltaY) => {
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
                    { type: 'mouseWheel', ...point, deltaX, deltaY });
                await new Promise((resolve) => setTimeout(resolve, 150));
            };
            const state = () => window.webContents.executeJavaScript(`(() => ({
                top: document.querySelector('#canvas-scroll-probe').scrollTop,
                left: document.querySelector('#canvas-scroll-probe').scrollLeft,
                transform: document.querySelector('.workspace-viewport-canvas .workspace-canvas').style.transform,
            }))()`);
            const before = await state();
            await wheel(0, 100);
            const vertical = await state();
            if (vertical.top <= before.top || vertical.transform !== before.transform)
                throw new Error(`Wheel did not scroll the panel without zooming: ${JSON.stringify({ before, vertical })}`);
            await wheel(80, 0);
            const horizontal = await state();
            if (horizontal.left <= vertical.left || horizontal.transform !== before.transform)
                throw new Error(`Horizontal wheel did not scroll the panel: ${JSON.stringify({ vertical, horizontal })}`);
            await window.webContents.executeJavaScript(`(() => {
                const scroller = document.querySelector('#canvas-scroll-probe');
                const child = scroller.querySelector('span');
                scroller.scrollTop = scroller.scrollHeight;
                const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 5.5 });
                child.dispatchEvent(event);
                if (event.defaultPrevented) throw new Error('Scrolling at a panel boundary moved the canvas.');
                const blocked = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
                child.addEventListener('wheel', event => event.preventDefault(), { once: true });
                const world = document.querySelector('.workspace-viewport-canvas .workspace-canvas');
                const transform = world.style.transform;
                child.dispatchEvent(blocked);
                if (world.style.transform !== transform) throw new Error('A handled wheel event moved the canvas.');
                const pinch = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10 });
                child.dispatchEvent(pinch);
                if (!pinch.defaultPrevented || world.style.transform === transform)
                    throw new Error('Pinch over panel content did not zoom the canvas.');
                const blank = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
                const viewport = document.querySelector('.workspace-viewport-canvas');
                const afterPinch = world.style.transform;
                viewport.dispatchEvent(blank);
                if (!blank.defaultPrevented || world.style.transform === afterPinch)
                    throw new Error('Wheel outside scrollable panel content did not zoom the canvas.');
            })()`);
            await window.webContents.executeJavaScript(`(() => {
                const scroller = document.querySelector('#canvas-scroll-probe');
                scroller.scrollTop = 0;
                const button = scroller.closest('.workspace-panel').querySelector('[aria-label="Enter fullscreen"]');
                if (!button) throw new Error('Canvas fullscreen button is missing.');
                button.click();
            })()`);
            await new Promise((resolve) => setTimeout(resolve, 300));
            point = await probePoint();
            const fullscreenBefore = await state();
            await wheel(0, 100);
            const fullscreenAfter = await state();
            if (fullscreenAfter.top <= fullscreenBefore.top || fullscreenAfter.transform !== fullscreenBefore.transform)
                throw new Error(`Fullscreen panel did not scroll: ${JSON.stringify({ fullscreenBefore, fullscreenAfter })}`);
        } finally {
            await window.webContents.executeJavaScript(`document.querySelector('#canvas-scroll-probe')?.remove()`);
            await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
            window.webContents.debugger.detach();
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
