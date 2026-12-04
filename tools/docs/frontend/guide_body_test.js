import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('guide sections render paragraphs, lists, and code without raw HTML', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { GuideBody } = await server.ssrLoadModule('/src/GuideBody.tsx');
    const source = readFileSync(new URL('./src/generated.ts', import.meta.url), 'utf8');
    const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
    assert.ok(match);
    const docs = JSON.parse(JSON.parse(match[1]));
    const development = docs.find((doc) => doc.id === 'development');
    const readiness = development.sections.find((section) => section.title === 'Readiness');
    const projects = development.sections.find((section) => section.title === 'Project and state management');
    assert.equal(readiness.format, 'markdown');
    assert.equal(projects.format, 'markdown');
    const render = (body) => renderToStaticMarkup(React.createElement(GuideBody, { body }));
    const readinessHtml = render(readiness.body);
    assert.match(readinessHtml, /<p>No process assumes a startup order\.[\s\S]*?only after it has said so/);
    assert.match(readinessHtml, /<ul>[\s\S]*<li>Requests are sent/);
    assert.match(readinessHtml, /<code>MSG_READY<\/code>/);
    assert.match(render(projects.body), /<pre><code class="language-cpp">[\s\S]*\n[\s\S]*<\/code><\/pre>/);
    assert.doesNotMatch(render('Text\n<script>alert(1)</script>'), /<script>/);
  } finally {
    await server.close();
  }
});

test('descriptions link to related reference pages and retain plain text', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { Description } = await server.ssrLoadModule('/src/Description.tsx');
    const source = readFileSync(new URL('./src/generated.ts', import.meta.url), 'utf8');
    const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
    assert.ok(match);
    const docs = JSON.parse(JSON.parse(match[1]));
    const build = docs.find((doc) => doc.title === 'fray::message::buildFrame');
    const parse = docs.find((doc) => doc.title === 'fray::message::parseFrame');
    const html = renderToStaticMarkup(React.createElement(Description, { doc: build }));
    assert.ok(html.includes(`<a href="#${parse.id}">fray::message::parseFrame</a>`));
    assert.match(html, /like packing a parcel/);
    const manager = docs.find((doc) => doc.title === 'main/thread_manager / ThreadManager');
    const spawn = docs.find((doc) => doc.title === 'main/thread_manager / ThreadManager / spawn');
    const tsHtml = renderToStaticMarkup(React.createElement(Description, { doc: manager }));
    assert.ok(tsHtml.includes(`<a href="#${spawn.id}">ThreadManager.spawn</a>`));
    const plain = renderToStaticMarkup(React.createElement(Description, { doc: { description: 'Plain text' } }));
    assert.equal(plain, '<p class="lead">Plain text</p>');
  } finally {
    await server.close();
  }
});

test('type targets preserve signature text and source is the final reference section', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { Reference } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    const build = docs.find((doc) => doc.title === 'fray::message::buildFrame');
    const html = renderToStaticMarkup(React.createElement(Reference, { doc: build }));
    assert.match(html, /class="type-trigger[^"]*"[^>]*>F_err<\/button>/);
    assert.match(html, /class="type-trigger[^"]*"[^>]*>size_t<\/button>/);
    const signature = html.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)[1]
      .replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');
    assert.equal(signature, build.signature);

    const spawn = docs.find((doc) => doc.title === 'main/thread_manager / ThreadManager / spawn');
    const spawnHtml = renderToStaticMarkup(React.createElement(Reference, { doc: spawn }));
    assert.match(spawnHtml, /class="type-trigger[^"]*"[^>]*>Transferable<\/button>/);
    assert.match(spawnHtml, /class="type-trigger[^"]*"[^>]*>Worker<\/button>/);
    const entry = docs.find((doc) => doc.title === 'main/thread_manager / ThreadEntry');
    const entryHtml = renderToStaticMarkup(React.createElement(Reference, { doc: entry }));
    assert.match(entryHtml, /id="members"[\s\S]*>worker<\/code>/);
    assert.match(entryHtml, />Promise<\/button>/);

    const header = docs.find((doc) => doc.source === 'Engine/fray/message.hpp' && doc.kind === 'C++ · file');
    const headerHtml = renderToStaticMarkup(React.createElement(Reference, { doc: header }));
    assert.ok(headerHtml.indexOf('id="entries"') < headerHtml.indexOf('id="source"'));
    assert.match(headerHtml, /id="source"[\s\S]*Open original reference[\s\S]*<\/section>$/);

    const legacyOnly = renderToStaticMarkup(React.createElement(Reference, { doc: {
      id: 'legacy-only', title: 'Legacy', category: 'Reference', icon: 'code', description: 'Legacy',
      sections: [], legacy: 'original.html',
    } }));
    assert.match(legacyOnly, /id="source"[\s\S]*href="original.html"[\s\S]*<\/section>$/);
  } finally {
    await server.close();
  }
});

test('consolidated members render on their parent and old links remain searchable', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { Reference, resolveRoute } = await server.ssrLoadModule('/src/App.tsx');
    const { docs, searchableDocs } = await server.ssrLoadModule('/src/data.ts');
    for (const kind of ['C++ · struct', 'C++ · class', 'TypeScript · Interface']) {
      const parent = docs.find((doc) => doc.kind === kind && doc.members?.length);
      const member = parent.members[0];
      assert.deepEqual(resolveRoute(`#${member.id}`), { id: parent.id, anchor: member.id });
      assert.deepEqual(resolveRoute(`#${parent.id}/${member.id}`), { id: parent.id, anchor: member.id });
      assert.ok(searchableDocs.some((entry) => entry.id === member.id && entry.description === member.description));
      const html = renderToStaticMarkup(React.createElement(Reference, { doc: parent, anchor: member.id }));
      assert.ok(html.includes(`id="${member.id}"`));
      assert.ok(html.includes(`href="#${parent.id}/${member.id}"`));
      assert.ok(html.includes(`href="${member.legacy}"`));
      assert.ok(html.indexOf('id="members"') < html.lastIndexOf('id="source"'));
    }
  } finally {
    await server.close();
  }
});

test('search ranks exact titles and member names before incidental matches', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { searchReference } = await server.ssrLoadModule('/src/App.tsx');
    const { searchableDocs } = await server.ssrLoadModule('/src/data.ts');
    const real = searchReference(searchableDocs, ' MESSAGE.HPP ');
    assert.equal(real[0].title, 'message.hpp');
    assert.ok(real.some((doc) => doc.source?.startsWith('Engine/fray/message.hpp:')),
      'Source-only matches should remain searchable');

    const doc = (id, title, extra = {}) => ({
      id, title, category: 'Reference', icon: 'code', description: '', sections: [], ...extra,
    });

    const body = doc('body', 'Other', { description: 'target in description' });
    const prefix = doc('prefix', 'TargetThing');
    const leaf = doc('leaf', 'fray::Thing::target');
    const exact = doc('exact', 'target');
    const containing = doc('containing', 'Other target');
    assert.deepEqual(searchReference([body, containing, prefix, leaf, exact], 'TARGET').map((item) => item.id),
      ['exact', 'leaf', 'prefix', 'containing', 'body']);
    const fillers = Array.from({ length: 120 }, (_, index) =>
      doc(`filler-${index}`, `Unrelated ${index}`, { source: 'Engine/fray/message.hpp:1' }));
    assert.equal(searchReference([...fillers, exact], 'target')[0].id, 'exact');
    assert.equal(searchReference([...fillers, doc('header', 'message.hpp')], 'message.hpp')[0].id, 'header');
    assert.deepEqual(searchReference([body, leaf, exact], '  ').map((item) => item.id), ['body', 'leaf', 'exact']);
  } finally {
    await server.close();
  }
});

test('reference navigation places active pages beneath their canonical ancestors', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { ReferenceNavigation, resolveRoute } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    const header = docs.find((doc) => doc.title === 'message.hpp' && doc.parent === 'engine');
    const functionDoc = docs.find((doc) => doc.title === 'fray::message::parseFrame');
    const mainDoc = docs.find((doc) => doc.parent === 'main');
    const rendererDoc = docs.find((doc) => doc.parent === 'renderer');
    const memberParent = docs.find((doc) => doc.members?.length && doc.parent);
    for (const page of [header, functionDoc, mainDoc, rendererDoc, memberParent]) {
      assert.ok(page);
      const activeId = page === memberParent ? resolveRoute(`#${page.members[0].id}`).id : page.id;
      assert.equal(activeId, page.id);
      const html = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId }));
      const current = html.indexOf(`href="#${page.id}" aria-current="page"`);
      assert.notEqual(current, -1, page.title);
      let ancestor = docs.find((doc) => doc.id === page.parent);
      while (ancestor) {
        const branch = html.indexOf(`id="nav-${ancestor.id}"`);
        assert.ok(branch >= 0 && branch < current, `${ancestor.title} should contain ${page.title}`);
        ancestor = docs.find((doc) => doc.id === ancestor.parent);
      }
      for (const rootId of ['engine', 'main', 'renderer', 'protocol']) {
        assert.ok(html.includes(`href="#${rootId}"`), `${rootId} remains available`);
      }
      assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
    }
  } finally {
    await server.close();
  }
});

test('Project State derives progress, search and section navigation from the feature checklist', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  const previousLocation = globalThis.location;
  try {
    const { App, ProjectProgress, Reference, resolveRoute, searchReference } = await server.ssrLoadModule('/src/App.tsx');
    const { docs, searchableDocs } = await server.ssrLoadModule('/src/data.ts');
    const { projectFeatures } = await server.ssrLoadModule('/src/project_features.ts');
    const features = projectFeatures.flatMap((group) => group.features);
    const completed = features.filter((feature) => feature.done).length;
    const doc = docs.find((entry) => entry.id === 'state');
    const html = renderToStaticMarkup(React.createElement(Reference, { doc }));
    assert.match(html, new RegExp(`<progress aria-label="Listed features completed" max="${features.length}" value="${completed}">`));
    assert.ok(html.includes(`${completed} completed`));
    assert.ok(html.includes(`${features.length - completed} remaining`));
    assert.ok(html.includes(`${Math.round(completed / features.length * 100)}%`));
    assert.equal((html.match(/type="checkbox"/g) || []).length, features.length);
    assert.equal((html.match(/checked=""/g) || []).length, completed);
    assert.doesNotMatch(html, /Filter by type/);
    assert.ok(searchReference(searchableDocs, 'Force-close a stuck project').some((entry) => entry.id === 'state'));

    globalThis.location = { hash: '#state' };
    const app = renderToStaticMarkup(React.createElement(App));
    for (const group of projectFeatures) {
      const anchor = group.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      assert.ok(html.includes(`id="${anchor}"`));
      assert.ok(app.includes(`href="#state/${anchor}"`));
      assert.deepEqual(resolveRoute(`#state/${anchor}`), { id: 'state', anchor });
    }

    const empty = renderToStaticMarkup(React.createElement(ProjectProgress, { groups: [] }));
    assert.match(empty, /max="1" value="0"/);
    assert.match(empty, /0 completed[\s\S]*0 remaining/);
    assert.match(empty, /0%/);
    const full = renderToStaticMarkup(React.createElement(ProjectProgress, { groups: [
      { title: 'Done', features: [{ title: 'Feature', done: true }] },
    ] }));
    assert.match(full, /max="1" value="1"/);
    assert.match(full, /100%/);
  } finally {
    globalThis.location = previousLocation;
    await server.close();
  }
});
