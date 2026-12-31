/**
 * Tree shaking: `package.json`'s `sideEffects` is `false`, and that is true
 * of every module: none runs anything at load, except the command's own
 * `if (import.meta.main)` start, which runs nothing when the module is
 * imported. Bun's runtime ignores the field, so no other suite can see it
 * being wrong: only a bundle can. Two things are checked:
 *
 * - **the field is true**: no `lib/` module has a statement that runs at
 *   load, read from each file's syntax tree;
 * - **the field takes effect**: an app importing one small export bundles
 *   to under {@link BOUND} and leaves out a module it does not use. The
 *   control plants a module that runs something at load into a copy of the
 *   package, re-exported from the root: with the field it is dropped, and
 *   without it the bundle keeps it.
 *
 * The package is a command and a server-side library, so the bundles target
 * Bun. Bytes are a correctness check here, not a benchmark.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import ts from "typescript";
import { z } from "zod";

const ROOT = resolve(import.meta.dir, "..");

/** A manifest's `sideEffects`: none, or the modules that have one. */
const SideEffects = z.union([z.boolean(), z.array(z.string())]);

/** The package's manifest, as published (every field kept, for the copies). */
const MANIFEST = z
  .looseObject({
    name: z.string(),
    files: z.array(z.string()),
    sideEffects: SideEffects.optional(),
  })
  .parse(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")));

/**
 * The most the one-export app may weigh, minified: `isBaseName` and the
 * list it reads (measured: under 300 bytes on Bun 1.5.0).
 */
const BOUND = 1024;

/** What the planted module prints at load. */
const PLANTED = "planted-side-effect";

/** The one-export app. */
const APP = `import { isBaseName } from "${MANIFEST.name}";\nexport const check = isBaseName;\n`;

/** Scratch space under `node_modules`, so dependencies resolve from it. */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return appDir(mkdtempSync(join(base, "tree-shaking-")));
})();

afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** Makes `dir` an app's package scope, so an import never self-references the package; returns it. */
function appDir(dir: string): string {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tree-shaking-app", private: true }),
  );
  return dir;
}

/**
 * A copy of the package as published, with `sideEffects` replaced and a
 * module that prints at load re-exported from the root; returns the app
 * directory beside it.
 */
function copyPackage(
  sideEffects: z.infer<typeof SideEffects> | undefined,
): string {
  const dir = appDir(mkdtempSync(join(WORK, "copy-")));
  const target = join(dir, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(target, { recursive: true });
  for (const entry of MANIFEST.files) {
    if (entry !== "dts" && existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
    }
  }
  writeFileSync(
    join(target, "lib", "planted.ts"),
    `console.log("${PLANTED}");\nexport const planted = 1;\n`,
  );
  writeFileSync(
    join(target, "lib", "index.ts"),
    `${readFileSync(join(target, "lib", "index.ts"), "utf8")}export { planted } from "./planted";\n`,
  );
  const { sideEffects: _published, ...rest } = MANIFEST;
  const manifest = sideEffects === undefined ? rest : { ...rest, sideEffects };
  writeFileSync(join(target, "package.json"), JSON.stringify(manifest));
  return dir;
}

/** Bundles `code`, written in `dir`, minified for Bun. */
async function bundle(dir: string, code: string): Promise<string> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    format: "esm",
    minify: true,
    throw: false,
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** Whether `statement` is the command's start, `if (import.meta.main) …`. */
function isMainGuard(statement: ts.Statement): boolean {
  return (
    ts.isIfStatement(statement) &&
    statement.expression.getText() === "import.meta.main"
  );
}

/** Whether `source` has a top-level statement that runs something at load. */
function runsAtLoad(source: string): boolean {
  return ts
    .createSourceFile(
      "m.ts",
      source.replace(/^#!.*/, ""),
      ts.ScriptTarget.Latest,
      true,
    )
    .statements.some(
      (statement) =>
        !isMainGuard(statement) &&
        (ts.isExpressionStatement(statement) ||
          ts.isIfStatement(statement) ||
          ts.isIterationStatement(statement, false) ||
          ts.isTryStatement(statement)),
    );
}

describe("sideEffects", () => {
  it("is false, and no module runs anything at load", async () => {
    const found: string[] = [];
    let files = 0;
    for await (const file of new Glob("**/*.ts").scan(join(ROOT, "lib"))) {
      files++;
      if (runsAtLoad(readFileSync(join(ROOT, "lib", file), "utf8"))) {
        found.push(`./lib/${file}`);
      }
    }
    expect(files).toBeGreaterThan(0);
    expect(found).toEqual([]);
    expect(MANIFEST.sideEffects).toBe(false);
  });

  it("negative control: the reader sees a statement that runs at load, and lets the command's start through", () => {
    expect(runsAtLoad("start();")).toBe(true);
    expect(runsAtLoad("if (process.env.X) start();")).toBe(true);
    expect(
      runsAtLoad("#!/usr/bin/env bun\nif (import.meta.main) start();"),
    ).toBe(false);
    expect(runsAtLoad("export const a = 1;\nexport function b() {}")).toBe(
      false,
    );
  });
});

describe("one export in a bundle", () => {
  it("weighs that export, not the package, and leaves out a module it does not use", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), APP);
    expect(code).toContain("nest");
    expect(code).not.toContain(PLANTED);
    expect(code.length).toBeLessThanOrEqual(BOUND);
  });

  it("negative control: without sideEffects the planted module stays", async () => {
    const code = await bundle(copyPackage(undefined), APP);
    expect(code).toContain(PLANTED);
  });
});
