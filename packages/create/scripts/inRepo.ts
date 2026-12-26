/**
 * Apps made inside the repository, for the package's own checks: composed
 * into the gitignored `.compose/` folder, where `@bunnery/*` resolve to this
 * checkout's packages through the workspace, and type-checked against their
 * `lib/` sources (the repo's `@bunnery/source` condition) instead of the
 * built declarations a published app reads.
 */
import type { OptionSet } from "./sets";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { scaffold } from "../lib/scaffold";

/** The package's root. */
export const PACKAGE = resolve(import.meta.dir, "..");

/** The repository's root. */
export const REPO = resolve(PACKAGE, "../..");

/** Where the in-repo apps are made. */
export const COMPOSE = join(PACKAGE, ".compose");

/** bun-client's command, run from this checkout. */
export const BUN_CLIENT = join(REPO, "packages/client/lib/codegen/cli.ts");

/**
 * The app's `gen:client` (or with `check`, `check:client`) as this checkout
 * runs it: bun-client from the repository, with the tests' settings
 * preloaded as the app's script does.
 */
export function generateClient(check = false): string[] {
  return [
    "bun",
    "--preload=./test/setup.ts",
    BUN_CLIENT,
    "generate",
    "--module",
    "src/app.ts",
    "--export",
    "createApp",
    "--out",
    "src/client/api.gen.ts",
    ...(check ? ["--check"] : []),
  ];
}

/** The environment for a child `bun`: without the agent variables that change Bun's output, and with no `.env` of the caller's. */
export function childEnv(
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (["AGENT", "CLAUDECODE", "REPL_ID"].includes(key)) continue;
    env[key] = value;
  }
  return { ...env, NO_COLOR: "1", ...extra };
}

/** Makes `set`'s app in `<COMPOSE>/<folder>/<key>`, fresh, checked the repo's way; returns its directory. */
export async function composeInRepo(
  set: OptionSet,
  folder: string,
): Promise<string> {
  const directory = join(COMPOSE, folder, set.key);
  rmSync(directory, { recursive: true, force: true });
  await scaffold({
    directory,
    base: set.base,
    modules: set.modules,
    without: set.without,
  });
  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify(
      {
        extends: join(REPO, "tsconfig.base.json"),
        compilerOptions: { types: ["bun"] },
        include: ["src", "test"],
      },
      null,
      2,
    ),
  );
  return directory;
}

/** Runs `cmd` in `cwd`; resolves its exit code and output. */
export async function run(
  cmd: string[],
  cwd: string,
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(cmd, {
    cwd,
    env: childEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: stdout + stderr };
}
