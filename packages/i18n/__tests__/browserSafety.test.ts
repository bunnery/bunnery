/**
 * Entry isolation: what each public entry loads at run time.
 *
 * Every entry of `entries.ts` is walked through its static import graph
 * (`Bun.Transpiler.scanImports`, so type-only imports, which never load, are
 * not followed): a browser entry reaches no `node:*` or `bun` module, and
 * every entry reaches no package outside this one but the peers its row
 * names. A browser entry is also bundled for a browser and searched for
 * server code. The negative controls plant each kind of import and show the
 * walk and the search catch it.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { ENTRIES } from "./entries";

const ROOT = resolve(import.meta.dir, "..");

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

/** A module's run-time imports, resolved: own files by path, packages by name. */
function importsOf(file: string): { files: string[]; specifiers: string[] } {
  const text = readFileSync(file, "utf8").replace(/^#!.*/, "");
  const files: string[] = [];
  const specifiers: string[] = [];
  const transpiler = file.endsWith(".tsx") ? transpilers.tsx : transpilers.ts;
  for (const { path } of transpiler.scanImports(text)) {
    if (!path.startsWith(".") && !path.startsWith("/")) {
      specifiers.push(path);
      continue;
    }
    const base = resolve(dirname(file), path);
    const found = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), base]
      .filter((candidate) => existsSync(candidate))
      .find((candidate) => statSync(candidate).isFile());
    if (found === undefined) throw new Error(`${file}: cannot resolve ${path}`);
    files.push(found);
  }
  return { files, specifiers };
}

/** Every module `entry` reaches at run time, and every outside specifier they import. */
function walk(entry: string): { modules: string[]; outside: string[] } {
  const seen = new Set<string>();
  const outside = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const { files, specifiers } = importsOf(file);
    queue.push(...files);
    for (const specifier of specifiers) outside.add(specifier);
  }
  return {
    modules: [...seen].map((file) => relative(ROOT, file)).sort(),
    outside: [...outside].sort(),
  };
}

/** What is wrong with what `entry` reaches, by its row's rules. */
function isolationProblems(
  outside: readonly string[],
  row: { browser: boolean; peers: readonly string[] },
): string[] {
  return outside.flatMap((specifier) => {
    if (
      specifier.startsWith("node:") ||
      specifier === "bun" ||
      specifier.startsWith("bun:")
    ) {
      return row.browser ? [`a browser entry imports ${specifier}`] : [];
    }
    const allowed = row.peers.some(
      (peer) => specifier === peer || specifier.startsWith(`${peer}/`),
    );
    return allowed ? [] : [`imports ${specifier}, which its row does not name`];
  });
}

/** Text only server code contains. */
const SERVER_MARKERS: readonly RegExp[] = [
  /["'`](?:node|bun):[\w/]+["'`]/,
  /\bimport\.meta\.(?:require|dir|path)\b/,
  /\bBun\.\w+/,
  /\bprocess\.(?:env|platform|versions|cwd|nextTick)\b/,
  /\brequire\(/,
  /\bBuffer\.(?:from|alloc|concat|isBuffer)\b/,
  /@bunnery\/common/,
];

/** The server markers found in `code`, as their sources. */
function serverMarkersIn(code: string): string[] {
  return SERVER_MARKERS.filter((marker) => marker.test(code)).map(
    (m) => m.source,
  );
}

/** Bundles `entry` for a browser, unminified (identifiers survive for the search), with its peers left out. */
async function browserBundle(
  entry: string,
  peers: readonly string[],
): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    minify: false,
    throw: false,
    external: [...peers],
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** Scratch space for the planted modules, outside `lib/`, so no other guard reads them. */
const PLANTS = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "isolation-"));
})();
afterAll(() => rmSync(PLANTS, { recursive: true, force: true }));

describe("each public entry", () => {
  for (const row of ENTRIES) {
    it(`${row.key} reaches only what its row allows`, () => {
      const { modules, outside } = walk(join(ROOT, row.file));
      expect(modules).toContain(row.file);
      expect(isolationProblems(outside, row)).toEqual([]);
    });

    if (row.browser) {
      it(`${row.key} bundles for a browser with no server code`, async () => {
        const code = await browserBundle(join(ROOT, row.file), row.peers);
        expect(serverMarkersIn(code)).toEqual([]);
      }, 30_000);
    }
  }
});

describe("negative controls", () => {
  it("a planted node:, bun or undeclared import is caught by the walk", () => {
    const entry = join(PLANTS, "entry.ts");
    writeFileSync(
      entry,
      `import "./inner";\nimport { canonicalLocale } from "${join(ROOT, "lib/core/locale")}";\nexport const x = canonicalLocale;\n`,
    );
    writeFileSync(
      join(PLANTS, "inner.ts"),
      'import { readFileSync } from "node:fs";\nimport "bun";\nimport "left-pad";\nexport const y = readFileSync;\n',
    );
    const { modules, outside } = walk(entry);
    expect(modules).toContain("lib/core/locale.ts");
    expect(
      isolationProblems(outside, { browser: true, peers: [] }).sort(),
    ).toEqual([
      "a browser entry imports bun",
      "a browser entry imports node:fs",
      "imports left-pad, which its row does not name",
    ]);
    // The same imports are allowed on a server entry, but for the undeclared package.
    expect(isolationProblems(outside, { browser: false, peers: [] })).toEqual([
      "imports left-pad, which its row does not name",
    ]);
  });

  it("server code in a browser bundle is caught by the search", async () => {
    const entry = join(PLANTS, "server.ts");
    writeFileSync(
      entry,
      "export const where = (): string | undefined => process.env.HOME;\nexport const run = (): unknown => Bun.version;\n",
    );
    const code = await browserBundle(entry, []);
    expect(serverMarkersIn(code).length).toBeGreaterThan(0);
  }, 30_000);
});
