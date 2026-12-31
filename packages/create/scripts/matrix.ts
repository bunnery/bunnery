#!/usr/bin/env bun
/**
 * The scaffold matrix: each option set's app made by the real command, as
 * a user makes it, from this checkout's packages packed and served by a
 * local registry, then held to its own scripts and started.
 *
 * For each set, in `<dir>/<key>/` with a home of its own (so nothing comes
 * from the machine's caches or settings):
 *
 * 1. `bun create bunnery app --yes --no-git <the set's options>`, which
 *    installs the app and generates its typed client's map (Bun runs the
 *    `create-bunnery` shim for it);
 * 2. `bun run typecheck`, `lint`, `format:check`, `test`, `check:client`;
 * 3. the app's `start` script's file (`bun src/server.ts`, or
 *    `src/main.ts` on the nest base) on `PORT=0`: `GET /health` answers 200,
 *    and the server exits within 5 s of a SIGTERM: with 0, or on the nest
 *    base by that signal, which Nest sends itself again once its shutdown
 *    hooks have run. Windows has no SIGTERM (a kill there ends the process
 *    at once, and no handler runs), so there the server is stopped and the
 *    graceful stop is reported skipped, by name. A set whose app requires a secret (auth's
 *    `BETTER_AUTH_SECRET`, encryption's `ENCRYPTION_PRIVATE_KEYS`) is
 *    started once without it, which must be refused, then with one made for
 *    the run: the secret as `openssl rand -base64 48` makes one, the keys by
 *    the app's own `bunx @bunnery/encryption keygen`.
 *
 * The first set also runs the negative controls: a type error and a lint
 * error planted in its app must each fail their step. And it checks the
 * other name: `bun create @bunnery` (@bunnery/create itself) must plan the
 * same app as `bun create bunnery`.
 *
 * ```bash
 * bun scripts/matrix.ts                 # the per-change sets
 * bun scripts/matrix.ts --all           # every set
 * bun scripts/matrix.ts --set common    # named sets
 * bun scripts/matrix.ts --dir <folder>  # default: ../_scratch/bunnery/create-matrix beside the checkout
 * ```
 *
 * It is a heavy run: through the heavy-run wrapper.
 */
/* eslint-disable no-console -- a command: what it prints is its product */
import type { OptionSet } from "./sets";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { resolveSelection } from "../lib/selection";
import { startRegistry } from "../../../scripts/lib/registry";
import { REPO } from "./inRepo";
import { OPTION_SETS, QUICK_SETS } from "./sets";
import { z } from "zod";

/** The part of an app's `package.json` read here: its scripts. */
const Scripts = z.object({ scripts: z.record(z.string(), z.string()) });

/** One step's result. */
export interface Step {
  /** The set it ran for. */
  readonly set: string;
  /** Its name. */
  readonly name: string;
  /** Whether it went as it must (a negative control passes by failing). */
  readonly ok: boolean;
  /** Why it was not run, when it was skipped; a skipped step is `ok`. */
  readonly skipped?: string;
  /** How long it took, in milliseconds. */
  readonly ms: number;
  /** The end of its output, when it did not go as it must. */
  readonly output?: string;
}

/**
 * How `rmSync` removes a set's folders: Windows refuses to remove a file
 * another process still holds (EBUSY), as a server just stopped can for a
 * moment, so it is tried again.
 */
const REMOVE = {
  recursive: true,
  force: true,
  maxRetries: 5,
  retryDelay: 200,
} as const;

/**
 * Why the graceful stop is not checked on `platform`, or `undefined` where
 * it is: Windows has no SIGTERM, and a kill there ends the process at once.
 */
export function gracefulStopSkipped(
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return platform === "win32" ? "SIGTERM does not exist on Windows" : undefined;
}

/**
 * The environment of a fresh machine: its own home and caches, the local
 * registry. The home and the temporary folder are set under both systems'
 * names (`HOME` and `TMPDIR`; Windows' `USERPROFILE`, `TEMP` and `TMP`), so
 * neither the machine's settings nor `bunx`'s cache of an earlier run reach
 * the app.
 */
export function freshEnv(
  home: string,
  registry: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (
      /^(?:AGENT|CLAUDECODE|REPL_ID|NODE_ENV|BUN_ENV|FORCE_COLOR|NPM_.*|BUN_CONFIG_.*|BUN_INSTALL.*|CI)$/i.test(
        key,
      )
    ) {
      continue;
    }
    env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: join(home, "tmp"),
    TEMP: join(home, "tmp"),
    TMP: join(home, "tmp"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    BUN_INSTALL_CACHE_DIR: join(home, ".bun/install/cache"),
    BUN_CONFIG_REGISTRY: registry,
    NO_COLOR: "1",
  };
}

/** Runs `argv` in `cwd`; resolves its exit code and output. */
async function run(
  argv: string[],
  cwd: string,
  env: Record<string, string>,
  timeoutMs = 300_000,
): Promise<{ code: number; output: string; stdout: string }> {
  const proc = Bun.spawn(argv, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMs,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: stdout + stderr, stdout };
}

/** The last lines of `output`. */
const tail = (output: string) =>
  output.trimEnd().split("\n").slice(-25).join("\n");

/** The file the app's `start` script runs (`bun src/server.ts`), run here without `bun run` so a signal reaches it. */
function startFile(app: string): string {
  const manifest = Scripts.parse(
    JSON.parse(readFileSync(join(app, "package.json"), "utf8")),
  );
  const start = /^bun (\S+)$/.exec(manifest.scripts.start ?? "");
  if (!start?.[1])
    throw new Error(`${app}: the start script is not "bun <file>"`);
  return start[1];
}

/**
 * Whether `code` is a clean exit after a SIGTERM: 0, or on Nest, whose
 * shutdown hooks end by sending the process the same signal again, the
 * SIGTERM itself.
 */
function cleanExit(
  code: number,
  signal: string | null,
  nest: boolean,
): boolean {
  return code === 0 || (nest && signal === "SIGTERM");
}

/**
 * The secrets `set`'s app refuses to start without, made for this run as a
 * user makes them: resolves them, or what went wrong.
 */
async function startSecrets(
  set: OptionSet,
  app: string,
  env: Record<string, string>,
): Promise<Record<string, string> | string> {
  const secrets: Record<string, string> = {};
  // What the app has, the modules a set's modules bring included (ui brings auth).
  const { modules } = resolveSelection(set);
  if (modules.includes("auth"))
    secrets.BETTER_AUTH_SECRET = randomBytes(48).toString("base64");
  if (modules.includes("encryption")) {
    const keygen = await run(
      [process.execPath, "x", "@bunnery/encryption", "keygen"],
      app,
      env,
    );
    const line = /^ENCRYPTION_PRIVATE_KEYS=(bxk1\.\S+)$/m.exec(keygen.output);
    if (keygen.code !== 0 || !line?.[1])
      return `bunx @bunnery/encryption keygen (exit ${keygen.code}) printed no private key:\n${tail(keygen.output)}`;
    secrets.ENCRYPTION_PRIVATE_KEYS = line[1];
  }
  return secrets;
}

/** Starts the app without its secrets; resolves what went wrong (it started), or nothing. */
async function refusedWithout(
  app: string,
  env: Record<string, string>,
): Promise<string | undefined> {
  const result = await run(
    [process.execPath, startFile(app)],
    app,
    { ...env, PORT: "0", HOST: "127.0.0.1" },
    20_000,
  );
  if (result.code !== 1)
    return `it exited ${result.code} without its secrets, not 1:\n${tail(result.output)}`;
  return /settings are not valid/.test(result.output)
    ? undefined
    : `it did not say which setting is wrong:\n${tail(result.output)}`;
}

/**
 * Starts the app, checks `/health`, and stops it; resolves what went wrong,
 * or nothing. Where {@link gracefulStopSkipped} says so, it stops the app
 * with a kill and checks nothing of how it stopped.
 */
async function serve(
  app: string,
  env: Record<string, string>,
  nest: boolean,
): Promise<string | undefined> {
  const proc = Bun.spawn([process.execPath, startFile(app)], {
    cwd: app,
    env: { ...env, PORT: "0", HOST: "127.0.0.1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let output = "";
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + 20_000;
  let url: string | undefined;
  while (url === undefined && Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      Bun.sleep(deadline - Date.now()).then(() => undefined),
    ]);
    if (chunk === undefined || chunk.done) break;
    output += decoder.decode(chunk.value);
    url = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
  }
  try {
    if (url === undefined)
      return `it never said where it listens:\n${output}${await new Response(proc.stderr).text()}`;
    const health = await fetch(`${url}/health`);
    if (health.status !== 200) return `GET /health answered ${health.status}`;
    if (gracefulStopSkipped() !== undefined) {
      proc.kill();
      await proc.exited;
      return undefined;
    }
    const started = Date.now();
    proc.kill("SIGTERM");
    const exited = await Promise.race([
      proc.exited,
      Bun.sleep(5000).then(() => undefined),
    ]);
    if (exited === undefined) return "it did not exit within 5 s of a SIGTERM";
    if (!cleanExit(exited, proc.signalCode, nest))
      return `it exited ${exited} after a SIGTERM`;
    return Date.now() - started > 5000
      ? "it took more than 5 s to exit"
      : undefined;
  } finally {
    reader.releaseLock();
    if (proc.exitCode === null) proc.kill("SIGKILL");
  }
}

/** Makes and checks one set's app; resolves its steps. */
async function check(
  set: OptionSet,
  base: string,
  registry: string,
  controls: boolean,
): Promise<Step[]> {
  const folder = join(base, set.key);
  rmSync(folder, REMOVE);
  const home = join(folder, "home");
  mkdirSync(join(home, "tmp"), { recursive: true });
  const env = freshEnv(home, registry);
  const app = join(folder, "app");
  const steps: Step[] = [];
  const step = async (
    name: string,
    work: () => Promise<{ ok: boolean; output?: string; skipped?: string }>,
  ) => {
    const started = Date.now();
    const result = await work();
    const done: Step = {
      set: set.key,
      name,
      ok: result.ok,
      ms: Date.now() - started,
      ...(result.ok ? {} : { output: result.output }),
      ...(result.skipped === undefined ? {} : { skipped: result.skipped }),
    };
    steps.push(done);
    console.log(
      `${done.skipped === undefined ? (done.ok ? "ok  " : "FAIL") : "skip"}  ${set.key.padEnd(28)} ${name.padEnd(28)} ${(done.ms / 1000).toFixed(1)} s${done.skipped === undefined ? "" : `  (${done.skipped})`}`,
    );
    if (!done.ok && done.output)
      console.log(done.output.replace(/^/gm, "      "));
    return done.ok;
  };
  const script = (name: string) => async () => {
    const result = await run([process.execPath, "run", name], app, env);
    return { ok: result.code === 0, output: tail(result.output) };
  };

  const made = await step("bun create bunnery", async () => {
    const result = await run(
      [
        process.execPath,
        "create",
        "bunnery",
        "app",
        "--yes",
        "--no-git",
        ...set.args,
      ],
      folder,
      env,
      600_000,
    );
    return { ok: result.code === 0, output: tail(result.output) };
  });
  if (!made) return steps;
  for (const name of [
    "typecheck",
    "lint",
    "format:check",
    "test",
    "check:client",
  ])
    await step(name, script(name));
  const secrets = await startSecrets(set, app, env);
  if (typeof secrets === "string") {
    await step("make the start's secrets", async () => ({
      ok: false,
      output: secrets,
    }));
    return steps;
  }
  if (Object.keys(secrets).length > 0) {
    await step("start without its secrets: refused", async () => {
      const problem = await refusedWithout(app, env);
      return problem === undefined
        ? { ok: true }
        : { ok: false, output: problem };
    });
  }
  const skipStop = gracefulStopSkipped();
  await step(
    skipStop === undefined
      ? "start, GET /health, SIGTERM"
      : "start, GET /health",
    async () => {
      const problem = await serve(
        app,
        { ...env, ...secrets },
        set.base === "nest",
      );
      return problem === undefined
        ? { ok: true }
        : { ok: false, output: problem };
    },
  );
  if (skipStop !== undefined)
    await step("stop on SIGTERM, within 5 s", () =>
      Promise.resolve({ ok: true, skipped: skipStop }),
    );

  if (controls) {
    await step("bun create @bunnery: the same app", async () => {
      /** The `--json` plan of the set's app under `name`, without its directory. */
      const plan = async (name: string) => {
        const result = await run(
          [
            process.execPath,
            "create",
            name,
            "planned",
            "--yes",
            "--dry-run",
            "--json",
            ...set.args,
          ],
          folder,
          env,
          600_000,
        );
        try {
          const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
          delete parsed.directory;
          return parsed;
        } catch {
          return { code: result.code, output: tail(result.output) };
        }
      };
      const [shim, scoped] = [await plan("bunnery"), await plan("@bunnery")];
      const same = Bun.deepEquals(shim, scoped) && shim.ok === true;
      return {
        ok: same,
        output: `bun create bunnery: ${JSON.stringify(shim)}\nbun create @bunnery: ${JSON.stringify(scoped)}`,
      };
    });
    const planted = join(app, "src/planted.ts");
    writeFileSync(planted, "export const planted: number = 'not a number';\n");
    await step("control: a type error fails", async () => {
      const result = await run(
        [process.execPath, "run", "typecheck"],
        app,
        env,
      );
      return {
        ok: result.code !== 0,
        output: "the planted type error passed the type check",
      };
    });
    writeFileSync(
      planted,
      "export function planted(): void {\n  var unused = 1;\n}\n",
    );
    await step("control: a lint error fails", async () => {
      const result = await run([process.execPath, "run", "lint"], app, env);
      return {
        ok: result.code !== 0,
        output: "the planted lint error passed the lint",
      };
    });
    rmSync(planted);
  }
  return steps;
}

/** The value after `name` in `argv`, every time it appears. */
function values(argv: readonly string[], name: string): string[] {
  return argv.flatMap((arg, index) =>
    arg === name && argv[index + 1] !== undefined ? [argv[index + 1]] : [],
  );
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const named = values(argv, "--set");
  const keys = argv.includes("--all")
    ? OPTION_SETS.map((set) => set.key)
    : named.length > 0
      ? named
      : QUICK_SETS;
  const sets = keys.map((key) => {
    const set = OPTION_SETS.find((one) => one.key === key);
    if (!set)
      throw new Error(
        `no option set "${key}"; the sets are ${OPTION_SETS.map((one) => one.key).join(", ")}`,
      );
    return set;
  });
  const base = resolve(
    values(argv, "--dir")[0] ?? join(REPO, "../_scratch/bunnery/create-matrix"),
  );
  const tarballs = join(base, "registry");
  rmSync(tarballs, REMOVE);
  mkdirSync(tarballs, { recursive: true });
  // The apps type-check against the packages as a release ships them.
  const registry = await startRegistry({
    repo: REPO,
    dir: tarballs,
    declarations: true,
  });
  console.log(
    `create matrix: ${sets.length} set(s) in ${base}, registry ${registry.url}`,
  );
  const steps: Step[] = [];
  try {
    for (const [index, set] of sets.entries())
      steps.push(...(await check(set, base, registry.url, index === 0)));
  } finally {
    await registry.stop();
  }
  const failed = steps.filter((one) => !one.ok);
  const skipped = steps.filter((one) => one.skipped !== undefined);
  console.log(
    `\n${steps.length - failed.length - skipped.length} of ${steps.length} steps ok${skipped.length === 0 ? "" : `, ${skipped.length} skipped (${[...new Set(skipped.map((one) => `${one.name}: ${one.skipped}`))].join("; ")})`} across ${sets.length} set(s); packed: ${registry.packed().join(", ")}`,
  );
  if (failed.length > 0) {
    console.log(
      `failed: ${failed.map((one) => `${one.set} ${one.name}`).join("; ")}`,
    );
    process.exitCode = 1;
  } else if (!argv.includes("--keep")) {
    for (const set of sets) rmSync(join(base, set.key), REMOVE);
    rmSync(tarballs, REMOVE);
  }
}
