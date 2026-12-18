#!/usr/bin/env bun
/**
 * Runs `aot-encryption.ts` in fresh processes, interleaved, under the JIT and
 * as executables, for one checkout or several (an A/B):
 *
 * ```bash
 * bun aot-encryption-run.ts --build-dir <dir> --out <dir>
 * bun aot-encryption-run.ts --roots before=<checkout>,after=.. --build-dir <dir> --out <dir>
 * ```
 *
 * Every scenario of run 1 in every checkout and mode, then run 2, and so on,
 * the order of the (checkout, mode) pairs turning by one each run. Each
 * process is pinned to `--cpus` with `taskset`. Modes: `jit` (`bun <file>`),
 * `aot` (a `bun build --compile --aot` executable), `compile` (a plain
 * `bun build --compile` one, the control), `aotrun` (`bun --aot <file>`).
 * The executables are built into `--build-dir` before the first run and
 * removed after the last (`--keep-build` keeps them).
 *
 * One key pair is made for the whole run and handed to every process in its
 * environment: never written to a file. Writes `raw.jsonl`, one line per
 * process, and `summary.md` (medians of the runs' medians, their range, the
 * ratio to the JIT and, with several checkouts, to the first) into `--out`.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { generateEncryptionKeys } from "../packages/encryption/lib/server/index";
import { SCENARIOS } from "./aot-encryption";

const { values } = parseArgs({
  options: {
    roots: { type: "string" },
    modes: { type: "string", default: "jit,aot,compile" },
    scenarios: { type: "string" },
    runs: { type: "string", default: "5" },
    starts: { type: "string", default: "10" },
    cpus: { type: "string", default: "4-7" },
    out: { type: "string" },
    "build-dir": { type: "string" },
    "keep-build": { type: "boolean", default: false },
  },
});

if (values.out === undefined || values["build-dir"] === undefined)
  throw new Error("--out and --build-dir are required");
const OUT = resolve(values.out);
const BUILD = resolve(values["build-dir"]);
const RUNS = Number(values.runs);
const STARTS = Number(values.starts);
const CPUS = values.cpus;
const MODES = values.modes.split(",");
const SCENARIO_LIST: readonly string[] =
  values.scenarios?.split(",") ?? SCENARIOS;

/** Each checkout by name: the directory holding its `benchmarks/`. */
const ROOTS = (values.roots ?? `current=${resolve(import.meta.dir, "..")}`)
  .split(",")
  .map((entry) => {
    const [name, dir] = entry.split("=");
    if (!name || !dir)
      throw new Error(`--roots: expected name=dir, got ${entry}`);
    const file = join(resolve(dir), "benchmarks", "aot-encryption.ts");
    if (!existsSync(file)) throw new Error(`${name}: no ${file}`);
    return { name, file };
  });

mkdirSync(OUT, { recursive: true });
mkdirSync(BUILD, { recursive: true });
const RAW = join(OUT, "raw.jsonl");
writeFileSync(RAW, "");

const pair = generateEncryptionKeys({ id: "bench" });
const env: Record<string, string | undefined> = {
  ...process.env,
  ENC_PRIVATE: pair.privateKey,
  ENC_PUBLIC: pair.publicKey,
};
// These switch Bun's output to a format for AI agents.
delete env.AGENT;
delete env.CLAUDECODE;
delete env.REPL_ID;

/** The command line of `root` in `mode`. */
function command(root: { name: string; file: string }, mode: string): string[] {
  if (mode === "jit") return ["bun", root.file];
  if (mode === "aotrun") return ["bun", "--aot", root.file];
  if (mode === "aot" || mode === "compile")
    return [join(BUILD, `${root.name}-${mode}`)];
  throw new Error(`unknown mode ${mode}`);
}

for (const root of ROOTS) {
  for (const mode of MODES.filter((m) => m === "aot" || m === "compile")) {
    const outfile = join(BUILD, `${root.name}-${mode}`);
    const flags = mode === "aot" ? ["--compile", "--aot"] : ["--compile"];
    const built = spawnSync(
      "bun",
      ["build", ...flags, root.file, "--outfile", outfile],
      {
        env,
        encoding: "utf8",
      },
    );
    if (built.status !== 0)
      throw new Error(`${root.name} ${mode}: ${built.stderr}`);
    console.log(`built ${outfile}`);
  }
}

/** One process's line, with where and when it ran. */
interface Row {
  run: number;
  root: string;
  mode: string;
  scenario: string;
  load: number;
  wallMs: number;
  error?: string;
  ops?: number;
  p50?: number;
  p99?: number;
  rss?: number;
  firstDecryptMs?: number;
  check?: string;
}
const rows: Row[] = [];

/** Runs one process and records its line. */
function once(
  root: (typeof ROOTS)[number],
  mode: string,
  scenario: string,
  run: number,
): Row {
  const load = loadavg()[0];
  const started = performance.now();
  const result = spawnSync("taskset", ["-c", CPUS, ...command(root, mode)], {
    cwd: BUILD,
    env: { ...env, SCENARIO: scenario },
    encoding: "utf8",
    timeout: 300_000,
  });
  const wallMs = performance.now() - started;
  const line = result.stdout
    .trim()
    .split("\n")
    .findLast((l) => l.startsWith("{"));
  const base = { run, root: root.name, mode, scenario, load, wallMs };
  const row: Row =
    result.status === 0 && line !== undefined
      ? { ...base, ...(JSON.parse(line) as Partial<Row>) }
      : {
          ...base,
          error: `exit ${result.status} ${result.stderr.slice(-800)}`,
        };
  appendFileSync(RAW, `${JSON.stringify(row)}\n`);
  if (row.error !== undefined)
    console.error(`FAIL ${root.name} ${mode} ${scenario}: ${row.error}`);
  rows.push(row);
  return row;
}

const pairs = ROOTS.flatMap((root) => MODES.map((mode) => ({ root, mode })));
const revision = spawnSync("bun", ["--revision"], {
  encoding: "utf8",
}).stdout.trim();
console.log(`bun ${revision}; runs ${RUNS}, starts ${STARTS}, cpus ${CPUS}`);
for (let run = 1; run <= RUNS; run++) {
  const order = pairs.map((_, i) => pairs[(i + run - 1) % pairs.length]);
  for (const scenario of SCENARIO_LIST)
    for (const { root, mode } of order) {
      const row = once(root, mode, scenario, run);
      console.log(
        `run ${run} ${scenario.padEnd(12)} ${root.name.padEnd(8)} ${mode.padEnd(8)} ops ${Math.round(row.ops ?? 0)} load ${load(row)}`,
      );
    }
  for (const { root, mode } of order)
    for (let s = 0; s < STARTS; s++) once(root, mode, "startup", run);
  console.log(`run ${run} startup done (load ${loadavg()[0].toFixed(1)})`);
}

if (!values["keep-build"]) rmSync(BUILD, { recursive: true, force: true });

/** The row's load, printed. */
function load(row: Row): string {
  return row.load.toFixed(1);
}

/** The median of `xs`. */
function median(xs: readonly number[]): number {
  const s = xs.toSorted((a, b) => a - b);
  const n = s.length;
  if (n === 0) return Number.NaN;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** `x` with `digits` decimals, or a dash. */
function fmt(x: number, digits = 0): string {
  return Number.isFinite(x) ? x.toFixed(digits) : "-";
}

/** The successful rows of one cell. */
function cell(root: string, mode: string, scenario: string): Row[] {
  return rows.filter(
    (r) =>
      r.error === undefined &&
      r.root === root &&
      r.mode === mode &&
      r.scenario === scenario,
  );
}

const first = ROOTS[0].name;
let md = `# @bunnery/encryption: JIT and executables${ROOTS.length > 1 ? `, ${ROOTS.map((r) => r.name).join(" vs ")}` : ""}\n\n`;
md += `bun ${revision}; ${RUNS} runs, ${STARTS} starts per run, CPUs ${CPUS}; ops/s are the median of each process's five windows, then the median and range over the runs.\n\n`;
md += `| scenario | mode | checkout | ops/s | range | p50 ms | p99 ms | RSS MB | vs jit |${ROOTS.length > 1 ? ` vs ${first} |` : ""} load |\n`;
md += `|---|---|---|---:|---|---:|---:|---:|---:|${ROOTS.length > 1 ? "---:|" : ""}---|\n`;
for (const scenario of SCENARIO_LIST)
  for (const mode of MODES)
    for (const root of ROOTS) {
      const rs = cell(root.name, mode, scenario);
      const failed = rows.filter(
        (r) =>
          r.error !== undefined &&
          r.root === root.name &&
          r.mode === mode &&
          r.scenario === scenario,
      ).length;
      const ops = rs.map((r) => r.ops ?? Number.NaN);
      const m = median(ops);
      const jit = median(
        cell(root.name, "jit", scenario).map((r) => r.ops ?? Number.NaN),
      );
      const base = median(
        cell(first, mode, scenario).map((r) => r.ops ?? Number.NaN),
      );
      const loads = rs.map((r) => r.load);
      md += `| ${scenario} | ${mode}${failed ? ` (${failed} failed)` : ""} | ${root.name} | ${fmt(m)} | ${fmt(Math.min(...ops))}-${fmt(Math.max(...ops))} | ${fmt(median(rs.map((r) => r.p50 ?? Number.NaN)), 3)} | ${fmt(median(rs.map((r) => r.p99 ?? Number.NaN)), 3)} | ${fmt(median(rs.map((r) => (r.rss ?? Number.NaN) / 1048576)), 1)} | ${fmt(m / jit, 2)} |${ROOTS.length > 1 ? ` ${fmt(m / base, 2)} |` : ""} ${fmt(Math.min(...loads), 1)}-${fmt(Math.max(...loads), 1)} |\n`;
    }
md += `\n## Start-up: process start to the first decrypted message, ${STARTS} starts in each of ${RUNS} runs\n\n`;
md += `| mode | checkout | in-process ms | range | spawn to exit ms | range | RSS MB |\n|---|---|---:|---|---:|---|---:|\n`;
for (const mode of MODES)
  for (const root of ROOTS) {
    const rs = cell(root.name, mode, "startup");
    const inProcess = rs.map((r) => r.firstDecryptMs ?? Number.NaN);
    const wall = rs.map((r) => r.wallMs);
    md += `| ${mode} | ${root.name} | ${fmt(median(inProcess), 1)} | ${fmt(Math.min(...inProcess), 1)}-${fmt(Math.max(...inProcess), 1)} | ${fmt(median(wall), 1)} | ${fmt(Math.min(...wall), 1)}-${fmt(Math.max(...wall), 1)} | ${fmt(median(rs.map((r) => (r.rss ?? Number.NaN) / 1048576)), 1)} |\n`;
  }
writeFileSync(join(OUT, "summary.md"), md);
console.log(md);
