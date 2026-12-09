/**
 * The management API's documents work in an executable built with
 * `bun build --compile`, started from a directory with no `node_modules`
 * above it: their default `info.version` comes from the package's
 * `package.json`, which must be bundled, not looked up at run time.
 *
 * The negative control builds the `import.meta.require` the package used
 * before (`fixtures/compiled-docs/control.ts`), and it must fail. About a
 * second in all.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import process from "node:process";

const packageDir = join(import.meta.dir, "..", "..");
const fixtures = join(import.meta.dir, "..", "fixtures", "compiled-docs");
const work = mkdtempSync(join(os.tmpdir(), "bunnery-jobs-compile-"));
const { version } = JSON.parse(
  readFileSync(join(packageDir, "package.json"), "utf8"),
) as { version: string };

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** Builds `fixture` with `bun build --compile`, then runs it from `work`. */
function buildAndRun(fixture: string): { exitCode: number; out: string } {
  const outfile = join(work, fixture);
  const built = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      join(fixtures, `${fixture}.ts`),
      "--outfile",
      outfile,
    ],
    { cwd: packageDir, stdout: "pipe", stderr: "pipe" },
  );
  expect(built.exitCode, built.stderr.toString()).toBe(0);
  const ran = Bun.spawnSync([outfile], {
    cwd: work,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  return {
    exitCode: ran.exitCode ?? -1,
    out: `${ran.stdout.toString()}${ran.stderr.toString()}`,
  };
}

describe("the management API in a compiled executable", () => {
  test("serves both documents with the package version", () => {
    const { exitCode, out } = buildAndRun("app");
    expect(out.trim()).toBe(
      JSON.stringify([
        [200, version],
        [200, version],
      ]),
    );
    expect(exitCode).toBe(0);
  }, 60_000);

  test("negative control: import.meta.require of package.json fails", () => {
    const { exitCode, out } = buildAndRun("control");
    expect(exitCode).not.toBe(0);
    expect(out).toContain("Cannot find module");
  }, 60_000);
});
