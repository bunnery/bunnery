/**
 * Apps made from this checkout, for the package's own checks: composed
 * beside the checkout, in `<checkout>/../_scratch/bunnery/create-compose/`,
 * with the repository's `node_modules` linked in, so `@bunnery/*` resolve to
 * this checkout's packages and are type-checked against their `lib/` sources
 * (the repo's `@bunnery/source` condition) instead of the built declarations
 * a published app reads. Outside the repository, because `bun fmt` skips
 * what a `.gitignore` above it lists: an app made in a gitignored folder of
 * the checkout had a format check that checked nothing.
 */
import type { OptionSet } from "./sets";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { scaffold } from "../lib/scaffold";
import { z } from "zod";

/** The part of an app's `package.json` read here: its scripts. */
const Scripts = z.object({ scripts: z.record(z.string(), z.string()) });

/** The package's root. */
export const PACKAGE = resolve(import.meta.dir, "..");

/** The repository's root. */
export const REPO = resolve(PACKAGE, "../..");

/** Where the composed apps are made: beside the checkout, under no `.gitignore` of the repository's. */
export const COMPOSE_ROOT = resolve(REPO, "../_scratch/bunnery/create-compose");

/** This process's own folder under {@link COMPOSE_ROOT}, so two runs never share one. */
export const COMPOSE = join(COMPOSE_ROOT, `run-${process.pid}`);

/** Removes everything this process composed. */
export function removeComposed(): void {
  rmSync(COMPOSE, { recursive: true, force: true });
}

/** The `bun-client` command, run from this checkout. */
export const BUN_CLIENT = join(REPO, "packages/client/lib/codegen/cli.ts");

/** How every app's `gen:client` begins, up to the generator's own arguments. */
const GENERATOR_PREFIX =
  "BUN_OPTIONS=--preload=./test/setup.ts bun-client generate ";

/**
 * The `gen:client` (or with `check`, `check:client`) of the app in `app`, as
 * this checkout runs it: `bun-client` from the repository, with the tests'
 * settings preloaded as the app's script does, and the script's own
 * arguments.
 */
export function generateClient(app: string, check = false): string[] {
  const manifest = Scripts.parse(
    JSON.parse(readFileSync(join(app, "package.json"), "utf8")),
  );
  const script = manifest.scripts[check ? "check:client" : "gen:client"] ?? "";
  if (!script.startsWith(GENERATOR_PREFIX))
    throw new Error(
      `${app}: its gen:client does not start "${GENERATOR_PREFIX}"`,
    );
  return [
    "bun",
    "--preload=./test/setup.ts",
    BUN_CLIENT,
    "generate",
    ...script.slice(GENERATOR_PREFIX.length).split(" "),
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

/** Makes `set`'s app in `<COMPOSE>/<folder>/<key>`, fresh, checked the repo's way; returns its directory. {@link removeComposed} removes it. */
export async function composeInRepo(
  set: OptionSet,
  folder: string,
): Promise<string> {
  const directory = join(COMPOSE, folder, set.key);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(join(COMPOSE, folder), { recursive: true });
  await scaffold({
    directory,
    base: set.base,
    modules: set.modules,
    without: set.without,
  });
  // Written as `bun fmt` writes it, since the app's format check reads it.
  writeFileSync(
    join(directory, "tsconfig.json"),
    `{
  "extends": ${JSON.stringify(join(REPO, "tsconfig.base.json"))},
  "compilerOptions": {
    "types": ["bun"]
  },
  "include": ["src", "test"]
}
`,
  );
  // The repository's packages, as the workspace resolves them.
  symlinkSync(join(REPO, "node_modules"), join(directory, "node_modules"));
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
