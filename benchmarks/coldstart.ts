#!/usr/bin/env bun
/**
 * Start-up benchmark: how soon each framework answers, how its first
 * requests go, and how much memory it holds at rest, in each run mode.
 *
 *   bun coldstart.ts [--targets a,b|all] [--modes plain,aot,compiled,ordered]
 *                    [--scenarios static,json] [--runs 10] [--rss-runs 3]
 *                    [--build-dir dir] [--max-load N] [--max-wait 300]
 *                    [--json out.json] [--markdown out.md]
 *
 * Per (target, mode, scenario), `--runs` fresh processes, each measured:
 *
 * - **Time to first response:** from spawning the server until the first
 *   `200` to the scenario's request has been read. The server prints
 *   `READY <port>` once it listens; the request goes out at once.
 * - **First requests:** that first request and the next 99, one at a time on
 *   one keep-alive connection, with no warm-up: the latency of request 1,
 *   and the mean of requests 1–10 and 1–100.
 *
 * Per (target, mode), `--rss-runs` more fresh processes give the **idle
 * RSS**: resident memory (`VmRSS`) one second after `READY`, before any
 * request.
 *
 * The `compiled` and `ordered` modes run the executables `wrk.ts` built into
 * the same `--build-dir` (`<target>` and `<target>-ordered`); a mode whose
 * executable is missing is reported, not measured. The server is pinned to
 * CPU 0 and this script to the others, as in `wrk.ts`; with `--max-load`,
 * each process waits for the 1-minute load to fall under it first, and the
 * load is recorded at the start and end of each cell.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { spawn, spawnSync } from "bun";

const ALL_TARGETS = [
  "bun-common",
  "hono",
  "elysia",
  "bun-serve",
  "bun-nest",
  "bunavel",
  "hyper",
];
const ALL_MODES = ["plain", "aot", "compiled", "ordered"];

/** The request each scenario sends, and the body its `200` must carry. */
const SCENARIOS: Record<
  string,
  { path: string; init?: RequestInit; body: (text: string) => boolean }
> = {
  static: { path: "/static", body: (text) => text === "ok" },
  json: {
    path: "/json",
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"n":7}',
    },
    body: (text) => {
      try {
        const value = JSON.parse(text) as { ok?: unknown; n?: unknown };
        return value.ok === true && value.n === 7;
      } catch {
        return false;
      }
    },
  },
};

/** How each target is labelled in the report. */
const LABELS: Record<string, string> = {
  "bun-common": "bunnery (BunHttpAdapter)",
  "bun-nest": "bunnery Nest (reference)",
  bunavel: "bunavel",
  hyper: "Hyper",
  hono: "Hono",
  elysia: "Elysia 1.4",
  "bun-serve": "Bun.serve routes (floor)",
};

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    targets: { type: "string", default: "all" },
    modes: { type: "string", default: "plain,aot,compiled,ordered" },
    scenarios: { type: "string", default: "static,json" },
    runs: { type: "string", default: "10" },
    "rss-runs": { type: "string", default: "3" },
    "build-dir": { type: "string" },
    "max-load": { type: "string" },
    "max-wait": { type: "string", default: "300" },
    json: { type: "string" },
    markdown: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(
    "Usage: bun coldstart.ts [--targets a,b|all] [--modes plain,aot,compiled,ordered]\n" +
      "                        [--scenarios static,json] [--runs 10] [--rss-runs 3]\n" +
      "                        [--build-dir dir] [--max-load N] [--max-wait 300]\n" +
      "                        [--json f] [--markdown f]",
  );
  process.exit(0);
}

const list = (value: string, all: string[]) =>
  value === "all" ? all : value.split(",").map((item) => item.trim());
const targets = list(values.targets!, ALL_TARGETS);
const modes = list(values.modes!, ALL_MODES);
const scenarioNames = list(values.scenarios!, Object.keys(SCENARIOS));
const runsPerCell = Number(values.runs);
const rssRuns = Number(values["rss-runs"]);
const buildDir = values["build-dir"];
const maxLoad =
  values["max-load"] === undefined ? undefined : Number(values["max-load"]);
const maxWait = Number(values["max-wait"]);
for (const target of targets) {
  if (!ALL_TARGETS.includes(target)) {
    console.error(
      `unknown target ${target} (known: ${ALL_TARGETS.join(", ")})`,
    );
    process.exit(1);
  }
}
for (const mode of modes) {
  if (!ALL_MODES.includes(mode)) {
    console.error(`unknown mode ${mode} (known: ${ALL_MODES.join(", ")})`);
    process.exit(1);
  }
}
for (const name of scenarioNames) {
  if (SCENARIOS[name] === undefined) {
    console.error(`unknown scenario ${name}`);
    process.exit(1);
  }
}

const cpus = os.cpus().length;
const hasTaskset = spawnSync(["sh", "-c", "command -v taskset"]).exitCode === 0;
const pinned = hasTaskset && cpus > 1;
// This script on CPUs 1..n-1, so it never shares the server's core.
if (pinned) {
  spawnSync(["taskset", "-cp", `1-${cpus - 1}`, String(process.pid)]);
}

/** The servers' environment: production, and no `BUN_OPTIONS`. */
const serverEnv: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (name !== "BUN_OPTIONS" && value !== undefined) {
    serverEnv[name] = value;
  }
}
serverEnv.ROUTES = "1000";
serverEnv.NODE_ENV = "production";

/**
 * Targets served from a directory of their own, for a tsconfig of their own:
 * bunavel uses standard decorators, and Bun reads the decorator setting from
 * the working directory's tsconfig (`bunavel/tsconfig.json`); Hyper's app
 * imports its vendored framework through the `@hyper/*` paths of
 * `hyper/tsconfig.json`.
 */
const OWN_DIRECTORY: Record<string, string> = {
  bunavel: "bunavel",
  hyper: "hyper",
};

/** The directory `target` runs in. */
const cwdOf = (target: string) =>
  join(import.meta.dir, OWN_DIRECTORY[target] ?? "");

/** The command that serves `target` in `mode`, or why it cannot run. */
function serverArgv(target: string, mode: string): string[] | string {
  const entry =
    OWN_DIRECTORY[target] === undefined
      ? join(import.meta.dir, "scenarios/targets", `${target}.ts`)
      : join(cwdOf(target), "scenarios.ts");
  if (mode === "plain") {
    return [process.execPath, entry];
  }
  if (mode === "aot") {
    return [process.execPath, "--aot", entry];
  }
  if (buildDir === undefined) {
    return "no --build-dir given";
  }
  const executable = join(
    buildDir,
    mode === "ordered" ? `${target}-ordered` : target,
  );
  return existsSync(executable)
    ? [executable]
    : `no executable at ${executable} (build it with wrk.ts --modes ${mode})`;
}

/** Resident memory of `pid` (`field` of `/proc/<pid>/status`) in MB. */
function rssMb(pid: number, field: "VmRSS" | "VmHWM"): number | undefined {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = new RegExp(`${field}:\\s+(\\d+) kB`).exec(status)?.[1];
    return kb === undefined ? undefined : Number(kb) / 1024;
  } catch {
    return undefined;
  }
}

/**
 * Spawns `argv` pinned to CPU 0 and resolves at its `READY <port>` line,
 * with the milliseconds since the spawn.
 */
async function start(argv: string[], cwd: string) {
  const started = performance.now();
  const proc = spawn(pinned ? ["taskset", "-c", "0", ...argv] : argv, {
    cwd,
    env: serverEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const exited = proc.exited.then(() => null);
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const chunk = await Promise.race([reader.read(), exited]);
    if (chunk === null || chunk.done) {
      break;
    }
    text += decoder.decode(chunk.value);
    const ready = /READY (\d+)/.exec(text);
    if (ready) {
      reader.releaseLock();
      return { proc, port: Number(ready[1]), started };
    }
  }
  proc.kill();
  const stderr = await new Response(proc.stderr).text();
  throw new Error(
    stderr.trim().split("\n").at(-1) || "it did not print READY in time",
  );
}

/** Stops a server and waits for it. */
async function stop(proc: ReturnType<typeof spawn>): Promise<void> {
  proc.kill();
  await proc.exited;
}

/** With `--max-load`, waits for the 1-minute load to fall under it. */
async function waitForQuiet(): Promise<number> {
  if (maxLoad === undefined) {
    return 0;
  }
  const began = Date.now();
  while (os.loadavg()[0] >= maxLoad && Date.now() - began < maxWait * 1000) {
    await Bun.sleep(5000);
  }
  return Math.round((Date.now() - began) / 1000);
}

/** One fresh process's start-up figures, in ms. */
interface ColdRun {
  /** The 1-minute load before the process started. */
  load: number;
  /** The 1-minute load after its last request. */
  loadEnd: number;
  /** Seconds waited for the load gate. */
  waited: number;
  /** Spawn to `READY`. */
  ready: number;
  /** Spawn to the first `200` read. */
  firstResponse: number;
  /** Each of the first 100 requests' latency, the first included. */
  latencies: number[];
}

/** One fresh process's resident memory one second after `READY`. */
interface RssRun {
  load: number;
  idleRssMb: number | undefined;
}

const cold: Record<string, ColdRun[]> = {};
const idle: Record<string, RssRun[]> = {};
const failed: Record<string, string> = {};
const cellKey = (target: string, mode: string, scenario?: string) =>
  scenario === undefined
    ? `${target}@${mode}`
    : `${target}@${mode}\t${scenario}`;

/** Sends `scenario`'s request and checks the answer; its latency in ms. */
async function request(port: number, name: string): Promise<number> {
  const scenario = SCENARIOS[name];
  const began = performance.now();
  const response = await fetch(
    `http://127.0.0.1:${port}${scenario.path}`,
    scenario.init,
  );
  const text = await response.text();
  const took = performance.now() - began;
  if (response.status !== 200 || !scenario.body(text)) {
    throw new Error(
      `answered ${response.status} ${JSON.stringify(text.slice(0, 60))}`,
    );
  }
  return took;
}

const loadAtStart = os.loadavg()[0];
console.error(
  `Start-up benchmark — Bun ${Bun.version}+${Bun.revision.slice(0, 9)} · ${cpus} CPUs · load ${loadAtStart.toFixed(2)} · ` +
    `${runsPerCell} cold runs per cell, ${rssRuns} for idle RSS · modes ${modes.join(", ")}`,
);

for (const target of targets) {
  for (const mode of modes) {
    const argv = serverArgv(target, mode);
    if (typeof argv === "string") {
      failed[cellKey(target, mode)] = argv;
      console.error(`  ! ${target}@${mode}: ${argv}`);
      continue;
    }
    for (let run = 0; run < rssRuns; run++) {
      const waited = await waitForQuiet();
      const load = os.loadavg()[0];
      try {
        const server = await start(argv, cwdOf(target));
        await Bun.sleep(1000);
        const mb = rssMb(server.proc.pid, "VmRSS");
        await stop(server.proc);
        (idle[cellKey(target, mode)] ??= []).push({ load, idleRssMb: mb });
        console.error(
          `${`${target}@${mode}`.padEnd(22)} idle RSS ${mb?.toFixed(1)} MB (load ${load.toFixed(2)}${waited ? `, waited ${waited}s` : ""})`,
        );
      } catch (error) {
        failed[cellKey(target, mode)] = (error as Error).message;
        break;
      }
    }
    if (failed[cellKey(target, mode)]) {
      console.error(`  ! ${target}@${mode}: ${failed[cellKey(target, mode)]}`);
      continue;
    }
    for (const name of scenarioNames) {
      for (let run = 0; run < runsPerCell; run++) {
        const waited = await waitForQuiet();
        const load = os.loadavg()[0];
        let server: Awaited<ReturnType<typeof start>> | undefined;
        try {
          server = await start(argv, cwdOf(target));
          const ready = performance.now() - server.started;
          const latencies = [await request(server.port, name)];
          const firstResponse = performance.now() - server.started;
          while (latencies.length < 100) {
            latencies.push(await request(server.port, name));
          }
          const result: ColdRun = {
            load,
            loadEnd: os.loadavg()[0],
            waited,
            ready,
            firstResponse,
            latencies,
          };
          (cold[cellKey(target, mode, name)] ??= []).push(result);
          console.error(
            `${`${target}@${mode}`.padEnd(22)} ${name.padEnd(7)} run ${run + 1}: first 200 at ${firstResponse.toFixed(1)} ms, request 1 ${latencies[0].toFixed(2)} ms (load ${load.toFixed(2)})`,
          );
        } catch (error) {
          failed[cellKey(target, mode, name)] = (error as Error).message;
          console.error(
            `  ! ${target}@${mode} ${name}: ${(error as Error).message}`,
          );
          break;
        } finally {
          if (server) {
            await stop(server.proc);
          }
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
const ms = (n: number) =>
  Number.isFinite(n) ? n.toFixed(n < 10 ? 2 : 1) : "—";

const rows: { target: string; mode: string }[] = [];
for (const target of targets) {
  for (const mode of modes) {
    rows.push({ target, mode });
  }
}
const label = (target: string, mode: string) =>
  `${LABELS[target] ?? target} · ${mode}`;

const lines: string[] = [];
lines.push("# Start-up benchmark");
lines.push("");
const allLoads = Object.values(cold)
  .flat()
  .map((run) => run.load);
const allEnds = Object.values(cold)
  .flat()
  .map((run) => run.loadEnd);
const overLimit =
  maxLoad === undefined ? 0 : allLoads.filter((n) => n >= maxLoad).length;
const pinNote = pinned ? " · the server on CPU 0, the client on the rest" : "";
const loadNote = allLoads.length
  ? ` · 1-minute load ${Math.min(...allLoads).toFixed(2)}–${Math.max(...allLoads).toFixed(2)} at the start of a run, ${Math.min(...allEnds).toFixed(2)}–${Math.max(...allEnds).toFixed(2)} at its end`
  : "";
const gateNote =
  maxLoad === undefined
    ? ""
    : `; each run waited for a load under ${maxLoad} (at most ${maxWait}s), and ${overLimit} of ${allLoads.length} started over it`;
lines.push(
  `Bun ${Bun.version}+${Bun.revision.slice(0, 9)} · ${cpus} CPUs (${os.cpus()[0]?.model ?? "unknown CPU"}) · ${runsPerCell} fresh processes per cell, medians${pinNote}${loadNote}${gateNote}.`,
);

for (const name of scenarioNames) {
  lines.push("");
  lines.push(`## ${name}: time to first response and the first requests`);
  lines.push("");
  lines.push(
    "Spawn → `READY` and spawn → first `200` (median, and min–max across runs); then the latency of request 1, and the mean of requests 1–10 and 1–100 on a fresh process, in ms.",
  );
  lines.push("");
  lines.push(
    "| Framework · mode | READY | First 200 | First 200 (min–max) | Request 1 | Mean 1–10 | Mean 1–100 | Load start → end |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const { target, mode } of rows) {
    const runs = cold[cellKey(target, mode, name)];
    const why =
      failed[cellKey(target, mode, name)] ?? failed[cellKey(target, mode)];
    if (!runs?.length) {
      lines.push(`| ${label(target, mode)} | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | — |`);
      if (why === undefined) {
        failed[cellKey(target, mode, name)] = "not measured";
      }
      continue;
    }
    const first = runs.map((run) => run.firstResponse);
    lines.push(
      `| ${label(target, mode)} | ${ms(median(runs.map((run) => run.ready)))} | ${ms(median(first))} | ${ms(Math.min(...first))}–${ms(Math.max(...first))} | ${ms(median(runs.map((run) => run.latencies[0])))} | ${ms(median(runs.map((run) => mean(run.latencies.slice(0, 10)))))} | ${ms(median(runs.map((run) => mean(run.latencies))))} | ${Math.max(...runs.map((run) => run.load)).toFixed(1)} → ${Math.max(...runs.map((run) => run.loadEnd)).toFixed(1)} |`,
    );
  }
}

lines.push("");
lines.push("## Idle RSS");
lines.push("");
lines.push(
  "Resident memory (`VmRSS`) one second after `READY`, before any request (median of the runs, MB).",
);
lines.push("");
lines.push("| Framework · mode | Idle RSS | Runs | Highest load at start |");
lines.push("|---|---:|---:|---:|");
for (const { target, mode } of rows) {
  const runs = (idle[cellKey(target, mode)] ?? []).filter(
    (run) => run.idleRssMb !== undefined,
  );
  lines.push(
    runs.length
      ? `| ${label(target, mode)} | ${median(runs.map((run) => run.idleRssMb!)).toFixed(1)} | ${runs.length} | ${Math.max(...runs.map((run) => run.load)).toFixed(1)} |`
      : `| ${label(target, mode)} | ✗ | 0 | — |`,
  );
}

const notes = Object.entries(failed);
if (notes.length) {
  lines.push("");
  lines.push("## Not measured");
  lines.push("");
  for (const [what, why] of notes) {
    const [id, scenario] = what.split("\t");
    lines.push(`- ${id}${scenario ? ` · ${scenario}` : ""}: ${why}`);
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
        loadAtStart,
        maxLoad,
        maxWait: maxLoad === undefined ? undefined : maxWait,
        runsPerCell,
        rssRuns,
        modes,
        scenarios: scenarioNames,
        cold,
        idle,
        failed,
      },
      null,
      2,
    ),
  );
}
