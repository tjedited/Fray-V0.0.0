const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');

app.setPath('userData', process.env.FRAY_CONSOLE_TEST_USER_DATA);

/** Waits for renderer layout and animation. @param ms Delay in milliseconds. @returns A timer promise. */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
    const window = new BrowserWindow({
        width: 1100, height: 700, show: false,
        webPreferences: { backgroundThrottling: false },
    });
    const contents = window.webContents;
    /** Runs a self-contained function in the renderer. @param fn Renderer function. @param args Serialized arguments. @returns Its result. */
    const page = (fn, ...args) => contents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`);
    /** Moves the real Chromium pointer to an element. @param selector CSS selector. */
    const moveTo = async (selector) => {
        const point = await page((selector) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`Missing ${selector}`);
            const rect = element.getBoundingClientRect();
            return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
        }, selector);
        contents.sendInputEvent({ type: 'mouseMove', ...point });
    };
    const entry = '[data-entry-uid="00000000000000000000000000000003"]';
    const shortEntry = '[data-entry-uid="00000000000000000000000000000001"]';
    const last = '[data-entry-uid="00000000000000000000000000000005"]';
    const long = `[data-entry-uid="${'f1'.repeat(16)}"]`;
    try {
        await window.loadURL(process.env.FRAY_CONSOLE_TEST_URL);
        await page(async () => {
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
            const fullscreen = document.querySelector('[aria-label="Console"].panel [aria-label="Enter fullscreen"]');
            if (!fullscreen) throw new Error('Console fullscreen control is missing.');
            fullscreen.click();
        });
        await page(async () => {
            const { consoleHub } = await import('/console_hub.ts');
            const { logHub } = await import('/log_hub.ts');
            const { textVariantHub } = await import('/component_variant_hub.ts');
            textVariantHub.setSender(() => {});
            textVariantHub.receive({ ...textVariantHub.loadOperation(), epoch: 1, error: '' });
            for (let i = 1; i <= 5; i++) consoleHub.apply({
                uid: i.toString(16).padStart(32, '0'), timestampUs: Date.now() * 1000 + i,
                sender: i === 2 ? 3 : 1, destination: 3, source: { type: 0, id: '' },
                title: i === 3 ? 'A moderately long entry title to challenge the layout' : `Example command ${i}`,
                detail: i === 3 ? 'This description wraps over several lines as the panel gets narrower. ' +
                    'It is long enough to exercise the animation while the Console resizes.' : 'A short description.',
                status: 'pending', revision: 1n,
            });
            logHub.add({
                uid: 'f1'.repeat(16), arrivedUs: BigInt(Date.now()) * 1000n, process: 1, level: 'INF',
                thread: 1, source: { type: 0, id: '' }, text: 'info: Set state "project.info.id" = "abcdef0123456789abcdef0123456789"',
            });
            logHub.add({
                uid: 'f2'.repeat(16), arrivedUs: BigInt(Date.now()) * 1000n, process: 1, level: 'INF',
                thread: 1, source: { type: 1, id: 'text-probe' }, text: 'Probe', kind: 'session',
            });
            document.querySelector('.console-entries').style.width = '850px';
        });
        await wait(1600);

        const shortGap = await page(() => {
            const list = document.querySelector('.console-entries');
            const last = list.lastElementChild;
            return { gap: list.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom,
                overflow: list.scrollHeight - list.clientHeight };
        });
        assert.ok(shortGap.overflow <= 1 && Math.abs(shortGap.gap - 8) < 1,
            `A short Console list must leave 8px above the footer: ${JSON.stringify(shortGap)}`);

        const indicatorBefore = await page((selector) => {
            const entry = document.querySelector(selector);
            const source = entry.querySelector('.console-command-source');
            return { width: source.getBoundingClientRect().width, reserve: parseFloat(entry.style.getPropertyValue('--console-meta-width')) };
        }, shortEntry);
        await page(async () => {
            const { processIndicatorVariantHub } = await import('/component_variant_hub.ts');
            processIndicatorVariantHub.updateBuiltInState('fray-process-indicator-engine', 'default',
                'width: 64px; height: 20px; --fray-process-indicator-bar-color: rgb(7, 8, 9); --fray-process-indicator-inactive-opacity: .4');
        });
        await wait(450);
        const styledIndicator = await page((selector) => {
            const entry = document.querySelector(selector);
            const source = entry.querySelector('.console-command-source');
            const title = entry.querySelector('.console-command-title');
            const sourceBox = source.getBoundingClientRect();
            const titleBox = title.getBoundingClientRect();
            return { variant: source.dataset.frayVariant, width: sourceBox.width, height: sourceBox.height,
                reserve: parseFloat(entry.style.getPropertyValue('--console-meta-width')),
                centerOffset: (sourceBox.top + sourceBox.bottom - titleBox.top - titleBox.bottom) / 2,
                label: source.getAttribute('aria-label'), tooltip: source.title,
                bars: [...source.children].map((bar) => ({ active: bar.dataset.active,
                    color: getComputedStyle(bar).backgroundColor, opacity: getComputedStyle(bar).opacity })) };
        }, shortEntry);
        assert.equal(styledIndicator.variant, 'fray-process-indicator-engine');
        assert.equal(styledIndicator.width, 64);
        assert.equal(styledIndicator.height, 20);
        assert.ok(styledIndicator.reserve >= indicatorBefore.reserve + 39,
            `Indicator width changes must update the shared metadata reserve: ${JSON.stringify({ indicatorBefore, styledIndicator })}`);
        assert.ok(Math.abs(styledIndicator.centerOffset) < 1, 'Edited indicator height must remain centered on the entry title');
        assert.equal(styledIndicator.label, 'Fray Engine');
        assert.equal(styledIndicator.tooltip, '');
        const mainIndicator = await page((selector) => {
            const source = document.querySelector(selector).querySelector('.console-command-source');
            return { variant: source.dataset.frayVariant, width: source.getBoundingClientRect().width };
        }, '[data-entry-uid="00000000000000000000000000000002"]');
        assert.deepEqual(mainIndicator, { variant: 'fray-process-indicator-main', width: 24 },
            'Editing the Engine indicator must not change Main entries');
        assert.ok(styledIndicator.bars.every((bar, index) => bar.color === 'rgb(7, 8, 9)' &&
            bar.active === String(index === 1) && bar.opacity === (index === 1 ? '1' : '0.4')),
        'Console indicator bars must retain process selection while following variant edits');
        await page(async () => {
            const { processIndicatorVariantHub } = await import('/component_variant_hub.ts');
            processIndicatorVariantHub.resetBuiltIn('fray-process-indicator-engine');
        });
        await wait(450);
        await page(async () => {
            const { processIndicatorVariantHub } = await import('/component_variant_hub.ts');
            processIndicatorVariantHub.updateBuiltInState('fray-process-indicator-engine', 'hover', 'width: 50px');
        });
        await moveTo(`${shortEntry} .console-command-source`);
        await wait(450);
        const hoveredIndicator = await page((selector) => {
            const entry = document.querySelector(selector);
            return { width: entry.querySelector('.console-command-source').getBoundingClientRect().width,
                reserve: parseFloat(entry.style.getPropertyValue('--console-meta-width')) };
        }, shortEntry);
        assert.equal(hoveredIndicator.width, 50, 'Hovered Process Indicator must apply its variant state');
        assert.ok(hoveredIndicator.reserve >= indicatorBefore.reserve + 25,
            `Hover resizing must update shared metadata columns: ${JSON.stringify({ indicatorBefore, hoveredIndicator })}`);
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await page(async () => {
            const { processIndicatorVariantHub } = await import('/component_variant_hub.ts');
            processIndicatorVariantHub.resetBuiltIn('fray-process-indicator-engine');
        });
        await wait(450);

        const statusBefore = await page((selector) => {
            const icon = document.querySelector(`${selector} .console-command-status`);
            return { variant: icon.dataset.frayVariant, width: getComputedStyle(icon).width,
                opacity: getComputedStyle(icon).opacity, role: icon.getAttribute('role'), label: icon.getAttribute('aria-label') };
        }, shortEntry);
        assert.deepEqual(statusBefore, { variant: 'fray-status-icon-default', width: '9.5px',
            opacity: '0.3', role: 'img', label: 'Pending' }, 'Pending status marker must retain its appearance and label');
        await page(async () => {
            const { statusIconVariantHub } = await import('/component_variant_hub.ts');
            statusIconVariantHub.updateBuiltInState('fray-status-icon-default', 'default', 'width: 14px; background: rgb(7, 8, 9); opacity: 1');
        });
        const styledStatus = await page((selector) => {
            const icon = document.querySelector(`${selector} .console-command-status`);
            return { width: getComputedStyle(icon).width, color: getComputedStyle(icon).backgroundColor,
                opacity: getComputedStyle(icon).opacity };
        }, shortEntry);
        assert.deepEqual(styledStatus, { width: '14px', color: 'rgb(7, 8, 9)', opacity: '0.3' },
            'Console status icons must follow variant edits while preserving pending dimming');
        await page(async () => {
            const { statusIconVariantHub } = await import('/component_variant_hub.ts');
            statusIconVariantHub.resetBuiltIn('fray-status-icon-default');
        });
        await page(async () => {
            const { statusIconMenuVariantHub } = await import('/component_variant_hub.ts');
            statusIconMenuVariantHub.updateBuiltInState('fray-status-icon-menu-default', 'default', 'outline: 2px solid rgb(7, 8, 9)');
        });
        const styledMenu = await page((selector) => {
            const menu = document.querySelector(`${selector} .console-command-state`);
            return { variant: menu.dataset.frayVariant, width: getComputedStyle(menu).outlineWidth,
                color: getComputedStyle(menu).outlineColor };
        }, shortEntry);
        assert.deepEqual(styledMenu, { variant: 'fray-status-icon-menu-default', width: '2px', color: 'rgb(7, 8, 9)' },
            'Console status menu must follow its editable frame variant');
        await page(async () => {
            const { statusIconMenuVariantHub } = await import('/component_variant_hub.ts');
            statusIconMenuVariantHub.resetBuiltIn('fray-status-icon-menu-default');
        });

        await page(async () => {
            const { panelVariantHub } = await import('/component_variant_hub.ts');
            panelVariantHub.updateBuiltInState('fray-panel-default', 'default', 'border-radius: 13px');
            panelVariantHub.updateBuiltInState('fray-panel-default', 'hover', 'border-color: rgb(11, 12, 13)');
        });
        await moveTo('[aria-label="Console"].panel');
        await wait(300);
        const panelAppearance = await page(() => {
            const panel = document.querySelector('[aria-label="Console"].panel');
            return { variant: panel.dataset.frayVariant, radius: getComputedStyle(panel).borderRadius,
                border: getComputedStyle(panel).borderTopColor,
                fullscreen: !!panel.querySelector('[aria-label="Exit fullscreen"]') };
        });
        assert.deepEqual(panelAppearance, { variant: 'fray-panel-default', radius: '13px',
            border: 'rgb(11, 12, 13)', fullscreen: true },
        'Fullscreen panels must apply live default and hover variant styles');
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await page(async () => {
            const { panelVariantHub } = await import('/component_variant_hub.ts');
            panelVariantHub.resetBuiltIn('fray-panel-default');
        });
        await wait(300);

        await page(async () => {
            const { containerVariantHub } = await import('/component_variant_hub.ts');
            containerVariantHub.updateBuiltInState('fray-container-default', 'default', 'border-radius: 17px');
            containerVariantHub.updateBuiltInState('fray-container-default', 'hover', 'border-radius: 23px');
        });
        await wait(300);
        await page((selector) => { document.querySelector(selector).dataset.selected = 'true'; }, shortEntry);
        await wait(250);
        const containers = await page((selector) => {
            const items = [...document.querySelectorAll('.console-command')];
            const target = document.querySelector(selector);
            const selectedBorder = getComputedStyle(target).borderTopColor;
            return { items: items.map((item) => ({
                tag: item.tagName, severity: item.dataset.severity, variant: item.dataset.frayVariant, radius: getComputedStyle(item).borderRadius,
            })), selectedBorder };
        }, shortEntry);
        assert.ok(containers.items.length > 0 && containers.items.every((item) => item.tag === 'ARTICLE' &&
            (item.severity === 'command'
                ? item.variant === 'fray-container-default' && item.radius === '17px'
                : item.variant === `fray-container-${item.severity}` && item.radius === '8px')),
        'Console entries must use their editable command or severity Container and retain article semantics');
        assert.equal(containers.selectedBorder, 'rgb(255, 255, 255)', 'Selected entries must retain their selection outline');
        await moveTo(shortEntry);
        await wait(300);
        const hoveredContainer = await page((selector) => {
            const target = document.querySelector(selector);
            return { radius: getComputedStyle(target).borderRadius, border: getComputedStyle(target).borderTopColor };
        }, shortEntry);
        assert.deepEqual(hoveredContainer, { radius: '23px', border: 'rgb(255, 255, 255)' },
            'Selected entries must retain their outline while applying editable Container hover styles');
        await page((selector) => { document.querySelector(selector).dataset.selected = 'false'; }, shortEntry);
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await page(async () => {
            const { containerVariantHub } = await import('/component_variant_hub.ts');
            containerVariantHub.resetBuiltIn('fray-container-default');
        });
        await wait(300);
        assert.equal(await page((selector) => getComputedStyle(document.querySelector(selector)).borderRadius, shortEntry), '8px',
            'Resetting Container must restore the Console entry appearance');

        await moveTo(`${shortEntry} .console-command-status`);
        await wait(650);
        const initialStatusWidth = await page((selector) =>
            parseFloat(getComputedStyle(document.querySelector(`${selector} .console-command-status-label`)).width), shortEntry);
        await page(async () => {
            const { textVariantHub } = await import('/component_variant_hub.ts');
            textVariantHub.updateBuiltInState('fray-text-default', 'default', 'font-size: 18px; letter-spacing: 3px; color: rgb(7, 8, 9)');
            document.querySelector('[aria-label="Filter logs"]').click();
        });
        await wait(500);
        const styledText = await page((selector, statusSelector) => {
            const filter = document.querySelector('.console-filter');
            const label = filter.querySelector('label');
            const checkbox = label.querySelector('input');
            const before = checkbox.checked;
            label.querySelector('.fray-native-text').click();
            const targets = [
                document.querySelector(`${selector} time`),
                document.querySelector(`${selector} .console-command-status-label`),
                document.querySelector('.console-session-divider[role="separator"] > .fray-native-text'),
                filter.querySelector('strong .fray-native-text'),
                label.querySelector('.fray-native-text'),
                filter.querySelector('small .fray-native-text'),
            ];
            return {
                targets: targets.map((element) => element && ({
                    variant: element.dataset.frayVariant, size: getComputedStyle(element).fontSize,
                    color: getComputedStyle(element).color,
                })),
                toggled: checkbox.checked !== before,
                timeWidth: parseFloat(getComputedStyle(document.querySelector('.console-entries')).getPropertyValue('--console-time-width')),
                actualTimeWidth: document.querySelector(`${selector} time`).getBoundingClientRect().width,
                statusWidth: parseFloat(getComputedStyle(document.querySelector(`${statusSelector} .console-command-status-label`)).width),
                naturalStatusWidth: document.querySelector(`${statusSelector} .console-command-status-label`).scrollWidth,
            };
        }, entry, shortEntry);
        assert.ok(styledText.targets.every((item) => item?.variant === 'fray-text-default' &&
            item.size === '18px' && item.color === 'rgb(7, 8, 9)'), 'Console text must follow the default Text variant');
        assert.ok(styledText.toggled, 'Filter labels must continue to activate their checkboxes');
        assert.ok(styledText.timeWidth >= styledText.actualTimeWidth - 1, 'Timestamp columns must remeasure after a Text edit');
        assert.ok(styledText.statusWidth > initialStatusWidth && styledText.statusWidth >= styledText.naturalStatusWidth - 1,
            `An open status label must remeasure after a Text edit: ${JSON.stringify({ initialStatusWidth, ...styledText })}`);
        await page(async () => {
            const { logHub } = await import('/log_hub.ts');
            logHub.removeSource({ type: 1, id: 'text-probe' });
            const input = document.querySelector('[aria-label="Search console"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'no-such-console-entry');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await wait(200);
        const empty = await page(() => {
            const text = document.querySelector('.console-empty > .fray-native-text');
            return text && { variant: text.dataset.frayVariant, size: getComputedStyle(text).fontSize,
                color: getComputedStyle(text).color, content: text.textContent };
        });
        assert.deepEqual(empty, { variant: 'fray-text-default', size: '18px', color: 'rgb(7, 8, 9)', content: 'No matching entries.' });
        await page(async () => {
            const input = document.querySelector('[aria-label="Search console"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            document.querySelector('.console-filter label .fray-native-text').click();
            document.querySelector('[aria-label="Filter logs"]').click();
            const { textVariantHub } = await import('/component_variant_hub.ts');
            textVariantHub.resetBuiltIn('fray-text-default');
        });
        await wait(500);
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await wait(350);

        // Enter the dot directly while the description makes its entry move.
        await moveTo(`${entry} .console-command-status`);
        await wait(750);
        assert.ok(await page((selector) =>
            parseFloat(getComputedStyle(document.querySelector(`${selector} .console-command-status-label`)).width), entry) > 40,
        'Status label must stay open when expansion moves the dot away from a stationary pointer');
        await page(async () => {
            const { consoleHub } = await import('/console_hub.ts');
            const held = consoleHub.snapshot().entries.find((item) => item.uid === '00000000000000000000000000000003');
            consoleHub.apply({ ...held, status: 'received', revision: 2n });
        });
        await wait(400);
        const updatedStatus = await page((selector) => {
            const label = document.querySelector(`${selector} .console-command-status-label`);
            return { text: label.textContent, width: parseFloat(getComputedStyle(label).width), natural: label.scrollWidth };
        }, entry);
        assert.equal(updatedStatus.text, 'Received');
        assert.ok(updatedStatus.width >= updatedStatus.natural - 1, 'An updated status must not be clipped');
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await wait(350);
        assert.equal(await page((selector) =>
            parseFloat(getComputedStyle(document.querySelector(`${selector} .console-command-status-label`)).width), entry), 0);

        // The title and process indicator must remain legible through collapse and expansion.
        const transitions = await page(async (selector) => {
            const list = document.querySelector('.console-entries');
            const item = document.querySelector(selector);
            const title = item.querySelector('.console-command-title');
            const meta = item.querySelector('.console-command-meta');
            const source = item.querySelector('.console-command-source');
            const time = item.querySelector('time');
            const passes = [];
            for (const [steps, delta] of [[130, 4], [17, 30]]) {
                list.style.width = '850px';
                await new Promise((resolve) => setTimeout(resolve, 1200));
                const samples = [];
                for (let i = 0; i <= steps * 2; i++) {
                    const width = i <= steps ? 850 - i * delta : 850 - (2 * steps - i) * delta;
                    list.style.width = `${width}px`;
                    await new Promise(requestAnimationFrame);
                    const range = document.createRange();
                    range.selectNodeContents(title);
                    const rects = [...range.getClientRects()];
                    const bounds = meta.getBoundingClientRect();
                    const textRight = Math.max(...rects.filter((rect) => rect.top < bounds.bottom && rect.bottom > bounds.top)
                        .map((rect) => rect.right), 0);
                    const overlap = [source, time].some((element) => {
                        if (Number(getComputedStyle(element).opacity) === 0) return false;
                        const rect = element.getBoundingClientRect();
                        return Math.max(rect.left, bounds.left) < textRight - 0.5 &&
                            Math.min(rect.right, bounds.right) > Math.max(rect.left, bounds.left);
                    });
                    samples.push({ width, mode: meta.dataset.display, lines: rects.length, overlap });
                }
                passes.push({ steps, samples });
            }
            return passes;
        }, long);
        for (const { steps, samples } of transitions) {
            const wrap = samples.findIndex((sample, i) => i > 0 &&
                (i <= steps ? sample.lines < samples[i - 1].lines : sample.lines > samples[i - 1].lines));
            const collision = samples.findIndex((sample) => sample.overlap);
            assert.equal(wrap, -1, `Title wrapping reversed at ${JSON.stringify(samples[wrap])}`);
            assert.equal(collision, -1, `Metadata overlapped or disappeared at ${JSON.stringify(samples[collision])}`);
        }

        const reversal = await page(async (selector) => {
            const list = document.querySelector('.console-entries');
            list.style.width = '850px';
            await new Promise((resolve) => setTimeout(resolve, 1200));
            for (const width of [350, 750, 390, 850]) {
                list.style.width = `${width}px`;
                await new Promise((resolve) => setTimeout(resolve, 80));
            }
            await new Promise((resolve) => setTimeout(resolve, 1300));
            const item = document.querySelector(selector);
            return { mode: item.querySelector('.console-command-meta').dataset.display,
                time: getComputedStyle(item.querySelector('time')).opacity };
        }, long);
        assert.deepEqual(reversal, { mode: 'both', time: '0.75' },
            'Rapid reversals must finish in the requested metadata mode');

        // A description's line count must not decrease while its panel narrows, or increase while it widens.
        const wrapping = await page(async (selector) => {
            const list = document.querySelector('.console-entries');
            const item = document.querySelector(selector);
            list.style.width = '850px';
            await new Promise((resolve) => setTimeout(resolve, 1100));
            item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 450));
            const content = item.querySelector('.console-command-detail > div');
            const lines = [];
            for (let i = 0; i <= 260; i++) {
                list.style.width = `${i <= 130 ? 850 - i * 4 : 330 + (i - 130) * 4}px`;
                await new Promise(requestAnimationFrame);
                const range = document.createRange();
                range.selectNodeContents(content);
                lines.push(range.getClientRects().length);
            }
            item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
            return lines;
        }, entry);
        assert.ok(wrapping.every((count, i) => i === 0 || (i <= 130 ? count >= wrapping[i - 1] : count <= wrapping[i - 1])),
            'An expanded description must not reverse its wrapping during a steady resize');

        // Reflow while the description is opening must not jump at the switch to auto height.
        const openings = await page(async (selector) => {
            const list = document.querySelector('.console-entries');
            const item = document.querySelector(selector);
            const detail = item.querySelector('.console-command-detail');
            const results = [];
            for (const [from, to] of [[850, 420], [420, 850]]) {
                list.style.width = `${from}px`;
                await new Promise((resolve) => setTimeout(resolve, 1300));
                item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
                await new Promise((resolve) => setTimeout(resolve, 50));
                list.style.width = `${to}px`;
                let previous = parseFloat(getComputedStyle(detail).height);
                let completionJump = null;
                const deadline = performance.now() + 1500;
                while (performance.now() < deadline) {
                    await new Promise(requestAnimationFrame);
                    const height = parseFloat(getComputedStyle(detail).height);
                    if (detail.style.height === 'auto') { completionJump = Math.abs(height - previous); break; }
                    previous = height;
                }
                results.push({ from, to, completionJump, height: parseFloat(getComputedStyle(detail).height) });
                item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
                await new Promise((resolve) => setTimeout(resolve, 300));
            }
            return results;
        }, entry);
        for (const opening of openings) {
            assert.notEqual(opening.completionJump, null, 'Description opening must finish');
            assert.ok(opening.completionJump < 5, `Description jumped ${opening.completionJump}px at completion`);
            assert.ok(opening.height > 12, 'Description should have opened');
        }

        assert.ok(openings[0].height > openings[1].height + 20, 'Description should fit its reflowed content');

        // Keep the pointer over the same dot while the left edge of the panel moves.
        await page(() => {
            const list = document.querySelector('.console-entries');
            list.style.width = '850px';
            list.style.transform = 'translateX(0px)';
        });
        await wait(1400);
        await moveTo(`${last} .console-command-type`);
        await wait(400);
        await moveTo(`${last} .console-command-status`);
        await wait(400);
        await page(() => {
            const list = document.querySelector('.console-entries');
            list.style.width = '260px';
            list.style.transform = 'translateX(590px)';
        });
        await wait(800);
        assert.equal(await page((selector) =>
            parseFloat(getComputedStyle(document.querySelector(`${selector} .console-command-status-label`)).width), last), 0);
        await page(() => {
            const list = document.querySelector('.console-entries');
            list.style.width = '850px';
            list.style.transform = 'translateX(0px)';
        });
        await wait(1400);
        assert.ok(await page((selector) =>
            parseFloat(getComputedStyle(document.querySelector(`${selector} .console-command-status-label`)).width), last) > 40,
        'A still-hovered status label must reopen once it fits');
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await wait(350);

        // Adding a different process must not replay the timestamp transition.
        const timestamps = await page(async () => {
            const item = document.querySelector('[data-entry-uid="00000000000000000000000000000001"]');
            const time = item.querySelector('time');
            const { consoleHub } = await import('/console_hub.ts');
            consoleHub.apply({ uid: 'ab'.repeat(16), timestampUs: Date.now() * 1000,
                sender: 4, destination: 3, source: { type: 0, id: '' }, title: 'Renderer entry', detail: '',
                status: 'pending', revision: 1n });
            const values = [];
            const deadline = performance.now() + 750;
            while (performance.now() < deadline) {
                await new Promise(requestAnimationFrame);
                values.push({ opacity: Number(getComputedStyle(time).opacity),
                    mode: item.querySelector('.console-command-meta').dataset.display });
            }
            return values;
        });
        assert.ok(timestamps.every((sample) => sample.mode === 'both' && sample.opacity >= 0.74),
            'A new source must not hide timestamps in otherwise unchanged entries');

        const rendererModes = await page(async () => {
            const list = document.querySelector('.console-entries');
            const item = document.querySelector(`[data-entry-uid="${'ab'.repeat(16)}"]`);
            const snapshot = () => ({ mode: item.querySelector('.console-command-meta').dataset.display,
                bars: [...item.querySelectorAll('.console-command-source-bar')].map((bar) => bar.dataset.active) });
            list.style.width = '350px';
            await new Promise((resolve) => setTimeout(resolve, 700));
            const narrow = snapshot();
            list.style.width = '850px';
            await new Promise((resolve) => setTimeout(resolve, 1300));
            return { narrow, wide: snapshot() };
        });
        assert.deepEqual(rendererModes, {
            narrow: { mode: 'source', bars: ['false', 'false', 'false', 'true', 'false'] },
            wide: { mode: 'both', bars: ['false', 'false', 'false', 'true', 'false'] },
        });

        const indicators = await page(async () => {
            const { consoleHub } = await import('/console_hub.ts');
            const processes = [2, 1, 3, 4, 5, 99];
            for (const sender of processes) consoleHub.apply({
                uid: sender.toString(16).padStart(32, 'f'), timestampUs: Date.now() * 1000 + sender,
                sender, destination: 3, source: { type: 0, id: '' }, title: `Process ${sender}`, detail: '',
                status: 'pending', revision: 1n,
            });
            await new Promise((resolve) => setTimeout(resolve, 100));
            return processes.map((sender) => {
                const source = document.querySelector(`[data-entry-uid="${sender.toString(16).padStart(32, 'f')}"] .console-command-source`);
                const rect = source.getBoundingClientRect();
                return { label: source.getAttribute('aria-label'), variant: source.dataset.frayVariant, width: rect.width, height: rect.height,
                    bars: [...source.children].map((bar) => {
                        const bounds = bar.getBoundingClientRect();
                        return { active: bar.dataset.active, opacity: getComputedStyle(bar).opacity, left: bounds.left, right: bounds.right };
                    }) };
            });
        });
        const labels = ['Engine Plug-in', 'Fray Engine', 'Fray Main', 'Fray Render', 'UI Plug-in', 'Process 99'];
        const variants = ['engine-plugin', 'engine', 'main', 'renderer', 'ui-plugin', 'engine'];
        indicators.forEach((indicator, index) => {
            assert.equal(indicator.label, labels[index]);
            assert.equal(indicator.variant, `fray-process-indicator-${variants[index]}`);
            assert.ok(Math.abs(indicator.width - indicator.height * 2) < 0.1);
            assert.equal(indicator.bars.length, 5);
            indicator.bars.forEach((bar, barIndex) => {
                assert.equal(bar.active, String(index === barIndex));
                assert.equal(bar.opacity, index === barIndex ? '1' : '0.2');
                if (barIndex > 0) assert.ok(bar.left > indicator.bars[barIndex - 1].right);
            });
        });

        // A replayed arrival flash must not dim an entry while it remains hovered.
        await moveTo(`${last} .console-command-type`);
        await wait(500);
        const flash = await page(async (selector) => {
            const item = document.querySelector(selector);
            item.style.animation = 'none';
            void item.offsetWidth;
            item.style.animation = '';
            await new Promise((resolve) => setTimeout(resolve, 1300));
            return { hovered: item.matches(':hover'), filter: getComputedStyle(item).filter };
        }, last);
        assert.equal(flash.hovered, true);
        assert.equal(flash.filter, 'opacity(1)');
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await wait(350);
        const selectedFilter = await page(async (selector) => {
            const item = document.querySelector(selector);
            item.dataset.selected = 'true';
            item.style.animation = 'none';
            void item.offsetWidth;
            item.style.animation = '';
            await new Promise((resolve) => setTimeout(resolve, 1300));
            const filter = getComputedStyle(item).filter;
            item.dataset.selected = 'false';
            return filter;
        }, last);
        assert.equal(selectedFilter, 'opacity(1)', 'The arrival flash must not dim a selected entry');

        // Clearing one or several selected entries restores each non-hovered style immediately.
        await moveTo(`${last} .console-command-type`);
        await wait(450);
        const selection = await page(async () => {
            const list = document.querySelector('.console-list');
            const entries = Array.from(document.querySelectorAll('.console-command')).slice(0, 5);
            const appearance = (item) => {
                const style = getComputedStyle(item);
                return { filter: style.filter, border: style.borderColor, shadow: style.boxShadow };
            };
            const baseline = entries.map(appearance);
            const press = (item, shiftKey = false) => item.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true, button: 0, shiftKey,
            }));
            const escape = () => list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
            const frame = () => new Promise(requestAnimationFrame);
            const results = [];
            for (const multiple of [false, true]) {
                press(entries[0]);
                if (multiple) press(entries[4], true);
                await new Promise((resolve) => setTimeout(resolve, 200));
                const selected = entries.map((item) => item.dataset.selected);
                escape();
                await frame();
                results.push({ selected, after: entries.map((item) => ({ selected: item.dataset.selected, ...appearance(item) })) });
            }
            return { baseline, results };
        });
        for (const [index, result] of selection.results.entries()) {
            assert.equal(result.selected.filter((selected) => selected === 'true').length, index === 0 ? 1 : 5);
            result.after.forEach(({ selected, ...appearance }, i) => {
                assert.equal(selected, 'false');
                assert.deepEqual(appearance, selection.baseline[i], `Deselected entry ${i} should immediately return to its normal appearance`);
            });
        }
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await wait(150);
        const hoverFade = await page((selector) => getComputedStyle(document.querySelector(selector)).filter, last);
        assert.ok(Number(hoverFade.match(/opacity\(([^)]+)\)/)[1]) > 0.56,
            'Hovering after deselection should still fade out gradually');

        const arrival = await page(async () => {
            const { consoleHub } = await import('/console_hub.ts');
            const uid = 'ad'.repeat(16);
            consoleHub.apply({ uid, timestampUs: Date.now() * 1000, sender: 1, destination: 3, source: { type: 0, id: '' },
                title: 'Unhovered arrival', detail: '', status: 'pending', revision: 1n });
            const read = () => getComputedStyle(document.querySelector(`[data-entry-uid="${uid}"]`)).filter;
            await new Promise((resolve) => setTimeout(resolve, 350));
            const first = read();
            await new Promise((resolve) => setTimeout(resolve, 1300));
            const middle = read();
            await new Promise((resolve) => setTimeout(resolve, 1800));
            return [first, middle, read()].map((value) => Number(value.match(/opacity\(([^)]+)\)/)[1]));
        });
        assert.ok(arrival[0] > arrival[1] && arrival[1] > arrival[2] && arrival[2] <= 0.56,
            `Unhovered arrivals must still fade: ${arrival}`);

        // Resizing must not repeatedly measure entries far outside the viewport.
        const work = await page(async () => {
            const { consoleHub } = await import('/console_hub.ts');
            for (let i = 0; i < 300; i++) consoleHub.apply({
                uid: (i + 256).toString(16).padStart(32, '0'), timestampUs: Date.now() * 1000 + i,
                sender: i % 2 ? 1 : 4, destination: 3, source: { type: 0, id: '' }, title: `Synthetic log entry ${i}`,
                detail: 'Example details', status: 'pending', revision: 1n,
            });
            await new Promise((resolve) => setTimeout(resolve, 1800));
            const list = document.querySelector('.console-entries');
            const original = Element.prototype.getBoundingClientRect;
            let offscreenMeasurements = 0;
            const frameTimes = [];
            Element.prototype.getBoundingClientRect = function () {
                const article = this.closest('article');
                const uid = article?.dataset.entryUid;
                if (uid && parseInt(uid, 16) >= 256 && parseInt(uid, 16) < 506) offscreenMeasurements++;
                return original.call(this);
            };
            try {
                for (let i = 0; i < 80; i++) {
                    list.style.width = `${850 - i * 6.5}px`;
                    const start = performance.now();
                    await new Promise(requestAnimationFrame);
                    frameTimes.push(performance.now() - start);
                }
            } finally {
                Element.prototype.getBoundingClientRect = original;
            }
            frameTimes.sort((a, b) => a - b);
            return { offscreenMeasurements, medianMs: frameTimes[40], p95Ms: frameTimes[76] };
        });
        assert.ok(work.offscreenMeasurements < 150,
            `Far-offscreen entries were measured ${work.offscreenMeasurements} times during resize`);
        console.log(`CONSOLE_RESIZE:${JSON.stringify(work)}`);

        const longGap = await page(async () => {
            const list = document.querySelector('.console-entries');
            list.scrollTop = list.scrollHeight;
            await new Promise((resolve) => setTimeout(resolve, 100));
            const { consoleHub } = await import('/console_hub.ts');
            consoleHub.apply({ uid: 'ac'.repeat(16), timestampUs: Date.now() * 1000 + 1000,
                sender: 1, destination: 3, source: { type: 0, id: '' }, title: 'Newest entry', detail: '', status: 'pending', revision: 1n });
            await new Promise((resolve) => setTimeout(resolve, 400));
            return { gap: list.getBoundingClientRect().bottom - list.lastElementChild.getBoundingClientRect().bottom,
                remaining: list.scrollHeight - list.clientHeight - list.scrollTop };
        });
        assert.ok(Math.abs(longGap.gap - 8) < 1 && Math.abs(longGap.remaining) < 1,
            `Following new Console entries must preserve the 8px gap: ${JSON.stringify(longGap)}`);

        // A row that was off-screen during resize must adopt the right layout when scrolled into view.
        const reentered = await page(async (selector) => {
            const list = document.querySelector('.console-entries');
            list.style.width = '400px';
            list.scrollTop = 0;
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const item = document.querySelector(selector);
            return { mode: item.querySelector('.console-command-meta').dataset.display,
                active: item.querySelectorAll('.console-command-source-bar[data-active="true"]').length };
        }, long);
        assert.deepEqual(reentered, { mode: 'source', active: 1 });
        console.log('CONSOLE_ANIMATIONS:PASS');
    } finally {
        window.destroy();
    }
    app.exit(0);
}).catch((error) => {
    console.error(error.stack || error);
    app.exit(1);
});
