const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage } = require('electron');
const path = require('node:path');

let dockIcon;
if (process.platform === 'darwin') {
    const setIcon = app.dock.setIcon.bind(app.dock);
    app.dock.setIcon = (image) => { dockIcon = image; setIcon(image); };
}

if (process.env.FRAY_TEST_REDUCED_MOTION === '1') {
    app.commandLine.appendSwitch('force-prefers-reduced-motion');
}

if (process.env.FRAY_TEST_RENDERER_URL) {
    const loadURL = BrowserWindow.prototype.loadURL;
    BrowserWindow.prototype.loadURL = function (_url, ...args) {
        const url = _url.endsWith('/loading.html')
            ? new URL('loading.html', process.env.FRAY_TEST_RENDERER_URL).href : process.env.FRAY_TEST_RENDERER_URL;
        return loadURL.call(this, url, ...args);
    };
}

let contents;
let loadingShownAt;
let styleHistoryId;
let propertyMenu;
const buildMenu = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (template) => {
    const menu = buildMenu(template);
    if (template.some((item) => item.label === 'Edit CSS' || item.label === 'Use Graphical Control'))
        propertyMenu = menu;
    return menu;
};

/** Opens a property's real native menu and selects CSS mode. @param selector Property cell selector. @param index Visible matching column index. */
async function openPropertyCss(selector, index = 0) {
    propertyMenu = undefined;
    const mode = await contents.executeJavaScript(`(() => {
        const cell = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((item) => item.getClientRects().length)[${index}];
        if (!cell) throw new Error('Visible property cell was not found.');
        if (cell.dataset.propertyMode === 'css') return 'css';
        cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
        return cell.dataset.propertyMode;
    })()`);
    if (mode === 'css') return;
    const deadline = Date.now() + 5000;
    while (!propertyMenu && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    if (!propertyMenu) throw new Error('Native property menu did not open.');
    const item = propertyMenu.items.find((entry) => entry.label === 'Edit CSS');
    if (!item) throw new Error('Native property menu has no Edit CSS action.');
    item.click();
    propertyMenu.closePopup();
    while (Date.now() < deadline) {
        const applied = await contents.executeJavaScript(`(() => {
            const cell = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((item) => item.getClientRects().length)[${index}];
            return cell?.dataset.propertyMode === 'css';
        })()`);
        if (applied) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Native property menu did not switch to CSS mode.');
}

/** Opens the native property menu and chooses Reset. @param selector Property cell selector. */
async function resetProperty(selector) {
    propertyMenu = undefined;
    await contents.executeJavaScript(`(() => {
        const cell = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.getClientRects().length);
        if (!cell) throw new Error('Visible property cell was not found.');
        cell.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
        cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    })()`);
    const deadline = Date.now() + 5000;
    while (!propertyMenu && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    const item = propertyMenu?.items.find((entry) => entry.label === 'Reset');
    if (!item || !item.enabled) throw new Error('Native property Reset is missing or disabled.');
    item.click();
    propertyMenu.closePopup();
}

app.on('browser-window-created', (_event, win) => {
    if (win.getSize()[0] === 576) {
        const setVibrancy = win.setVibrancy.bind(win);
        win.setVibrancy = (material) => {
            console.log(`LOADING_VIBRANCY:${material}`);
            setVibrancy(material);
        };
        win.once('show', () => { loadingShownAt = Date.now(); console.log('LOADING_SHOWN'); });
        win.once('closed', () => console.log('LOADING_CLOSED'));
        win.webContents.once('did-finish-load', async () => {
            try {
                const content = await win.webContents.executeJavaScript(`(() => {
                    const logo = document.querySelector('.logo');
                    const bounds = logo.getBoundingClientRect();
                    const logs = document.querySelector('.startup-logs');
                    const infoBounds = logs.getBoundingClientRect();
                    return { text: logo.getAttribute('aria-label'), background: getComputedStyle(document.body).backgroundColor,
                        left: bounds.left, bottom: infoBounds.bottom, height: innerHeight, startupLog: logs.textContent };
                })()`);
                console.log(`LOADING_CONTENT:${JSON.stringify(content)}:LOADING_CONTENT_END`);
                if (process.env.FRAY_TEST_LOADING_INTRO === '1') {
                    await win.webContents.executeJavaScript(`(async () => {
                        const marks = [...document.querySelectorAll('.logo-bar-mark')];
                        const labelGroup = document.querySelector('.logo-labels');
                        const fray = document.querySelector('.logo-label[data-label="fray"]');
                        const frames = [];
                        const startTime = performance.now();
                        await new Promise((resolve) => {
                            const sample = () => {
                                frames.push({ time: performance.now(),
                                    shadowWidth: parseFloat(getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width')),
                                    labelOpacity: Number(getComputedStyle(fray).opacity),
                                    marks: marks.map((mark) => {
                                    const rect = mark.getBoundingClientRect();
                                    return { x: rect.x, width: rect.width, height: rect.height,
                                        opacity: Number(getComputedStyle(mark).opacity),
                                        radius: parseFloat(getComputedStyle(mark).borderRadius) };
                                }) });
                                if (performance.now() - startTime < 1900) requestAnimationFrame(sample);
                                else resolve();
                            };
                            sample();
                        });
                        const start = frames[0].marks;
                        const end = frames.at(-1).marks;
                        if (Math.abs(start[0].height - start[0].width) > 0.5 ||
                            start[0].radius < start[0].width / 2 ||
                            start[0].opacity < 0.99 || start.slice(1).some((mark) => mark.opacity > 0.01) ||
                            start[0].x - end[0].x < 50)
                            throw new Error('The intro did not begin with a moving round dot: ' + JSON.stringify(start));
                        const appearances = marks.map((_, index) =>
                            frames.find((frame) => frame.marks[index].opacity > 0.9)?.time);
                        if (appearances.some((time) => time === undefined) ||
                            appearances.some((time, index) => index > 0 && time <= appearances[index - 1]))
                            throw new Error('The bars did not appear in sequence: ' + JSON.stringify(appearances));
                        for (let index = 0; index < marks.length; index++) {
                            const peak = Math.max(...frames.map((frame) => frame.marks[index].height));
                            if (peak < 29.5 || Math.abs(end[index].height - 24) > 0.5)
                                throw new Error('Bar ' + index + ' did not overshoot and settle: ' + peak);
                        }
                        const first = frames.map((frame) => ({ time: frame.time, height: frame.marks[0].height }));
                        const peak = first.find((frame) => frame.height >= 29.9);
                        const risingStart = first.find((frame) => frame.height > 6.5);
                        const nearest = (time) => first.reduce((a, b) =>
                            Math.abs(a.time - time) < Math.abs(b.time - time) ? a : b).height;
                        if (!peak || !risingStart) throw new Error('First bar peak was not observed.');
                        const rise = peak.time - risingStart.time;
                        const fall = 350;
                        const riseEarly = nearest(risingStart.time + rise * 0.35) - nearest(risingStart.time + rise * 0.15);
                        const riseLate = nearest(risingStart.time + rise * 0.85) - nearest(risingStart.time + rise * 0.65);
                        const fallEarly = nearest(peak.time + fall * 0.15) - nearest(peak.time + fall * 0.35);
                        const fallLate = nearest(peak.time + fall * 0.65) - nearest(peak.time + fall * 0.85);
                        if (riseEarly <= riseLate || fallEarly >= fallLate)
                            throw new Error('Bar acceleration did not ease at its peak.');
                        if (frames.at(-1).shadowWidth > 0.5 ||
                            !frames.some((frame) => frame.labelOpacity > 0.05 && frame.shadowWidth > 10))
                            throw new Error('Intro text shadow did not recede.');
                    })()`);
                    console.log('LOADING_INTRO_OK');
                }
            } catch (error) {
                console.error(`LOADING_CONTENT_ERROR:${error.message}`);
            }
        });
    } else if (win.getSize()[0] === 1280) {
        const setVibrancy = win.setVibrancy.bind(win);
        win.setVibrancy = (material) => {
            console.log(`MAIN_VIBRANCY:${material}`);
            setVibrancy(material);
        };
        win.once('show', () => console.log(`SHOWN:${win.getOpacity()}:SHOWN_END:${Date.now() - loadingShownAt}`));
    }
});
app.on('web-contents-created', (_event, webContents) => {
    contents = webContents;
    webContents.on('console-message', (event) => {
        console.log(`RENDERER:${event.message}`);
    });
});
ipcMain.on('fray:renderer-state', (_event, state) => {
    console.log(`STATE:${JSON.stringify(state)}`);
});

require('node:readline').createInterface({ input: process.stdin }).on('line', async (command) => {
    if (command.startsWith('loading-build-check ')) {
        try {
            const expected = JSON.parse(Buffer.from(command.slice('loading-build-check '.length), 'base64').toString('utf8'));
            const loading = BrowserWindow.getAllWindows().find((win) => win.getSize()[0] === 576);
            if (!loading) throw new Error('Loading window not found.');
            const result = await loading.webContents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 3000;
                let result;
                do {
                    const name = document.getElementById('build-name');
                    const version = document.getElementById('build-version');
                    result = { name: name.textContent, version: version.textContent,
                        color: getComputedStyle(name).color, versionColor: getComputedStyle(version).color,
                        latestLog: document.querySelector('.startup-logs').textContent };
                    if (result.name === ${JSON.stringify(expected.name)} && result.version === ${JSON.stringify(expected.version)})
                        return result;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                } while (Date.now() < deadline);
                throw new Error('Loading build information did not match: ' + JSON.stringify(result));
            })()`);
            console.log(`LOADING_BUILD:${JSON.stringify(result)}:LOADING_BUILD_END`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'loading-logo-check') {
        try {
            const loading = BrowserWindow.getAllWindows().find((win) => win.getSize()[0] === 576);
            if (!loading) throw new Error('Loading window not found.');
            const inspect = () => loading.webContents.executeJavaScript(`(() => {
                const bars = [...document.querySelectorAll('.logo-bar')];
                const labels = [...document.querySelectorAll('.logo-label')];
                return {
                    bars: bars.map((bar) => {
                        const rect = bar.getBoundingClientRect();
                        const mark = bar.querySelector('.logo-bar-mark');
                        const markRect = mark.getBoundingClientRect();
                        return { name: bar.dataset.label, x: markRect.x + markRect.width / 2, y: rect.y + rect.height / 2,
                            left: markRect.left, right: markRect.right,
                            height: mark.getBoundingClientRect().height, opacity: Number(getComputedStyle(mark).opacity),
                            background: getComputedStyle(bar).backgroundColor };
                    }),
                    labels: labels.map((label) => ({ name: label.dataset.label, loaded: label.complete && label.naturalWidth > 0,
                        left: label.getBoundingClientRect().left, opacity: Number(getComputedStyle(label).opacity) })),
                    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
                    shadow: getComputedStyle(document.querySelector('.logo-labels')).maskImage,
                    shadowWidth: parseFloat(getComputedStyle(document.querySelector('.logo-labels'))
                        .getPropertyValue('--logo-shadow-width')),
                };
            })()`);
            const delay = () => new Promise((resolve) => setTimeout(resolve, 500));
            const maxBrightness = (image, bar, left, right) => {
                const { width, height } = image.getSize();
                const pixels = image.toBitmap();
                if (pixels.length !== width * height * 4)
                    throw new Error('Loading logo screenshot has unexpected dimensions.');
                const [contentWidth, contentHeight] = loading.getContentSize();
                let maximum = 0;
                for (let y = Math.floor((bar.y - 10) * height / contentHeight);
                    y < Math.ceil((bar.y + 10) * height / contentHeight); y++) {
                    for (let x = Math.floor(left * width / contentWidth);
                        x < Math.ceil(right * width / contentWidth); x++) {
                        const offset = (y * width + x) * 4;
                        maximum = Math.max(maximum, pixels[offset], pixels[offset + 1], pixels[offset + 2]);
                    }
                }
                return maximum;
            };
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 30 });
            if (process.env.FRAY_TEST_REDUCED_MOTION !== '1')
                await new Promise((resolve) => setTimeout(resolve, 1900));
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 30 });
            await delay();
            let state = await inspect();
            if (process.platform === 'darwin') {
                const image = await loading.capturePage();
                const alpha = image.toBitmap()[3];
                if (alpha !== 0) throw new Error(`Loading surface has an overlay: alpha=${alpha}`);
                console.log('LOADING_TRANSPARENCY_OK');
            }
            const names = ['engine-plugins', 'engine', 'main', 'user-interface', 'ui-plugins'];
            if (state.bars.map((bar) => bar.name).join(',') !== names.join(',') ||
                state.reducedMotion !== (process.env.FRAY_TEST_REDUCED_MOTION === '1') ||
                state.labels.some((label) => !label.loaded) ||
                state.labels.find((label) => label.name === 'fray').opacity < 0.95 ||
                state.labels.some((label) => label.name !== 'fray' && label.opacity > 0.05) ||
                state.bars.some((bar) => bar.background !== 'rgba(0, 0, 0, 0)') ||
                state.shadowWidth > 0.5 ||
                !state.shadow.includes('linear-gradient'))
                throw new Error(`Loading logo did not settle: ${JSON.stringify(state)}`);
            const overlap = await loading.webContents.executeJavaScript(`(async () => {
                const bars = [...document.querySelectorAll('.logo-bar')];
                const labels = [...document.querySelectorAll('.logo-label')];
                const labelGroup = document.querySelector('.logo-labels');
                const shadowSamples = [];
                let running = true;
                let overlap = false;
                const sample = () => {
                    if (labels.filter((label) => Number(getComputedStyle(label).opacity) > 0.001).length > 1)
                        overlap = true;
                    shadowSamples.push(parseFloat(getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width')));
                    if (running) requestAnimationFrame(sample);
                };
                const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                requestAnimationFrame(sample);
                bars[0].dispatchEvent(new PointerEvent('pointerenter'));
                if (Number(getComputedStyle(labels.find((label) => label.dataset.label === 'fray')).opacity) !== 0)
                    throw new Error('Previous logo label did not cut away immediately.');
                const initialShadow = parseFloat(getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width'));
                const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
                if (reduced ? initialShadow > 0.5 : initialShadow < 30)
                    throw new Error('Incoming logo label did not begin with the expected shadow.');
                const incoming = labels.find((label) => label.dataset.label === 'engine-plugins');
                if (!reduced &&
                    incoming.getBoundingClientRect().left >= bars[4].getBoundingClientRect().right)
                    throw new Error('Incoming logo label did not start beneath the bars.');
                await wait(40);
                bars[0].dispatchEvent(new PointerEvent('pointerleave'));
                bars[1].dispatchEvent(new PointerEvent('pointerenter'));
                await wait(150);
                bars[1].dispatchEvent(new PointerEvent('pointerleave'));
                bars[2].dispatchEvent(new PointerEvent('pointerenter'));
                const mainLabel = labels.find((label) => label.dataset.label === 'main');
                const initialLeft = mainLabel.getBoundingClientRect().left;
                await wait(100);
                const firstLeft = mainLabel.getBoundingClientRect().left;
                await wait(100);
                const secondLeft = mainLabel.getBoundingClientRect().left;
                const growingHeight = bars[2].querySelector('.logo-bar-mark').getBoundingClientRect().height;
                if (reduced ? growingHeight < 29.5 : growingHeight < 29 || growingHeight > 30.5)
                    throw new Error('Loading logo bar did not grow quickly enough: ' + growingHeight);
                const midShadow = parseFloat(getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width'));
                await wait(100);
                const thirdLeft = mainLabel.getBoundingClientRect().left;
                if (!reduced && (midShadow < 10 || firstLeft - initialLeft <= secondLeft - firstLeft ||
                    secondLeft - firstLeft <= thirdLeft - secondLeft || thirdLeft - secondLeft < 0.5))
                    throw new Error('Loading logo text did not ease out alongside the shadow.');
                await wait(400);
                const settledHeight = bars[2].querySelector('.logo-bar-mark').getBoundingClientRect().height;
                if (settledHeight < 29.5 ||
                    bars.slice(0, 2).some((bar) => bar.querySelector('.logo-bar-mark').getBoundingClientRect().height > 24.5))
                    throw new Error('Loading logo bars did not settle after rapid retargeting.');
                const heights = () => bars.map((bar) => bar.querySelector('.logo-bar-mark').getBoundingClientRect().height);
                const opacities = () => bars.map((bar) => Number(getComputedStyle(bar.querySelector('.logo-bar-mark')).opacity));
                const beforeWave = heights();
                const beforeOpacities = opacities();
                document.querySelector('.logo-bars').dispatchEvent(new PointerEvent('pointerleave'));
                if (!reduced && (heights().some((height, index) => Math.abs(height - beforeWave[index]) > 0.1) ||
                    opacities().some((opacity, index) => Math.abs(opacity - beforeOpacities[index]) > 0.01)))
                    throw new Error('Loading logo wave jumped from its current heights.');
                const waveFrames = [];
                const waveStarted = performance.now();
                await new Promise((resolve) => {
                    const sampleWave = () => {
                        waveFrames.push({ time: performance.now(), heights: heights(), opacities: opacities() });
                        if (performance.now() - waveStarted < 1100) requestAnimationFrame(sampleWave);
                        else resolve();
                    };
                    sampleWave();
                });
                if (reduced) {
                    if (waveFrames.some((frame) => frame.heights.some((height, index) =>
                        height > beforeWave[index] + 0.5)))
                        throw new Error('Loading logo played a wave with reduced motion.');
                } else {
                    const risingTimes = [0, 1, 3, 4].map((index) =>
                        waveFrames.find((frame) => frame.heights[index] > 24.5)?.time);
                    if (risingTimes.some((time) => time === undefined) ||
                        risingTimes.some((time, index) => index > 0 && time <= risingTimes[index - 1]) ||
                        waveFrames.some((frame) => frame.heights.some((height) => height < 23.5)) ||
                        bars.some((_, index) => {
                            const peak = Math.max(...waveFrames.map((frame) => frame.heights[index]));
                            return peak < 29.5 || peak > 30.5;
                        }) ||
                        heights().some((height) => Math.abs(height - 24) > 0.5) ||
                        bars.some((_, index) => Math.max(...waveFrames.map((frame) => frame.opacities[index])) < 0.98) ||
                        opacities().some((opacity) => Math.abs(opacity - 0.24) > 0.02))
                        throw new Error('Loading logo did not complete its staggered wave.');
                    bars[1].dispatchEvent(new PointerEvent('pointerenter'));
                    await wait(700);
                    document.querySelector('.logo-bars').dispatchEvent(new PointerEvent('pointerleave'));
                    await wait(200);
                    bars[3].dispatchEvent(new PointerEvent('pointerenter'));
                    await wait(750);
                    if (heights().some((height, index) =>
                        index === 3 ? height < 29.5 : Math.abs(height - 24) > 0.5) ||
                        opacities().some((opacity, index) =>
                            Math.abs(opacity - (index === 3 ? 1 : 0.24)) > 0.02))
                        throw new Error('Loading logo wave did not cancel cleanly on renewed hover.');
                    document.querySelector('.logo-bars').dispatchEvent(new PointerEvent('pointerleave'));
                    await wait(1100);
                }
                running = false;
                const finalShadow = parseFloat(getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width'));
                if (finalShadow > 0.5 ||
                    (!reduced && !shadowSamples.some((value) => value > 1 && value < initialShadow - 1)))
                    throw new Error('Loading logo shadow did not recede: ' + JSON.stringify(shadowSamples));
                return overlap;
            })()`);
            if (overlap) throw new Error('Loading logo labels overlapped during transitions.');
            state = await inspect();
            for (const [index, name] of names.entries()) {
                const bar = state.bars[index];
                loading.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(bar.x), y: Math.round(bar.y) });
                if (index === 0 && !state.reducedMotion) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                    const moving = await inspect();
                    const image = await loading.capturePage();
                    const shadowStart = moving.bars[4].right + (moving.bars[1].left - moving.bars[0].right);
                    const shaded = maxBrightness(image, bar, shadowStart + 1, shadowStart + 8);
                    const unshaded = maxBrightness(image, bar, shadowStart + 45, shadowStart + 85);
                    if (moving.shadowWidth < 10 || shaded < 15 || unshaded - shaded < 40)
                        throw new Error(`Loading logo shadow is not visible during the slide: ${JSON.stringify({ moving, shaded, unshaded })}`);
                }
                await new Promise((resolve) => setTimeout(resolve, 600));
                state = await inspect();
                if (state.labels.find((label) => label.name === name).opacity < 0.95 ||
                    Math.abs(state.labels.find((label) => label.name === name).left - state.bars[4].right -
                        (state.bars[1].left - state.bars[0].right)) > 0.5 ||
                    state.labels.some((label) => label.name !== name && label.opacity > 0.05) ||
                    state.bars[index].opacity < 0.95 || state.bars[index].height < 29.5 ||
                    state.bars.some((other, otherIndex) => otherIndex !== index && other.opacity > 0.3))
                    throw new Error(`Loading logo hover ${name} failed: ${JSON.stringify(state)}`);
                if (index === 0) {
                    const image = await loading.capturePage();
                    const labelLeft = state.labels.find((label) => label.name === name).left;
                    const start = maxBrightness(image, bar, labelLeft + 1, labelLeft + 4);
                    const white = maxBrightness(image, bar, labelLeft + 35, labelLeft + 75);
                    if (start < 235 || white < 235)
                        throw new Error(`Loading logo did not settle fully white: start=${start}, white=${white}`);
                }
                if (index < names.length - 1) {
                    loading.webContents.sendInputEvent({ type: 'mouseMove',
                        x: Math.round((state.bars[index].right + state.bars[index + 1].left) / 2),
                        y: Math.round(bar.y) });
                    await new Promise((resolve) => setTimeout(resolve, 100));
                    const gapState = await inspect();
                    if (gapState.labels.find((label) => label.name === name).opacity < 0.95 ||
                        gapState.labels.find((label) => label.name === 'fray').opacity > 0.05)
                        throw new Error(`Loading logo flashed in gap after ${name}: ${JSON.stringify(gapState)}`);
                }
            }
            for (let index = names.length - 2; index >= 0; index--) {
                loading.webContents.sendInputEvent({ type: 'mouseMove',
                    x: Math.round((state.bars[index].right + state.bars[index + 1].left) / 2),
                    y: Math.round(state.bars[index].y) });
                await new Promise((resolve) => setTimeout(resolve, 100));
                const gapState = await inspect();
                if (gapState.labels.find((label) => label.name === 'fray').opacity > 0.05)
                    throw new Error(`Loading logo flashed in reverse gap after ${names[index + 1]}: ${JSON.stringify(gapState)}`);
            }
            loading.focus();
            loading.webContents.focus();
            const first = state.bars[0];
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(first.x), y: Math.round(first.y) });
            loading.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(first.x), y: Math.round(first.y),
                button: 'left', clickCount: 1 });
            loading.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(first.x), y: Math.round(first.y),
                button: 'left', clickCount: 1 });
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'engine-plugins').opacity < 0.95)
                throw new Error(`Loading logo lost hover when clicked: ${JSON.stringify(state)}`);
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(state.bars[1].x),
                y: Math.round(state.bars[1].y) });
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'engine').opacity < 0.95)
                throw new Error(`Loading logo did not follow hover after click: ${JSON.stringify(state)}`);
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 30 });
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'fray').opacity < 0.95)
                throw new Error(`Loading logo did not return to Fray: ${JSON.stringify(state)}`);
            await new Promise((resolve) => setTimeout(resolve, 700));
            state = await inspect();
            if (state.bars.some((bar) => bar.opacity > 0.3))
                throw new Error(`Loading logo wave did not dim after returning to Fray: ${JSON.stringify(state)}`);
            loading.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
            loading.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
            await delay();
            state = await inspect();
            const keyboardName = await loading.webContents.executeJavaScript('document.activeElement.dataset.label');
            if (!names.includes(keyboardName) || state.labels.find((label) => label.name === keyboardName).opacity < 0.95)
                throw new Error(`Loading logo keyboard navigation failed after click: ${JSON.stringify(state)}`);
            const pointerBar = state.bars.find((bar) => bar.name !== keyboardName);
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(pointerBar.x),
                y: Math.round(pointerBar.y) });
            await delay();
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 30 });
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === keyboardName).opacity < 0.95)
                throw new Error(`Loading logo did not restore keyboard focus after hover: ${JSON.stringify(state)}`);
            const second = state.bars.find((bar) => bar.name !== keyboardName);
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(second.x), y: Math.round(second.y) });
            loading.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(second.x), y: Math.round(second.y),
                button: 'left', clickCount: 1 });
            loading.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(second.x), y: Math.round(second.y),
                button: 'left', clickCount: 1 });
            loading.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 30 });
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'fray').opacity < 0.95)
                throw new Error(`Loading logo kept keyboard focus after a pointer click: ${JSON.stringify(state)}`);
            loading.focus();
            loading.webContents.focus();
            await loading.webContents.executeJavaScript("document.querySelector('[data-label=engine].logo-bar').focus()");
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'engine').opacity < 0.95)
                throw new Error(`Loading logo keyboard focus failed: ${JSON.stringify(state)}`);
            await loading.webContents.executeJavaScript("document.activeElement.blur()");
            await delay();
            state = await inspect();
            if (state.labels.find((label) => label.name === 'fray').opacity < 0.95)
                throw new Error(`Loading logo keyboard blur failed: ${JSON.stringify(state)}`);
            console.log('LOADING_LOGO_OK');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('loading-progress-check ')) {
        try {
            const expected = JSON.parse(Buffer.from(command.slice('loading-progress-check '.length), 'base64').toString('utf8'));
            const loading = BrowserWindow.getAllWindows().find((win) => win.getSize()[0] === 576);
            if (!loading) throw new Error('Loading window not found.');
            const result = await loading.webContents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 3000;
                let result;
                do {
                    const progress = document.querySelector('.startup-progress');
                    result = { percent: Number(progress.getAttribute('aria-valuenow')),
                        width: document.querySelector('.startup-progress-fill').style.width,
                        status: document.querySelector('.startup-status').textContent };
                    if (result.percent === ${expected.percent} && result.status === ${JSON.stringify(expected.status)})
                        return result;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                } while (Date.now() < deadline);
                throw new Error('Startup progress did not match: ' + JSON.stringify(result));
            })()`);
            if (result.width !== `${expected.percent}%`) throw new Error(`Incorrect progress width: ${result.width}`);
            console.log(`LOADING_PROGRESS:${JSON.stringify(result)}:LOADING_PROGRESS_END`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('loading-log-check ')) {
        try {
            const text = Buffer.from(command.slice('loading-log-check '.length), 'base64').toString('utf8');
            const loading = BrowserWindow.getAllWindows().find((win) => win.getSize()[0] === 576);
            if (!loading) throw new Error('Loading window not found.');
            const result = await loading.webContents.executeJavaScript(`(async () => {
                const logs = document.querySelector('.startup-logs');
                const progress = document.querySelector('.startup-progress');
                const deadline = Date.now() + 3000;
                while (!logs.textContent.endsWith(${JSON.stringify(text)}) && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 20));
                return { text: logs.textContent, below: logs.getBoundingClientRect().top >= progress.getBoundingClientRect().bottom,
                    whiteSpace: getComputedStyle(logs).whiteSpace, children: logs.childElementCount };
            })()`);
            if (result.text !== `[Engine] [INF] ${text}` || !result.below || result.whiteSpace !== 'nowrap' || result.children !== 0)
                throw new Error(`Startup log not displayed on one line below progress: ${JSON.stringify(result)}`);
            console.log('LOADING_LOG_FOUND');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'default-workspace-check') {
        try {
            const deadline = Date.now() + 5000;
            const editor = Menu.getApplicationMenu().getMenuItemById('style-editor');
            const consoleItem = Menu.getApplicationMenu().getMenuItemById('panel-1');
            if (consoleItem.label !== 'Console') throw new Error('Console menu item has the wrong label.');
            let hasEditor = false;
            while (Date.now() < deadline) {
                hasEditor = await contents.executeJavaScript(`!!document.querySelector('[aria-label="Style Editor"].panel')`);
                if (hasEditor && editor.checked && !consoleItem.checked) break;
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            const hasConsole = await contents.executeJavaScript(`!!document.querySelector('[data-console-side="terminal"]')`);
            if (!hasEditor || !editor.checked || consoleItem.checked || hasConsole) throw new Error('Default workspace is incorrect.');
            console.log('DEFAULT_WORKSPACE_CHECKED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'window-size-test') {
        try {
            const win = BrowserWindow.fromWebContents(contents);
            if (!win) throw new Error('Main window is missing.');
            const deadline = Date.now() + 7000;
            while (Date.now() < deadline && !await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) =>
                    buttonVariantHub.current().ready && !!buttonVariantHub.historyState().epoch && !buttonVariantHub.historyState().dirty)`))
                await new Promise((resolve) => setTimeout(resolve, 20));
            const before = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState())`);
            for (const [width, height] of [[960, 610], [980, 630], [1001, 650]]) {
                win.setSize(width, height);
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            while (Date.now() < deadline && !await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ windowSettingsHub }) =>
                    windowSettingsHub.current().main.width === 1001 && windowSettingsHub.current().main.height === 650)`))
                await new Promise((resolve) => setTimeout(resolve, 20));
            const observed = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ windowSettingsHub }) => windowSettingsHub.current().main)`);
            if (observed.width !== 1001 || observed.height !== 650)
                throw new Error(`Native resize did not reach the registry: ${JSON.stringify(observed)}`);
            const after = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState())`);
            if (before.edit !== after.edit || before.contents !== after.contents)
                throw new Error('Native resizing changed the style history.');
            console.log('WINDOW_SIZE_OBSERVED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'window-size-quit-test') {
        const win = BrowserWindow.fromWebContents(contents);
        if (!win) throw new Error('Main window is missing.');
        win.setSize(1110, 670);
        setTimeout(() => app.quit(), 30);
    } else if (command === 'window-size-edit-test') {
        try {
            const win = BrowserWindow.fromWebContents(contents);
            if (!win) throw new Error('Main window is missing.');
            const before = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState())`);
            await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ windowSettingsHub }) =>
                windowSettingsHub.update('main', { ...windowSettingsHub.current().main, width: 1060, height: 660 }))`);
            const deadline = Date.now() + 7000;
            while (Date.now() < deadline && (win.getSize()[0] !== 1060 || win.getSize()[1] !== 660))
                await new Promise((resolve) => setTimeout(resolve, 20));
            if (win.getSize()[0] !== 1060 || win.getSize()[1] !== 660)
                throw new Error(`Window did not apply edited dimensions: ${win.getSize()}`);
            const after = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState())`);
            if (before.edit !== after.edit || before.contents !== after.contents)
                throw new Error('Editing dimensions changed the style history.');
            console.log('WINDOW_SIZE_EDITED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'window-size-history-test') {
        try {
            const win = BrowserWindow.fromWebContents(contents);
            if (!win) throw new Error('Main window is missing.');
            const until = async (script, message) => {
                const deadline = Date.now() + 7000;
                while (Date.now() < deadline) {
                    if (await contents.executeJavaScript(script)) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error(message);
            };
            const idle = `import('/component_variant_hub.ts').then(({ buttonVariantHub }) =>
                buttonVariantHub.current().ready && !!buttonVariantHub.historyState().epoch && !buttonVariantHub.historyState().dirty)`;
            await until(idle, 'Style registry did not synchronize.');
            const before = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) =>
                buttonVariantHub.updateBuiltInState('fray-button-medium', 'hover', 'color: red'))`);
            await until(idle, 'Style edit did not save.');
            const after = await contents.executeJavaScript(
                `import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (before === after) throw new Error('Style edit did not change history.');
            win.setSize(1075, 665);
            await until(`import('/component_variant_hub.ts').then(({ windowSettingsHub }) =>
                windowSettingsHub.current().main.width === 1075 && windowSettingsHub.current().main.height === 665)`,
                'Resize did not reach Renderer.');
            const editMenu = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')?.submenu;
            const undo = editMenu?.items.find((entry) => entry.label === 'Undo');
            const redo = editMenu?.items.find((entry) => entry.label === 'Redo');
            if (!undo?.enabled || !redo?.enabled) throw new Error('History menu is unavailable.');
            undo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) =>
                buttonVariantHub.historyState().contents === ${JSON.stringify(before)})`, 'Undo did not restore the style edit.');
            if (win.getSize().join(',') !== '1075,665') throw new Error('Undo changed the window size.');
            redo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) =>
                buttonVariantHub.historyState().contents === ${JSON.stringify(after)})`, 'Redo did not restore the style edit.');
            if (win.getSize().join(',') !== '1075,665') throw new Error('Redo changed the window size.');
            console.log('WINDOW_SIZE_HISTORY:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'scrub-history-test') {
        try {
            const until = async (script, message) => {
                const deadline = Date.now() + 7000;
                while (Date.now() < deadline) {
                    if (await contents.executeJavaScript(script)) return;
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                throw new Error(message);
            };
            const idle = `Promise.all([import('/component_variant_hub.ts'), import('/style_workbench_hub.ts')])
                .then(([styles, workbench]) => styles.buttonVariantHub.current().ready &&
                    !!styles.buttonVariantHub.historyState().epoch && !styles.buttonVariantHub.historyState().dirty &&
                    !workbench.styleWorkbenchHub.current().pending.length)`;
            await until(idle, 'Style history did not synchronize.');
            const point = await contents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('button.fray-scrubbing-value[aria-label="Fray Button Medium width"]')]
                    .find((element) => element.getClientRects().length);
                if (!button) throw new Error('Width scrubber was not found.');
                button.scrollIntoView({ block: 'center' });
                const rect = button.getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            const before = await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...point });
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: point.x + 5, y: point.y });
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: point.x + 10, y: point.y });
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, x: point.x + 10, y: point.y });
            await until(idle, 'Scrub save did not synchronize.');
            const after = await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (before === after) throw new Error('Scrubbing did not change the registry.');
            const editMenu = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')?.submenu;
            const undo = editMenu?.items.find((entry) => entry.label === 'Undo');
            const redo = editMenu?.items.find((entry) => entry.label === 'Redo');
            if (!undo?.enabled || !redo?.enabled) throw new Error('History menu is unavailable.');
            undo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(before)})`,
                'One undo did not restore the pre-scrub registry.');
            redo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(after)})`,
                'Redo did not restore the final scrub registry.');
            await openPropertyCss('.style-editor-property-value[aria-label^="Fray Button Medium width property"]');
            await until(`!![...document.querySelectorAll('input[aria-label="Fray Button Medium width"]')]
                .find((element) => element.getClientRects().length)`, 'Width CSS input was not found.');
            await contents.executeJavaScript(`(() => {
                const input = [...document.querySelectorAll('input[aria-label="Fray Button Medium width"]')]
                    .find((element) => element.getClientRects().length);
                input.focus();
                input.select();
            })()`);
            await contents.insertText('48px');
            await until(idle, 'Typed CSS did not synchronize.');
            const typed = await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (typed === after) throw new Error('Typed CSS did not change the registry.');
            undo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(after)})`,
                'Undo from the focused CSS field did not restore the prior value.');
            redo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(typed)})`,
                'Redo from the focused CSS field did not restore the typed value.');
            await contents.executeJavaScript(`(() => {
                const input = document.activeElement;
                if (!(input instanceof HTMLInputElement)) throw new Error('CSS field lost focus.');
                input.select();
            })()`);
            await contents.insertText('not-a-width');
            if (!await contents.executeJavaScript(`document.activeElement?.closest('[data-property-key]')?.getAttribute('data-property-draft') === 'true'`))
                throw new Error('Invalid CSS was not retained as a draft.');
            undo.click();
            await until(`document.activeElement instanceof HTMLInputElement && document.activeElement.value === '48px'`,
                'Native undo did not restore the unfinished CSS draft.');
            if (await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`) !== typed)
                throw new Error('Undoing an unfinished draft changed saved property history.');
            await contents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('button[aria-label="Fray Button Medium box-sizing"]')]
                    .find((element) => element.getClientRects().length);
                if (!button) throw new Error('Box sizing dropdown was not found.');
                button.focus();
                button.click();
            })()`);
            await until(`!!document.querySelector('[role="listbox"][aria-label="Fray Button Medium box-sizing"]')`,
                'Box sizing dropdown did not open.');
            await contents.executeJavaScript(`(() => {
                const options = [...document.querySelectorAll('[role="listbox"][aria-label="Fray Button Medium box-sizing"] [role="option"]')];
                const option = options.find((item) => item.dataset.value === 'content-box' && item.getAttribute('aria-selected') !== 'true') ||
                    options.find((item) => item.dataset.value === 'border-box' && item.getAttribute('aria-selected') !== 'true');
                if (!option) throw new Error('No alternate box sizing option.');
                option.click();
            })()`);
            await until(idle, 'Dropdown edit did not synchronize.');
            const dropdown = await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (dropdown === typed) throw new Error('Dropdown did not change the registry.');
            undo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(typed)})`,
                'Undo did not restore the value before the dropdown edit.');
            redo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(dropdown)})`,
                'Redo did not restore the dropdown edit.');
            await resetProperty('.style-editor-property-value[aria-label^="Fray Button Medium width property"]');
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents !== ${JSON.stringify(dropdown)})`,
                'Property reset did not change the registry.');
            await until(idle, 'Property reset did not synchronize.');
            const reset = await contents.executeJavaScript(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents)`);
            if (reset === dropdown) throw new Error('Property reset did not change the registry.');
            undo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(dropdown)})`,
                'Undo did not restore the property reset.');
            redo.click();
            await until(`import('/component_variant_hub.ts').then(({ buttonVariantHub }) => buttonVariantHub.historyState().contents === ${JSON.stringify(reset)})`,
                'Redo did not reapply the property reset.');
            console.log('SCRUB_HISTORY_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workbench-storage-test') {
        try {
            await contents.executeJavaScript(`(async () => {
                const { styleWorkbenchHub } = await import('/style_workbench_hub.ts');
                let latest;
                const unsubscribe = styleWorkbenchHub.subscribe((value) => { latest = value; });
                const until = async (condition) => {
                    const deadline = Date.now() + 5000;
                    while (!condition() && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!condition()) throw new Error('Style workbench response timed out.');
                };
                try {
                    styleWorkbenchHub.request();
                    await until(() => latest && latest.epoch && !latest.edit);
                    if (latest.error || latest.columns || latest.drafts)
                        throw new Error('Unexpected initial workbench snapshot.');
                    const epoch = latest.epoch;
                    const columns = '{"columns":["probe"]}';
                    const key = JSON.stringify(['initial', 'button', 'fray-button-medium', 'default', 'width']);
                    const drafts = JSON.stringify({ version: 1, properties: [[key, 'unfinished']] });
                    latest = undefined;
                    styleWorkbenchHub.send({ before: columns, columns, draftsBefore: '', drafts, epoch, edit: 1 });
                    await until(() => latest && latest.edit === 1);
                    if (latest.error || latest.epoch !== epoch || latest.columns || latest.drafts !== drafts)
                        throw new Error('Workbench draft save failed: ' + JSON.stringify(latest));
                    latest = undefined;
                    styleWorkbenchHub.request();
                    await until(() => latest && !latest.edit);
                    if (latest.error || latest.epoch !== epoch || latest.drafts !== drafts)
                        throw new Error('Workbench draft reload failed: ' + JSON.stringify(latest));
                    const local = styleWorkbenchHub.current();
                    const externalDrafts = JSON.stringify({ version: 1, properties: [[key, 'external']] });
                    latest = undefined;
                    styleWorkbenchHub.send({ before: local.columns, columns: local.columns, draftsBefore: drafts,
                        drafts: externalDrafts, epoch, edit: 999 });
                    await until(() => latest && latest.edit === 999);
                    if (latest.error) throw new Error('Could not set up workbench conflict: ' + latest.error);
                    const retainedDrafts = JSON.stringify({ version: 1, properties: [[key, 'retained']] });
                    styleWorkbenchHub.update(local.columns, retainedDrafts);
                    await until(() => !!styleWorkbenchHub.current().error);
                    if (styleWorkbenchHub.current().drafts !== retainedDrafts)
                        throw new Error('Workbench conflict discarded the local draft.');
                    styleWorkbenchHub.retry();
                    await until(() => !styleWorkbenchHub.current().error && !styleWorkbenchHub.current().pending.length);
                    latest = undefined;
                    styleWorkbenchHub.request();
                    await until(() => latest && !latest.edit);
                    if (latest.error || latest.drafts !== retainedDrafts)
                        throw new Error('Workbench retry did not persist the retained draft.');
                } finally {
                    unsubscribe();
                }
            })()`);
            console.log('WORKBENCH_STORAGE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workbench-responsive-test') {
        try {
            const until = async (script, message) => {
                const deadline = Date.now() + 7000;
                while (Date.now() < deadline) {
                    if (await contents.executeJavaScript(script)) return;
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                throw new Error(message);
            };
            const idle = `import('/style_workbench_hub.ts').then(({ styleWorkbenchHub }) =>
                !styleWorkbenchHub.current().error && !styleWorkbenchHub.current().pending.length)`;
            await until(`(() => {
                const button = document.querySelector('[aria-label="Copy comparison column 1"]');
                return !!button && button.getClientRects().length > 0;
            })()`, 'Comparison workbench did not appear at the default panel size.');
            await until(idle, 'Workbench did not synchronize.');
            await contents.executeJavaScript(`document.querySelector('[aria-label="Copy comparison column 1"]').click()`);
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 2`, 'Column copy did not appear.');
            await until(idle, 'Column copy was not confirmed.');
            contents.send('fray:history-step', 'undo');
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 1`, 'Engine undo did not remove the copy.');
            contents.send('fray:history-step', 'redo');
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 2`, 'Engine redo did not restore the copy.');
            await contents.executeJavaScript(`document.querySelector('[aria-label="Remove comparison column 2"]').click()`);
            await until(idle, 'Column removal was not confirmed.');
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 1`, 'Column removal did not appear.');
            contents.send('fray:history-step', 'undo');
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 2`, 'Engine undo did not restore the removed column.');
            const widthCells = '.style-editor-comparison .style-editor-property-value[aria-label^="Fray Button Medium width property"]';
            await openPropertyCss(widthCells, 0);
            await openPropertyCss(widthCells, 1);
            const values = await contents.executeJavaScript(`Array.from(document.querySelectorAll(
                '.style-editor-comparison input[aria-label="Fray Button Medium width"]'), (input) => input.value)`);
            if (values.length !== 2 || values.some((value) => value !== 'retained'))
                throw new Error('Column drafts were not preserved through real Engine history: ' + JSON.stringify(values));
            contents.send('fray:history-step', 'redo');
            await until(`document.querySelectorAll('.style-editor-comparison-column').length === 1`, 'Engine redo did not remove the column again.');
            console.log('WORKBENCH_RESPONSIVE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'open-console') {
        try {
            const item = Menu.getApplicationMenu().getMenuItemById('panel-1');
            if (!item.checked) item.click();
            console.log('CONSOLE_OPEN_REQUESTED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'style-history-create') {
        try {
            styleHistoryId = await contents.executeJavaScript(`(async () => {
                const { buttonVariantHub } = await import('/component_variant_hub.ts');
                const deadline = Date.now() + 5000;
                while ((!buttonVariantHub.current().ready || !buttonVariantHub.historyState().epoch ||
                        buttonVariantHub.historyState().dirty) && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 20));
                if (!buttonVariantHub.current().ready || !buttonVariantHub.historyState().epoch ||
                    buttonVariantHub.historyState().dirty) throw new Error('Styles did not synchronize.');
                const id = buttonVariantHub.copy('fray-button-medium', 'History probe');
                while (buttonVariantHub.historyState().dirty && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 20));
                if (buttonVariantHub.historyState().dirty) throw new Error('Style edit was not saved.');
                return id;
            })()`);
            console.log('STYLE_HISTORY_CREATED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'style-history-check') {
        try {
            if (!styleHistoryId) throw new Error('Style history probe was not initialized.');
            await contents.executeJavaScript(`(async () => {
                const { buttonVariantHub } = await import('/component_variant_hub.ts');
                const { layoutHub } = await import('/layout_hub.ts');
                let selected;
                const unsubscribe = layoutHub.subscribeApplication((snapshot) => { if (snapshot.epoch) selected = snapshot.epoch; });
                try {
                    const deadline = Date.now() + 5000;
                    while (Date.now() < deadline) {
                        const styles = buttonVariantHub.historyState();
                        if (selected && styles.epoch === selected && !styles.dirty &&
                            buttonVariantHub.current().variants.some((variant) => variant.id === ${JSON.stringify(styleHistoryId)}))
                            return;
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    }
                    throw new Error('Styles did not synchronize after the database switch.');
                } finally {
                    unsubscribe();
                }
            })()`);
            console.log('STYLE_HISTORY_SWITCHED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'style-history-undo' || command === 'style-history-redo') {
        try {
            if (!styleHistoryId) throw new Error('Style history probe was not initialized.');
            const undo = command.endsWith('undo');
            await contents.executeJavaScript('document.activeElement instanceof HTMLElement && document.activeElement.blur()');
            const item = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')
                ?.submenu.items.find((entry) => entry.label === (undo ? 'Undo' : 'Redo'));
            if (!item || !item.enabled) throw new Error('Style history menu is unavailable.');
            item.click();
            await contents.executeJavaScript(`(async () => {
                const { buttonVariantHub } = await import('/component_variant_hub.ts');
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    if (buttonVariantHub.current().variants.some((variant) => variant.id === ${JSON.stringify(styleHistoryId)}) === ${JSON.stringify(!undo)})
                        return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Style history did not restore the expected variant.');
            })()`);
            console.log(`STYLE_HISTORY_${undo ? 'UNDO' : 'REDO'}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('workspace-history ')) {
        try {
            const { direction, consoleOpen, token } = JSON.parse(Buffer.from(command.slice('workspace-history '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
            const before = await contents.executeJavaScript(`!!document.querySelector('[data-console-side="terminal"]')`);
            if (before === consoleOpen) throw new Error('Workspace history probe started in the expected final state.');
            const item = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')
                ?.submenu.items.find((entry) => entry.label === (direction === 'undo' ? 'Undo' : 'Redo'));
            if (!item || !item.enabled) throw new Error(`History menu is unavailable: ${direction}`);
            item.click();
            await contents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    if (!!document.querySelector('[data-console-side="terminal"]') === ${JSON.stringify(consoleOpen)}) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Workspace history did not restore the expected Console visibility.');
            })()`);
            console.log(`WORKSPACE_HISTORY:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-late-history') {
        try {
            await contents.executeJavaScript(`(async () => {
                const { layoutHub } = await import('/layout_hub.ts');
                let snapshot;
                const remove = layoutHub.subscribeApplication((value) => { if (!value.edit && value.epoch) snapshot = value; });
                try {
                    layoutHub.requestApplication();
                    const deadline = Date.now() + 5000;
                    while (!snapshot && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!snapshot?.layout) throw new Error('Workspace snapshot was not received.');
                    window.__lateHistory = { snapshot, requests: [], send: layoutHub.sendStep };
                    layoutHub.sendStep = (...args) => window.__lateHistory.requests.push(args);
                    document.activeElement instanceof HTMLElement && document.activeElement.blur();
                } finally {
                    remove();
                }
            })()`);
            const undo = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')
                ?.submenu.items.find((entry) => entry.label === 'Undo');
            if (!undo?.enabled) throw new Error('Undo menu is unavailable.');
            undo.click();
            await new Promise((resolve) => setTimeout(resolve, 2300));
            undo.click();
            await contents.executeJavaScript(`(async () => {
                const { layoutHub } = await import('/layout_hub.ts');
                const { removePanel } = await import('/layout_model.ts');
                const probe = window.__lateHistory;
                try {
                    if (probe.requests.length !== 2) throw new Error('Both history requests were not sent.');
                    const [first, second] = probe.requests;
                    const base = { id: '', fromRevision: 0, applicationEpoch: probe.snapshot.epoch,
                        domain: 'application:workspace', error: '', revision: 0 };
                    layoutHub.announceRestored({ ...base, requestId: second[3], changed: false, payload: '' });
                    const documentState = JSON.parse(probe.snapshot.layout);
                    documentState.fixed = removePanel(documentState.fixed, 'Panel 1');
                    layoutHub.announceRestored({ ...base, requestId: first[3], changed: true,
                        payload: JSON.stringify(documentState) });
                    const deadline = Date.now() + 5000;
                    while (document.querySelector('[data-console-side="terminal"]') && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (document.querySelector('[data-console-side="terminal"]'))
                        throw new Error('The older completed history result was ignored.');
                    layoutHub.requestApplication();
                    while (!document.querySelector('[data-console-side="terminal"]') && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!document.querySelector('[data-console-side="terminal"]'))
                        throw new Error('The authoritative workspace was not restored after the probe.');
                } finally {
                    layoutHub.sendStep = probe.send;
                    delete window.__lateHistory;
                }
            })()`);
            console.log('WORKSPACE_LATE_HISTORY:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-database') {
        try {
            const database = await contents.executeJavaScript(`(async () => {
                const { applicationPreferencesHub } = await import('/application_preferences_hub.ts');
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    const path = applicationPreferencesHub.current()?.databasePath;
                    if (path) return path;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Application database path was not available.');
            })()`);
            console.log(`WORKSPACE_DATABASE:${JSON.stringify(database)}:WORKSPACE_DATABASE_END`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('workspace-transition-switch ')) {
        try {
            const database = Buffer.from(command.slice('workspace-transition-switch '.length), 'base64').toString('utf8');
            await contents.executeJavaScript(`(async () => {
                const { applicationPreferencesHub } = await import('/application_preferences_hub.ts');
                const { layoutHub } = await import('/layout_hub.ts');
                let snapshot;
                const remove = layoutHub.subscribeApplication((value) => { snapshot = value; });
                try {
                    const initialDeadline = Date.now() + 5000;
                    while (!snapshot?.epoch && Date.now() < initialDeadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!snapshot?.epoch) throw new Error('Initial workspace snapshot was not received.');
                    const previousEpoch = snapshot?.epoch ?? 0;
                    const button = document.querySelector('[aria-label="Canvas workspace"]');
                    if (!button) throw new Error('Canvas mode button was not found.');
                    button.click();
                    await new Promise((resolve) => setTimeout(resolve, 200));
                    applicationPreferencesHub.change({ databasePath: ${JSON.stringify(database)} });
                    const deadline = Date.now() + 5000;
                    while (!(snapshot?.epoch > previousEpoch) && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!(snapshot?.epoch > previousEpoch)) throw new Error('Database switch did not arrive.');
                    await new Promise((resolve) => setTimeout(resolve, 2500));
                    const fixed = document.querySelector('[aria-label="Fixed workspace"]');
                    const panel = document.querySelector('[data-console-side="terminal"]');
                    const bounds = panel?.getBoundingClientRect();
                    if (fixed?.getAttribute('aria-pressed') !== 'true' || !bounds ||
                        bounds.right <= 0 || bounds.left >= innerWidth || bounds.bottom <= 0 ||
                        bounds.top >= innerHeight || getComputedStyle(panel).visibility !== 'visible')
                        throw new Error('The saved workspace did not remain visible after cancelling the transition.');
                } finally {
                    remove();
                }
            })()`);
            console.log('WORKSPACE_TRANSITION_SWITCHED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('workspace-switch ')) {
        try {
            const { database, consoleOpen, token } = JSON.parse(Buffer.from(command.slice('workspace-switch '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`(async () => {
                const { applicationPreferencesHub } = await import('/application_preferences_hub.ts');
                const { layoutHub } = await import('/layout_hub.ts');
                let snapshot, project;
                const removeSnapshot = layoutHub.subscribeApplication((value) => { snapshot = value; });
                const removeProject = layoutHub.subscribe((value) => { project = value; });
                try {
                    const previousEpoch = snapshot?.epoch ?? 0;
                    const projectId = project?.id ?? null;
                    applicationPreferencesHub.change({ databasePath: ${JSON.stringify(database)} });
                    const deadline = Date.now() + 5000;
                    while (Date.now() < deadline) {
                        if (applicationPreferencesHub.current()?.databasePath === ${JSON.stringify(database)} &&
                            snapshot?.epoch > previousEpoch &&
                            !!document.querySelector('[data-console-side="terminal"]') === ${JSON.stringify(consoleOpen)}) {
                            if ((project?.id ?? null) !== projectId) throw new Error('Active project changed during database switch.');
                            return;
                        }
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    }
                    throw new Error('Database switch did not restore the expected workspace: ' + JSON.stringify({
                        path: applicationPreferencesHub.current()?.databasePath,
                        consoleOpen: !!document.querySelector('[data-console-side="terminal"]'),
                        previousEpoch, epoch: snapshot?.epoch,
                    }));
                } finally {
                    removeSnapshot();
                    removeProject();
                }
            })()`);
            console.log(`WORKSPACE_SWITCH:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('workspace-snapshot ')) {
        try {
            const token = command.slice('workspace-snapshot '.length);
            const layout = await contents.executeJavaScript(`(async () => {
                const { layoutHub } = await import('/layout_hub.ts');
                let requested = false;
                let snapshot;
                const remove = layoutHub.subscribeApplication((value) => {
                    if (requested && value.epoch && !value.edit) snapshot = value;
                });
                try {
                    requested = true;
                    layoutHub.requestApplication();
                    const deadline = Date.now() + 5000;
                    while (!snapshot && Date.now() < deadline)
                        await new Promise((resolve) => setTimeout(resolve, 20));
                    if (!snapshot) throw new Error('Workspace snapshot was not received.');
                    if (snapshot.error) throw new Error(snapshot.error);
                    return snapshot.layout;
                } finally {
                    remove();
                }
            })()`);
            console.log(`WORKSPACE_SNAPSHOT:${token}:${Buffer.from(layout).toString('base64')}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-console-check') {
        try {
            await contents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    if (document.querySelector('[data-console-side="terminal"]')) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Saved Console did not reopen.');
            })()`);
            console.log('WORKSPACE_CONSOLE_RELOADED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('style-editor-check ')) {
        try {
            const { value, change } = JSON.parse(Buffer.from(command.slice('style-editor-check '.length), 'base64').toString('utf8'));
            const item = Menu.getApplicationMenu().getMenuItemById('style-editor');
            if (!item || !item.enabled) throw new Error('Style Editor menu is unavailable.');
            if (!item.checked) item.click();
            await contents.executeJavaScript(`(async () => {
                const { buttonVariantHub } = await import('/component_variant_hub.ts');
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    const title = [...document.querySelectorAll('.style-editor-comparison .fray-native-accordion-title')]
                        .find((element) => element.textContent === 'Size limits' && element.getClientRects().length);
                    if (buttonVariantHub.current().ready && title) {
                        if (title.getAttribute('aria-expanded') !== 'true') title.click();
                        return;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Style Editor size limits did not load.');
            })()`);
            await openPropertyCss('.style-editor-comparison .style-editor-property-value[aria-label^="Fray Button Medium min-width property"]');
            await contents.executeJavaScript(`(async () => {
                const { buttonVariantHub } = await import('/component_variant_hub.ts');
                const deadline = Date.now() + 5000;
                let field;
                while (Date.now() < deadline) {
                    field = document.querySelector('.style-editor-comparison input[aria-label="Fray Button Medium min-width"]');
                    if (buttonVariantHub.current().ready && field && !field.disabled) break;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                if (!field || field.disabled || !buttonVariantHub.current().ready)
                    throw new Error('Style Editor did not load: ' + JSON.stringify({
                        field: !!field, disabled: field?.disabled, state: buttonVariantHub.current(),
                        panels: [...document.querySelectorAll('.panel')].map((panel) => panel.getAttribute('aria-label')),
                    }));
                if (${JSON.stringify(change)}) {
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
                    field.dispatchEvent(new Event('input', { bubbles: true }));
                }
                if (!document.querySelector('.console-scroll-down')) {
                    const { revealConsole } = await import('/notification_bridge.ts');
                    if (!revealConsole()) throw new Error('Console could not be opened.');
                }
                let preview;
                let consoleButton;
                while (Date.now() < deadline) {
                    preview = document.querySelector('.fray-native-button-preview[data-fray-variant="fray-button-medium"]');
                    consoleButton = document.querySelector('.console-scroll-down');
                    if (field.value === ${JSON.stringify(value)} && preview && consoleButton &&
                        getComputedStyle(preview).minWidth === ${JSON.stringify(value)} &&
                        getComputedStyle(consoleButton).minWidth === ${JSON.stringify(value)}) break;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                if (!preview || !consoleButton || field.value !== ${JSON.stringify(value)} ||
                    getComputedStyle(preview).minWidth !== ${JSON.stringify(value)} ||
                    getComputedStyle(consoleButton).minWidth !== ${JSON.stringify(value)} ||
                    !buttonVariantHub.current().builtInOverrides.some((entry) =>
                        entry.id === 'fray-button-medium' && entry.styles.default.includes('min-width: ' + ${JSON.stringify(value)})))
                    throw new Error('Style Editor value, preview, or Console button did not match: ' + JSON.stringify({
                        value: field.value, preview: preview && getComputedStyle(preview).minWidth,
                        console: consoleButton && getComputedStyle(consoleButton).minWidth,
                        overrides: buttonVariantHub.current().builtInOverrides,
                    }));
                if (document.querySelector('[aria-label="Show MUI stylesheet"]'))
                    throw new Error('Removed MUI stylesheet editor remains available.');
            })()`);
            console.log('STYLE_EDITOR_CHECKED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'style-editor-reload') {
        try {
            const loaded = new Promise((resolve) => contents.once('did-finish-load', resolve));
            contents.reload();
            await loaded;
            const deadline = Date.now() + 5000;
            while (!Menu.getApplicationMenu().getMenuItemById('style-editor').checked && Date.now() < deadline)
                await new Promise((resolve) => setTimeout(resolve, 20));
            if (!Menu.getApplicationMenu().getMenuItemById('style-editor').checked)
                throw new Error('Style Editor did not reopen after reload.');
            console.log('STYLE_EDITOR_RELOADED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('preferences-menu ')) {
        try {
            const label = Buffer.from(command.slice('preferences-menu '.length), 'base64').toString('utf8');
            const item = Menu.getApplicationMenu().items.find((entry) => entry.label === 'File')
                .submenu.items.find((entry) => entry.label === label);
            const deadline = Date.now() + 5000;
            while (item && !item.enabled && Date.now() < deadline)
                await new Promise((resolve) => setTimeout(resolve, 20));
            if (!item || !item.enabled) throw new Error(`Preferences menu is unavailable: ${label}`);
            item.click();
            console.log(`PREFERENCES_OPENED:${label}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'history-text') {
        try {
            await contents.executeJavaScript(`(() => {
                const input = document.createElement('input');
                input.id = 'history-native-text-probe';
                document.body.appendChild(input);
                input.focus();
            })()`);
            await contents.insertText('native undo');
            if (await contents.executeJavaScript(`document.getElementById('history-native-text-probe').value`) !== 'native undo')
                throw new Error('Native text probe did not receive input.');
            const undo = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')
                ?.submenu.items.find((entry) => entry.label === 'Undo');
            if (!undo || !undo.enabled) throw new Error('Undo menu is unavailable.');
            undo.click();
            await contents.executeJavaScript(`(async () => {
                const input = document.getElementById('history-native-text-probe');
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline && input.value !== '')
                    await new Promise((resolve) => setTimeout(resolve, 20));
                if (input.value !== '') throw new Error('Native text undo did not restore the input.');
                input.remove();
            })()`);
            console.log('HISTORY_TEXT:ok');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('history-preference ')) {
        try {
            const { direction, value, token } = JSON.parse(Buffer.from(command.slice('history-preference '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`document.querySelector('.preferences-panel input[type="checkbox"]')?.focus()`);
            const item = Menu.getApplicationMenu().items.find((entry) => entry.label === 'Edit')
                ?.submenu.items.find((entry) => entry.label === (direction === 'undo' ? 'Undo' : 'Redo'));
            if (!item || !item.enabled) throw new Error(`History menu is unavailable: ${direction}`);
            item.click();
            await contents.executeJavaScript(`(async () => {
                const { applicationPreferencesHub } = await import('/application_preferences_hub.ts');
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    const checkbox = [...document.querySelectorAll('.preferences-panel label')]
                        .find((element) => element.textContent.includes('Reopen projects on launch'))
                        ?.querySelector('input[type="checkbox"]');
                    if (checkbox?.checked === ${JSON.stringify(value)} &&
                        applicationPreferencesHub.current()?.reopenProjectsOnLaunch === ${JSON.stringify(value)}) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('History did not restore the expected preference.');
            })()`);
            console.log(`HISTORY_PREFERENCE:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'preference-path-links') {
        try {
            const calls = [];
            dialog.showOpenDialog = async (_window, options) => {
                calls.push(options.properties);
                return { canceled: true, filePaths: [] };
            };
            const texts = await contents.executeJavaScript(`(() => {
                const panel = document.querySelector('.preferences-panel');
                const sections = [...panel.querySelectorAll('section')];
                const links = ['Default project folder', 'Application preferences database'].map((title) => {
                    const section = sections.find((item) => item.querySelector('h3')?.textContent === title);
                    const link = section?.querySelector('p button');
                    if (!link || section.querySelectorAll('button').length !== 1)
                        throw new Error('Expected one clickable path for ' + title);
                    return link;
                });
                if (links[0].textContent !== 'System default' || !links[1].textContent)
                    throw new Error('Preference paths were not displayed.');
                links.forEach((link) => link.click());
                return links.map((link) => link.textContent);
            })()`);
            const deadline = Date.now() + 5000;
            while (calls.length < 2 && Date.now() < deadline)
                await new Promise((resolve) => setTimeout(resolve, 20));
            if (calls.length !== 2 || !calls[0].includes('openDirectory') || !calls[1].includes('openFile'))
                throw new Error(`Path links did not open the correct pickers: ${JSON.stringify(calls)}`);
            console.log(`PREFERENCE_PATH_LINKS:${JSON.stringify(texts)}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('preference-check ')) {
        try {
            const { label, value, kind, token } = JSON.parse(Buffer.from(command.slice('preference-check '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 5000;
                let checkbox;
                while (Date.now() < deadline) {
                    checkbox = [...document.querySelectorAll('.preferences-panel label')]
                        .find((element) => element.textContent.includes(${JSON.stringify(label)}))?.querySelector('input[type="checkbox"]');
                    if (checkbox) break;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                if (!checkbox) throw new Error('Preference checkbox not found.');
                if (checkbox.checked !== ${JSON.stringify(value)}) checkbox.click();
                const module = await import(${JSON.stringify(`/${kind}_preferences_hub.ts`)});
                const hub = module[${JSON.stringify(`${kind}PreferencesHub`)}];
                const key = ${JSON.stringify(label === 'Reopen projects on launch' ? 'reopenProjectsOnLaunch' : 'packageOnClose')};
                while (Date.now() < deadline) {
                    if (hub.current()?.[key] === ${JSON.stringify(value)} && checkbox.checked === ${JSON.stringify(value)}) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Engine did not confirm the preference.');
            })()`);
            console.log(`PREFERENCE_CONFIRMED:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('preference-rename ')) {
        try {
            const { name, token } = JSON.parse(Buffer.from(command.slice('preference-rename '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`(async () => {
                const deadline = Date.now() + 5000;
                let input;
                while (Date.now() < deadline) {
                    input = document.querySelector('.preferences-panel input[type="text"]');
                    if (input) break;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                if (!input) throw new Error('Project name input not found.');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                const { projectPreferencesHub } = await import('/project_preferences_hub.ts');
                while (Date.now() < deadline) {
                    if (projectPreferencesHub.current()?.name === ${JSON.stringify(name)}) return;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                throw new Error('Engine did not confirm the project rename.');
            })()`);
            console.log(`PREFERENCE_RENAMED:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('new-project ')) {
        try {
            const paths = JSON.parse(Buffer.from(command.slice('new-project '.length), 'base64').toString('utf8'));
            dialog.showSaveDialog = async (_window, options) => {
                if (!paths.length) throw new Error('No mocked project path remains.');
                console.log(`SAVE_DIALOG_DEFAULT:${JSON.stringify(options.defaultPath ?? null)}`);
                const filePath = paths.shift();
                return { canceled: filePath === null, filePath: filePath ?? undefined };
            };
            Menu.getApplicationMenu().items.find((item) => item.label === 'File')
                .submenu.items.find((item) => item.label === 'New Project').click();
            console.log('NEW_PROJECT_STARTED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('choose-open-project ')) {
        try {
            const filePath = JSON.parse(Buffer.from(command.slice('choose-open-project '.length), 'base64').toString('utf8'));
            dialog.showOpenDialog = async (_window, options) => {
                console.log(`OPEN_DIALOG:${JSON.stringify(options.properties)}`);
                return { canceled: filePath === null, filePaths: filePath === null ? [] : [filePath] };
            };
            Menu.getApplicationMenu().items.find((item) => item.label === 'File')
                .submenu.items.find((item) => item.label === 'Open Project').click();
            console.log('OPEN_PROJECT_STARTED');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'close-project' || command === 'package-project') {
        const label = command === 'close-project' ? 'Close Project' : 'Package Project';
        Menu.getApplicationMenu().items.find((item) => item.label === 'File')
            .submenu.items.find((item) => item.label === label).click();
        console.log(`PROJECT_ACTION:${label}`);
    } else if (command.startsWith('answer-prompt ')) {
        try {
            const label = Buffer.from(command.slice('answer-prompt '.length), 'base64').toString('utf8');
            await contents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('[role="dialog"] button')]
                    .find((element) => element.textContent === ${JSON.stringify(label)});
                if (!button) throw new Error('Prompt choice not found.');
                button.click();
            })()`);
            console.log(`ANSWERED:${label}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('dismiss-prompt ')) {
        try {
            const title = Buffer.from(command.slice('dismiss-prompt '.length), 'base64').toString('utf8');
            await contents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('[role="dialog"] button')]
                    .find((element) => element.getAttribute('aria-label') === ${JSON.stringify(`Dismiss ${title}`)});
                if (!button) throw new Error('Prompt close button not found.');
                button.click();
            })()`);
            console.log(`DISMISSED:${title}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('startup-log-check ')) {
        try {
            const text = Buffer.from(command.slice('startup-log-check '.length), 'base64').toString('utf8');
            const windows = BrowserWindow.getAllWindows().filter((win) => [576, 1280].includes(win.getSize()[0]));
            if (windows.length !== 2) throw new Error('Both renderer windows are required.');
            const deadline = Date.now() + 8000;
            let entries;
            do {
                entries = await Promise.all(windows.map((win) => win.webContents.executeJavaScript(`import('/log_hub.ts')
                    .then(({ logHub }) => logHub.snapshot().lines.filter((line) => line.text.includes(${JSON.stringify(text)}))
                        .map((line) => line.uid))`)));
                if (entries.every((uids) => uids.length > 0)) break;
                await new Promise((resolve) => setTimeout(resolve, 20));
            } while (Date.now() < deadline);
            if (!entries.every((uids) => uids.length > 0)) throw new Error('Startup log missing from a renderer.');
            console.log(`STARTUP_LOG_UIDS:${JSON.stringify(entries)}:STARTUP_LOG_UIDS_END`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('await-console ')) {
        try {
            const text = Buffer.from(command.slice('await-console '.length), 'base64').toString('utf8');
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const check = () => {
                    if ([...document.querySelectorAll('.console-command')].some((line) => line.textContent.includes(${JSON.stringify(text)}))) {
                        observer.disconnect();
                        clearTimeout(timer);
                        resolve();
                    }
                };
                const observer = new MutationObserver(check);
                const timer = setTimeout(() => {
                    observer.disconnect();
                    reject(new Error('Console log timed out.'));
                }, 15000);
                observer.observe(document.body, { childList: true, subtree: true, characterData: true });
                check();
            })`);
            console.log('CONSOLE_LOG_FOUND');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('await-closing ')) {
        try {
            const { name, present, token } = JSON.parse(Buffer.from(command.slice('await-closing '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const check = () => {
                    const section = document.querySelector('.console-closing');
                    if (Boolean(section && section.textContent.includes(${JSON.stringify(name)})) === ${JSON.stringify(present)}) {
                        observer.disconnect();
                        clearTimeout(timer);
                        resolve();
                    }
                };
                const observer = new MutationObserver(check);
                const timer = setTimeout(() => {
                    observer.disconnect();
                    reject(new Error('Closing status timed out.'));
                }, 15000);
                observer.observe(document.body, { childList: true, subtree: true, characterData: true });
                check();
            })`);
            console.log(`CLOSING_STATUS:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('await-ui ')) {
        try {
            const { text, token } = JSON.parse(Buffer.from(command.slice('await-ui '.length), 'base64').toString('utf8'));
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const seen = new Set();
                const check = () => {
                    const elements = [...document.querySelectorAll('[role="dialog"], .notification')];
                    for (const element of elements) seen.add(element.textContent);
                    if (elements.some((element) => element.textContent.includes(${JSON.stringify(text)}))) {
                        observer.disconnect();
                        clearTimeout(timer);
                        resolve();
                    }
                };
                const observer = new MutationObserver(check);
                const timer = setTimeout(() => {
                    observer.disconnect();
                    reject(new Error('UI text timed out: ' + JSON.stringify([...seen])));
                }, 15000);
                observer.observe(document.body, { childList: true, subtree: true, characterData: true });
                check();
            })`);
            console.log(`UI_FOUND:${token}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('close-target ')) {
        const target = Buffer.from(command.slice('close-target '.length), 'base64').toString('utf8');
        try {
            const result = await contents.executeJavaScript(`Promise.all([
                import('/message_handler.ts'), import('/message.ts'), import('/message_schema.ts')
            ]).then(([{ createMessageHandler }, { parseFrame, Command }, { ProjectCloseResult }]) => new Promise((resolve, reject) => {
                const timer = setTimeout(() => { remove(); reject(new Error('Project close result timed out')); }, 8000);
                const handler = createMessageHandler((frame) => window.frayBridge.sendFrame(frame), () => {},
                    undefined, window.frayBridge.windowId);
                const remove = window.frayBridge.onFrame((frame) => {
                    const incoming = parseFrame(frame);
                    if (incoming.prefix.operationId !== Command.COMMAND_PROJECT_CLOSE_RESULT) return;
                    clearTimeout(timer);
                    remove();
                    const result = ProjectCloseResult.decode(incoming.payload);
                    resolve({ success: result.success, error: result.error });
                });
                handler.closeProject(false, ${JSON.stringify(target)});
            }))`);
            console.log(`CLOSE_TARGET_RESULT:${JSON.stringify({ target, ...result })}`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('expect-frame ')) {
        try {
            const encoded = command.slice('expect-frame '.length);
            await contents.executeJavaScript(`(() => {
                const expected = Uint8Array.from(atob(${JSON.stringify(encoded)}), (value) => value.charCodeAt(0));
                const remove = window.frayBridge.onFrame((frame) => {
                    if (frame.length !== expected.length || !frame.every((byte, index) => byte === expected[index])) return;
                    remove();
                    console.log('EXPECTED_FRAME_RECEIVED');
                });
            })()`);
            console.log('EXPECT_FRAME_READY');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'no-preview-test') {
        try {
            const result = await contents.executeJavaScript(`new Promise((resolve) => {
                const counts = () => ({
                    notifications: document.querySelectorAll('.notification-stack [data-notification-id]').length,
                    prompts: document.querySelectorAll('[role="dialog"]').length,
                });
                const initial = counts();
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', ctrlKey: true, shiftKey: true }));
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true }));
                requestAnimationFrame(() => resolve({ initial, afterShortcuts: counts() }));
            })`);
            console.log(`NO_PREVIEW:${JSON.stringify(result)}:NO_PREVIEW_END`);
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'panel-keyboard-test') {
        try {
            BrowserWindow.fromWebContents(contents).focus();
            contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 40 });
            await contents.executeJavaScript(`(async () => {
                const blockNativeHover = document.createElement('style');
                blockNativeHover.id = 'panel-keyboard-block-native-hover';
                blockNativeHover.textContent = '.panel-preview .panel, .panel-preview .panel-control { pointer-events: none !important; }';
                document.head.appendChild(blockNativeHover);
                await new Promise((resolve) => setTimeout(resolve, 400));
                const panel = document.querySelector('[data-panel-id="Panel 2"] .panel');
                const handle = panel.querySelector('.panel-handle');
                if (handle.getAttribute('aria-expanded') !== 'false') throw new Error('Panel controls were already open.');
                const keyboardStart = document.createElement('button');
                keyboardStart.id = 'panel-test-keyboard-start';
                panel.querySelector('.panel-controls').before(keyboardStart);
                keyboardStart.focus();
                if (document.activeElement !== keyboardStart) throw new Error('Could not establish keyboard focus.');
            })()`);
            contents.focus();
            contents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
            contents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
            await contents.executeJavaScript(`(async () => {
                const panel = document.querySelector('[data-panel-id="Panel 2"] .panel');
                const handle = panel.querySelector('.panel-handle');
                const tune = panel.querySelector('[aria-label="Show editor"]');
                await new Promise((resolve) => setTimeout(resolve, 400));
                if (document.activeElement !== handle || !handle.matches(':focus-visible') ||
                    handle.getAttribute('aria-expanded') !== 'true' || tune.tabIndex !== 0)
                    throw new Error('Keyboard focus did not reveal panel controls: ' + JSON.stringify({
                        active: document.activeElement?.outerHTML.slice(0, 300),
                        focusVisible: handle.matches(':focus-visible'),
                        documentFocused: document.hasFocus(),
                        expanded: handle.getAttribute('aria-expanded'),
                        tabIndex: tune.tabIndex,
                    }));
                handle.blur();
                await new Promise((resolve) => setTimeout(resolve, 400));
                if (handle.getAttribute('aria-expanded') !== 'false') throw new Error('Panel controls remained open after blur.');
                document.getElementById('panel-test-keyboard-start').remove();
                document.getElementById('panel-keyboard-block-native-hover').remove();
            })()`);
            console.log('PANEL_KEYBOARD_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'panel-test') {
        try {
            BrowserWindow.fromWebContents(contents).focus();
            contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 40 });
            await contents.executeJavaScript(`(async () => {
                const check = (condition, message) => { if (!condition) throw new Error(message); };
                const wait = () => new Promise((resolve) => setTimeout(resolve, 400));
                if (${process.env.FRAY_TEST_REDUCED_MOTION === '1'})
                    check(matchMedia('(prefers-reduced-motion: reduce)').matches, 'Reduced motion was not enabled.');
                const blockNativeHover = document.createElement('style');
                blockNativeHover.textContent =
                    '.panel-preview .panel, .panel-preview .panel-control { pointer-events: none !important; }';
                document.head.appendChild(blockNativeHover);
                await wait();
                const panel = document.querySelector('[data-panel-id="Panel 2"] .panel');
                const handle = panel?.querySelector('.panel-handle');
                const circle = handle?.querySelector('.panel-circle');
                const flash = circle?.querySelector('.panel-circle-flash');
                const dots = circle?.querySelectorAll('mask circle');
                const tune = panel?.querySelector('[aria-label="Show editor"]');
                const settings = panel?.querySelector('[aria-label="Panel menu (preview)"]');
                check(panel && handle && circle && flash && dots?.length === 6 && tune && settings,
                    'Panel preview controls are missing.');
                check(getComputedStyle(panel).backgroundColor === 'rgb(0, 0, 0)', 'Panel background is not black.');
                check(getComputedStyle(panel).borderTopWidth === '1px', 'Panel outline is not thin.');
                check(parseFloat(getComputedStyle(panel).borderTopLeftRadius) > 0 &&
                    getComputedStyle(panel).backgroundImage.includes('gradient'), 'Panel lacks rounded glass styling.');
                check(circle.querySelector('linearGradient'), 'Indicator has no sheen.');
                check(getComputedStyle(handle).color === getComputedStyle(panel).borderTopColor &&
                    getComputedStyle(tune).color === getComputedStyle(panel).borderTopColor &&
                    getComputedStyle(settings).color === getComputedStyle(panel).borderTopColor,
                    'Panel controls do not match the outline opacity.');
                check(getComputedStyle(circle).color === getComputedStyle(handle).color,
                    'Circle sheen does not use the control color.');
                check(getComputedStyle(circle).visibility === 'hidden', 'Initial panel icon is visible.');
                const shape = () => [...dots].map(dot => [
                    Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy')), Number(dot.getAttribute('r'))
                ]);
                const isCircle = () => shape().every(([x, y, radius]) => x === 12 && y === 12 && radius === 6);
                check(isCircle(), 'Indicator dots do not overlap as a circle.');
                check(tune.getAttribute('aria-hidden') === 'true' && tune.tabIndex === -1 &&
                    settings.tabIndex === -1,
                    'Hidden controls are keyboard accessible.');
                panel.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body }));
                await wait();
                check(getComputedStyle(circle).visibility === 'visible' &&
                    Number(getComputedStyle(circle).opacity) === 1, 'Circle did not appear over the panel.');
                panel.setPointerCapture = () => {};
                const pointer = (type, target = panel) => {
                    const box = target.getBoundingClientRect();
                    return target.dispatchEvent(new PointerEvent(type, {
                        bubbles: true, isPrimary: true, button: 0, pointerId: 42,
                        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
                    }));
                };
                pointer('pointerdown');
                await wait();
                check(Number(getComputedStyle(flash).opacity) === 1 &&
                    getComputedStyle(flash).fill === 'rgb(255, 255, 255)', 'Press did not light the circle.');
                await wait();
                check(Number(getComputedStyle(flash).opacity) === 1, 'Circle did not remain lit while pressed.');
                pointer('pointerup');
                await wait();
                check(Number(getComputedStyle(flash).opacity) === 0 &&
                    getComputedStyle(flash).fill === 'rgb(0, 0, 0)', 'Circle did not fade back after release.');
                pointer('pointerdown');
                await wait();
                pointer('pointercancel');
                await wait();
                check(Number(getComputedStyle(flash).opacity) === 0, 'Cancelled press left the circle lit.');
                handle.setPointerCapture = () => {};
                // Synthetic events don't move the real cursor, so report the handle as hovered.
                document.elementFromPoint = () => handle;
                pointer('pointerdown', handle);
                await wait();
                check(Number(getComputedStyle(flash).opacity) === 0, 'A corner control press lit the circle.');
                pointer('pointerup', handle);
                delete handle.setPointerCapture;
                delete panel.setPointerCapture;
                handle.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
                const expected = [[9, 6, 2], [15, 6, 2], [9, 12, 2], [15, 12, 2], [9, 18, 2], [15, 18, 2]];
                if (${process.env.FRAY_TEST_REDUCED_MOTION === '1'}) {
                    await new Promise((resolve) => setTimeout(resolve, 80));
                    check(JSON.stringify(shape()) === JSON.stringify(expected),
                        'Reduced-motion drag indicator did not appear immediately.');
                }
                await wait();
                check(getComputedStyle(circle).visibility === 'visible' &&
                    JSON.stringify(shape()) === JSON.stringify(expected), 'Circle did not split into the drag icon.');
                delete document.elementFromPoint;
                check(getComputedStyle(tune).visibility === 'visible', 'Panel controls did not appear.');
                check(tune.getBoundingClientRect().right <= handle.getBoundingClientRect().left,
                    'Panel controls did not slide out to the left.');
                check(handle.getBoundingClientRect().left - tune.getBoundingClientRect().left < 36,
                    'Panel icons are not closer together.');
                handle.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: panel }));
                if (${process.env.FRAY_TEST_REDUCED_MOTION === '1'}) {
                    await new Promise((resolve) => setTimeout(resolve, 80));
                    check(isCircle(), 'Reduced-motion indicator did not immediately reform.');
                }
                await wait();
                check(getComputedStyle(circle).visibility === 'visible' &&
                    getComputedStyle(tune).visibility === 'hidden' && isCircle(),
                    'Panel controls did not collapse: ' + JSON.stringify({
                        circleVisibility: getComputedStyle(circle).visibility,
                        tuneVisibility: getComputedStyle(tune).visibility,
                        shape: shape(),
                        expanded: handle.getAttribute('aria-expanded'),
                        active: document.activeElement?.outerHTML.slice(0, 300),
                    }));
                panel.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
                await wait();
                check(getComputedStyle(circle).visibility === 'hidden', 'Circle did not disappear outside the panel.');
                blockNativeHover.remove();
            })()`);
            console.log('PANEL_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-snap-target-test') {
        try {
            const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
            const check = (condition, message) => { if (!condition) throw new Error(message); };
            const snapshot = () => contents.executeJavaScript(`(() => {
                const rect = (element) => {
                    const r = element.getBoundingClientRect();
                    return { x: r.x, y: r.y, width: r.width, height: r.height };
                };
                return {
                    viewport: rect(document.querySelector('.workspace-viewport')),
                    panels: [1, 2, 3].map((id) => rect(document.querySelector('[data-panel-id="Panel ' + id + '"]'))),
                    handles: [1, 2, 3].map((id) => rect(document.querySelector('[data-panel-id="Panel ' + id + '"] .panel-handle'))),
                    documentFocused: document.hasFocus(),
                    dragging: document.querySelector('.workspace-panel-dragging')?.getAttribute('data-panel-id') ?? null,
                };
            })()`);
            let down = false;
            const mouse = (type, x, y) => {
                contents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1,
                    modifiers: down ? ['leftButtonDown'] : [] });
                if (type === 'mouseDown') down = true;
                if (type === 'mouseUp') down = false;
            };
            const start = async (id, state) => {
                const r = state.handles[id - 1];
                mouse('mouseMove', r.x + r.width / 2, r.y + r.height / 2);
                mouse('mouseDown', r.x + r.width / 2, r.y + r.height / 2);
                await wait();
            };
            const cancel = async () => {
                await contents.executeJavaScript(`window.dispatchEvent(new Event('blur'))`);
                await wait(350);
                mouse('mouseUp', 40, 50);
                await wait();
            };
            const reload = async () => {
                await new Promise((resolve) => {
                    contents.once('did-finish-load', resolve);
                    contents.reload();
                });
                await contents.executeJavaScript(`new Promise((resolve, reject) => {
                    const check = () => {
                        if (document.querySelector('[data-split-id="preview-split-1"]')) resolve();
                        else setTimeout(check, 20);
                    };
                    setTimeout(() => reject(new Error('Workspace did not reload.')), 5000);
                    check();
                })`);
            };
            BrowserWindow.fromWebContents(contents).focus();
            const initial = await snapshot();
            const [, two, three] = initial.panels;
            const x = two.x + two.width / 2;
            const y = two.y + two.height + 4;
            await start(1, initial);
            mouse('mouseMove', x, two.y + two.height * 0.6);
            await wait(350);
            mouse('mouseMove', x, y);
            await wait(350);
            let current = await snapshot();
            check(current.panels[0].y > current.panels[1].y && current.panels[0].y < current.panels[2].y,
                'The panel did not snap between both sides of the divider: ' + JSON.stringify(current));
            const snapped = current.panels[0];
            for (const delta of [-15, 15, -10, 10]) {
                mouse('mouseMove', x, y + delta);
                await wait(100);
            }
            current = await snapshot();
            check(Math.abs(current.panels[0].x - snapped.x) < 1 &&
                Math.abs(current.panels[0].y - snapped.y) < 1 &&
                Math.abs(current.panels[0].width - snapped.width) < 1 &&
                Math.abs(current.panels[0].height - snapped.height) < 1,
                'Wiggling across the shared divider changed the snapped layout: ' + JSON.stringify({ snapped, current }));
            mouse('mouseMove', three.x + three.width * 0.85, y + 55);
            await wait(350);
            current = await snapshot();
            check(current.panels[0].x > current.panels[2].x + 50,
                'Dragging beyond the divider threshold did not target the individual panel: ' + JSON.stringify(current));
            await cancel();

            let state = await snapshot();
            await start(2, state);
            mouse('mouseMove', state.panels[0].x + state.panels[0].width * 0.85,
                state.panels[0].y + state.panels[0].height / 2);
            await wait(350);
            mouse('mouseUp', state.panels[0].x + state.panels[0].width * 0.85,
                state.panels[0].y + state.panels[0].height / 2);
            await wait();
            state = await snapshot();
            const dividerX = state.panels[0].x + state.panels[0].width + 4;
            const dividerY = state.panels[0].y + state.panels[0].height / 2;
            await start(3, state);
            mouse('mouseMove', dividerX, dividerY);
            await wait(350);
            current = await snapshot();
            check(current.panels[0].x < current.panels[2].x && current.panels[2].x < current.panels[1].x,
                'The panel did not snap between the horizontal divider groups.');
            const horizontalSnap = current.panels[2];
            mouse('mouseMove', dividerX - 15, dividerY);
            await wait(80);
            mouse('mouseMove', dividerX + 15, dividerY);
            await wait(350);
            current = await snapshot();
            check(Math.abs(current.panels[2].x - horizontalSnap.x) < 1 &&
                Math.abs(current.panels[2].width - horizontalSnap.width) < 1,
                'Wiggling across a horizontal divider changed the snapped layout.');
            await cancel();
            await reload();

            for (const side of ['left', 'right', 'top', 'bottom']) {
                const state = await snapshot();
                const view = state.viewport;
                await start(2, state);
                const edgeX = side === 'left' ? view.x + 5 : side === 'right' ? view.x + view.width - 5
                    : view.x + view.width / 2;
                const edgeY = side === 'top' ? view.y + 5 : side === 'bottom' ? view.y + view.height - 5
                    : view.y + view.height / 2;
                mouse('mouseMove', edgeX, edgeY);
                await wait(350);
                const result = await snapshot();
                const source = result.panels[1];
                const others = [result.panels[0], result.panels[2]];
                if (side === 'left' || side === 'right') {
                    check(Math.abs(source.height - view.height) < 1, side + ' edge did not create a full column: ' + JSON.stringify(result));
                    check(others.every((r) => side === 'left' ? source.x < r.x : source.x > r.x),
                        side + ' edge placed the column on the wrong side.');
                } else {
                    check(Math.abs(source.width - view.width) < 1, side + ' edge did not create a full row: ' + JSON.stringify(result));
                    check(others.every((r) => side === 'top' ? source.y < r.y : source.y > r.y),
                        side + ' edge placed the row on the wrong side.');
                }
                await cancel();
            }
            await reload();
            console.log('WORKSPACE_SNAP_TARGET_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-handle-release-test') {
        try {
            const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
            const mouse = (type, x, y, modifiers = []) => contents.sendInputEvent({
                type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers,
            });
            BrowserWindow.fromWebContents(contents).focus();
            contents.focus();
            const handle = await contents.executeJavaScript(`(() => {
                const r = document.querySelector('[data-panel-id="Panel 1"] .panel-handle').getBoundingClientRect();
                return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            })()`);
            const expanded = () => contents.executeJavaScript(`document.querySelector(
                '[data-panel-id="Panel 1"] .panel-handle').getAttribute('aria-expanded')`);
            mouse('mouseMove', handle.x, handle.y);
            await wait();
            if (await expanded() !== 'true') {
                const details = await contents.executeJavaScript(`(() => {
                    const target = document.elementFromPoint(${Math.round(handle.x)}, ${Math.round(handle.y)});
                    const handle = document.querySelector('[data-panel-id="Panel 1"] .panel-handle');
                    return { documentFocused: document.hasFocus(), handleHovered: handle.matches(':hover'),
                        target: target?.outerHTML.slice(0, 300) };
                })()`);
                throw new Error('Hovering the handle did not expand the controls: ' + JSON.stringify(details));
            }
            mouse('mouseDown', handle.x, handle.y);
            mouse('mouseMove', handle.x - 5, handle.y + 30, ['leftButtonDown']);
            await wait();
            mouse('mouseUp', 600, 20);
            mouse('mouseMove', 610, 24);
            await wait(500);
            if (await expanded() !== 'false') throw new Error('The controls stayed expanded after the drag ended.');
            console.log('WORKSPACE_HANDLE_RELEASE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'fullscreen-test') {
        try {
            const result = await contents.executeJavaScript(`(async () => {
                const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                const plain = ({ width, height }) => ({ width, height });
                const rect = (id) => plain(document.querySelector('[data-panel-id="' + id + '"]').getBoundingClientRect());
                const viewport = plain(document.querySelector('.workspace-viewport').getBoundingClientRect());
                const button = (id, label) => document.querySelector('[data-panel-id="' + id + '"] [aria-label="' + label + '"]');
                const visible = (id) => getComputedStyle(document.querySelector('[data-panel-id="' + id + '"]')).visibility;
                const before = rect('Panel 1');
                const neighbour = rect('Panel 2');
                button('Panel 1', 'Enter fullscreen').click();
                const widths = [];
                let neighbourHeight = 0;
                for (let i = 0; i < 12; i++) {
                    await wait(75);
                    widths.push(Math.round(rect('Panel 1').width));
                    if (i < 4) neighbourHeight = Math.max(neighbourHeight, Math.abs(rect('Panel 2').height - neighbour.height));
                }
                await wait(300);
                const full = rect('Panel 1');
                const others = ['Panel 2', 'Panel 3'].map(visible);
                const label = !!button('Panel 1', 'Exit fullscreen');
                button('Panel 1', 'Exit fullscreen').click();
                await wait(1000);
                const after = rect('Panel 1');
                return { before, viewport, neighbourHeight, widths, full, others, label, after,
                    restored: ['Panel 2', 'Panel 3'].map(visible) };
            })()`);
            const near = (a, b) => Math.abs(a - b) < 1.5;
            if (!(near(result.full.width, result.viewport.width) && near(result.full.height, result.viewport.height)))
                throw new Error('Panel did not fill the viewport: ' + JSON.stringify(result));
            if (result.neighbourHeight > 1.5)
                throw new Error('A panel beside the growing one changed height: ' + JSON.stringify(result));
            if (result.others.some((v) => v !== 'hidden') || !result.label)
                throw new Error('Other panels were not hidden: ' + JSON.stringify(result));
            if (!near(result.after.width, result.before.width) || result.restored.some((v) => v !== 'visible'))
                throw new Error('Layout was not restored: ' + JSON.stringify(result));
            console.log('FULLSCREEN_TEST:PASS ' + JSON.stringify(result.widths));
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'console-workspace-test') {
        try {
            await new Promise((resolve) => {
                contents.once('did-finish-load', resolve);
                contents.reload();
            });
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const deadline = Date.now() + 5000;
                const check = () => {
                    if (document.querySelector('[data-panel-id]')) resolve();
                    else if (Date.now() >= deadline) reject(new Error('Workspace did not reload.'));
                    else setTimeout(check, 20);
                };
                check();
            })`);
            /** Waits for renderer state and native menu updates. @param ms Delay in milliseconds. @returns A timer promise. */
            const wait = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
            /** Looks up a numbered native panel menu item. @param n Panel number. @returns The corresponding menu item. */
            const item = (n) => Menu.getApplicationMenu().getMenuItemById(`panel-${n}`);
            /** Checks whether the console terminal and its search header are present. @returns A promise for visibility. */
            const visible = () => contents.executeJavaScript(
                `!!document.querySelector('[data-console-side="terminal"]:not([hidden])') &&
                 !!document.querySelector('.panel-header-slot [aria-label="Search console"]')`);
            const editor = () => contents.executeJavaScript(`!!document.querySelector('[aria-label="Style Editor"].panel')`);
            const editorItem = () => Menu.getApplicationMenu().getMenuItemById('style-editor');
            await contents.executeJavaScript(`import('/layout_hub.ts').then(({ layoutHub }) => layoutHub.announceActive(null))`);
            await wait();
            if (await visible() || !await editor() || !editorItem().checked || !item(1).enabled || item(1).checked || item(2).enabled)
                throw new Error('Projectless default workspace or native menu state is incorrect.');
            item(1).click();
            await wait(400);
            if (!await visible() || !item(1).checked || !await editor()) throw new Error('Projectless console did not open.');
            item(1).click();
            await wait(400);
            if (await visible() || item(1).checked || !await editor()) throw new Error('Projectless console did not close.');
            await contents.executeJavaScript(`import('/layout_hub.ts').then(({ layoutHub }) =>
                layoutHub.announceActive({ id: 'saved-test', path: '/saved-test', name: 'Saved',
                    layout: JSON.stringify({ version: 2, mode: 'fixed', fixed: { version: 1, root: null }, canvas: null }),
                    headRevision: 0, latestRevision: 0 }))`);
            await wait();
            if (await visible() || await editor()) throw new Error('A saved empty layout was changed.');
            await contents.executeJavaScript(`import('/layout_hub.ts').then(({ layoutHub }) => layoutHub.announceActive(null))`);
            await wait();
            if (await visible() || !await editor()) throw new Error('Projectless workspace was not restored after closing the project.');
            await contents.executeJavaScript(`import('/layout_hub.ts').then(({ layoutHub }) =>
                layoutHub.announceActive({ id: 'new-test', path: '/new-test', name: 'New',
                    layout: null, headRevision: 0, latestRevision: 0 }))`);
            await wait();
            if (await visible() || !await editor()) throw new Error('A new project did not open the Style Editor by default.');
            await contents.executeJavaScript(`import('/notification_bridge.ts').then(({ revealConsole }) => revealConsole())`);
            await wait(400);
            if (!await visible() || !item(1).checked) throw new Error('Notification could not reveal the Console.');
            console.log('CONSOLE_WORKSPACE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'panel-menu-test') {
        try {
            const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
            const item = (n) => Menu.getApplicationMenu().items.find((entry) => entry.label === 'Panel')
                .submenu.items.find((entry) => entry.label === `Panel ${n}`);
            const left = (n) => contents.executeJavaScript(`(() => {
                const element = document.querySelector('[data-panel-id="Panel ${n}"]');
                return element ? element.getBoundingClientRect().x : null;
            })()`);
            await wait(300);
            for (const n of [1, 2, 3, 4, 5])
                if (!item(n).enabled || item(n).checked !== (n <= 3))
                    throw new Error(`Panel ${n} menu item has the wrong state.`);
            const sampling = contents.executeJavaScript(`new Promise((resolve) => {
                const widths = [];
                const start = performance.now();
                const tick = () => {
                    const element = document.querySelector('[data-panel-id="Panel 4"]');
                    if (element) widths.push(element.getBoundingClientRect().width);
                    if (performance.now() - start < 900) requestAnimationFrame(tick); else resolve(widths);
                };
                tick();
            })`);
            item(4).click();
            const widths = await sampling;
            const settled = widths[widths.length - 1];
            // The panel appears at 90% of its slot and then grows, never starting smaller.
            if (!(widths[0] > settled * 0.85 && widths[0] < settled * 0.97 && widths.every((w, i) => !i || w >= widths[i - 1] - 0.5)))
                throw new Error(`Panel 4 did not grow from 90%: ${widths.slice(0, 6).join(',')} -> ${settled}`);
            await wait(100);
            const xs = await Promise.all([1, 2, 3, 4].map(left));
            if (xs[3] === null || xs.slice(0, 3).some((x) => x <= xs[3]))
                throw new Error('Panel 4 was not added at the left edge.');
            if (!item(4).checked) throw new Error('The menu did not show Panel 4 as visible.');
            item(1).click();
            await wait(600);
            if (await left(1) !== null) throw new Error('Panel 1 was not removed.');
            console.log('PANEL_MENU_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-overdrag-test') {
        try {
            const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
            await contents.executeJavaScript(`(() => {
                for (const element of document.querySelectorAll('.panel-handle'))
                    element.setPointerCapture = () => {};
            })()`);
            const geometry = () => contents.executeJavaScript(`(() => {
                const r = (id) => document.querySelector('[data-panel-id="Panel ' + id + '"]').getBoundingClientRect();
                const h = r(1);
                const handle = document.querySelector('[data-panel-id="Panel 1"] .panel-handle').getBoundingClientRect();
                return { one: { x: h.x, y: h.y, height: h.height }, two: { x: r(2).x }, three: { x: r(3).x },
                    handle: { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 },
                    innerWidth: window.innerWidth };
            })()`);
            const fire = (type, x, y) => contents.executeJavaScript(`document.querySelector(
                '[data-panel-id="Panel 1"] .panel-handle').dispatchEvent(new PointerEvent(${JSON.stringify(type)}, {
                bubbles: true, isPrimary: true, pointerId: 7, button: 0, buttons: ${type === 'pointerdown' || type === 'pointermove' ? 1 : 0},
                clientX: ${x}, clientY: ${y} }))`);
            for (const ending of ['pointerup', 'lostpointercapture']) {
                const before = await geometry();
                await fire('pointerdown', before.handle.x, before.handle.y);
                await fire('pointermove', before.innerWidth - 4, before.handle.y + 60);
                await wait(80);
                await fire('pointermove', before.innerWidth + 40, before.handle.y + 60);
                await wait();
                await fire(ending, before.innerWidth + 40, before.handle.y + 60);
                await wait(400);
                const after = await geometry();
                if (!(after.one.x > after.two.x && after.one.x > after.three.x))
                    throw new Error(`Overdragging past the window edge did not keep the edge snap (${ending}).`);
                // Return to the starting layout for the next case.
                await fire('pointerdown', after.handle.x, after.handle.y);
                await fire('pointermove', after.handle.x - 400, after.handle.y);
                await fire('pointermove', 4, after.handle.y);
                await wait(300);
                await fire('pointerup', 4, after.handle.y);
                await wait(400);
            }
            await contents.executeJavaScript(`(() => {
                for (const element of document.querySelectorAll('.panel-handle'))
                    delete element.setPointerCapture;
            })()`);
            console.log('WORKSPACE_OVERDRAG_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-alt-resize-test') {
        try {
            const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
            const state = () => contents.executeJavaScript(`(() => {
                const rect = (element) => {
                    if (!element) throw new Error('Workspace interaction target is missing.');
                    const r = element.getBoundingClientRect();
                    return { x: r.x, y: r.y, width: r.width, height: r.height };
                };
                return {
                    panels: [1, 2, 3].map((id) => rect(document.querySelector('[data-panel-id="Panel ' + id + '"]'))),
                    handle: rect(document.querySelector('[data-panel-id="Panel 1"] .panel-handle')),
                    divider: rect(document.querySelector('[data-split-id="preview-split-2"]')),
                };
            })()`);
            const mouse = (type, x, y, modifiers = []) => contents.sendInputEvent({
                type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers,
            });
            BrowserWindow.fromWebContents(contents).focus();
            let current = await state();
            const initialState = current;
            const handleX = current.handle.x + current.handle.width / 2;
            const handleY = current.handle.y + current.handle.height / 2;
            const targetX = current.panels[1].x + current.panels[1].width / 2;
            const targetY = current.panels[1].y + current.panels[1].height * 0.15;
            mouse('mouseMove', handleX, handleY);
            mouse('mouseDown', handleX, handleY);
            mouse('mouseMove', targetX, targetY, ['leftButtonDown']);
            await wait(350);
            mouse('mouseUp', targetX, targetY, ['leftButtonDown']);
            await wait(100);
            current = await state();
            if (!(current.panels[0].y < current.panels[1].y && current.panels[1].y < current.panels[2].y))
                throw new Error('Option-drag setup did not stack the panels: ' +
                    JSON.stringify({ initial: initialState, current, documentFocused: await contents.executeJavaScript('document.hasFocus()') }));
            const before = current.panels.map((panel) => panel.height);
            const x = current.divider.x + current.divider.width / 2;
            const y = current.divider.y + current.divider.height / 2;
            mouse('mouseMove', x, y);
            mouse('mouseDown', x, y);
            contents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] });
            mouse('mouseMove', x, y + 20, ['leftButtonDown', 'alt']);
            await wait();
            current = await state();
            const changed = current.panels.map((panel) => panel.height);
            if (Math.abs(changed[0] - before[0]) >= 1 ||
                Math.abs(changed[1] - before[1] - 20) >= 1 ||
                Math.abs(changed[2] - before[2] + 20) >= 1)
                throw new Error('Real Option-drag did not isolate the adjacent panels: ' +
                    JSON.stringify({ before, changed, divider: current.divider, panels: current.panels }));
            contents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt' });
            mouse('mouseMove', x, y + 40, ['leftButtonDown']);
            await wait();
            current = await state();
            if (current.panels[0].height <= before[0] + 1)
                throw new Error('Real Option release did not resume group resizing.');
            mouse('mouseUp', x, y + 40, ['leftButtonDown']);
            await new Promise((resolve) => {
                contents.once('did-finish-load', resolve);
                contents.reload();
            });
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const check = () => {
                    if (document.querySelector('[data-split-id="preview-split-1"]')) resolve();
                    else setTimeout(check, 20);
                };
                setTimeout(() => reject(new Error('Workspace did not reload.')), 5000);
                check();
            })`);
            console.log('WORKSPACE_ALT_RESIZE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-stack-test') {
        try {
            await contents.executeJavaScript(`(async () => {
                const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
                const check = (condition, message) => { if (!condition) throw new Error(message); };
                const panel = (id) => document.querySelector('[data-panel-id="Panel ' + id + '"]');
                const rect = (element) => {
                    if (!element) throw new Error('Workspace interaction target is missing.');
                    return element.getBoundingClientRect();
                };
                const pointer = (element, type, x, y, altKey = false) => element.dispatchEvent(new PointerEvent(type, {
                    bubbles: true, isPrimary: true, pointerId: 42, button: 0,
                    buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, altKey,
                }));
                const handle = panel(1).querySelector('.panel-handle');
                handle.setPointerCapture = () => {};
                const start = rect(handle);
                const target = rect(panel(2));
                const x = target.x + target.width / 2;
                const y = target.y + target.height * 0.15;
                pointer(handle, 'pointerdown', start.x + start.width / 2, start.y + start.height / 2);
                pointer(handle, 'pointermove', x, y);
                await wait();
                pointer(handle, 'pointerup', x, y);
                await wait(350);
                const resize = async (id, delta) => {
                    const divider = document.querySelector('[data-split-id="' + id + '"]');
                    divider.setPointerCapture = () => {};
                    const r = rect(divider);
                    const x = r.x + r.width / 2;
                    const y = r.y + r.height / 2;
                    pointer(divider, 'pointerdown', x, y);
                    for (let step = 1; step <= 4; step++) {
                        pointer(divider, 'pointermove', x, y + delta * step / 4);
                        await wait(30);
                    }
                    pointer(divider, 'pointerup', x, y + delta);
                    await wait();
                };
                check(rect(panel(1)).y < rect(panel(2)).y && rect(panel(2)).y < rect(panel(3)).y,
                    'Panels were not stacked in the requested order.');
                const outer = document.querySelector('[data-split-id="preview-split-2"]');
                outer.setPointerCapture = () => {};
                const boundary = rect(outer);
                const bx = boundary.x + boundary.width / 2;
                const by = boundary.y + boundary.height / 2;
                const heights = () => [1, 2, 3].map((id) => rect(panel(id)).height);
                const startHeights = heights();
                pointer(outer, 'pointerdown', bx, by);
                pointer(outer, 'pointermove', bx, by + 20, true);
                await wait();
                let changed = heights();
                check(Math.abs(changed[0] - startHeights[0]) < 1 &&
                    Math.abs(changed[1] - startHeights[1] - 20) < 1 &&
                    Math.abs(changed[2] - startHeights[2] + 20) < 1,
                    'Option resizing did not isolate the adjacent panels.');
                pointer(outer, 'pointermove', bx, by + 40);
                await wait();
                changed = heights();
                check(changed[0] > startHeights[0] + 1,
                    'Releasing Option during a drag did not resume group resizing.');
                pointer(outer, 'pointermove', bx, by + 20);
                await wait();
                pointer(outer, 'pointermove', bx, by, true);
                pointer(outer, 'pointerup', bx, by, true);
                await wait();
                changed = heights();
                check(changed.every((height, index) => Math.abs(height - startHeights[index]) < 1),
                    'Switching Option during a drag did not preserve the requested divider position.');
                outer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
                await wait();
                changed = heights();
                check(Math.abs(changed[0] - startHeights[0]) < 1 &&
                    Math.abs(changed[1] - startHeights[1] - 10) < 1 &&
                    Math.abs(changed[2] - startHeights[2] + 10) < 1,
                    'Option plus an arrow key did not isolate the adjacent panels.');
                outer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
                await wait();
                await resize('preview-split-2', 1000);
                const before = [1, 2, 3].map((id) => rect(panel(id)).height);
                check(Math.abs(before[2] - 120) < 1, 'Panel 3 did not reach its minimum height.');
                await resize('preview-split-3', -50);
                const after = [1, 2, 3].map((id) => rect(panel(id)).height);
                check(after[0] < before[0] - 49 && after[1] > before[1] + 1 && after[2] > before[2] + 1,
                    'The stack did not share space with Panel 3 after it reached its minimum.');
                await resize('preview-split-3', -1000);
                check(Math.abs(rect(panel(1)).height - 120) < 1, 'Panel 1 did not reach its minimum height.');
            })()`);
            const window = BrowserWindow.fromWebContents(contents);
            if (!window) throw new Error('Workspace window is missing.');
            const [width, height] = window.getContentSize();
            const waitForResize = () => new Promise((resolve) => setTimeout(resolve, 200));
            const heights = () => contents.executeJavaScript(`Array.from(
                document.querySelectorAll('.workspace-panel'), (panel) => panel.getBoundingClientRect().height)`);
            const initial = await heights();
            window.setContentSize(width, height + 300);
            await waitForResize();
            const expanded = await heights();
            if (!expanded.every((size, index) => size > initial[index] + 1))
                throw new Error('Not all panels grew when the window was expanded.');
            window.setContentSize(width, 430);
            await waitForResize();
            const contracted = await heights();
            if (Math.abs(contracted[0] - 120) >= 1)
                throw new Error('Panel 1 did not return to its minimum when the window shrank.');
            window.setContentSize(width, 550);
            await waitForResize();
            const regrown = await heights();
            if (regrown[0] <= contracted[0] + 1)
                throw new Error('Panel 1 stayed at its minimum when the window grew again.');
            window.setContentSize(width, height);
            await waitForResize();
            await new Promise((resolve) => {
                contents.once('did-finish-load', resolve);
                contents.reload();
            });
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const check = () => {
                    if (document.querySelector('[data-split-id="preview-split-1"]')) resolve();
                    else setTimeout(check, 20);
                };
                setTimeout(() => reject(new Error('Workspace did not reload.')), 5000);
                check();
            })`);
            console.log('WORKSPACE_STACK_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-mode-test') {
        try {
            await contents.executeJavaScript(`(async () => {
                const wait = (ms = 600) => new Promise((resolve) => setTimeout(resolve, ms));
                const check = (condition, message) => { if (!condition) throw new Error(message); };
                const rects = () => [...document.querySelectorAll('[data-panel-id]')].map((element) => {
                    const r = element.getBoundingClientRect();
                    return [element.dataset.panelId, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
                }).sort((a, b) => a[0].localeCompare(b[0]));
                const button = (label) => document.querySelector('[aria-label="' + label + '"]');
                const dividers = () => document.querySelectorAll('[data-split-id]').length;
                await wait();
                const fixed = rects();
                check(fixed.length === 3 && dividers() === 2, 'The fixed layout is not shown.');
                check(button('Fixed workspace').getAttribute('aria-pressed') === 'true', 'Fixed mode is not marked.');
                const first = document.querySelector('[data-panel-id="Panel 1"]');
                button('Canvas workspace').click();
                await wait(3200);
                check(button('Canvas workspace').getAttribute('aria-pressed') === 'true', 'Canvas mode is not marked.');
                check(dividers() === 0, 'Canvas mode still shows dividers.');
                const dollied = rects();
                check(dollied.every((item, index) => Math.abs(item[3] - fixed[index][3] * 0.8) <= 2), 'The fresh canvas did not dolly out to 80%.');
                check(dollied[2][1] - dollied[0][1] > (fixed[2][1] - fixed[0][1]) * 0.8 || dollied[2][2] - dollied[0][2] > (fixed[2][2] - fixed[0][2]) * 0.8, 'The panels did not spread apart.');
                check(document.querySelector('[data-panel-id="Panel 1"]') === first, 'A panel was remounted by the mode change.');
                const frames = [];
                const t0 = performance.now();
                const sample = () => {
                    const world = document.querySelector('.workspace-canvas') || document.querySelector('[data-panel-id]').parentElement;
                    const seen = rects().filter((item) => item[1] < innerWidth && item[1] + item[3] > 0).length;
                    frames.push({ seen, transform: world.style.transform, visibility: getComputedStyle(world).visibility });
                    if (performance.now() - t0 < 3200) requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
                button('Fixed workspace').click();
                await wait(3200);
                const emptied = frames.findIndex((frame) => frame.seen === 0);
                check(emptied > 0, 'The canvas panels never cleared the screen.');
                const shown = frames.slice(emptied).find((frame) => frame.visibility === 'visible' && frame.seen > 0);
                check(shown && parseFloat(shown.transform.match(/\\(([-\\d.]+)px/)[1]) > innerWidth / 2,
                    'The fixed layout showed somewhere other than the right edge before sliding in.');
                check(dividers() === 2 && JSON.stringify(rects()) === JSON.stringify(fixed), 'Fixed mode did not come back.');
            })()`);
            console.log('WORKSPACE_MODE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-canvas-test') {
        try {
            await contents.executeJavaScript(`(async () => {
                const wait = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));
                const check = (condition, message) => { if (!condition) throw new Error(message); };
                const panel = (id) => document.querySelector('[data-panel-id="Panel ' + id + '"]');
                const box = (element) => element.getBoundingClientRect();
                const pointer = (element, type, x, y) => {
                    element.setPointerCapture = () => {};
                    element.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 7,
                        button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
                };
                const view = document.querySelector('.workspace-viewport');
                const wheel = (init) => view.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
                    clientX: 300, clientY: 300, ...init }));
                check(panel(1).querySelector('.panel-header-slot [aria-label="Search console"]'),
                    'Console search is not in the panel header.');
                check(panel(1).querySelector('[aria-label="Filter logs"]') &&
                    panel(1).querySelector('[aria-label="Session calendar (coming later)"]') &&
                    !panel(1).querySelector('[aria-label="Panel menu (preview)"]'),
                    'Console header controls are missing or contain the panel menu.');
                document.querySelector('[aria-label="Canvas workspace"]').click();
                await wait(3200);
                check(!panel(1).querySelector('[aria-label="Show activity monitor"]') &&
                    panel(1).querySelector('[data-console-side="terminal"]').offsetParent !== null,
                    'Canvas did not retain the console terminal with flipping disabled.');
                const before = box(panel(1));
                const handle = panel(1).querySelector('.panel-handle');
                const h = box(handle);
                pointer(handle, 'pointerdown', h.x + h.width / 2, h.y + h.height / 2);
                pointer(handle, 'pointermove', h.x + h.width / 2 + 120, h.y + h.height / 2 + 60);
                pointer(handle, 'pointerup', h.x + h.width / 2 + 120, h.y + h.height / 2 + 60);
                await wait();
                const moved = box(panel(1));
                check(Math.abs(moved.x - before.x - 120) < 1 && Math.abs(moved.y - before.y - 60) < 1,
                    'Dragging a canvas panel did not move it freely.');
                const grip = panel(1).querySelector('[data-resize-handle="se"]');
                const g = box(grip);
                pointer(grip, 'pointerdown', g.x + 5, g.y + 5);
                pointer(grip, 'pointermove', g.x + 55, g.y + 45);
                pointer(grip, 'pointerup', g.x + 55, g.y + 45);
                await wait();
                const grown = box(panel(1));
                check(Math.abs(grown.width - moved.width - 50) < 1 && Math.abs(grown.height - moved.height - 40) < 1 &&
                    Math.abs(grown.x - moved.x) < 1, 'Resizing from a corner did not grow the panel.');
                const wrapper = panel(2);
                pointer(wrapper.querySelector('.panel'), 'pointerdown', 0, 0);
                pointer(wrapper.querySelector('.panel'), 'pointerup', 0, 0);
                await wait(100);
                const z = (id) => Number(getComputedStyle(panel(id)).zIndex);
                check(z(2) > z(1) && z(2) > z(3), 'Clicking a panel did not bring it to the front.');
                wheel({ ctrlKey: true, deltaY: -100 });
                await wait(100);
                const zoomed = box(panel(1));
                check(zoomed.width > grown.width * 2, 'Pinching did not zoom in.');
                wheel({ deltaX: 6000, deltaY: 2 });
                await wait(500);
                const button = document.querySelector('.return-to-origin');
                check(button.classList.contains('return-to-origin-visible'), 'The return button did not appear.');
                button.click();
                await wait(1000);
                check(!button.classList.contains('return-to-origin-visible'), 'The return button did not go away.');
                const home = box(panel(1));
                check(Math.abs(home.width - panel(1).offsetWidth) < 1, 'Returning to origin did not reset the zoom.');
                wheel({ ctrlKey: true, deltaY: 60 });
                await wait(100);
                const before2 = box(panel(2));
                panel(2).querySelector('[aria-label="Enter fullscreen"]').click();
                await wait(1000);
                const full = box(panel(2));
                const bounds = box(view);
                check(Math.abs(full.width - bounds.width) < 2 && Math.abs(full.height - bounds.height) < 2, 'Canvas fullscreen did not fill the viewport.');
                check(Math.abs(parseFloat(getComputedStyle(panel(2)).width) - bounds.width) < 2, 'Canvas fullscreen was not shown at 100% zoom.');
                check(document.querySelector('[aria-label="Fixed workspace"]').className.includes('title-bar-mode-hidden'), 'The unavailable mode did not fade out.');
                panel(2).querySelector('[aria-label="Exit fullscreen"]').click();
                await wait(1000);
                const after2 = box(panel(2));
                check(Math.abs(after2.x - before2.x) < 1 && Math.abs(after2.width - before2.width) < 1, 'Leaving canvas fullscreen did not restore the panel.');
                check(!document.querySelector('[aria-label="Fixed workspace"]').className.includes('title-bar-mode-hidden'), 'The mode icon did not return.');
                delete handle.setPointerCapture;
                delete grip.setPointerCapture;
                delete wrapper.querySelector('.panel').setPointerCapture;
                document.querySelector('[aria-label="Fixed workspace"]').click();
                await wait(3200);
                check(document.querySelector('[aria-label="Fixed workspace"]').getAttribute('aria-pressed') === 'true',
                    'Fixed workspace was not restored after the canvas test.');
            })()`);
            console.log('WORKSPACE_CANVAS_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-chain-test') {
        try {
            await contents.executeJavaScript(`(async () => {
                const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
                const check = (condition, message) => { if (!condition) throw new Error(message); };
                const panel = (id) => document.querySelector('[data-panel-id="Panel ' + id + '"]');
                const rect = (element) => {
                    if (!element) throw new Error('Workspace interaction target is missing.');
                    return element.getBoundingClientRect();
                };
                const pointer = (element, type, x, y) => element.dispatchEvent(new PointerEvent(type, {
                    bubbles: true, isPrimary: true, pointerId: 42, button: 0,
                    buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
                }));
                const dragTwoTo = async (target, xFraction, yFraction) => {
                    const handle = panel(2).querySelector('.panel-handle');
                    handle.setPointerCapture = () => {};
                    const start = rect(handle);
                    const destination = rect(panel(target));
                    const x = destination.x + destination.width * xFraction;
                    const y = destination.y + destination.height * yFraction;
                    pointer(handle, 'pointerdown', start.x + start.width / 2, start.y + start.height / 2);
                    pointer(handle, 'pointermove', x, y);
                    await wait();
                    pointer(handle, 'pointerup', x, y);
                    await wait(350);
                };
                const dragDivider = async (id, delta) => {
                    const divider = document.querySelector('[data-split-id="' + id + '"]');
                    if (!divider) throw new Error('Workspace divider is missing: ' + id +
                        '; available: ' + [...document.querySelectorAll('[data-split-id]')].map((item) => item.dataset.splitId).join(', '));
                    divider.setPointerCapture = () => {};
                    const r = rect(divider);
                    const x = r.x + r.width / 2;
                    const y = r.y + r.height / 2;
                    pointer(divider, 'pointerdown', x, y);
                    for (let step = 1; step <= 4; step++) {
                        pointer(divider, 'pointermove', x + delta * step / 4, y);
                        await wait(30);
                    }
                    pointer(divider, 'pointerup', x + delta, y);
                    await wait();
                };
                await dragTwoTo(1, 0.85, 0.5);
                check(document.querySelector('[data-split-id="preview-split-3"]'),
                    'Panel 2 was not placed to the right of Panel 1.');
                await dragDivider('preview-split-1', 1000);
                check(Math.abs(rect(panel(3)).width - 200) < 1, 'Panel 3 did not reach its minimum.');
                await dragDivider('preview-split-1', -1000);
                const before = [1, 2, 3].map((id) => rect(panel(id)).width);
                check(Math.abs(before[0] - 200) < 1 && Math.abs(before[1] - 200) < 1,
                    'Panels 1 and 2 did not reach their minimums.');
                await dragDivider('preview-split-3', 60);
                const after = [1, 2, 3].map((id) => rect(panel(id)).width);
                check(after[0] > before[0] + 59 && Math.abs(after[1] - 200) < 1 &&
                    after[2] < before[2] - 59, 'Divider did not borrow from Panel 3.');
                document.querySelector('[data-split-id="preview-split-3"]')
                    .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
                await wait();
                check(rect(panel(1)).width > after[0] + 9 && rect(panel(3)).width < after[2] - 9,
                    'Keyboard resize did not borrow from Panel 3.');

                // Regrouping the same row is a no-op, so first move Panel 2 out of the row.
                await dragTwoTo(3, 0.5, 0.15);
                await dragTwoTo(3, 0.15, 0.5);
                await dragDivider('preview-split-1', 1000);
                const reverseBefore = [1, 2, 3].map((id) => rect(panel(id)).width);
                await dragDivider('preview-split-5', -60);
                const reverseAfter = [1, 2, 3].map((id) => rect(panel(id)).width);
                check(Math.abs(reverseBefore[0] - reverseAfter[0] - 60) < 1 &&
                    Math.abs(reverseAfter[1] - 200) < 1 &&
                    Math.abs(reverseAfter[2] - reverseBefore[2] - 60) < 1,
                    'Divider did not borrow from Panel 1 while its parent moved.');
                await dragTwoTo(3, 0.5, 0.15);
                check(document.querySelector('[data-split-id="preview-split-6"]'),
                    'Preview arrangement was not restored.');
                for (const element of document.querySelectorAll('.workspace-divider, .panel-handle'))
                    delete element.setPointerCapture;
            })()`);
            console.log('WORKSPACE_CHAIN_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-test') {
        try {
            const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
            const check = (condition, message) => { if (!condition) throw new Error(message); };
            await contents.executeJavaScript(`(() => {
                for (const element of document.querySelectorAll('.workspace-divider, .panel-handle'))
                    element.setPointerCapture = () => {};
            })()`);
            const snapshot = () => contents.executeJavaScript(`(() => {
                const rect = (element) => {
                    if (!element) throw new Error('Workspace element is missing.');
                    const r = element.getBoundingClientRect();
                    return { x: r.x, y: r.y, width: r.width, height: r.height };
                };
                return {
                    one: rect(document.querySelector('[data-panel-id="Panel 1"]')),
                    two: rect(document.querySelector('[data-panel-id="Panel 2"]')),
                    three: rect(document.querySelector('[data-panel-id="Panel 3"]')),
                    handle: rect(document.querySelector('[data-panel-id="Panel 1"] .panel-handle')),
                    divider: rect(document.querySelector('[data-split-id="preview-split-1"]') ||
                        document.querySelector('.workspace-divider')),
                    count: document.querySelectorAll('.workspace-panel').length,
                    preview: !!document.querySelector('.workspace-drop-preview')
                };
            })()`);
            const pointer = (selector, type, x, y) => contents.executeJavaScript(`(() => {
                const element = document.querySelector(${JSON.stringify(selector)});
                if (!element) throw new Error('Interaction target is missing.');
                element.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, {
                    bubbles: true, isPrimary: true, pointerId: 42, button: 0,
                    buttons: ${type === 'pointerup' ? 0 : 1}, clientX: ${x}, clientY: ${y}
                }));
            })()`);
            const divider = '[data-split-id="preview-split-1"]';
            const handle = '[data-panel-id="Panel 1"] .panel-handle';
            let before = await snapshot();
            check(before.count === 3, 'Expected three preview panels.');
            const dx = before.divider.x + before.divider.width / 2;
            const dy = before.divider.y + before.divider.height / 2;
            await pointer(divider, 'pointerdown', dx, dy);
            await wait();
            await pointer(divider, 'pointermove', dx + 50, dy);
            await wait();
            await pointer(divider, 'pointerup', dx + 50, dy);
            await wait();
            let after = await snapshot();
            check(after.one.width > before.one.width + 40, 'Dragging the divider did not resize the panels.');

            await contents.executeJavaScript(`document.querySelector('[data-split-id="preview-split-1"]')
                .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
            await wait();
            before = await snapshot();
            check(before.one.width > after.one.width + 9, 'Keyboard resizing did not change panel width.');

            const cancelX = before.divider.x + before.divider.width / 2;
            const cancelY = before.divider.y + before.divider.height / 2;
            await pointer(divider, 'pointerdown', cancelX, cancelY);
            await pointer(divider, 'pointermove', cancelX + 40, cancelY);
            await wait();
            await contents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
            await wait();
            after = await snapshot();
            check(after.one.width > before.one.width + 39, 'Escape changed the active resize.');
            await pointer(divider, 'pointermove', cancelX, cancelY);
            await pointer(divider, 'pointerup', cancelX, cancelY);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.width - before.one.width) < 1, 'Resize did not continue after Escape.');

            await pointer(divider, 'pointerdown', cancelX, cancelY);
            await pointer(divider, 'pointermove', cancelX - 1000, cancelY);
            await wait();
            await pointer(divider, 'lostpointercapture', cancelX - 1000, cancelY);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.width - 200) < 1,
                'Losing pointer capture after overdragging did not preserve the minimum width.');

            const minX = after.divider.x + after.divider.width / 2;
            await pointer(divider, 'pointerdown', minX, cancelY);
            await pointer(divider, 'pointermove', minX + 1000, cancelY);
            await wait();
            await contents.executeJavaScript(`window.dispatchEvent(new Event('blur'))`);
            await wait();
            after = await snapshot();
            check(Math.abs(after.three.width - 200) < 1,
                'Losing focus after overdragging did not preserve the maximum width.');

            const maxX = after.divider.x + after.divider.width / 2;
            await pointer(divider, 'pointerdown', maxX, cancelY);
            await pointer(divider, 'pointermove', maxX + before.one.width - after.one.width, cancelY);
            await wait();
            await pointer(divider, 'pointercancel', maxX + before.one.width - after.one.width, cancelY);
            await wait();
            const restored = await snapshot();
            check(Math.abs(restored.one.width - before.one.width) < 1,
                'Pointer cancellation did not retain the last resized width.');
            before = restored;

            const startX = before.handle.x + before.handle.width / 2;
            const startY = before.handle.y + before.handle.height / 2;
            const targetX = before.three.x + before.three.width / 2;
            const targetY = before.three.y + before.three.height * 0.85;
            await pointer(handle, 'pointerdown', startX, startY);
            await wait();
            await pointer(handle, 'pointermove', startX - 40, startY + 25);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.x - before.one.x) < 1 &&
                Math.abs(after.one.y - before.one.y) < 1 && !after.preview,
                'The panel moved before reaching a valid position.');
            await pointer(handle, 'pointermove', targetX, targetY);
            await wait(80);
            const panelTransform = await contents.executeJavaScript(`(() => {
                const transform = getComputedStyle(document.querySelector('[data-panel-id="Panel 1"] .panel')).transform;
                return { transform, identity: transform === 'none' || new DOMMatrix(transform).isIdentity };
            })()`);
            check(panelTransform.identity, 'The panel grew during its snap animation: ' + panelTransform.transform);
            await wait(270);
            after = await snapshot();
            check(after.one.y > after.three.y && Math.abs(after.one.x - after.three.x) < 1 && !after.preview,
                'The panel did not snap into place while the pointer was held.');
            const snapped = after.one;
            await pointer(handle, 'pointermove', after.three.x + after.three.width / 2,
                after.three.y + after.three.height + 4);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.x - snapped.x) < 1 && Math.abs(after.one.y - snapped.y) < 1,
                'The panel moved when the cursor entered a divider gap.');
            await pointer(handle, 'pointercancel', 4, 40);
            await wait(350);
            after = await snapshot();
            check(after.count === 3 && Math.abs(after.one.x - before.one.x) < 1 &&
                Math.abs(after.one.y - before.one.y) < 1, 'Canceling the drag did not restore the layout.');

            await pointer(handle, 'pointerdown', startX, startY);
            await wait();
            await pointer(handle, 'pointermove', targetX, targetY);
            await wait(350);
            const secondTarget = await contents.executeJavaScript(`(() => {
                const rect = document.querySelector('[data-panel-id="Panel 2"]').getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height * 0.15 };
            })()`);
            await pointer(handle, 'pointermove', secondTarget.x, secondTarget.y);
            await wait(350);
            const movedAgain = await snapshot();
            check(movedAgain.one.y < movedAgain.three.y, 'The held panel did not snap to a second position.');
            await contents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.x - movedAgain.one.x) < 1 &&
                Math.abs(after.one.y - movedAgain.one.y) < 1, 'Escape changed the active panel drag.');
            await pointer(handle, 'pointercancel', targetX, targetY);
            await wait(350);
            after = await snapshot();
            check(after.count === 3 && !after.preview && Math.abs(after.one.x - before.one.x) < 1,
                'Pointer cancellation did not restore the panel drag after Escape.');

            await pointer(handle, 'pointerdown', startX, startY);
            await wait();
            await pointer(handle, 'pointermove', targetX, targetY);
            await wait();
            await pointer(handle, 'pointerup', targetX, targetY);
            await wait(400);
            after = await snapshot();
            check(after.count === 3 && after.one.y > after.three.y &&
                Math.abs(after.one.x - after.three.x) < 1,
                'Dropping a panel did not commit the requested arrangement.');

            const nestedDivider = await contents.executeJavaScript(`(() => {
                const dividers = document.querySelectorAll('.workspace-divider-vertical');
                const divider = dividers[dividers.length - 1];
                if (!divider) throw new Error('Nested divider is missing.');
                return '[data-split-id="' + divider.dataset.splitId + '"]';
            })()`);
            await contents.executeJavaScript(`(() => {
                document.querySelector('.workspace-viewport').style.height = '1000px';
                document.querySelector(${JSON.stringify(nestedDivider)}).setPointerCapture = () => {};
            })()`);
            await wait(150);
            const nestedRect = () => contents.executeJavaScript(`(() => {
                const rect = document.querySelector(${JSON.stringify(nestedDivider)}).getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            })()`);
            let nested = await nestedRect();
            await pointer(nestedDivider, 'pointerdown', nested.x, nested.y);
            await pointer(nestedDivider, 'pointermove', nested.x, nested.y - 1000);
            await pointer(nestedDivider, 'pointerup', nested.x, nested.y - 1000);
            await wait();
            after = await snapshot();
            check(Math.abs(after.three.height - 120) < 1, 'Overdrag past the minimum did not stay clamped on release.');
            nested = await nestedRect();
            await pointer(nestedDivider, 'pointerdown', nested.x, nested.y);
            await pointer(nestedDivider, 'pointermove', nested.x, nested.y + 1000);
            await pointer(nestedDivider, 'pointerup', nested.x, nested.y + 1000);
            await wait();
            after = await snapshot();
            check(Math.abs(after.one.height - 120) < 1, 'Repeated overdrag past the maximum did not stay clamped.');
            await contents.executeJavaScript(`document.querySelector('.workspace-viewport').style.height = ''`);
            await wait();

            const scrolling = await contents.executeJavaScript(`(async () => {
                const viewport = document.querySelector('.workspace-viewport');
                viewport.style.width = '150px';
                viewport.style.height = '100px';
                await new Promise((resolve) => setTimeout(resolve, 100));
                viewport.scrollLeft = 40;
                viewport.scrollTop = 40;
                const result = { scrollWidth: viewport.scrollWidth, scrollHeight: viewport.scrollHeight,
                    width: viewport.clientWidth, height: viewport.clientHeight,
                    left: viewport.scrollLeft, top: viewport.scrollTop, scrollbar: getComputedStyle(viewport).scrollbarWidth };
                viewport.style.width = '';
                viewport.style.height = '';
                return result;
            })()`);
            check(scrolling.scrollWidth > scrolling.width && scrolling.scrollHeight > scrolling.height &&
                scrolling.left > 0 && scrolling.top > 0 && scrolling.scrollbar === 'none',
                'Small workspace is not scrollable with hidden scrollbars.');
            await contents.executeJavaScript(`(async () => {
                const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
                const panel = (id) => document.querySelector('[data-panel-id="Panel ' + id + '"]');
                const rect = (element) => element.getBoundingClientRect();
                const pointer = (element, type, x, y) => element.dispatchEvent(new PointerEvent(type, {
                    bubbles: true, isPrimary: true, pointerId: 42, button: 0,
                    buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
                }));
                const placeBelow = async (id, targetId) => {
                    panel(targetId).scrollIntoView({ block: 'center', inline: 'nearest' });
                    await wait();
                    const handle = panel(id).querySelector('.panel-handle');
                    handle.setPointerCapture = () => {};
                    const start = rect(handle);
                    const target = rect(panel(targetId));
                    const x = target.x + target.width / 2;
                    const y = target.y + target.height * 0.75;
                    pointer(handle, 'pointerdown', start.x + start.width / 2, start.y + start.height / 2);
                    pointer(handle, 'pointermove', x, y);
                    await wait();
                    pointer(handle, 'pointerup', x, y);
                    await wait(350);
                };
                const dividerBelow = (id) => {
                    const bottom = rect(panel(id)).bottom;
                    const divider = [...document.querySelectorAll('.workspace-divider-vertical')]
                        .find((element) => Math.abs(rect(element).y + rect(element).height / 2 - bottom - 4) < 1);
                    if (!divider) throw new Error('Stacked divider is missing for Panel ' + id + ': ' +
                        JSON.stringify({ panels: [1, 2, 3].map((n) => rect(panel(n))),
                            dividers: [...document.querySelectorAll('.workspace-divider')].map((item) =>
                                ({ id: item.dataset.splitId, rect: rect(item) })) }));
                    return divider;
                };
                const resize = async (divider, delta) => {
                    divider.setPointerCapture = () => {};
                    const r = rect(divider);
                    const x = r.x + r.width / 2;
                    const y = r.y + r.height / 2;
                    pointer(divider, 'pointerdown', x, y);
                    for (let step = 1; step <= 4; step++) {
                        pointer(divider, 'pointermove', x, y + delta * step / 4);
                        await wait(30);
                    }
                    pointer(divider, 'pointerup', x, y + delta);
                    await wait();
                };
                const viewport = document.querySelector('.workspace-viewport');
                await placeBelow(2, 1);
                await placeBelow(3, 2);
                viewport.style.height = '1000px';
                await wait(150);
                const outer = dividerBelow(1);
                const inner = dividerBelow(2);
                await resize(inner, 1000);
                if (Math.abs(rect(panel(3)).height - 120) >= 1)
                    throw new Error('Panel 3 did not reach its minimum in the stacked layout.');
                await resize(outer, 50);
                const before = rect(panel(3)).height;
                await resize(outer, -30);
                if (rect(panel(3)).height <= before + 1)
                    throw new Error('Panel 3 stayed at its minimum when its group gained space.');
                viewport.style.height = '';
            })()`);
            await contents.executeJavaScript(`(() => {
                for (const element of document.querySelectorAll('.workspace-divider, .panel-handle'))
                    delete element.setPointerCapture;
            })()`);
            await new Promise((resolve) => {
                contents.once('did-finish-load', resolve);
                contents.reload();
            });
            await contents.executeJavaScript(`new Promise((resolve, reject) => {
                const check = () => {
                    if (document.querySelector('[data-split-id="preview-split-1"]')) resolve();
                    else setTimeout(check, 20);
                };
                setTimeout(() => reject(new Error('Workspace did not reload.')), 5000);
                check();
            })`);
            console.log('WORKSPACE_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'workspace-resize-observer-test') {
        try {
            const modulePath = `/@fs${require('node:path').join(__dirname, 'workspace_resize_probe.tsx')}`;
            await contents.executeJavaScript(`import(${JSON.stringify(modulePath)}).then((module) => module.testWorkspaceResize())`);
            console.log('WORKSPACE_RESIZE_OBSERVER_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'notifications-test') {
        try {
            const modulePath = `/@fs${require('node:path').join(__dirname, 'notification_probe.tsx')}`;
            await contents.executeJavaScript(`import(${JSON.stringify(modulePath)}).then((module) => module.testNotifications())`);
            console.log('NOTIFICATIONS_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'prompts-test') {
        try {
            const modulePath = `/@fs${require('node:path').join(__dirname, 'prompt_probe.tsx')}`;
            await contents.executeJavaScript(`import(${JSON.stringify(modulePath)}).then((module) => module.testPrompts())`);
            console.log('PROMPTS_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'project-creation-test') {
        try {
            const modulePath = `/@fs${require('node:path').join(__dirname, 'project_creation_probe.ts')}`;
            await contents.executeJavaScript(`import(${JSON.stringify(modulePath)}).then((module) => module.testProjectCreation())`);
            console.log('PROJECT_CREATION_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'project-opening-test') {
        try {
            const modulePath = `/@fs${require('node:path').join(__dirname, 'project_opening_probe.ts')}`;
            await contents.executeJavaScript(`import(${JSON.stringify(modulePath)}).then((module) => module.testProjectOpening())`);
            console.log('PROJECT_OPENING_TEST:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'window') {
        const win = BrowserWindow.fromWebContents(contents);
        const page = await contents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => {
            const bar = document.querySelector('.title-bar');
            const bounds = bar.getBoundingClientRect();
            resolve({
                bodyBackground: getComputedStyle(document.body).backgroundColor,
                titleBarBackground: getComputedStyle(bar).backgroundColor,
                dragRegion: getComputedStyle(bar).getPropertyValue('app-region'),
                barTop: bounds.top,
                barHeight: bounds.height,
                barWidth: bounds.width,
                viewportWidth: innerWidth,
                viewportHeight: innerHeight,
                barText: bar.innerText,
            });
        }))`);
        const image = await contents.capturePage();
        const bitmap = image.toBitmap();
        const size = image.getSize();
        const pixel = (x, y) => {
            const index = (Math.floor(y * size.height / page.viewportHeight) * size.width +
                Math.floor(x * size.width / page.viewportWidth)) * 4;
            return [...bitmap.subarray(index, index + 4)];
        };
        console.log(`WINDOW:${JSON.stringify({
            page, fullscreen: win.isFullScreen(), bounds: win.getBounds(), contentBounds: win.getContentBounds(),
            imageSize: size, barPixel: pixel(page.viewportWidth / 2, page.barHeight / 2),
            bodyPixel: pixel(page.viewportWidth / 2, page.barHeight + 10),
        })}:WINDOW_END`);
    } else if (command === 'identity') {
        const expected = nativeImage.createFromPath(path.join(__dirname, '../assets',
            process.platform === 'darwin' ? 'fray-icon-macos.png' : 'fray-icon.png'));
        const iconMatches = process.platform !== 'darwin' || (dockIcon && !dockIcon.isEmpty() &&
            dockIcon.toPNG().equals(expected.toPNG()));
        console.log(`IDENTITY:${JSON.stringify({ name: app.getName(), title: process.title, executable: app.getPath('exe'),
            menu: Menu.getApplicationMenu().items[0].label, iconMatches })}:IDENTITY_END`);
    } else if (command === 'menu') {
        const items = Menu.getApplicationMenu().items.map((item) => ({
            label: item.label,
            submenu: item.submenu?.items.map((child) => ({
                label: child.label, enabled: child.enabled, role: child.role,
            })),
        }));
        console.log(`MENU:${JSON.stringify(items)}:MENU_END`);
    } else if (command === 'send') {
        try {
            await contents.executeJavaScript(`import('/message.ts').then(({ buildFrame, ProcessKind }) => {
                window.frayBridge.sendFrame(buildFrame({
                    destinationKind: ProcessKind.PROCESS_KIND_ENGINE,
                    senderKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
                    senderId: window.frayBridge.windowId,
                    operationId: 77,
                }, { messageId: '18446744073709551615', senderName: 'Renderer' },
                new Uint8Array([0, 1, 128, 255])));
            })`);
            console.log('SEND_FRAME:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command.startsWith('sendhex ')) {
        try {
            const bytes = [...Buffer.from(command.slice(8), 'hex')];
            await contents.executeJavaScript(`window.frayBridge.sendFrame(new Uint8Array(${JSON.stringify(bytes)}))`);
            console.log('SEND_FRAME:PASS');
        } catch (error) {
            console.error(`PROBE_ERROR:${error.message}`);
            app.exit(1);
        }
    } else if (command === 'block-ui') {
        await contents.executeJavaScript(`(() => {
            const until = performance.now() + 5000;
            while (performance.now() < until) {}
        })()`);
        console.log('UI_BLOCK_END');
    } else if (command === 'quit') {
        BrowserWindow.fromWebContents(contents).close();
    }
});

require(process.env.FRAY_TEST_ELECTRON_MAIN || '../dist-electron/main.js');
