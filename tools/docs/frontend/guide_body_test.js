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
