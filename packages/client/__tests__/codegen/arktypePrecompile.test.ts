/**
 * `bun-client generate --arktype --arktype-precompile` against a real
 * `@ark/aot` and the arktype it pins, installed outside the workspace (the
 * workspace's arktype is 2): a scratch app beside the checkout,
 * `../_scratch/bunnery/bun-client-ark-aot/`, with `@ark/aot` 3.0.4 and
 * arktype 3.0.4, and this package linked in as `@bunnery/client`.
 *
 * - the compiled module needs `arktype/runtime` only, and names the two
 *   versions in its header;
 * - it accepts and rejects what the plain module does, and keeps its JSON
 *   Schema;
 * - `--check` is fresh, and stale once the versions recorded differ
 *   (control);
 * - it compiles under an app that preloads `@ark/aot`'s Bun plugin, which
 *   breaks loading `@ark/aot` in process (control);
 * - bundled, it leaves arktype's parser out (control: the plain module's
 *   bundle carries it), and is smaller.
 *
 * The install is reused between runs; without the network on a first run
 * the tests skip, visibly.
 */
import { cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { runCli } from "../../lib/codegen/index";

const PACKAGE = resolve(import.meta.dir, "..", "..");
const CHECKOUT = resolve(PACKAGE, "..", "..");
const APP = resolve(
  CHECKOUT,
  "..",
  "_scratch",
  "bunnery",
  "bun-client-ark-aot",
);
const FIXTURES = join(import.meta.dir, "fixtures");
/** The versions installed: @ark/aot 3.0.4 pins arktype 3.0.4. */
const VERSIONS = { aot: "3.0.4", arktype: "3.0.4" };

/** The installed version of `name` in the app, or `undefined`. */
async function installed(name: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(
      await readFile(join(APP, "node_modules", name, "package.json"), "utf8"),
    ) as { version?: string };
    return manifest.version;
  } catch {
    return undefined;
  }
}

/** Installs the scratch app when it is missing or other versions: why it could not, or `undefined`. */
async function prepare(): Promise<string | undefined> {
  await mkdir(APP, { recursive: true });
  if (
    (await installed("@ark/aot")) !== VERSIONS.aot ||
    (await installed("arktype")) !== VERSIONS.arktype
  ) {
    await writeFile(
      join(APP, "package.json"),
      JSON.stringify({
        name: "ark-aot-consumer",
        private: true,
        type: "module",
        dependencies: {
          "@ark/aot": VERSIONS.aot,
          arktype: VERSIONS.arktype,
        },
      }),
    );
    const install = Bun.spawnSync([process.execPath, "install"], {
      cwd: APP,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 120_000,
    });
    if (install.exitCode !== 0)
      return `bun install failed in ${APP}: ${install.stderr.toString().slice(0, 300)}`;
  }
  // This package, as the compiled module imports it.
  const link = join(APP, "node_modules", "@bunnery", "client");
  await mkdir(join(APP, "node_modules", "@bunnery"), { recursive: true });
  await rm(link, { recursive: true, force: true });
  await symlink(PACKAGE, link, "dir");
  return undefined;
}

const unprepared = await prepare().catch((error: unknown) => String(error));
if (unprepared !== undefined)
  console.warn(`arktypePrecompile.test.ts skipped: ${unprepared}`);

/** This run's folder in the app. */
const WORK = join(APP, `run-${process.pid}`);
afterAll(() => rm(WORK, { recursive: true, force: true }));

/** Runs the command in the app's folder: its status and output. */
async function run(
  ...argv: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    cwd: WORK,
    stdout: (text) => void (stdout += text),
    stderr: (text) => void (stderr += text),
  });
  return { code, stdout, stderr };
}

/** The corpus document's arguments, writing the map and the arktype module `arktype`. */
const corpus = (arktype: string, ...more: string[]) => [
  "generate",
  "--openapi",
  join(FIXTURES, "corpus.openapi.json"),
  "--out",
  "src/api.gen.ts",
  "--arktype",
  arktype,
  ...more,
];

describe.skipIf(unprepared !== undefined)("--arktype-precompile", () => {
  /** The first runs: the compiled module, then the plain one, from the corpus. */
  let compiledRun: Awaited<ReturnType<typeof run>>;
  let plainRun: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => {
    await mkdir(WORK, { recursive: true });
    compiledRun = await run(
      ...corpus("src/api.arktype.gen.ts", "--arktype-precompile"),
    );
    plainRun = await run(...corpus("src/plain.arktype.gen.ts"));
  }, 60_000);

  it("writes a module compiled by the app's @ark/aot, on arktype/runtime alone", async () => {
    expect(compiledRun.code).toBe(0);
    expect(compiledRun.stdout).toContain("wrote src/api.arktype.gen.ts");
    const code = await readFile(join(WORK, "src/api.arktype.gen.ts"), "utf8");
    expect(code).toContain(
      ` * Precompiled by @ark/aot ${VERSIONS.aot} for arktype ${VERSIONS.arktype}, the\n`,
    );
    expect(code).not.toContain("Written for arktype 2 or 3.");
    expect(code).toContain('import "arktype/runtime";');
    expect(code).not.toMatch(/from "arktype";|import "arktype";/);
    expect(code).not.toContain("type.raw(");
    // Control: the plain module, from the same document, parses at load.
    expect(plainRun.code).toBe(0);
    const plain = await readFile(
      join(WORK, "src/plain.arktype.gen.ts"),
      "utf8",
    );
    expect(plain).toContain("type.raw(");
    expect(plain).toContain('import { scope, type } from "arktype";');
  }, 60_000);

  it("accepts and rejects what the plain module does, and keeps its JSON Schema", async () => {
    type Module = Record<
      string,
      {
        allows: (value: unknown) => boolean;
        toJsonSchema: () => unknown;
        "~standard": { vendor: string };
      }
    >;
    const compiled = (await import(
      join(WORK, "src/api.arktype.gen.ts")
    )) as Module;
    const plain = (await import(
      join(WORK, "src/plain.arktype.gen.ts")
    )) as Module;
    const values: [name: string, value: unknown][] = [
      ["Tree", { id: "a", children: [{ id: "b", children: [] }] }],
      ["Tree", { id: "a", children: [{ id: 1, children: [] }] }],
      ["Tree", { id: "a" }],
      ["Json", { a: [1, "x", null, { b: true }] }],
      ["Json", { a: undefined }],
      ["Named", { name: "" }],
      ["Named", { name: "x" }],
      ["Problem", { type: "t", title: "t", code: "C" }],
      ["Problem", { type: "t", title: "t" }],
      ["Pet", { name: "x", kind: "cat", status: "active" }],
      ["Pet", { name: "x", kind: "cow", status: "active" }],
      ["Pet", { name: "x", kind: "cat", status: "active", position: [1, 2] }],
      ["Pet", { name: "x", kind: "cat", status: "active", position: [1] }],
    ];
    const verdicts = values.map(([name, value]) => [
      name,
      compiled[name].allows(value),
    ]);
    expect(verdicts).toEqual(
      values.map(([name, value]) => [name, plain[name].allows(value)]),
    );
    // Both answers occur: the corpus checks something.
    expect(new Set(verdicts.map(([, verdict]) => verdict))).toEqual(
      new Set([true, false]),
    );
    expect(compiled.Named["~standard"].vendor).toBe("arktype");
    expect(compiled.Named.toJsonSchema()).toEqual(plain.Named.toJsonSchema());
  }, 60_000);

  it("--check is fresh; a module compiled with other versions is stale (control)", async () => {
    const args = corpus("src/api.arktype.gen.ts", "--arktype-precompile");
    const fresh = await run(...args, "--check");
    expect(fresh.code).toBe(0);
    expect(fresh.stdout).toContain("src/api.arktype.gen.ts is up to date");
    // As an earlier @ark/aot would have written it.
    const file = join(WORK, "src/api.arktype.gen.ts");
    const code = await readFile(file, "utf8");
    await writeFile(
      file,
      code.replace(
        `@ark/aot ${VERSIONS.aot} for arktype ${VERSIONS.arktype}`,
        "@ark/aot 3.0.3 for arktype 3.0.3",
      ),
    );
    const stale = await run(...args, "--check");
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain("src/api.arktype.gen.ts is stale");
    await writeFile(file, code);
  }, 60_000);

  it("compiles under an app that preloads @ark/aot's Bun plugin (control: under it, @ark/aot cannot load in process)", async () => {
    const app = join(WORK, "preloaded");
    await mkdir(app, { recursive: true });
    await mkdir(WORK, { recursive: true });
    await writeFile(
      join(app, "preload.ts"),
      'import { precompile } from "@ark/aot/bun";\nBun.plugin(precompile());\n',
    );
    await writeFile(join(app, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
    const bun = (...argv: string[]) => {
      const result = Bun.spawnSync([process.execPath, ...argv], {
        cwd: app,
        stdout: "pipe",
        stderr: "pipe",
      });
      return {
        code: result.exitCode,
        output: `${result.stdout.toString()}${result.stderr.toString()}`,
      };
    };
    // Control: the preload answers `import "arktype"` with its runtime,
    // which @ark/aot itself cannot load on.
    await writeFile(join(app, "load.ts"), 'await import("@ark/aot");\n');
    const loaded = bun("load.ts");
    expect(loaded.code).not.toBe(0);
    expect(loaded.output).toContain("Export named 'ark' not found");
    // @bunnery/client as an install has it: a copy under node_modules, which the
    // plugin leaves alone (it compiles every other module the app loads).
    const installed = join(app, "node_modules", "@bunnery", "client");
    await cp(join(PACKAGE, "lib"), join(installed, "lib"), {
      recursive: true,
    });
    await cp(join(PACKAGE, "package.json"), join(installed, "package.json"));
    // …and its one dependency, @bunnery/contract, beside it.
    const contract = join(app, "node_modules", "@bunnery", "contract");
    const contractSource = join(PACKAGE, "..", "contract");
    await cp(join(contractSource, "lib"), join(contract, "lib"), {
      recursive: true,
    });
    await cp(
      join(contractSource, "package.json"),
      join(contract, "package.json"),
    );
    const generated = bun(
      join(installed, "lib", "codegen", "cli.ts"),
      ...corpus("api.arktype.gen.ts", "--arktype-precompile").slice(0, 4),
      "api.gen.ts",
      "--arktype",
      "api.arktype.gen.ts",
      "--arktype-precompile",
    );
    expect(generated).toEqual({
      code: 0,
      output: expect.stringContaining("wrote api.arktype.gen.ts"),
    });
    // The same file as without the preload.
    await mkdir(join(WORK, "plain-app"), { recursive: true });
    const reference = await run(
      ...corpus("plain-app/api.arktype.gen.ts", "--arktype-precompile")
        .slice(0, 4)
        .concat([
          "plain-app/api.gen.ts",
          "--arktype",
          "plain-app/api.arktype.gen.ts",
          "--arktype-precompile",
        ]),
    );
    expect(reference.code).toBe(0);
    expect(await readFile(join(app, "api.arktype.gen.ts"), "utf8")).toBe(
      await readFile(join(WORK, "plain-app/api.arktype.gen.ts"), "utf8"),
    );
  }, 60_000);

  it("bundled, it leaves arktype's parser out (control: the plain module's bundle carries it)", async () => {
    const sizes: Record<string, number> = {};
    for (const name of ["api", "plain"]) {
      const entry = join(WORK, `entry-${name}.ts`);
      await writeFile(
        entry,
        `import { Tree } from "./src/${name}.arktype.gen";\nconsole.log(Tree.allows({ id: "a", children: [] }));\n`,
      );
      const built = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        minify: true,
      });
      expect(built.success).toBe(true);
      const code = await built.outputs[0].text();
      sizes[name] = code.length;
      // A message only arktype's parser writes.
      expect({ name, parser: code.includes("is unresolvable") }).toEqual({
        name,
        parser: name === "plain",
      });
    }
    // Measured on the corpus: about 87 KB against about 380 KB.
    expect(sizes.api).toBeLessThan(sizes.plain / 2);
  }, 60_000);
});
