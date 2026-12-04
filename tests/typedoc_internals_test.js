import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('TypeDoc extracts Main implementation declarations without changing exports', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temp = mkdtempSync(path.join(tmpdir(), 'fray-typedoc-'));
  try {
    const json = path.join(temp, 'typedoc.json');
    execFileSync(process.execPath, [
      path.join(root, 'tools/docs/node_modules/typedoc/bin/typedoc'),
      '--options', path.join(root, 'Electron/typedoc.json'),
      '--excludePrivate', 'false', '--emit', 'both',
      '--plugin', path.join(root, 'tools/docs/frontend/typedoc-internals.mjs'),
      '--html', path.join(temp, 'html'), '--json', json,
    ], { cwd: path.join(root, 'tools/docs'), encoding: 'utf8', stdio: 'pipe' });
    const data = JSON.parse(readFileSync(json, 'utf8'));
    const module = (name) => {
      const entry = data.children.find((child) => child.name === name);
      assert.ok(entry, `Missing module ${name}`);
      return entry;
    };
    const preload = module('main/preload');
    assert.ok(preload.children.some((child) => child.name === 'frayBridge' && child.kind === 32));
    assert.ok(preload.children.some((child) => child.name === 'windowId' && child.kind === 32));
    const manager = module('main/ipc_manager').children.find((child) => child.name === 'IPCManager');
    assert.ok(manager.children.some((child) => child.name === 'threads' && child.flags.isPrivate));
    const thread = module('main/thread_manager');
    assert.ok(thread.children.some((child) => child.name === 'ThreadEntry' && child.kind === 256));
    assert.ok(thread.children.some((child) => child.name === 'ThreadManager' && child.kind === 128));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
