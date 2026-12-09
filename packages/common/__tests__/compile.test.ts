/**
 * An app built on @bunnery/common runs as a `bun build --compile` executable,
 * with and without `--aot`, started from a directory with no `node_modules`
 * above it: the package loads nothing by a path computed at run time (routejs's
 * `Route` class, busboy's helpers), which such an executable cannot follow.
 *
 * The negative control builds the computed `require` @bunnery/common used
 * before (`fixtures/compiled-app/control.ts`) the same way, and it must fail.
 * `bun check --aot` reports no file the executable would miss
 * (`TS100099`) for the app, and does for the control.
 * About 15 s in all, most of it the `--aot` build.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

const fixtures = join(import.meta.dir, "fixtures", "compiled-app");
const work = mkdtempSync(join(os.tmpdir(), "bunnery-compile-"));

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** Whether any directory from `dir` up holds a `node_modules`. */
function hasNodeModulesAbove(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, "node_modules"))) {
      return true;
    }
    if (dirname(at) === at) {
      return false;
    }
  }
}

/** Builds `fixture` into an executable; returns its path. */
function build(fixture: string, aot: boolean): string {
  const outfile = join(work, `${fixture}${aot ? "-aot" : ""}`);
  const result = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      ...(aot ? ["--aot"] : []),
      join(fixtures, `${fixture}.ts`),
      "--outfile",
      outfile,
    ],
    { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" },
  );
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return outfile;
}

/** Runs an executable from the work directory. */
function run(executable: string): { exitCode: number; out: string } {
  const result = Bun.spawnSync([executable], {
    cwd: work,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  return {
    exitCode: result.exitCode ?? -1,
    out: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

describe("a compiled app", () => {
  test("runs where no node_modules can be found", () => {
    expect(hasNodeModulesAbove(work)).toBe(false);
  });

  for (const aot of [false, true]) {
    const mode = aot ? "bun build --compile --aot" : "bun build --compile";

    test(`${mode}: starts, serves a route and a multipart upload`, () => {
      const { exitCode, out } = run(build("app", aot));
      expect(JSON.parse(out.trim())).toEqual({
        hello: "hello ada",
        upload: { field: "v", size: 1024 },
        // The deprecated path loads without throwing: unresolved (`""`) in a
        // plain executable, a path inside the executable's own file system
        // with `--aot`, which bundles the package.
        routeModulePath: aot
          ? expect.stringMatching(/\$bunfs.*route\.mjs$/)
          : "",
      });
      expect(exitCode).toBe(0);
    }, 120_000);

    test(`${mode}: negative control, a computed require of route.mjs fails`, () => {
      const { exitCode, out } = run(build("control", aot));
      expect(exitCode).not.toBe(0);
      expect(out).toMatch(/Cannot (find|load) module|Cannot load/);
    }, 120_000);
  }
});

/** `bun check --aot` on `fixture`: the `TS100099` lines it prints. */
function missingFileWarnings(fixture: string): string[] {
  const env = { ...process.env };
  // These switch the checker's output to a format for agents.
  delete env.AGENT;
  delete env.CLAUDECODE;
  delete env.REPL_ID;
  const result = Bun.spawnSync(
    [
      process.execPath,
      "check",
      "--aot",
      join("__tests__", "fixtures", "compiled-app", `${fixture}.ts`),
    ],
    { cwd: join(import.meta.dir, ".."), env, stdout: "pipe", stderr: "pipe" },
  );
  return `${result.stdout.toString()}${result.stderr.toString()}`
    .split("\n")
    .filter((line) => line.includes("TS100099"));
}

describe("bun check --aot", () => {
  test("names no file the executable would miss", () => {
    expect(missingFileWarnings("app")).toEqual([]);
  }, 60_000);

  test("negative control: the computed path of route.mjs is named", () => {
    expect(missingFileWarnings("control")).toEqual([
      expect.stringContaining("TS100099"),
    ]);
  }, 60_000);
});
