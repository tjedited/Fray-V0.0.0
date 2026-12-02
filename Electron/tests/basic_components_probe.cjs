const { app, BrowserWindow } = require('electron');
const path = require('node:path');

app.setPath('userData', process.env.FRAY_COMPONENT_TEST_USER_DATA);

app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false });
    try {
        await window.loadURL(process.env.FRAY_COMPONENT_TEST_URL);
        const modulePath = `/@fs${path.join(__dirname, 'basic_components_probe.tsx')}`;
        await window.webContents.executeJavaScript(
            `import(${JSON.stringify(modulePath)}).then((probe) => probe.testBasicComponents())`,
        );
        console.log('BASIC_COMPONENTS:PASS');
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});
