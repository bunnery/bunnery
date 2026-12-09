#!/usr/bin/env bun
/**
 * Runs the AOT pattern catalogue: every variant of every pattern under plain
 * `bun` (the JIT) and as a `bun build --compile --aot` executable, and records
 * what `bun check --aot --explain=json` says about each.
 *
 * ```bash
 * bun run.ts [--patterns a,b] [--runs 5] [--cpu 0] [--build-dir <dir>]
 *            [--json <file>] [--markdown <file>]
 * ```
 *
 * Each variant is its own program (`<pattern>/<variant>.ts`), whose first
 * line says whether it is the pattern in use today (`// Current pattern:`) or
 * a candidate (`// Candidate:`). Each run is a fresh process pinned to one
 * CPU with `taskset`; the runs are interleaved (every variant and mode of run
 * 1, then run 2, …), so drift on a shared machine spreads over every cell.
 * A cell's figure is the median over its runs of each run's median window,
 * and its best is the best window of any run. Every run of every variant of
 * a pattern must print the same checksum, in both modes.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const HERE = import.meta.dir;
const { values } = parseArgs({
  options: {
    patterns: { type: "string" },
    runs: { type: "string", default: "5" },
    cpu: { type: "string", default: "0" },
    "build-dir": { type: "string" },
    json: { type: "string" },
    markdown: { type: "string" },
  },
});

/** One program of the catalogue. */
interface Variant {
  /** The pattern's directory name. */
  pattern: string;
  /** The file name without `.ts`. */
  name: string;
  /** Whether its first line marks it as the pattern in use today. */
  current: boolean;
  /** Its first comment line, without the marker. */
  summary: string;
}

/** What `bun check --aot --explain=json` reported for one variant. */
interface Explain {
  /** Accesses at a fixed offset. */
  free: number;
  /** Accesses that check the shape first. */
  tested: number;
  /** Accesses that look the property up by name. */
  byName: number;
  /** Slower accesses the report does not count (they run once, or cost little). */
  needNoFix: number;
  /** Warnings in the program's own code. */
  warnings: number;
  /** Notes in the program's own code. */
  notes: number;
  /** The causes of the entries, each with its access count. */
  causes: Record<string, number>;
}

/** One cell's measurements: operations per second per run. */
interface Cell {
  /** Each run's median window. */
  medians: number[];
  /** Each run's best window. */
  bests: number[];
  /** Each run's checksum. */
  sinks: string[];
  /** The 1-minute load at the start of each run. */
  loads: number[];
}

const all: Variant[] = [];
for (const pattern of readdirSync(HERE, { withFileTypes: true })) {
  if (!pattern.isDirectory()) continue;
  if (values.patterns && !values.patterns.split(",").includes(pattern.name))
    continue;
  for (const file of readdirSync(join(HERE, pattern.name)).sort()) {
    if (!file.endsWith(".ts") || file === "shared.ts") continue;
    const first =
      readFileSync(join(HERE, pattern.name, file), "utf8").split("\n")[0] ?? "";
    const current = first.startsWith("// Current pattern:");
    const summary = first
      .replace(/^\/\/ (Current pattern|Candidate):\s*/, "")
      .replace(/^\/\/\s*/, "");
    all.push({
      pattern: pattern.name,
      name: file.slice(0, -3),
      current,
      summary,
    });
  }
}
all.sort((a, b) =>
  a.pattern === b.pattern
    ? Number(b.current) - Number(a.current)
    : a.pattern.localeCompare(b.pattern),
);

const env = { ...process.env };
delete env.AGENT;
delete env.CLAUDECODE;
delete env.REPL_ID;

const buildDir = values["build-dir"] ?? join(HERE, ".build");
mkdirSync(buildDir, { recursive: true });
const id = (v: Variant) => `${v.pattern}/${v.name}`;
const exe = (v: Variant) => join(buildDir, `${v.pattern}--${v.name}`);

const explains = new Map<string, Explain>();
for (const v of all) {
  const src = join(HERE, v.pattern, `${v.name}.ts`);
  const out = spawnSync("bun", ["check", "--aot", "--explain=json", src], {
    cwd: HERE,
    env,
    encoding: "utf8",
  });
  const lines = `${out.stdout}${out.stderr}`.split("\n");
  const totals = JSON.parse(
    lines.find((l) => l.startsWith('{"accesses"')) ?? "null",
  ) as {
    accesses: {
      free: number;
      tested: number;
      byName: number;
      needNoFix: number;
    };
  } | null;
  if (!totals)
    throw new Error(`${id(v)}: no explain totals\n${out.stdout}${out.stderr}`);
  const causes: Record<string, number> = {};
  let warnings = 0;
  let notes = 0;
  for (const line of lines) {
    if (!line.startsWith('{"rank"')) continue;
    const entry = JSON.parse(line) as {
      inDependency: boolean;
      level: string;
      why?: string;
      accesses?: number;
    };
    if (entry.inDependency) continue;
    if (entry.level === "warn") warnings++;
    else notes++;
    const why = entry.why || "(unranked)";
    causes[why] = (causes[why] ?? 0) + (entry.accesses ?? 0);
  }
  const { free, tested, byName, needNoFix } = totals.accesses;
  explains.set(id(v), {
    free,
    tested,
    byName,
    needNoFix,
    warnings,
    notes,
    causes,
  });
  const build = spawnSync(
    "bun",
    ["build", "--compile", "--aot", src, "--outfile", exe(v)],
    { cwd: HERE, env, encoding: "utf8" },
  );
  if (build.status !== 0)
    throw new Error(`${id(v)}: build failed\n${build.stdout}${build.stderr}`);
  console.error(`built ${id(v)}`);
}

const cells = new Map<string, Cell>();
const runs = Number(values.runs);
for (let r = 0; r < runs; r++) {
  for (const v of all) {
    for (const mode of ["plain", "compiled"] as const) {
      const argv =
        mode === "plain"
          ? [
              "taskset",
              "-c",
              values.cpu,
              "bun",
              join(HERE, v.pattern, `${v.name}.ts`),
            ]
          : ["taskset", "-c", values.cpu, exe(v)];
      const load = loadavg()[0] ?? 0;
      const out = spawnSync(argv[0], argv.slice(1), {
        cwd: HERE,
        env,
        encoding: "utf8",
      });
      const m = out.stdout.match(/ops\/s (\d+) best (\d+) sink (\S+)/);
      if (!m)
        throw new Error(
          `${id(v)} ${mode}: no result\n${out.stdout}${out.stderr}`,
        );
      const key = `${id(v)}@${mode}`;
      const cell = cells.get(key) ?? {
        medians: [],
        bests: [],
        sinks: [],
        loads: [],
      };
      cell.medians.push(Number(m[1]));
      cell.bests.push(Number(m[2]));
      cell.sinks.push(m[3]);
      cell.loads.push(load);
      cells.set(key, cell);
    }
  }
  console.error(`run ${r + 1} done, load ${(loadavg()[0] ?? 0).toFixed(2)}`);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
const fmt = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : `${(n / 1e3).toFixed(0)} k`;
const pct = (a: number, b: number) =>
  `${a >= b ? "+" : "−"}${Math.abs((a / b - 1) * 100).toFixed(0)}%`;

const problems: string[] = [];
const md: string[] = [];
const revision = spawnSync("bun", ["--revision"], {
  encoding: "utf8",
}).stdout.trim();
md.push(
  `Bun ${revision} · ${cpus().length} CPUs (${cpus()[0]?.model ?? "unknown"}) · pinned to CPU ${values.cpu} · ${runs} interleaved runs per cell, each a fresh process · ops/s: median over runs of each run's median window.`,
  "",
);
for (const pattern of [...new Set(all.map((v) => v.pattern))]) {
  const vs = all.filter((v) => v.pattern === pattern);
  const base = vs.find((v) => v.current) ?? vs[0];
  const sinks = new Set(
    vs.flatMap((v) =>
      ["plain", "compiled"].flatMap((m) => cells.get(`${id(v)}@${m}`)!.sinks),
    ),
  );
  if (sinks.size !== 1)
    problems.push(`${pattern}: checksums differ (${[...sinks].join(", ")})`);
  md.push(`### ${pattern}`, "");
  md.push(
    "| Variant | JIT ops/s | vs current | Compiled ops/s | vs current | Compiled / JIT | Full speed | Warnings | Causes |",
  );
  md.push("|---|---:|---:|---:|---:|---:|---:|---:|---|");
  const basePlain = median(cells.get(`${id(base)}@plain`)!.medians);
  const baseComp = median(cells.get(`${id(base)}@compiled`)!.medians);
  for (const v of vs) {
    const p = median(cells.get(`${id(v)}@plain`)!.medians);
    const c = median(cells.get(`${id(v)}@compiled`)!.medians);
    const e = explains.get(id(v))!;
    const counted = e.free + e.tested + e.byName - e.needNoFix;
    const causes =
      Object.entries(e.causes)
        .map(([k, n]) => `${k} ${n}`)
        .join(", ") || "—";
    md.push(
      `| \`${v.name}\`${v.current ? " (current)" : ""}: ${v.summary} | ${fmt(p)} | ${v === base ? "—" : pct(p, basePlain)} | ${fmt(c)} | ${v === base ? "—" : pct(c, baseComp)} | ${(c / p).toFixed(2)}× | ${e.free}/${counted} | ${e.warnings} | ${causes} |`,
    );
  }
  md.push("");
}
if (problems.length)
  md.push("**Problems:**", "", ...problems.map((p) => `- ${p}`), "");
const report = md.join("\n");
console.log(report);
if (values.markdown) writeFileSync(values.markdown, report);
if (values.json) {
  writeFileSync(
    values.json,
    JSON.stringify(
      {
        revision,
        cpu: values.cpu,
        runs,
        variants: all,
        explains: Object.fromEntries(explains),
        cells: Object.fromEntries(cells),
      },
      null,
      2,
    ),
  );
}
if (problems.length) process.exit(1);
