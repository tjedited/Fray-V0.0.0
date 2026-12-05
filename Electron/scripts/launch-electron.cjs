/**
 * Launches Electron with a Fray-named macOS development bundle.
 * The Dock reads bundle metadata and icon rather than just Electron's runtime identity.
 * A cached copy keeps the installed Electron package intact, like a labeled sleeve around a shared tool.
 * See Main's application identity setup for the runtime name and icon.
 */
const { spawn, execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Resolves the Electron executable, preparing a named macOS bundle when necessary.
 * The Dock needs its own bundle identity and fallback icon, so a version-specific copy receives Fray's assets.
 * The copy is staged before publication, like preparing a sign before opening a shop.
 * See Electron's CLI for the original executable lookup.
 * @returns {string} The executable to launch.
 */
function electronExecutable() {
    const executable = require('electron');
    if (process.platform !== 'darwin') return executable;

    const source = path.resolve(executable, '../../..');
    const plist = path.join(source, 'Contents', 'Info.plist');
    const icon = path.join(__dirname, '..', 'assets', 'fray-icon-macos.icns');
    const hash = createHash('sha256')
        .update(fs.readFileSync(plist))
        .update(fs.readFileSync(executable))
        .update(fs.readFileSync(icon))
        .digest('hex').slice(0, 20);
    const cache = path.join(__dirname, '..', 'build', 'electron-development');
    const directory = path.join(cache, hash);
    const bundle = path.join(directory, 'Fray.app');
    const result = path.join(bundle, 'Contents', 'MacOS', 'Electron');
    if (fs.existsSync(result)) return result;

    fs.mkdirSync(cache, { recursive: true });
    const staging = fs.mkdtempSync(path.join(cache, 'staging-'));
    try {
        const stagedBundle = path.join(staging, 'Fray.app');
        fs.cpSync(source, stagedBundle, {
            recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE,
        });
        const stagedPlist = path.join(stagedBundle, 'Contents', 'Info.plist');
        fs.copyFileSync(icon, path.join(stagedBundle, 'Contents', 'Resources', 'fray.icns'));
        for (const [key, value] of [
            ['CFBundleName', 'Fray'],
            ['CFBundleDisplayName', 'Fray'],
            ['CFBundleIdentifier', 'com.fray.development'],
            ['CFBundleIconFile', 'fray.icns'],
        ]) {
            execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, stagedPlist]);
        }
        execFileSync('codesign', ['--force', '--sign', '-', stagedBundle], { stdio: 'inherit' });
        try {
            fs.renameSync(staging, directory);
        } catch (error) {
            if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !fs.existsSync(result)) throw error;
        }
    } finally {
        fs.rmSync(staging, { recursive: true, force: true });
    }
    return result;
}

if (require.main === module) {
    const executable = electronExecutable();
    const child = spawn(executable, process.argv.slice(2), { stdio: 'inherit', windowsHide: false });
    let childClosed = false;
    child.on('error', (error) => {
        console.error(`Cannot start Electron: ${error.message}`);
        process.exitCode = 1;
    });
    child.on('close', (code, signal) => {
        childClosed = true;
        if (code === null) {
            console.error(`${executable} exited with signal ${signal}`);
            process.exitCode = 1;
        } else {
            process.exitCode = code;
        }
    });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGUSR2']) {
        process.on(signal, () => {
            if (!childClosed) child.kill(signal);
        });
    }
}

module.exports = { electronExecutable };
