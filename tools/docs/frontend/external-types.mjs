import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const requireFromDocs = createRequire(new URL('../package.json', import.meta.url));
const requireFromElectron = createRequire(new URL('../../../Electron/package.json', import.meta.url));
const ts = requireFromDocs('typescript');
const packages = new Map([
  ['typescript', path.dirname(requireFromDocs.resolve('typescript/package.json'))],
  ['@types/node', path.dirname(requireFromElectron.resolve('@types/node/package.json'))],
]);
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const modules = data.children.filter(child => child.name.startsWith('main/'));
if (!modules.length) throw new Error('TypeDoc output is missing Main modules');
const definitions = {};

/**
 * Collects definitions for external types referenced by Main modules.
 * @param value TypeDoc reflection or type to inspect.
 */
function collect(value) {
  if (!value || typeof value !== 'object') return;
  const target = value.type === 'reference' && value.target;
  if (target && typeof target === 'object' && packages.has(target.packageName)) {
    const root = packages.get(target.packageName);
    const file = path.resolve(root, target.packagePath);
    if (!file.startsWith(root + path.sep)) throw new Error(`Invalid declaration path: ${target.packagePath}`);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const name = target.qualifiedName.split('.').at(-1);
    /** @param node TypeScript declaration to inspect. */
    function find(node) {
      if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node))
          && node.name?.text === name) {
        const declaration = node.getText(source);
        const definition = ts.isTypeAliasDeclaration(node) ? declaration : declaration.slice(0, declaration.indexOf('{')).trim();
        const key = JSON.stringify(target);
        if (!(key in definitions) || ts.isClassDeclaration(node)) definitions[key] = definition;
      } else {
        ts.forEachChild(node, find);
      }
    }
    find(source);
  }
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) child.forEach(collect);
    else if (child && typeof child === 'object') collect(child);
  }
}
modules.forEach(collect);
process.stdout.write(JSON.stringify(definitions));
