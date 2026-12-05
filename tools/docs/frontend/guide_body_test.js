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
    const application = docs.find((doc) => doc.id === 'application-management');
    const preferences = application.sections.find((section) => section.title === 'Application preferences');
    assert.equal(preferences.format, 'markdown');
    const render = (body) => renderToStaticMarkup(React.createElement(GuideBody, { body }));
    const preferencesHtml = render(preferences.body);
    assert.match(preferencesHtml, /<strong>File &gt; Application Preferences<\/strong>/);
    assert.match(preferencesHtml, /<ul>[\s\S]*<li><strong>Default project folder<\/strong>/);
    assert.match(render('```cpp\nfirst();\nsecond();\n```'), /<pre><code class="language-cpp">[\s\S]*\n[\s\S]*<\/code><\/pre>/);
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

test('reference navigation places Engine declarations under their files and types', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { PrimaryNavigation, ReferenceNavigation, resolveRoute } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    const primary = renderToStaticMarkup(React.createElement(PrimaryNavigation, { activeId: 'state' }));
    assert.match(primary, /href="#development"[\s\S]*href="#state" aria-current="page"/);
    assert.ok(!primary.includes('href="#overview"'));
    assert.ok(!primary.includes('<h3>'), 'Primary navigation has no section heading');
    const reference = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: 'state' }));
    assert.ok(reference.includes('<h3>Reference</h3>'));
    assert.ok(!reference.includes('href="#state"'), 'Project State must not be duplicated in Reference');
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
      if (page === functionDoc) assert.match(html, /<div class="nav-row"><span class="nav-toggle-spacer" aria-hidden="true"><\/span><a /);
      const current = html.indexOf(`href="#${page.id}" aria-current="page"`);
      assert.notEqual(current, -1, page.title);
      let ancestor = page === functionDoc ? header : page === memberParent
        ? docs.find((doc) => doc.kind === 'C++ · file' && doc.source === page.source)
        : docs.find((doc) => doc.id === page.parent);
      while (ancestor) {
        const branch = html.indexOf(`id="nav-${ancestor.id}"`);
        assert.ok(branch >= 0 && branch < current, `${ancestor.title} should contain ${page.title}`);
        ancestor = docs.find((doc) => doc.id === ancestor.parent);
      }
      assert.match(html, /aria-expanded="true" aria-controls="nav-group-(engine|electron|schemas)"/);
      assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
    }
    const member = memberParent.members[0];
    const memberNav = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: memberParent.id, activeAnchor: member.id }));
    assert.ok(memberNav.includes(`href="#${memberParent.id}/${member.id}" aria-current="location"`));
    assert.ok(memberNav.indexOf(`id="nav-${memberParent.id}"`) < memberNav.indexOf(`href="#${memberParent.id}/${member.id}"`));
    const nav = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: functionDoc.id }));
    const engine = docs.find((doc) => doc.id === 'engine');
    const files = docs.filter((doc) => doc.kind === 'C++ · file' && doc.source?.startsWith('Engine/'));
    const byId = new Map(docs.map((doc) => [doc.id, doc]));
    const orderedFiles = [];
    for (const section of engine.sections) {
      for (const match of section.body.matchAll(/\]\(#([^)]+)\)/g)) {
        const target = byId.get(match[1]);
        const file = target && files.find((entry) => entry.source === target.source?.replace(/:\d+$/, ''));
        if (file && !orderedFiles.includes(file)) orderedFiles.push(file);
      }
    }
    assert.equal(orderedFiles.length, files.length, 'Every Engine file must appear in the narrative');
    const positions = orderedFiles.map((file) => nav.indexOf(`href="#${file.id}"`));
    assert.ok(positions.every((position) => position >= 0));
    assert.ok(positions.every((position, index) => !index || positions[index - 1] < position),
      'Engine files must follow their first appearance in the narrative');
    assert.ok(nav.indexOf(`id="nav-${header.id}"`) < nav.indexOf(`href="#${functionDoc.id}" aria-current="page"`));
    const owner = docs.find((doc) => doc.title === 'fray::threads::ThreadManager');
    const method = docs.find((doc) => doc.title === 'fray::threads::ThreadManager::requestStop');
    const ownerFile = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === owner.source);
    const methodNav = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: method.id }));
    assert.ok(methodNav.includes(`id="nav-${ownerFile.id}"`) && methodNav.includes(`id="nav-${owner.id}"`));
    assert.ok(methodNav.indexOf(`id="nav-${ownerFile.id}"`) < methodNav.indexOf(`id="nav-${owner.id}"`));
    assert.ok(methodNav.indexOf(`id="nav-${owner.id}"`) < methodNav.indexOf(`href="#${method.id}" aria-current="page"`));
    for (const process of ['main', 'renderer']) {
      const processDoc = byId.get(process);
      const modules = docs.filter((doc) => doc.parent === process && doc.kind === 'TypeScript · Module');
      const orderedModules = [];
      for (const section of processDoc.sections) {
        for (const match of section.body.matchAll(/\]\(#([^)]+)\)/g)) {
          const target = byId.get(match[1]);
          if (target?.parent === process && !orderedModules.includes(target)) orderedModules.push(target);
        }
      }
      assert.equal(orderedModules.length, modules.length, `${process} narrative must reference every module`);
      const html = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: orderedModules[0].id }));
      const positions = orderedModules.map((module) => html.indexOf(`href="#${module.id}"`));
      assert.ok(positions.every((position) => position >= 0));
      assert.ok(positions.every((position, index) => !index || positions[index - 1] < position),
        `${process} modules must follow their narrative order`);
    }
    const tsOwner = docs.find((doc) => doc.kind === 'TypeScript · Class' && doc.title.startsWith('main/') && doc.members?.length);
    const tsMember = tsOwner.members[0];
    const tsNav = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: tsOwner.id, activeAnchor: tsMember.id }));
    assert.ok(tsNav.includes(`href="#${tsOwner.id}/${tsMember.id}" aria-current="location"`));
    assert.ok(tsNav.indexOf(`id="nav-${tsOwner.id}"`) < tsNav.indexOf(`href="#${tsOwner.id}/${tsMember.id}"`));
    const groups = [
      ['engine', 'Engine', ['Engine Plug-in Wrapper', 'Engine Plug-in', 'Shared Infrastructure']],
      ['main', 'Main', ['UI Plug-in Wrapper', 'UI Plug-in']],
      ['protocol', 'Protobuf', ['SQLite', 'JSON']],
    ];
    for (const [id, label, disabled] of groups) {
      const html = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: id }));
      assert.match(html, new RegExp(`href="#${id}" aria-current="page"[^>]*>[^]*?<span>${label}</span>`));
      for (const title of disabled) {
        assert.match(html, new RegExp(`<button class="nav-link child nav-disabled" type="button" disabled="">[^]*?<span>${title}</span>`));
      }
      assert.ok(html.includes('href="#tests"'));
    }
    const electron = renderToStaticMarkup(React.createElement(ReferenceNavigation, { activeId: 'renderer' }));
    assert.match(electron, /href="#renderer" aria-current="page"[^>]*>[\s\S]*?<span>Renderer<\/span>/);
    assert.match(electron, /href="#shared"[^>]*>[\s\S]*?<span>Shared Infrastructure<\/span>/);
  } finally {
    await server.close();
  }
});

test('Architecture keeps its process model and a concise UX-focused guide', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const { Reference } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    const architecture = docs.find((doc) => doc.id === 'architecture');
    assert.equal(architecture.sections[0].title, 'Process boundaries');
    assert.ok(architecture.sections.reduce((total, section) => total + section.body.length, 0) < 4000);
    const html = renderToStaticMarkup(React.createElement(Reference, { doc: architecture }));
    assert.ok(html.includes('class="architecture"'));
    assert.match(html, /<b>Fray Engine<\/b>[\s\S]*<b>Engine<\/b>[\s\S]*TCP \/ Protobuf[\s\S]*Engine Plug-in Wrapper[\s\S]*Executable[\s\S]*<b>Engine Plug-in<\/b><em>Shared Library<\/em><\/div><p>User-developed<\/p>[\s\S]*TCP \/ Protobuf[\s\S]*Electron[\s\S]*Main[\s\S]*Electron IPC[\s\S]*<b>Renderer<\/b><em>TS<\/em>[\s\S]*<b>User Interface<\/b><em>TS \/ TSX<\/em>[\s\S]*React Context[\s\S]*<b>UI Plug-in Wrapper<\/b><em>TS<\/em><\/div><p>Manages plug-in lifecycle &amp; UI IPC<\/p><div class="process-box nested"><div class="process-heading"><b>UI Plug-in<\/b><em>HTML \/ CSS \/ JS<\/em><\/div><p>User-developed<\/p>/);
    assert.match(html, /class="process-box nested"><div class="process-heading"><b>Engine<\/b>/);
    assert.match(html, /class="process-box nested"><div class="process-heading"><b>User Interface<\/b><em>TS \/ TSX<\/em>/);
    for (const label of ['Engine Plug-in Wrapper, planned', 'UI Plug-in Wrapper, planned']) {
      assert.ok(html.includes(`class="process-box nested is-planned" role="group" aria-label="${label}"`));
    }
    assert.ok(html.indexOf('class="architecture"') < html.indexOf('A platform for creative tools'));
    assert.match(html, /href="#state"/);
    assert.doesNotMatch(architecture.sections.map(section => section.body).join(' '), /\bplanned\b|longer-term goals/i);
    assert.match(html, /Owns state, persistence &amp; native services/);
    assert.match(html, /Hosts the workspace and interface/);
  } finally {
    await server.close();
  }
});

test('primary pages omit breadcrumb categories without changing reference breadcrumbs', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  const previousLocation = globalThis.location;
  try {
    const { App } = await server.ssrLoadModule('/src/App.tsx');
    globalThis.location = { hash: '#overview' };
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(App)), /class="breadcrumb"/);
    for (const [id, title] of [['architecture', 'Architecture'],
      ['development', 'Core Features'], ['state', 'Project state']]) {
      globalThis.location = { hash: `#${id}` };
      const breadcrumb = renderToStaticMarkup(React.createElement(App)).match(/<div class="breadcrumb">.*?<\/div>/)[0];
      assert.match(breadcrumb, new RegExp(`<span>Documentation</span>.*<b>${title}</b>`));
      assert.doesNotMatch(breadcrumb, /Getting started|Reference/);
    }
    globalThis.location = { hash: '#engine' };
    const breadcrumb = renderToStaticMarkup(React.createElement(App)).match(/<div class="breadcrumb">.*?<\/div>/)[0];
    assert.match(breadcrumb, /<span>Reference<\/span>.*<b>Engine<\/b>/);
  } finally {
    globalThis.location = previousLocation;
    await server.close();
  }
});

test('Core Features groups the implemented feature guides', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  const previousLocation = globalThis.location;
  try {
    const { App, PrimaryNavigation, resolveRoute } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    const features = docs.filter(doc => doc.parent === 'development');
    assert.deepEqual(features.map(doc => doc.title), ['Application Management', 'Project Management', 'Panel Layout System', 'Console', 'Style & Theme Editor']);
    const application = features[0];
    assert.deepEqual(application.sections.map(section => section.title), ['Starting Fray', 'Application preferences', 'Restoring a session', 'Closing Fray', 'Keeping application settings']);
    assert.ok(application.sections.every(section => section.format === 'markdown' && section.body.length > 0));
    const headings = [
      ['Creating and opening projects', 'Project preferences', 'Closing and packaging', 'Protecting project data'],
      ['Working with panels', 'Fixed workspace', 'Canvas workspace', 'Saving and revisiting layouts'],
      ['Opening the Console', 'Reading activity', 'Searching, filtering and history', 'Selecting entries and notifications'],
      ['Opening the Style Editor', 'Previewing and editing buttons', 'Editing the stylesheet'],
    ];
    for (const [index, doc] of features.slice(1).entries()) {
      assert.deepEqual(doc.sections.map(section => section.title), headings[index]);
      assert.ok(doc.sections.every(section => section.format === 'markdown' && section.body.length > 0));
      globalThis.location = { hash: `#${doc.id}` };
      const html = renderToStaticMarkup(React.createElement(App));
      assert.ok(html.includes(`<h2>${headings[index][0]}</h2>`));
      assert.match(html, /On This Page/);
      assert.doesNotMatch(html, /This feature guide has not been written yet/);
    }
    const navigation = renderToStaticMarkup(React.createElement(PrimaryNavigation, { activeId: application.id }));
    assert.match(navigation, /aria-expanded="true" aria-controls="nav-core-features"/);
    for (const doc of features) assert.ok(navigation.includes(`href="#${doc.id}"`));
    assert.equal(resolveRoute('#development').id, 'development');
    globalThis.location = { hash: '#development' };
    const landing = renderToStaticMarkup(React.createElement(App));
    assert.match(landing, /<h1 class="reference-title">Core Features/);
    assert.match(landing, /<h2>About these guides<\/h2>/);
    assert.match(landing, /id="entries"><h2>Core features/);
    assert.match(landing, /href="#development\/entries">Core features/);
    globalThis.location = { hash: '#application-management' };
    const page = renderToStaticMarkup(React.createElement(App));
    assert.match(page, /href="#development">Core Features<\/a>/);
    assert.match(page, /<h2>Application preferences<\/h2>/);
    assert.doesNotMatch(page, /class="eyebrow"/);
  } finally {
    globalThis.location = previousLocation;
    await server.close();
  }
});

test('page navigation uses the sidebar titles for reference roots', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const server = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  const previousLocation = globalThis.location;
  try {
    const { App } = await server.ssrLoadModule('/src/App.tsx');
    const { docs } = await server.ssrLoadModule('/src/data.ts');
    for (const [id, label] of [['main', 'Main'], ['shared', 'Shared Infrastructure'], ['protocol', 'Protobuf']]) {
      const index = docs.findIndex(doc => doc.id === id);
      assert.ok(index > 0 && index < docs.length - 1);
      for (const [neighbor, direction] of [[docs[index - 1], 'Next'], [docs[index + 1], 'Previous']]) {
        globalThis.location = { hash: `#${neighbor.id}` };
        const html = renderToStaticMarkup(React.createElement(App));
        assert.ok(html.includes(`href="#${id}" aria-label="${direction}: ${label}"`), `${direction} link to ${id}`);
      }
    }
    const mainChild = docs.find(doc => doc.parent === 'main');
    globalThis.location = { hash: `#${mainChild.id}` };
    assert.match(renderToStaticMarkup(React.createElement(App)), /href="#main">Main<\/a>/);
  } finally {
    globalThis.location = previousLocation;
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
    for (const rootDoc of docs.filter((entry) => !entry.parent && entry.id !== 'overview')) {
      const rootHtml = renderToStaticMarkup(React.createElement(Reference, { doc: rootDoc }));
      assert.ok(!rootHtml.includes('class="eyebrow"'), `${rootDoc.title} must not have a title label`);
    }
    const child = docs.find((entry) => entry.parent && entry.kind);
    assert.ok(renderToStaticMarkup(React.createElement(Reference, { doc: child })).includes('class="eyebrow"'));
    globalThis.location = { hash: '#overview' };
    const overview = renderToStaticMarkup(React.createElement(App));
    assert.ok(!overview.includes('class="eyebrow"'));
    assert.doesNotMatch(overview, /Explore the reference|#overview\/explore|id="explore"/);
    assert.doesNotMatch(overview, /class="diagram process-model"|#overview\/architecture|On This Page/);
    assert.doesNotMatch(overview, /<footer>/);
    assert.doesNotMatch(overview, /class="pagination"/);
    assert.doesNotMatch(overview, /class="sidebar|aria-label="Toggle navigation"/);
    globalThis.location = { hash: '#architecture' };
    const architecture = renderToStaticMarkup(React.createElement(App));
    assert.match(architecture, /<footer>/);
    assert.match(architecture, /class="sidebar/);
    assert.match(architecture, /aria-label="Toggle navigation"/);
    const features = projectFeatures.flatMap((group) => group.features);
    const rewrite = features.find((feature) => feature.title === 'Rewrite the Engine, Main and Renderer process narratives (user-written)');
    assert.ok(rewrite && !rewrite.done, "The user's narrative rewrite must remain on the checklist");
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
    assert.match(app, /aria-label="Previous: [^"]+"/);
    assert.match(app, /aria-label="Next: [^"]+"/);
    assert.ok(app.includes('class="pagination-back-arrow"'));
    assert.doesNotMatch(app, /<small>(PREVIOUS|NEXT)<\/small>/);
    for (const group of projectFeatures) {
      const anchor = group.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      assert.ok(html.includes(`id="${anchor}"`));
      assert.ok(app.includes(`href="#state/${anchor}"`));
      assert.deepEqual(resolveRoute(`#state/${anchor}`), { id: 'state', anchor });
      const done = group.features.filter(feature => feature.done).length;
      assert.ok(html.includes(`aria-expanded="false" aria-controls="${anchor}-features"`));
      assert.ok(html.includes(`id="${anchor}-features" hidden=""`));
      assert.ok(html.includes(`aria-label="${group.title} features completed" max="${group.features.length || 1}" value="${done}"></progress><span>${done} / ${group.features.length}</span>`));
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
