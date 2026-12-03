import { readFileSync, writeFileSync } from 'node:fs';
const svg = readFileSync(new URL('./Logo.svg', import.meta.url), 'utf8').replace(/^\s*<\?xml[^?]*\?>\s*/, '');
if (!/<svg\b/.test(svg)) throw new Error('Logo.svg must contain an SVG');
writeFileSync(new URL('./src/logo.ts', import.meta.url), `// Generated from Logo.svg.\nexport const logo = ${JSON.stringify('data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'))};\n`);
