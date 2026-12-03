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

  for (const group of ['main', 'renderer']) {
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

  for (const directory of ['Engine', 'Engine/fray']) {
    const files = readdirSync(new URL(`../${directory}/`, import.meta.url))
      .filter((name) => name.endsWith('.hpp'));
    for (const file of files) {
      const path = `${directory}/${file}`;
      const header = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === path);
      assert.ok(header, `Missing ${path} reference`);
      assert.ok(header.description && header.description !== 'No description supplied in the source.',
        `Missing ${path} file description`);
    }
  }
});
