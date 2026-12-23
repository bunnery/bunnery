#!/usr/bin/env bun
/**
 * Scenario benchmark: every framework on the same eight scenarios, with `wrk`
 * as the load tool.
 *
 *   bun wrk.ts [--targets a,b|all] [--scenarios s,t|all] [--rounds 3]
 *              [--modes plain,aot,compiled,ordered] [--build-dir dir]
 *              [--max-load N] [--max-wait 300]
 *              [--duration 5] [--warmup 2] [--connections 64] [--threads 2]
 *              [--routes 1000] [--json out.json] [--markdown out.md]
 *
 * Method, chosen so a number means what it says:
 *
 * - One fresh server process per (target, mode, scenario) cell
 *   (`scenarios/targets/<target>.ts`, `bunavel/scenarios.ts`,
 *   `hyper/scenarios.ts`, or `hyper-express/scenarios.mjs`), so
 *   no cell inherits another's heap, JIT state or caches.
 * - Each Bun target runs in every mode asked for (`--modes`): `plain`
 *   (`bun <entry>`, the control), `aot` (`bun --aot <entry>`: the program
 *   checked as `bun build --compile` does, then run with built-in objects
 *   read-only), `compiled` (an executable from
 *   `bun build --compile --aot`, built once per target before the rounds, in
 *   `--build-dir`) and `ordered` (that executable rebuilt with `--aot-order`
 *   from an order file a `--aot-record-order` build wrote under a short
 *   load of the run's scenarios). A target that fails to build or start in a mode is
 *   reported with the error, not measured.
 * - The 1-minute load is recorded at the start and the end of every cell.
 *   With `--max-load N`, each cell first waits (up to `--max-wait` seconds)
 *   for the load to fall under N, so another job's burst lands between
 *   cells rather than inside one; a cell that started over N is counted in
 *   the report.
 * - The server pinned to CPU 0 and wrk to the others (`taskset`), so the two
 *   never trade cores. `wrk` is native: it is not the bottleneck the way an
 *   in-process JavaScript load generator is.
 * - Every scenario's response checked (status and body) before it is
 *   measured; a target that answers wrongly is reported, not timed.
 * - A discarded warm-up, then the measured run; rounds interleaved so a noisy
 *   minute lands on every target; medians reported.
 * - `BUN_OPTIONS` cleared for the servers (a shell's `--smol` would otherwise
 *   run every Bun target in its low-memory mode).
 *
 * Needs `wrk` on the PATH. The hyper-express targets need
 * `npm run setup` in `hyper-express/` (they are skipped otherwise).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { spawn, spawnSync } from "bun";

const ALL_TARGETS = [
  "bun-common",
  "bun-nest",
  "bunavel",
  "express",
  "hono",
  "elysia",
  "elysia2",
  "hyper",
  "bun-serve",
  "hyper-express-node",
  "hyper-express-bun",
];
const ALL_SCENARIOS = [
  "static",
  "validated",
  "param",
  "wildcard",
  "middleware",
  "routes-1000",
  "param-random",
  "json",
  "urlencoded",
  "multipart",
  "binary",
  "text",
  "xml",
  "async",
  "headers",
];

/**
 * Scenarios a framework cannot serve without another package, and why: they
 * are reported, not measured with a stand-in. Express 5 ships parsers for
 * JSON, urlencoded, raw and text only; XML is built into @bunnery/common alone
 * (and @bunnery/nest, which uses its requests).
 */
const UNSUPPORTED: Record<string, Record<string, string>> = {
  express: {
    multipart: "no built-in multipart parser (needs multer)",
    xml: "no built-in XML parser",
    validated: "no built-in request validation",
  },
  hono: { xml: "no built-in XML parser" },
  bunavel: { xml: "no built-in XML parser" },
  elysia: { xml: "no built-in XML parser" },
  elysia2: { xml: "no built-in XML parser" },
  hyper: { xml: "no built-in XML parser" },
  "bun-serve": { xml: "no built-in XML parser" },
  "hyper-express-node": {
    xml: "no built-in XML parser",
    validated: "no built-in request validation",
  },
  "hyper-express-bun": {
    xml: "no built-in XML parser",
    validated: "no built-in request validation",
  },
};

/**
 * The ways a Bun target can run (`--modes`): `plain` (`bun <entry>`), `aot`
 * (`bun --aot <entry>`), `compiled` (a `bun build --compile --aot`
 * executable) and `ordered` (the same, rebuilt with `--aot-order` from an
 * order file its `--aot-record-order` build wrote under a short load).
 */
const ALL_MODES = ["plain", "aot", "compiled", "ordered"];

/**
 * The `compiled` build's flags, the same for every target so no target is
 * compiled differently from another.
 */
const COMPILE_FLAGS = ["--compile", "--aot"];

/** Seconds of wrk per scenario while an `ordered` target records its order. */
const RECORD_SECONDS = "2";

/** How each target is labelled in the report. */
const LABELS: Record<string, string> = {
  "bun-common": "bun-common (BunHttpAdapter)",
  "bun-nest": "bun-nest (Nest)",
  bunavel: "bunavel",
  express: "Express 5 (on Bun)",
  hono: "Hono",
  elysia: "Elysia 1.4",
  elysia2: "Elysia 2 (rc)",
  hyper: "Hyper",
  "bun-serve": "Bun.serve routes (floor)",
  "hyper-express-node": "hyper-express (Node.js)",
  "hyper-express-bun": "hyper-express (Bun)",
};

const { values } = parseArgs({
  options: {
    targets: { type: "string", default: "all" },
    scenarios: { type: "string", default: "all" },
    rounds: { type: "string", default: "3" },
    modes: { type: "string", default: "plain" },
    "build-dir": { type: "string" },
    "max-load": { type: "string" },
    "max-wait": { type: "string", default: "300" },
    duration: { type: "string", default: "5" },
    warmup: { type: "string", default: "2" },
    connections: { type: "string", default: "64" },
    threads: { type: "string", default: "2" },
    routes: { type: "string", default: "1000" },
    json: { type: "string" },
    markdown: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(
    `Usage: bun wrk.ts [--targets ${ALL_TARGETS.join(",")}|all]\n` +
      `                  [--scenarios ${ALL_SCENARIOS.join(",")}|all]\n` +
      `                  [--modes ${ALL_MODES.join(",")}|all] [--build-dir dir]\n` +
      "                  [--max-load N] [--max-wait 300]\n" +
      "                  [--rounds 3] [--duration 5] [--warmup 2] [--connections 64]\n" +
      "                  [--threads 2] [--routes 1000] [--json f] [--markdown f]",
  );
  process.exit(0);
}

const ROUTES = Number(values.routes);
const list = (value: string, all: string[]) =>
  value === "all" ? all : value.split(",").map((v) => v.trim());
const targets = list(values.targets!, ALL_TARGETS);
const scenarios = list(values.scenarios!, ALL_SCENARIOS);
const modes = list(values.modes!, ALL_MODES);

if (spawnSync(["sh", "-c", "command -v wrk"]).exitCode !== 0) {
  console.error("wrk is not installed (e.g. `apt install wrk`).");
  process.exit(1);
}

const tmp = mkdtempSync(join(os.tmpdir(), "bench-wrk-"));
const lua = (name: string, body: string) => {
  const path = join(tmp, `${name}.lua`);
  writeFileSync(path, body);
  return path;
};

/** A wrk script POSTing `bodyLua` (a Lua expression) as `contentType`. */
function post(name: string, contentType: string, bodyLua: string): string {
  return lua(
    name,
    `wrk.method = "POST"\nwrk.body = ${bodyLua}\nwrk.headers["Content-Type"] = "${contentType}"\n`,
  );
}

/** A response check: the body parses to exactly `expected`. */
function jsonEquals(expected: unknown): (text: string) => boolean {
  return (text) => {
    try {
      return JSON.stringify(JSON.parse(text)) === JSON.stringify(expected);
    } catch {
      return false;
    }
  };
}

const BOUNDARY = "BunNodeBenchBoundary";
const FILE_BYTES = "x".repeat(1024);
/** The multipart body: a `field` of "v" and a 1 KiB `file`. */
const MULTIPART_BODY =
  `--${BOUNDARY}\r\nContent-Disposition: form-data; name="field"\r\n\r\nv\r\n` +
  `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\n` +
  `Content-Type: application/octet-stream\r\n\r\n${FILE_BYTES}\r\n--${BOUNDARY}--\r\n`;
/** The same body as a Lua expression. */
const MULTIPART_LUA =
  `"--${BOUNDARY}\\r\\nContent-Disposition: form-data; name=\\"field\\"\\r\\n\\r\\nv\\r\\n` +
  `--${BOUNDARY}\\r\\nContent-Disposition: form-data; name=\\"file\\"; filename=\\"a.bin\\"\\r\\n` +
  `Content-Type: application/octet-stream\\r\\n\\r\\n" .. string.rep("x", 1024) .. "\\r\\n--${BOUNDARY}--\\r\\n"`;

interface Scenario {
  /** What it exercises, for the report. */
  about: string;
  path: string;
  /** A wrk Lua script (a POST body, a fresh id per request). */
  script?: string;
  /** The request the response check sends. */
  check: { path: string; init?: RequestInit; body: (text: string) => boolean };
  /** Requests the target must refuse with a 4xx, checked before timing. */
  rejects?: { path: string; init: RequestInit }[];
}

/** `POST /validated/:id`'s valid body, and what the reply must be. */
const VALIDATED_BODY = '{"name":"ada","age":36}';
const validatedPost = (body: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body,
});

const SCENARIOS: Record<string, Scenario> = {
  static: {
    about: "GET /static",
    path: "/static",
    check: { path: "/static", body: (t) => t === "ok" },
  },
  validated: {
    about:
      "POST /validated/42?limit=10 {name, age}: body and query checked by the framework's own validation, JSON reply",
    path: "/validated/42?limit=10",
    script: post("validated", "application/json", `'${VALIDATED_BODY}'`),
    check: {
      path: "/validated/42?limit=10",
      init: validatedPost(VALIDATED_BODY),
      body: jsonEquals({ id: "42", limit: 10, name: "ada", age: 36 }),
    },
    rejects: [
      { path: "/validated/42?limit=x", init: validatedPost(VALIDATED_BODY) },
      { path: "/validated/42?limit=101", init: validatedPost(VALIDATED_BODY) },
      {
        path: "/validated/42?limit=10",
        init: validatedPost('{"name":"","age":36}'),
      },
      {
        path: "/validated/42?limit=10",
        init: validatedPost('{"name":"ada","age":1.5}'),
      },
    ],
  },
  param: {
    about: "GET /user/42",
    path: "/user/42",
    check: { path: "/user/42", body: (t) => t === "42" },
  },
  wildcard: {
    about: "GET /assets/css/site/app.css, a /assets/* route",
    path: "/assets/css/site/app.css",
    check: { path: "/assets/css/site/app.css", body: (t) => t === "ok" },
  },
  middleware: {
    about: "GET /mw/hit behind 3 middleware",
    path: "/mw/hit",
    check: { path: "/mw/hit", body: (t) => t === "mw:3" },
  },
  "routes-1000": {
    about: `GET /r${ROUTES - 1}/7, the last of ${ROUTES} param routes`,
    path: `/r${ROUTES - 1}/7`,
    check: { path: `/r${ROUTES - 1}/7`, body: (t) => t === `r${ROUTES - 1}:7` },
  },
  "param-random": {
    about: `GET /r${ROUTES - 1}/<fresh 8-digit id> per request`,
    path: "/",
    script: lua(
      "random",
      `math.randomseed(os.time())\nrequest = function()\n  return wrk.format("GET", "/r${ROUTES - 1}/" .. math.random(10000000, 99999999))\nend\n`,
    ),
    check: {
      path: `/r${ROUTES - 1}/12345678`,
      body: (t) => t === `r${ROUTES - 1}:12345678`,
    },
  },
  json: {
    about: 'POST /json {"n":7}, JSON reply',
    path: "/json",
    script: lua(
      "json",
      `wrk.method = "POST"\nwrk.body = '{"n":7}'\nwrk.headers["Content-Type"] = "application/json"\n`,
    ),
    check: {
      path: "/json",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"n":7}',
      },
      body: (t) => {
        try {
          const parsed = JSON.parse(t) as { ok?: boolean; n?: number };
          return parsed.ok === true && parsed.n === 7;
        } catch {
          return false;
        }
      },
    },
  },
  urlencoded: {
    about: "POST /form a=1&b=two, the parsed fields back as JSON",
    path: "/form",
    script: post("form", "application/x-www-form-urlencoded", `"a=1&b=two"`),
    check: {
      path: "/form",
      init: {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "a=1&b=two",
      },
      body: jsonEquals({ a: "1", b: "two" }),
    },
  },
  multipart: {
    about: "POST /upload, a field and a 1 KiB file (multipart/form-data)",
    path: "/upload",
    script: post(
      "upload",
      `multipart/form-data; boundary=${BOUNDARY}`,
      MULTIPART_LUA,
    ),
    check: {
      path: "/upload",
      init: {
        method: "POST",
        headers: {
          "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
        },
        body: MULTIPART_BODY,
      },
      body: jsonEquals({ field: "v", size: 1024 }),
    },
  },
  binary: {
    about: "POST /binary, 1 KiB application/octet-stream, its size back",
    path: "/binary",
    script: post("binary", "application/octet-stream", `string.rep("x", 1024)`),
    check: {
      path: "/binary",
      init: {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: "x".repeat(1024),
      },
      body: jsonEquals({ size: 1024 }),
    },
  },
  text: {
    about: "POST /text hello world (text/plain), its length back",
    path: "/text",
    script: post("text", "text/plain", `"hello world"`),
    check: {
      path: "/text",
      init: {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hello world",
      },
      body: jsonEquals({ length: 11 }),
    },
  },
  xml: {
    about: "POST /xml <root><n>7</n></root>, the parsed value back",
    path: "/xml",
    script: post("xml", "application/xml", `"<root><n>7</n></root>"`),
    check: {
      path: "/xml",
      init: {
        method: "POST",
        headers: { "content-type": "application/xml" },
        body: "<root><n>7</n></root>",
      },
      // A parser may give the number or its text.
      body: (t) => t === '{"n":7}' || t === '{"n":"7"}',
    },
  },
  async: {
    about: "GET /async, a handler that awaits once",
    path: "/async",
    check: { path: "/async", body: (t) => t === "ok" },
  },
  headers: {
    about: "GET /headers, 3 response headers set",
    path: "/headers",
    check: { path: "/headers", body: (t) => t === "ok" },
  },
};

for (const name of scenarios) {
  if (!SCENARIOS[name]) {
    console.error(
      `unknown scenario ${name} (known: ${ALL_SCENARIOS.join(", ")})`,
    );
    process.exit(1);
  }
}
for (const name of targets) {
  if (!LABELS[name]) {
    console.error(`unknown target ${name} (known: ${ALL_TARGETS.join(", ")})`);
    process.exit(1);
  }
}
for (const mode of modes) {
  if (!ALL_MODES.includes(mode)) {
    console.error(`unknown mode ${mode} (known: ${ALL_MODES.join(", ")})`);
    process.exit(1);
  }
}

const hasTaskset = spawnSync(["sh", "-c", "command -v taskset"]).exitCode === 0;
const cpus = os.cpus().length;
const pin = (cpuList: string, argv: string[]) =>
  hasTaskset && cpus > 1 ? ["taskset", "-c", cpuList, ...argv] : argv;

/** The servers' environment: production, and no `BUN_OPTIONS` (see above). */
const serverEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (key !== "BUN_OPTIONS" && value !== undefined) {
    serverEnv[key] = value;
  }
}
serverEnv.ROUTES = String(ROUTES);
serverEnv.NODE_ENV = "production";

/**
 * Targets served, built and compiled from a directory of their own, for a
 * tsconfig of their own: bunavel uses standard decorators, and Bun reads the
 * decorator setting from the working directory's tsconfig
 * (`bunavel/tsconfig.json`); Hyper's app imports its vendored framework
 * through the `@hyper/*` paths of `hyper/tsconfig.json`.
 */
const OWN_DIRECTORY: Record<string, string> = {
  bunavel: "bunavel",
  hyper: "hyper",
};

/**
 * The package each own-directory target needs installed there to run, if
 * any. Hyper's framework is vendored source (`hyper/src/hyper/`), so it
 * runs without an install.
 */
const INSTALLED_PACKAGE: Record<string, string> = { bunavel: "bunavel" };

/** The directory `target` runs and builds in. */
const cwdOf = (target: string) =>
  join(import.meta.dir, OWN_DIRECTORY[target] ?? "");

const entryOf = (target: string) =>
  OWN_DIRECTORY[target] === undefined
    ? join(import.meta.dir, "scenarios/targets", `${target}.ts`)
    : join(cwdOf(target), "scenarios.ts");

/** Where the `compiled` mode's executables go. */
const buildDir =
  values["build-dir"] ?? mkdtempSync(join(os.tmpdir(), "bench-wrk-build-"));

/** What each `compiled` build reported: its time, size, or the error. */
const builds: Record<
  string,
  { ok: boolean; seconds: number; bytes?: number; log: string }
> = {};

/**
 * Builds `target`'s executable with `bun build --compile --aot` and `extra`
 * flags into `buildDir/<name>`, recording the build under `name`.
 */
function buildExecutable(
  target: string,
  name: string,
  extra: string[] = [],
): boolean {
  mkdirSync(buildDir, { recursive: true });
  const outfile = join(buildDir, name);
  const started = performance.now();
  const result = spawnSync(
    [
      process.execPath,
      "build",
      ...COMPILE_FLAGS,
      ...extra,
      entryOf(target),
      "--outfile",
      outfile,
    ],
    { cwd: cwdOf(target), env: serverEnv },
  );
  const log = `${result.stdout.toString()}${result.stderr.toString()}`;
  const ok = result.exitCode === 0 && existsSync(outfile);
  builds[name] = {
    ok,
    seconds: (performance.now() - started) / 1000,
    bytes: ok ? statSync(outfile).size : undefined,
    log: log.slice(-4000),
  };
  return ok;
}

/** Builds `target`'s `compiled` executable. */
function buildTarget(target: string): void {
  buildExecutable(target, target);
}

/**
 * Builds `target`'s `ordered` executable: a `--aot-record-order` build is
 * served under `RECORD_SECONDS` of wrk per scenario (the scenarios this run
 * measures, each checked first), stopped with SIGTERM so it writes its
 * order file, then `target` is rebuilt with `--aot-order` from that file.
 * Throws with the reason when a step fails.
 */
async function buildOrdered(target: string): Promise<void> {
  const recorder = `${target}-record`;
  if (!buildExecutable(target, recorder, ["--aot-record-order"])) {
    throw new Error("the --aot-record-order build failed");
  }
  const orderFile = join(buildDir, `${target}.aot-order`);
  rmSync(orderFile, { force: true });
  const server = await startCommand([join(buildDir, recorder)], cwdOf(target), {
    ...serverEnv,
    BUN_AOT_ORDER_OUT: orderFile,
  });
  try {
    for (const name of scenarios) {
      if (UNSUPPORTED[target]?.[name] !== undefined) {
        continue;
      }
      const scenario = SCENARIOS[name];
      if ((await checkResponse(server.port, scenario)) === undefined) {
        wrk(server.port, scenario, RECORD_SECONDS);
      }
    }
  } finally {
    server.proc.kill("SIGTERM");
    await server.proc.exited;
  }
  if (!existsSync(orderFile)) {
    throw new Error("the recording run wrote no order file");
  }
  if (
    !buildExecutable(target, `${target}-ordered`, [`--aot-order=${orderFile}`])
  ) {
    throw new Error("the --aot-order build failed");
  }
}

/** The command that serves `target` in `mode`. */
function serverCommand(
  target: string,
  mode: string,
): { argv: string[]; cwd: string } {
  if (target.startsWith("hyper-express-")) {
    const runtime = target === "hyper-express-node" ? "node" : process.execPath;
    return {
      argv: [runtime, "scenarios.mjs"],
      cwd: join(import.meta.dir, "hyper-express"),
    };
  }
  if (mode === "compiled") {
    return { argv: [join(buildDir, target)], cwd: cwdOf(target) };
  }
  if (mode === "ordered") {
    return {
      argv: [join(buildDir, `${target}-ordered`)],
      cwd: cwdOf(target),
    };
  }
  return {
    argv: [
      process.execPath,
      ...(mode === "aot" ? ["--aot"] : []),
      entryOf(target),
    ],
    cwd: cwdOf(target),
  };
}

/** Starts `target` in `mode` pinned to CPU 0; throws with its own error. */
async function startTarget(target: string, mode: string) {
  if (
    target.startsWith("hyper-express-") &&
    !(await Bun.file(
      join(
        import.meta.dir,
        "hyper-express/node_modules/hyper-express/package.json",
      ),
    ).exists())
  ) {
    throw new Error(
      "not installed: run `npm run setup` in benchmarks/hyper-express",
    );
  }
  if (
    INSTALLED_PACKAGE[target] !== undefined &&
    !(await Bun.file(
      join(
        cwdOf(target),
        "node_modules",
        INSTALLED_PACKAGE[target],
        "package.json",
      ),
    ).exists())
  ) {
    throw new Error(
      `not installed: run \`bun install --frozen-lockfile\` in benchmarks/${OWN_DIRECTORY[target]}`,
    );
  }
  const { argv, cwd } = serverCommand(target, mode);
  return await startCommand(argv, cwd, serverEnv);
}

/** Starts `argv` pinned to CPU 0 and waits for its `READY <port>` line. */
async function startCommand(
  argv: string[],
  cwd: string,
  env: Record<string, string>,
) {
  const proc = spawn(pin("0", argv), {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = proc.stdout.getReader();
  let text = "";
  const deadline = Date.now() + 120_000;
  const exited = proc.exited.then(() => null);
  while (Date.now() < deadline) {
    const chunk = await Promise.race([reader.read(), exited]);
    if (chunk === null || chunk.done) {
      break;
    }
    text += new TextDecoder().decode(chunk.value);
    const ready = /READY (\d+)/.exec(text);
    if (ready) {
      reader.releaseLock();
      return { proc, port: Number(ready[1]) };
    }
  }
  proc.kill();
  const stderr = await new Response(proc.stderr).text();
  const reason =
    stderr
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^\w*Error: /.test(line))
      .at(-1) ??
    (stderr.trim().split("\n").at(-1) || "it did not print READY");
  throw new Error(reason);
}

/** Sends the scenario's check request; `undefined` when the reply is right. */
async function checkResponse(
  port: number,
  scenario: Scenario,
): Promise<string | undefined> {
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}${scenario.check.path}`,
      scenario.check.init,
    );
    const text = await response.text();
    if (response.status !== 200 || !scenario.check.body(text)) {
      return `answered ${response.status} ${JSON.stringify(text.slice(0, 60))}`;
    }
    for (const bad of scenario.rejects ?? []) {
      const refused = await fetch(
        `http://127.0.0.1:${port}${bad.path}`,
        bad.init,
      );
      await refused.arrayBuffer();
      if (refused.status < 400 || refused.status >= 500) {
        return `accepted an invalid request (${bad.path} ${bad.init.body as string}): ${refused.status}`;
      }
    }
    return undefined;
  } catch (error) {
    return `request failed: ${(error as Error).message}`;
  }
}

interface WrkResult {
  /** The 1-minute load average when the cell's server started. */
  load?: number;
  /** The 1-minute load average when the measured run ended. */
  loadEnd?: number;
  /** Seconds the cell waited for the load to fall under `--max-load`. */
  waited?: number;
  /** Peak resident memory of the server process (VmHWM) after the run, in MB. */
  rssPeakMb?: number;
  rps: number;
  p50: number;
  p99: number;
  non2xx: number;
  errors: number;
}

/**
 * A process's peak resident set (`VmHWM` in `/proc/<pid>/status`) in MB, or
 * `undefined` where there is no `/proc`. The server runs under `taskset`,
 * which execs it, so the pid is the server's.
 */
function peakRssMb(pid: number): number | undefined {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = /VmHWM:\s+(\d+) kB/.exec(status)?.[1];
    return kb === undefined ? undefined : Number(kb) / 1024;
  } catch {
    return undefined;
  }
}

/** wrk's `--latency` figure in ms. */
function latencyMs(out: string, percentile: string): number {
  const match = new RegExp(`\\s${percentile}%\\s+([\\d.]+)(us|ms|s)`).exec(out);
  if (!match) {
    return Number.NaN;
  }
  const value = Number(match[1]);
  return match[2] === "us"
    ? value / 1000
    : match[2] === "s"
      ? value * 1000
      : value;
}

function wrk(port: number, scenario: Scenario, seconds: string): WrkResult {
  const argv = [
    "wrk",
    "-t",
    values.threads!,
    "-c",
    values.connections!,
    "-d",
    `${seconds}s`,
    "--latency",
  ];
  if (scenario.script) {
    argv.push("-s", scenario.script);
  }
  argv.push(`http://127.0.0.1:${port}${scenario.path}`);
  const out = spawnSync(
    pin(`1-${Math.max(1, cpus - 1)}`, argv),
  ).stdout.toString();
  const socketErrors =
    /Socket errors: connect (\d+), read (\d+), write (\d+), timeout (\d+)/.exec(
      out,
    );
  return {
    rps: Number(/Requests\/sec:\s+([\d.]+)/.exec(out)?.[1] ?? Number.NaN),
    p50: latencyMs(out, "50"),
    p99: latencyMs(out, "99"),
    non2xx: Number(/Non-2xx or 3xx responses: (\d+)/.exec(out)?.[1] ?? 0),
    errors: socketErrors
      ? socketErrors.slice(1).reduce((sum, n) => sum + Number(n), 0)
      : 0,
  };
}

/** A target in one mode: the unit the rounds and the report iterate. */
interface Variant {
  target: string;
  mode: string;
  /** `target@mode`. */
  id: string;
}
const variants: Variant[] = [];
for (const target of targets) {
  for (const mode of modes) {
    // hyper-express is a Node.js addon: it has only the plain mode.
    if (target.startsWith("hyper-express-") && mode !== "plain") {
      continue;
    }
    variants.push({ target, mode, id: `${target}@${mode}` });
  }
}
const multiMode = modes.length > 1 || modes[0] !== "plain";
const labelOf = (v: Variant) =>
  multiMode ? `${LABELS[v.target]} · ${v.mode}` : LABELS[v.target];

const maxLoad =
  values["max-load"] === undefined ? undefined : Number(values["max-load"]);
const maxWait = Number(values["max-wait"]);

/**
 * With `--max-load`, waits (up to `--max-wait` seconds) for the 1-minute
 * load to fall under it; returns the whole seconds waited.
 */
async function waitForQuiet(): Promise<number> {
  if (maxLoad === undefined) {
    return 0;
  }
  const started = Date.now();
  while (os.loadavg()[0] >= maxLoad && Date.now() - started < maxWait * 1000) {
    await Bun.sleep(5000);
  }
  return Math.round((Date.now() - started) / 1000);
}

const runs: Record<string, WrkResult[]> = {};
/** Why a whole variant, or one of its cells, was not measured. */
const skipped: Record<string, string> = {};
const key = (variant: string, scenario: string) => `${variant}\t${scenario}`;

/**
 * The installed version of a package, from this directory's `node_modules`
 * or the repository's (where @bunnery/nest's NestJS comes from).
 */
function versionOf(name: string): string | undefined {
  for (const dir of [import.meta.dir, join(import.meta.dir, "..")]) {
    try {
      const manifest = JSON.parse(
        readFileSync(join(dir, "node_modules", name, "package.json"), "utf8"),
      ) as { version?: string };
      return manifest.version;
    } catch {
      // Not installed here; try the next directory.
    }
  }
  return undefined;
}
const versions: Record<string, string> = {};
for (const name of [
  "hono",
  "@hono/zod-validator",
  "elysia",
  "elysia2",
  "zod",
  "express",
  "@nestjs/core",
]) {
  const version = versionOf(name);
  if (version !== undefined) {
    versions[name] = version;
  }
}
/**
 * Hyper's version is its vendored `core` component's, from
 * `hyper/hyper.lock.json`: it is copied source, not a package.
 */
function hyperCoreVersion(): string | undefined {
  try {
    const lock = JSON.parse(
      readFileSync(join(import.meta.dir, "hyper/hyper.lock.json"), "utf8"),
    ) as { components?: { core?: { version?: string } } };
    return lock.components?.core?.version;
  } catch {
    return undefined;
  }
}
const hyperCore = hyperCoreVersion();
if (hyperCore !== undefined) {
  versions["hyper core"] = hyperCore;
}
const cpuModel = os.cpus()[0]?.model ?? "unknown CPU";
const loadAtStart = os.loadavg()[0];

console.error(
  `Scenario benchmark — Bun ${Bun.version}+${Bun.revision.slice(0, 9)} · ${cpus} CPUs (${cpuModel}) · load ${loadAtStart.toFixed(2)} · ` +
    `wrk -t${values.threads} -c${values.connections} · ` +
    `${values.rounds} rounds × ${values.duration}s (warm-up ${values.warmup}s) · ${ROUTES} param routes · modes ${modes.join(", ")}` +
    `${hasTaskset && cpus > 1 ? " · server on CPU 0, wrk on the rest" : ""}`,
);

if (modes.includes("compiled")) {
  for (const target of targets) {
    if (target.startsWith("hyper-express-")) {
      continue;
    }
    buildTarget(target);
    const build = builds[target];
    console.error(
      `build ${target.padEnd(12)} ${build.ok ? `ok in ${build.seconds.toFixed(1)}s, ${((build.bytes ?? 0) / 1e6).toFixed(1)} MB` : "FAILED"}`,
    );
    if (!build.ok) {
      const reason =
        build.log
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => /error/i.test(line))
          .at(-1) ?? "the build failed";
      skipped[`${target}@compiled`] = `failed to build — ${reason}`;
    }
  }
}

if (modes.includes("ordered")) {
  for (const target of targets) {
    if (target.startsWith("hyper-express-")) {
      continue;
    }
    try {
      await buildOrdered(target);
      const build = builds[`${target}-ordered`];
      console.error(
        `build ${`${target}-ordered`.padEnd(20)} ok in ${build.seconds.toFixed(1)}s, ${((build.bytes ?? 0) / 1e6).toFixed(1)} MB`,
      );
    } catch (error) {
      skipped[`${target}@ordered`] = (error as Error).message;
      console.error(
        `build ${target}-ordered FAILED: ${(error as Error).message}`,
      );
    }
  }
}

for (let round = 0; round < Number(values.rounds); round++) {
  for (const variant of variants) {
    const { target, mode, id } = variant;
    if (skipped[id]) {
      continue;
    }
    for (const name of scenarios) {
      if (skipped[key(id, name)]) {
        continue;
      }
      const unsupported = UNSUPPORTED[target]?.[name];
      if (unsupported !== undefined) {
        skipped[key(id, name)] = `not supported — ${unsupported}`;
        continue;
      }
      const scenario = SCENARIOS[name];
      const waited = await waitForQuiet();
      const load = os.loadavg()[0];
      let server: Awaited<ReturnType<typeof startTarget>>;
      try {
        server = await startTarget(target, mode);
      } catch (error) {
        skipped[id] = `failed to start — ${(error as Error).message}`;
        console.error(`  ! ${labelOf(variant)}: ${skipped[id]}`);
        break;
      }
      try {
        if (round === 0) {
          const wrong = await checkResponse(server.port, scenario);
          if (wrong) {
            skipped[key(id, name)] = wrong;
            console.error(
              `  ! ${labelOf(variant)} ${name}: ${wrong} — not measured`,
            );
            continue;
          }
        }
        wrk(server.port, scenario, values.warmup!);
        const result = {
          ...wrk(server.port, scenario, values.duration!),
          load,
          loadEnd: os.loadavg()[0],
          waited,
          rssPeakMb: peakRssMb(server.proc.pid),
        };
        if (result.non2xx || result.errors) {
          console.error(
            `  ! ${labelOf(variant)} ${name}: ${result.non2xx} non-2xx, ${result.errors} socket errors`,
          );
        }
        (runs[key(id, name)] ??= []).push(result);
        console.error(
          `round ${round + 1}  ${id.padEnd(24)} ${name.padEnd(13)} ${Math.round(result.rps).toLocaleString("en-US").padStart(9)} req/s  (load ${load.toFixed(2)} → ${result.loadEnd.toFixed(2)}${waited ? `, waited ${waited}s` : ""})`,
        );
      } finally {
        server.proc.kill();
        await server.proc.exited;
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const fieldOf = (variant: string, scenario: string, field: keyof WrkResult) =>
  (runs[key(variant, scenario)] ?? [])
    .map((r) => r[field])
    .filter((n): n is number => typeof n === "number");
const medianOf = (
  variant: string,
  scenario: string,
  field: keyof WrkResult,
) => {
  const xs = fieldOf(variant, scenario, field);
  return xs.length ? median(xs) : Number.NaN;
};
/** (max − min) / median of a cell's req/s, in percent. */
const spreadOf = (variant: string, scenario: string) => {
  const xs = fieldOf(variant, scenario, "rps");
  return xs.length
    ? ((Math.max(...xs) - Math.min(...xs)) / median(xs)) * 100
    : Number.NaN;
};
const fmt = (n: number) =>
  Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—";
const measured = variants.filter((v) => !skipped[v.id]);
const allResults = Object.values(runs).flat();
const loads = allResults
  .map((r) => r.load)
  .filter((n): n is number => typeof n === "number");
const loadEnds = allResults
  .map((r) => r.loadEnd)
  .filter((n): n is number => typeof n === "number");
const overLimit =
  maxLoad === undefined
    ? 0
    : allResults.filter((r) => (r.load ?? 0) >= maxLoad).length;

const lines: string[] = [];
lines.push(`# Scenario benchmark (wrk)`);
lines.push("");
const gateNote =
  maxLoad === undefined
    ? ""
    : `; each cell waited for a load under ${maxLoad} (at most ${maxWait}s), and ${overLimit} of ${allResults.length} started over it`;
const loadNote = loads.length
  ? ` · 1-minute load ${loadAtStart.toFixed(2)} at the start of the run, ${Math.min(...loads).toFixed(2)}–${Math.max(...loads).toFixed(2)} at the start of a cell and ${Math.min(...loadEnds).toFixed(2)}–${Math.max(...loadEnds).toFixed(2)} at its end${gateNote}`
  : "";
const pinNote =
  hasTaskset && cpus > 1 ? ", pinned to CPU 0 (wrk on the rest)" : "";
lines.push(
  `Bun ${Bun.version}+${Bun.revision.slice(0, 9)} · ${cpus} CPUs (${cpuModel}) · wrk -t${values.threads} -c${values.connections} · ${values.rounds} rounds × ${values.duration}s after a ${values.warmup}s warm-up, medians · a fresh server process per cell${pinNote} · modes ${modes.join(", ")}${loadNote}.`,
);
if (Object.keys(versions).length) {
  lines.push("");
  lines.push(
    `Versions: ${Object.entries(versions)
      .map(([name, version]) => `${name} ${version}`)
      .join(" · ")}.`,
  );
}
lines.push("");
lines.push("| Scenario | What it does |");
lines.push("|---|---|");
for (const name of scenarios) {
  lines.push(`| ${name} | ${SCENARIOS[name].about} |`);
}
lines.push("");
lines.push("## Requests per second (median)");
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
const best: Record<string, number> = {};
for (const name of scenarios) {
  best[name] = Math.max(
    ...measured.map((v) => medianOf(v.id, name, "rps")).filter(Number.isFinite),
  );
}
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    if (skipped[key(variant.id, name)]) {
      return "✗";
    }
    const rps = medianOf(variant.id, name, "rps");
    return rps === best[name] ? `**${fmt(rps)}**` : fmt(rps);
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
lines.push("");
lines.push("## Spread across rounds ((max − min) / median)");
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    const spread = spreadOf(variant.id, name);
    return Number.isFinite(spread) ? `${spread.toFixed(1)}%` : "✗";
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
lines.push("");
lines.push("## Relative to the fastest in each scenario");
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    const rps = medianOf(variant.id, name, "rps");
    return Number.isFinite(rps)
      ? `${Math.round((rps / best[name]) * 100)}%`
      : "✗";
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
lines.push("");
lines.push("## Latency p50 / p99 (ms, median of rounds)");
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    const p50 = medianOf(variant.id, name, "p50");
    const p99 = medianOf(variant.id, name, "p99");
    return Number.isFinite(p50) ? `${p50.toFixed(2)} / ${p99.toFixed(2)}` : "✗";
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
lines.push("");
lines.push("## Peak RSS under load (MB, median of rounds)");
lines.push("");
lines.push(
  "The server process's peak resident memory (`VmHWM`) at the end of its cell: the warm-up and the measured run.",
);
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    const mb = medianOf(variant.id, name, "rssPeakMb");
    return Number.isFinite(mb) ? mb.toFixed(1) : "✗";
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
lines.push("");
lines.push(
  "## 1-minute load at the start → end of each cell (highest across rounds)",
);
lines.push("");
lines.push(`| Framework | ${scenarios.join(" | ")} |`);
lines.push(`|---|${scenarios.map(() => "---:").join("|")}|`);
for (const variant of measured) {
  const cells = scenarios.map((name) => {
    const starts = fieldOf(variant.id, name, "load");
    const ends = fieldOf(variant.id, name, "loadEnd");
    return starts.length
      ? `${Math.max(...starts).toFixed(1)} → ${Math.max(...ends).toFixed(1)}`
      : "✗";
  });
  lines.push(`| ${labelOf(variant)} | ${cells.join(" | ")} |`);
}
const builtTargets = Object.entries(builds);
if (builtTargets.length) {
  lines.push("");
  lines.push(
    `## Compiled executables (\`bun build ${COMPILE_FLAGS.join(" ")}\`)`,
  );
  lines.push("");
  lines.push(
    "`-record` is the `--aot-record-order` build an `ordered` target's order file came from; `-ordered` is the rebuild with `--aot-order`.",
  );
  lines.push("");
  lines.push("| Executable | Build | Size |");
  lines.push("|---|---:|---:|");
  for (const [name, build] of builtTargets) {
    const target = name.replace(/-(record|ordered)$/u, "");
    const suffix = name.slice(target.length);
    lines.push(
      `| ${LABELS[target] ?? target}${suffix} | ${build.ok ? `${build.seconds.toFixed(1)} s` : "failed"} | ${build.bytes ? `${(build.bytes / 1e6).toFixed(1)} MB` : "—"} |`,
    );
  }
}
const notes = Object.entries(skipped);
if (notes.length) {
  lines.push("");
  lines.push("## Not measured");
  lines.push("");
  for (const [what, why] of notes) {
    const [id, scenario] = what.split("\t");
    const variant = variants.find((v) => v.id === id);
    lines.push(
      `- ${variant ? labelOf(variant) : id}${scenario ? ` · ${scenario}` : ""}: ${why}`,
    );
  }
}

const report = lines.join("\n");
console.log(report);
if (values.markdown) {
  writeFileSync(values.markdown, `${report}\n`);
}
if (values.json) {
  writeFileSync(
    values.json,
    JSON.stringify(
      {
        bun: Bun.version,
        bunRevision: Bun.revision,
        cpus,
        cpuModel,
        loadAtStart,
        maxLoad,
        maxWait: maxLoad === undefined ? undefined : maxWait,
        versions,
        threads: values.threads,
        connections: values.connections,
        duration: values.duration,
        warmup: values.warmup,
        rounds: values.rounds,
        routes: ROUTES,
        modes,
        compileFlags:
          modes.includes("compiled") || modes.includes("ordered")
            ? COMPILE_FLAGS
            : undefined,
        builds: Object.fromEntries(
          builtTargets.map(([target, build]) => [
            target,
            { ok: build.ok, seconds: build.seconds, bytes: build.bytes },
          ]),
        ),
        runs,
        skipped,
      },
      null,
      2,
    ),
  );
}
