/**
 * An app made by `scaffold()` and run as a user runs it: written to a
 * temporary folder, its dependencies taken from this repository's own
 * `node_modules` (linked in, so nothing is installed or fetched), then
 * started as its `start` script starts it (`bun src/server.ts`, or
 * `bun src/main.ts` on the nest base) and asked over HTTP.
 */
import type { ScaffoldOptions, ScaffoldResult } from "@bunnery/create";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { scaffold } from "@bunnery/create";
import { z } from "zod";

/** The repository's `node_modules`, where the workspace's packages are linked. */
const NODE_MODULES = resolve(import.meta.dir, "../../../node_modules");

/** The settings a started app reads, which the caller's environment must not supply by accident. */
const APP_KEYS =
  /^(?:PORT|HOST|LOG_LEVEL|TRUST_PROXY|JOBS_URL|CACHE_URL|DATABASE_URL|BETTER_AUTH_SECRET|BETTER_AUTH_URL|ENCRYPTION_PRIVATE_KEYS|NODE_ENV|AGENT|CLAUDECODE|REPL_ID)$/;

/** The parts of an app's `package.json` the examples read. */
const Manifest = z.object({
  dependencies: z.record(z.string(), z.string()),
  scripts: z.record(z.string(), z.string()),
});

/** The dependencies and scripts of the app in `dir`, checked. */
export function manifestOf(dir: string): z.infer<typeof Manifest> {
  return Manifest.parse(
    JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
  );
}

/** A response's JSON body, checked by `schema`. */
export async function readJson<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
): Promise<z.output<Schema>> {
  return schema.parse(await response.json());
}

/** The file `dir`'s `start` script runs, started here without `bun run` so a signal reaches the app itself. */
export function startFile(dir: string): string {
  const manifest = manifestOf(dir);
  const file = /^bun (\S+)$/.exec(manifest.scripts.start ?? "")?.[1];
  if (file === undefined)
    throw new Error(`${dir}: the start script is not "bun <file>"`);
  return file;
}

/**
 * Resolves `undefined` after `ms`, with a timer that does not keep the
 * process alive, so a script whose app answered in time exits at once
 * instead of waiting the deadline out.
 */
function timeout(ms: number): Promise<undefined> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms), undefined).unref();
  });
}

/** A running app. */
export interface RunningApp {
  /** Where it listens, such as `http://127.0.0.1:41234`. */
  readonly url: string;
  /** Asks it a path, as `fetch` does. */
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Stops it with SIGTERM; resolves its exit code (143 when the SIGTERM itself ended it, as Nest's shutdown hooks do). */
  readonly stop: () => Promise<number>;
  /** Ends it with SIGKILL, so nothing of its own runs; resolves its exit code (137). */
  readonly kill: () => Promise<number>;
}

/** A made app, in its own temporary folder. */
export interface MadeApp {
  /** What `scaffold()` answered. */
  readonly result: ScaffoldResult;
  /** The app's folder. */
  readonly dir: string;
  /** Starts it with `settings` as its environment; resolves once it listens. */
  readonly start: (settings?: Record<string, string>) => Promise<RunningApp>;
  /** Removes the folder. */
  readonly remove: () => void;
}

/** Makes an app with `options` (its directory chosen here) in a temporary folder. */
export async function makeApp(
  options: Omit<ScaffoldOptions, "directory"> = {},
): Promise<MadeApp> {
  const root = mkdtempSync(join(tmpdir(), "create-module-"));
  const dir = join(root, "app");
  const result = await scaffold({ ...options, directory: dir });
  symlinkSync(NODE_MODULES, join(dir, "node_modules"), "dir");

  const start = async (settings: Record<string, string> = {}) => {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !APP_KEYS.test(key)) env[key] = value;
    }
    const proc = Bun.spawn([process.execPath, startFile(dir)], {
      cwd: dir,
      env: {
        ...env,
        PORT: "0",
        HOST: "127.0.0.1",
        LOG_LEVEL: "warn",
        ...settings,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let output = "";
    let url: string | undefined;
    const deadline = Date.now() + 20_000;
    while (url === undefined && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        timeout(deadline - Date.now()),
      ]);
      if (chunk === undefined || chunk.done) break;
      output += decoder.decode(chunk.value);
      url = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    }
    reader.releaseLock();
    if (url === undefined) {
      proc.kill("SIGKILL");
      throw new Error(
        `the app never said where it listens:\n${output}${await new Response(proc.stderr).text()}`,
      );
    }
    const at = url;
    return {
      url: at,
      fetch: (path: string, init?: RequestInit) => fetch(`${at}${path}`, init),
      stop: async () => {
        proc.kill("SIGTERM");
        const code = await Promise.race([proc.exited, timeout(10_000)]);
        if (code === undefined) {
          proc.kill("SIGKILL");
          return -1;
        }
        return code;
      },
      kill: async () => {
        proc.kill("SIGKILL");
        return proc.exited;
      },
    };
  };

  return {
    result,
    dir,
    start,
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** A JSON body's request options, for `fetch`. */
export function json<Body>(method: string, body: Body): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}
