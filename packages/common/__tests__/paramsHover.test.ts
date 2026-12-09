/**
 * What an editor shows when you point at `req.params`.
 *
 * The params a path gives are computed by a chain of helper types, then
 * flattened by `Prettify` so that a hover reads as one object. A plain mapped
 * type was not enough: TypeScript kept the alias, and a hover on
 * `req.params` read `Prettify<{ list: string; } & {} & {} & {}>`. This asks
 * the TypeScript language service, the one editors use, for the hover text
 * itself.
 */
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "..");
const FILE = join(ROOT, "__tests__", "__hover_probe__.ts");

/** The hover an editor shows at the last `marker` in `source`. */
function hoverAt(source: string, marker: string): string {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    customConditions: ["@bunnery/source"],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["bun"],
    typeRoots: [join(ROOT, "..", "..", "node_modules", "@types")],
  };
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [FILE],
    getScriptVersion: () => "1",
    getScriptSnapshot: (name) => {
      if (name === FILE) return ts.ScriptSnapshot.fromString(source);
      const text = ts.sys.readFile(name);
      return text === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => ROOT,
    getDefaultLibFileName: (settings) => ts.getDefaultLibFilePath(settings),
    fileExists: (name) => name === FILE || ts.sys.fileExists(name),
    readFile: (name) => (name === FILE ? source : ts.sys.readFile(name)),
    readDirectory: (...args) => ts.sys.readDirectory(...args),
    directoryExists: (name) => ts.sys.directoryExists(name),
    getDirectories: (name) => ts.sys.getDirectories(name),
  };
  const service = ts.createLanguageService(host);
  const info = service.getQuickInfoAtPosition(FILE, source.lastIndexOf(marker));
  return ts.displayPartsToString(info?.displayParts).replace(/\s+/g, " ");
}

const PROBE = `
import { BunRouter } from "../lib/index";
const router = new BunRouter();
router.get("/lists/:list/files{/*path}", (req) => {
  req.params;
});
`;

describe("pointing at req.params", () => {
  test("shows the params as one object, not the helper type", () => {
    const hover = hoverAt(PROBE, "params;");
    expect(hover).toEndWith(
      ".params: { list: string; path?: string[] | undefined; }",
    );
    expect(hover).not.toContain("Prettify");
  }, 30_000);
});
