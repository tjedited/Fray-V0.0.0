import ts from 'typescript';
import { Converter, ReflectionKind } from 'typedoc';

// Internal coverage is expanded module by module as their documentation is reviewed.
const reviewedModules = new Set(['main/thread_manager']);

/**
 * Includes non-exported top-level types from reviewed modules in the portal's TypeDoc output.
 * @param app TypeDoc application loading this plugin.
 */
export function load(app) {
  const pending = [];
  app.converter.on(Converter.EVENT_CREATE_DECLARATION, (context, reflection) => {
    if (reflection.kind !== ReflectionKind.Module || !reviewedModules.has(reflection.name)) return;
    const source = context.program.getSourceFiles().find(file =>
      file.fileName.replaceAll('\\', '/').endsWith(`/Electron/${reflection.name}.ts`));
    if (!source) throw new Error(`Missing source for TypeDoc module ${reflection.name}`);
    const symbol = context.getSymbolAtLocation(source);
    if (!symbol) throw new Error(`Missing symbol for TypeDoc module ${reflection.name}`);
    const exported = new Set(context.checker.getExportsOfModule(symbol).map(item => context.resolveAliasedSymbol(item)));
    pending.push(() => {
      const scope = context.withScope(reflection);
      for (const statement of source.statements) {
        if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) continue;
        const declaration = context.getSymbolAtLocation(statement.name);
        if (declaration && !exported.has(declaration)) app.converter.convertSymbol(scope, declaration);
      }
    });
  });
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => {
    for (const convert of pending) convert();
  });
}
