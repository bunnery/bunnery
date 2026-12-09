/**
 * An app built on @bunnery/common runs as a `bun build --compile` executable,
 * with and without `--aot`, started from a directory with no `node_modules`
 * above it: the package loads nothing by a path computed at run time (routejs's
 * `Route` class, busboy's helpers), which such an executable cannot follow.
 *
 * The negative control builds the computed `require` @bunnery/common used
 * before (`fixtures/compiled-app/control.ts`) the same way, and it must fail.
 * About 10 s in all, most of it the `--aot` build.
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
      expect(out.trim()).toBe(
        JSON.stringify({
          hello: "hello ada",
          upload: { field: "v", size: 1024 },
        }),
      );
      expect(exitCode).toBe(0);
    }, 120_000);

    test(`${mode}: negative control, a computed require of route.mjs fails`, () => {
      const { exitCode, out } = run(build("control", aot));
      expect(exitCode).not.toBe(0);
      expect(out).toMatch(/Cannot (find|load) module|Cannot load/);
    }, 120_000);
  }
});
