/**
 * The import graph of a browser-safe entry, for the tests that keep it
 * free of server modules: every runtime import reachable from the entry,
 * type-only imports skipped.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

/** The package's root. */
export const PACKAGE_ROOT = resolve(import.meta.dir, "..");

const ROOT = PACKAGE_ROOT;

/** Every runtime import reachable from `entry`: `[from, specifier]`. */
export function runtimeImports(
  entry: string,
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
) {
  const found: [string, string][] = [];
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = ts.createSourceFile(
      file,
      read(file),
      ts.ScriptTarget.Latest,
    );
    for (const statement of source.statements) {
      const typeOnly =
        (ts.isImportDeclaration(statement) &&
          statement.importClause?.isTypeOnly === true) ||
        (ts.isExportDeclaration(statement) && statement.isTypeOnly);
      if (!(
        ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
      ))
        continue;
      const specifier = statement.moduleSpecifier;
      if (specifier === undefined || !ts.isStringLiteral(specifier) || typeOnly)
        continue;
      const text = specifier.text;
      if (text.startsWith(".")) {
        walk(join(dirname(file), text.endsWith(".ts") ? text : `${text}.ts`));
      } else {
        found.push([file.slice(ROOT.length + 1), text]);
      }
    }
  };
  walk(entry);
  return { found, files: [...seen].map((file) => file.slice(ROOT.length + 1)) };
}
