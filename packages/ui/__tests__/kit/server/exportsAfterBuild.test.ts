/**
 * `bun scripts/build.ts --exports` (the `build:types` script) after a page
 * build into the same folder leaves that build usable: every file its
 * manifest lists still has the bytes the manifest's integrity records. Before
 * the fix the exports build, which has no source maps, wrote the mount
 * module's chunks over the page build's, and `jobsUi()` refused the folder.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PACKAGE = join(import.meta.dir, "../../..");
const out = mkdtempSync(join(tmpdir(), "bun-ui-exports-"));

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** Runs the build script with `args`, and fails with its output when it fails. */
function build(args: string[]): void {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "scripts/build.ts",
      "--ui",
      "auth",
      "--out",
      out,
      ...args,
    ],
    { cwd: PACKAGE, stdout: "pipe", stderr: "pipe" },
  );
  expect(
    result.exitCode,
    `${result.stdout.toString()}${result.stderr.toString()}`,
  ).toBe(0);
}

/** The manifest's files whose bytes do not match their recorded integrity. */
function mismatched(): string[] {
  const manifest = JSON.parse(
    readFileSync(join(out, "manifest.json"), "utf8"),
  ) as { files: Record<string, { integrity: string }> };
  return Object.entries(manifest.files)
    .filter(([name, file]) => {
      const bytes = readFileSync(join(out, "assets", name));
      const digest = new Bun.CryptoHasher("sha384")
        .update(bytes)
        .digest("base64");
      return `sha384-${digest}` !== file.integrity;
    })
    .map(([name]) => name);
}

describe("scripts/build.ts --exports after a page build", () => {
  it("leaves every file the page build's manifest records unchanged", () => {
    build([]);
    expect(mismatched(), "after the page build").toEqual([]);
    build(["--exports"]);
    expect(mismatched(), "after --exports").toEqual([]);
  }, 120_000);
});
