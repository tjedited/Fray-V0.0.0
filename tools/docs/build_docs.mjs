// Builds the pieces of Fray's documentation site that are not produced by Doxygen or TypeDoc:
// the message protocol reference (from Schemas/fray.proto), the test index, and the landing page.
// It also refreshes the generated test index inside README.md.
//
// Usage: node tools/docs/build_docs.mjs [--out docs-build] [--readme]
//   --out     Output directory (default docs-build).
//   --readme  Rewrite the generated block of README.md in place.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const markers = { start: '<!-- docs:tests:start -->', end: '<!-- docs:tests:end -->' };

/**
 * Escapes text for HTML.
 * @param {string} text Raw text.
 * @returns {string} Escaped text.
 */
function esc(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Parses the protocol file into enums and messages with their comments.
 * Handles top-level enums and messages, oneof blocks, reserved numbers and trailing comments.
 * @param {string} source Contents of fray.proto.
 * @returns {{ kind: 'enum' | 'message', name: string, doc: string, members: { name: string, type: string, number: string, doc: string, group: string }[] }[]} Declarations in file order.
 */
export function parseProto(source) {
  const declarations = [];
  let pending = [];
  let current = null;
  let group = '';
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('//')) { pending.push(line.replace(/^\/\/ ?/, '')); continue; }
    if (line === '') { if (!current) pending = []; continue; }
    const open = line.match(/^(enum|message)\s+(\w+)\s*\{/);
    if (open && !current) {
      current = { kind: open[1], name: open[2], doc: pending.join(' '), members: [] };
      pending = [];
      continue;
    }
    if (!current) { pending = []; continue; }
    const oneof = line.match(/^oneof\s+(\w+)\s*\{/);
    if (oneof) { group = oneof[1]; continue; }
    if (line === '}') {
      if (group) group = '';
      else { declarations.push(current); current = null; }
      pending = [];
      continue;
    }
    const slashes = line.indexOf('//');
    const trailing = slashes >= 0 ? line.slice(slashes + 2).trim() : '';
    const code = (slashes >= 0 ? line.slice(0, slashes) : line).trim();
    const enumValue = current.kind === 'enum' && code.match(/^(\w+)\s*=\s*(-?\d+)\s*;/);
    const field = current.kind === 'message' && code.match(/^((?:repeated\s+|optional\s+)?[\w.<>, ]+?)\s+(\w+)\s*=\s*(\d+)/);
    const doc = [...pending, trailing].filter(Boolean).join(' ');
    if (enumValue) current.members.push({ name: enumValue[1], type: '', number: enumValue[2], doc, group: '' });
    else if (field) current.members.push({ name: field[2], type: field[1], number: field[3], doc, group });
    else if (code.startsWith('reserved')) current.members.push({ name: 'reserved', type: '', number: code.replace(/^reserved\s*|;$/g, ''), doc: 'Never reuse.', group: '' });
    pending = [];
  }
  return declarations;
}

/**
 * Renders the protocol reference page body.
 * @param {ReturnType<typeof parseProto>} declarations Parsed declarations.
 * @returns {string} Body HTML.
 */
function protocolBody(declarations) {
  const known = new Set(declarations.map((item) => item.name));
  const typeCell = (type) => esc(type).replace(/[A-Za-z_]\w*/g, (word) => (known.has(word) ? `<a href="#${word}">${word}</a>` : word));
  const index = declarations.map((item) => `<a href="#${item.name}">${item.name}</a>`).join(' · ');
  const sections = declarations.map((item) => {
    const rows = item.members.map((member) => item.kind === 'enum'
      ? `<tr><td><code>${esc(member.name)}</code></td><td>${member.number}</td><td>${esc(member.doc)}</td></tr>`
      : `<tr><td><code>${esc(member.name)}</code></td><td><code>${typeCell(member.type)}</code>${member.group ? ` <small>(oneof ${esc(member.group)})</small>` : ''}</td><td>${member.number}</td><td>${esc(member.doc)}</td></tr>`).join('\n');
    const head = item.kind === 'enum'
      ? '<tr><th>Value</th><th>Number</th><th>Meaning</th></tr>'
      : '<tr><th>Field</th><th>Type</th><th>Number</th><th>Meaning</th></tr>';
    return `<section id="${item.name}"><h3>${item.kind} ${esc(item.name)}</h3><p>${esc(item.doc)}</p><table>${head}\n${rows}</table></section>`;
  }).join('\n');
  return `<h1>Message protocol</h1><p>Generated from <code>Schemas/fray.proto</code>. Every Fray process frames messages as a routing prefix, a <code>Header</code>, and a payload.</p><p>${index}</p>${sections}`;
}

/**
 * Lists the test files with how to run each.
 * @returns {{ name: string, kind: string, run: string }[]} Tests sorted by name.
 */
function listTests() {
  return readdirSync(join(root, 'tests'))
    .filter((file) => /_test\.(cpp|js)$/.test(file))
    .sort()
    .map((file) => file.endsWith('.js')
      ? { name: file, kind: 'Node', run: `node --experimental-strip-types --test tests/${file}` }
      : { name: file, kind: 'C++', run: 'build command in the README test section' });
}

/**
 * Renders the test index as a Markdown table.
 * @param {ReturnType<typeof listTests>} tests Tests to list.
 * @returns {string} Markdown table.
 */
function testsMarkdown(tests) {
  const rows = tests.map((test) => `| \`tests/${test.name}\` | ${test.kind} | ${test.kind === 'Node' ? `\`${test.run}\`` : test.run} |`);
  return ['| Test | Kind | How to run |', '| --- | --- | --- |', ...rows].join('\n');
}

/**
 * Renders the test index page body.
 * @param {ReturnType<typeof listTests>} tests Tests to list.
 * @returns {string} Body HTML.
 */
function testsBody(tests) {
  const rows = tests.map((test) => `<tr><td><code>tests/${esc(test.name)}</code></td><td>${test.kind}</td><td>${test.kind === 'Node' ? `<code>${esc(test.run)}</code>` : esc(test.run)}</td></tr>`).join('\n');
  return `<h1>Tests</h1><p>Every test in <code>tests/</code>.</p><table><tr><th>Test</th><th>Kind</th><th>How to run</th></tr>\n${rows}</table>`;
}

/**
 * Wraps a page body in the shared site layout.
 * @param {string} title Page title.
 * @param {string} body Body HTML.
 * @returns {string} Complete HTML document.
 */
function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Fray</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#e6e6e6;background:#141414}
a{color:#7fb2ff}table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}th,td{border:1px solid #333;padding:4px 8px;text-align:left;vertical-align:top}
code{font-family:ui-monospace,Menlo,monospace;font-size:13px}section{margin-top:2rem}nav{margin-bottom:1.5rem}
</style></head><body><nav><a href="index.html">Fray docs</a></nav>${body}</body></html>`;
}

/**
 * Replaces the generated block of the README.
 * @param {string} markdown Replacement block contents.
 * @returns {boolean} Whether the README changed.
 */
function updateReadme(markdown) {
  const path = join(root, 'README.md');
  const text = readFileSync(path, 'utf8');
  const start = text.indexOf(markers.start);
  const end = text.indexOf(markers.end);
  if (start < 0 || end < start) throw new Error(`README.md is missing the ${markers.start} / ${markers.end} markers.`);
  const next = `${text.slice(0, start + markers.start.length)}\n${markdown}\n${text.slice(end)}`;
  if (next === text) return false;
  writeFileSync(path, next);
  return true;
}

/** Writes the generated pages, and refreshes the README when asked. */
function main() {
  const args = process.argv.slice(2);
  const outDir = resolve(root, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'docs-build');
  const declarations = parseProto(readFileSync(join(root, 'Schemas', 'fray.proto'), 'utf8'));
  const tests = listTests();
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'protocol.html'), page('Message protocol', protocolBody(declarations)));
  writeFileSync(join(outDir, 'tests.html'), page('Tests', testsBody(tests)));
  const links = [
    ['cpp/index.html', 'Engine (C++) reference', 'Code-derived API entries, with descriptions in source comments or external reference files.'],
    ['ts/index.html', 'Electron (TypeScript) reference', 'Renderer and Main modules, from JSDoc comments.'],
    ['protocol.html', 'Message protocol', 'Every message, command and enum, from Schemas/fray.proto.'],
    ['tests.html', 'Tests', 'Every test and how to run it.'],
  ];
  writeFileSync(join(outDir, 'index.html'), page('Documentation',
    `<h1>Fray documentation</h1><p>Rebuilt automatically from the code on every push to main.</p><ul>${links.map(([href, title, text]) => `<li><a href="${href}"><strong>${esc(title)}</strong></a> — ${esc(text)}</li>`).join('')}</ul>`));
  if (args.includes('--readme')) console.log(updateReadme(testsMarkdown(tests)) ? 'README.md updated.' : 'README.md already up to date.');
  console.log(`Documentation pages written to ${outDir}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
