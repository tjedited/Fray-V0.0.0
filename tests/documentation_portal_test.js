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
  const buildFrame = docs.find((doc) => doc.title === 'fray::message::buildFrame');
  assert.ok(buildFrame.parameters.some((param) => param.name === 'payload' && param.detail),
    'Parameter documentation must remain in the Parameters table');
  assert.ok(!buildFrame.sections.some((section) => section.title === 'Details'),
    'Parameter and return documentation must not be repeated in Details');
  assert.ok(buildFrame.sections.some((section) => section.title === 'Return value' && section.body.includes('MESSAGE_TOO_LARGE')),
    'Return documentation must remain available');
  const encodePrefix = docs.find((doc) => doc.title === 'fray::message::encodePrefix');
  assert.ok(!encodePrefix.sections.some((section) => section.title === 'Details'),
    'A function with only parameter documentation should not have a Details section');
  const silentFlags = docs.find((doc) => doc.title === 'fray::message::SILENT_FLAGS');
  assert.match(silentFlags.description, /neither logged nor shown in the Console/);
  assert.ok(!silentFlags.sections.some((section) => section.title === 'Details'),
    'A sole description should not be repeated in Details');
  const functionLinks = messageHeader.links.map((id) => byId.get(id)).filter((doc) => doc.kind === 'C++ · function');
  assert.ok(functionLinks.every((doc) => doc.source.startsWith('Engine/fray/message.hpp:')),
    'Header must not link to functions from other files');
  assert.equal(new Set(messageHeader.links).size, messageHeader.links.length, 'Header links must not repeat');

  const messagingDocs = docs.filter((doc) =>
    (doc.source === 'Engine/fray/message.hpp' || doc.source?.startsWith('Engine/fray/message.hpp:')) &&
    /(?:^|[. ;])see fray::/i.test(doc.description));
  assert.ok(messagingDocs.length > 20, 'Expected messaging descriptions with related-code suggestions');
  for (const doc of messagingDocs) {
    const suggestion = doc.description.slice(doc.description.search(/\bsee fray::/i));
    const names = suggestion.match(/fray::[A-Za-z0-9_:]+/g) || [];
    for (const name of names) {
      const link = doc.descriptionParts?.find((part) => part.text === name && part.target);
      assert.ok(link, `${doc.title} must link its suggestion ${name}`);
      assert.equal(byId.get(link.target)?.title, name, `${name} must point to its own reference page`);
    }
    assert.equal(doc.descriptionParts.map((part) => part.text).join(''), doc.description,
      `${doc.title} must retain its complete description`);
  }

  const constructor = docs.find((doc) => doc.title === 'main/ipc_manager / IPCManager / constructor');
  assert.ok(constructor.sections.some((section) => section.title === 'Signature notes'));
  assert.ok(constructor.sections.some((section) => section.title === 'Return value'));
  assert.ok(!constructor.sections.some((section) => /^(Signature notes|Return value) \d/.test(section.title)));
  const overloadedButton = docs.find((doc) => doc.title === 'renderer/basic_components / FrayButton');
  assert.ok(overloadedButton.sections.some((section) => section.title === 'Signature notes (overload 1)'));
  assert.ok(overloadedButton.sections.some((section) => section.title === 'Return value (overload 2)'));
});
