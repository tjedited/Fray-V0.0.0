import { createRequire } from 'node:module';
import { Converter, ReflectionKind } from 'typedoc';

const ts = createRequire(new URL('../package.json', import.meta.url))('typescript');

/**
 * Includes non-exported top-level declarations from Main in the portal's TypeDoc output.
 * @param app TypeDoc application loading this plugin.
 */
export function load(app) {
  const pending = [];
  app.converter.on(Converter.EVENT_CREATE_DECLARATION, (context, reflection) => {
    if (reflection.kind !== ReflectionKind.Module || !reflection.name.startsWith('main/')) return;
    const source = context.program.getSourceFiles().find(file =>
      file.fileName.replaceAll('\\', '/').endsWith(`/Electron/${reflection.name}.ts`));
    if (!source) throw new Error(`Missing source for TypeDoc module ${reflection.name}`);
    const symbol = context.getSymbolAtLocation(source);
    if (!symbol) throw new Error(`Missing symbol for TypeDoc module ${reflection.name}`);
    const exported = new Set(context.checker.getExportsOfModule(symbol).map(item => context.resolveAliasedSymbol(item)));
    pending.push(() => {
      const scope = context.withScope(reflection);
      for (const statement of source.statements) {
        const nodes = ts.isVariableStatement(statement) ? statement.declarationList.declarations :
          ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
          ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) ? [statement] : [];
        for (const node of nodes) {
          if (!node.name || !ts.isIdentifier(node.name)) continue;
          const declaration = context.getSymbolAtLocation(node.name);
          if (declaration && !exported.has(declaration)) app.converter.convertSymbol(scope, declaration);
        }
      }
    });
  });
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => {
    for (const convert of pending) convert();
  });
}
