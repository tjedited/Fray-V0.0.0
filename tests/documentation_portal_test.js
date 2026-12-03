import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('generated portal describes Engine headers and Electron modules', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match, 'Generated portal data must be present');
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));

  for (const [group, title] of [
    ['main', 'main/thread_manager'],
    ['renderer', 'renderer/main'],
    ['shared', 'shared/frame_builder'],
  ]) {
    const parent = byId.get(group);
    const child = docs.find((doc) => doc.title === title);
    assert.ok(child, `Missing ${title} reference`);
    assert.equal(child.parent, group);
    assert.ok(parent.links.includes(child.id), `${title} must appear in ${group}`);
  }
  assert.ok(docs.some((doc) => doc.title === 'main/thread_manager / ThreadManager'),
    'Main API symbols must be included, not just module names');

  for (const group of ['main', 'renderer', 'shared']) {
    const files = readdirSync(new URL(`../Electron/${group}/`, import.meta.url))
      .filter((name) => /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts'));
    for (const file of files) {
      const title = `${group}/${file.replace(/\.(ts|tsx)$/, '')}`;
      const module = docs.find((doc) => doc.title === title && doc.parent === group);
      assert.ok(module, `Missing ${title} reference`);
      assert.ok(module.description && module.description !== 'No description supplied in the source.',
        `Missing ${title} module description`);
    }
  }

  for (const entry of docs.filter((doc) => doc.title.startsWith('shared/'))) {
    assert.ok(entry.description && entry.description !== 'No description supplied in the source.',
      `Missing ${entry.title} description`);
  }

  for (const directory of ['Engine', 'Engine/fray']) {
    const files = readdirSync(new URL(`../${directory}/`, import.meta.url))
      .filter((name) => name.endsWith('.hpp'));
    for (const file of files) {
      const path = `${directory}/${file}`;
      const header = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === path);
      assert.ok(header, `Missing ${path} reference`);
      assert.ok(header.description && header.description !== 'No description supplied in the source.',
        `Missing ${path} file description`);
      for (const fn of docs.filter((doc) => doc.kind === 'C++ · function' && doc.source?.startsWith(`${path}:`))) {
        assert.ok(header.links?.includes(fn.id), `${path} must link to ${fn.title}`);
      }
    }
  }

  const messageHeader = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === 'Engine/fray/message.hpp');
  const isCommand = docs.find((doc) => doc.kind === 'C++ · function' && doc.title === 'fray::message::isCommand');
  assert.ok(isCommand, 'Missing message header function');
  assert.ok(messageHeader.links?.includes(isCommand.id), 'Header must link to its namespace functions');
  const build = docs.find((doc) => doc.kind === 'C++ · function' && doc.title === 'fray::message::FrameBuilder::build');
  assert.ok(build && messageHeader.links.includes(build.id), 'Header must link to its class methods');
  const functionLinks = messageHeader.links.map((id) => byId.get(id)).filter((doc) => doc.kind === 'C++ · function');
  assert.ok(functionLinks.every((doc) => doc.source.startsWith('Engine/fray/message.hpp:')),
    'Header must not link to functions from other files');
  assert.equal(new Set(messageHeader.links).size, messageHeader.links.length, 'Header links must not repeat');
});
