/**
 * `create-bunnery` is @bunnery/create's command under the name
 * `bun create bunnery` looks for: the same answers, the same version, and
 * nothing to import.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, test } from "bun:test";
import { guardTarball } from "../../../scripts/pack-guard";
import { isCommandShim } from "../../../scripts/lib/shim";

const PACKAGE = resolve(import.meta.dir, "..");
const SHIM = join(PACKAGE, "lib/cli.ts");
const CREATE = resolve(PACKAGE, "../create/lib/cli.ts");
const scratch = mkdtempSync(join(tmpdir(), "create-bunnery-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The manifest at `path`. */
const manifestAt = (path: string) =>
  JSON.parse(readFileSync(path, "utf8")) as {
    version: string;
    bin?: Record<string, string>;
    exports?: unknown;
    dependencies?: Record<string, string>;
  };
const own = manifestAt(join(PACKAGE, "package.json"));
const create = manifestAt(resolve(PACKAGE, "../create/package.json"));

/** Runs `command` with `args` in a fresh folder with no terminal: its exit code and output. */
async function run(command: string, args: string[]) {
  const cwd = mkdtempSync(join(scratch, "run-"));
  const env: Record<string, string> = { NO_COLOR: "1" };
  for (const [key, value] of Object.entries(process.env))
    if (
      value !== undefined &&
      !["AGENT", "CLAUDECODE", "REPL_ID", "FORCE_COLOR"].includes(key)
    )
      env[key] = value;
  env.NO_COLOR = "1";
  const child = Bun.spawn([process.execPath, command, ...args], {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out: out + err };
}

describe("create-bunnery", () => {
  test("is a command shim: a bin and nothing to import", () => {
    expect(own.bin).toEqual({ "create-bunnery": "./lib/cli.ts" });
    expect(isCommandShim(own)).toBe(true);
    // The negative control: with exports it is a package, held to every check of one.
    expect(isCommandShim({ ...own, exports: { ".": "./lib/index.ts" } })).toBe(
      false,
    );
  });

  test("is released with @bunnery/create, at its version", () => {
    expect(own.version).toBe(create.version);
    expect(own.dependencies).toEqual({ "@bunnery/create": "workspace:^" });
  });

  test("answers as @bunnery/create's command does", async () => {
    for (const args of [
      ["--version"],
      ["--help"],
      ["app", "--colour"],
      ["app", "--dry-run"],
    ]) {
      const [shim, real] = await Promise.all([
        run(SHIM, args),
        run(CREATE, args),
      ]);
      expect(shim, args.join(" ")).toEqual(real);
    }
    const version = await run(SHIM, ["--version"]);
    expect(version).toEqual({ code: 0, out: `${create.version}\n` });
    // The negative control: a different argument is a different answer.
    expect(await run(SHIM, ["app", "--colour"])).not.toEqual(version);
  }, 30_000);

  test("makes the app", async () => {
    const made = await run(SHIM, [
      "app",
      "--yes",
      "--no-install",
      "--no-git",
      "--json",
    ]);
    const result = JSON.parse(made.out) as {
      ok: boolean;
      name: string;
      files: string[];
    };
    expect([made.code, result.ok, result.name]).toEqual([0, true, "app"]);
    expect(result.files).toContain("src/app.ts");
  });

  test("packs its command, its README and LICENSE, and names @bunnery/create at the release", async () => {
    const into = mkdtempSync(join(scratch, "pack-"));
    const packed = Bun.spawnSync(
      [
        "bun",
        "pm",
        "pack",
        "--ignore-scripts",
        "--quiet",
        "--destination",
        into,
      ],
      { cwd: PACKAGE },
    );
    expect(packed.exitCode, packed.stderr.toString()).toBe(0);
    const tarball = join(into, `create-bunnery-${own.version}.tgz`);
    const files = Bun.spawnSync(["tar", "-tzf", tarball])
      .stdout.toString()
      .trim()
      .split(/\r?\n/)
      .sort();
    expect(files).toEqual([
      "package/LICENSE",
      "package/README.md",
      "package/lib/cli.ts",
      "package/package.json",
    ]);
    // The pack guard: no workspace protocol left, and @bunnery/create named
    // at this release, as `bun scripts/publish.ts` checks it.
    const expected = {
      name: "create-bunnery",
      version: own.version,
      internal: ["@bunnery/create"],
    };
    expect(guardTarball(tarball, expected)).toEqual([]);
    // The negative control: another release is refused.
    expect(guardTarball(tarball, { ...expected, version: "0.0.1" })).toEqual([
      `version is ${own.version}, not 0.0.1`,
      `dependencies.@bunnery/create is ^${own.version}, not ^0.0.1`,
    ]);
  });
});
