import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('generated portal groups Main, Renderer and shared TypeScript references', () => {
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

  const mainFiles = readdirSync(new URL('../Electron/main/', import.meta.url))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'));
  for (const file of mainFiles) {
    const title = `main/${file.slice(0, -3)}`;
    const module = docs.find((doc) => doc.title === title && doc.parent === 'main');
    assert.ok(module, `Missing ${title} reference`);
    assert.ok(module.description && module.description !== 'No description supplied in the source.',
      `Missing ${title} module description`);
  }
});
