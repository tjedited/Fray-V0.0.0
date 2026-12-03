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
