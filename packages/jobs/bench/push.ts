/* eslint-disable antfu/no-top-level-await, n/no-top-level-await, no-console */
import type { PushContender, PushScenario } from "./contenders/push/index";
import type { Baseline } from "./lib/compare";
import type { Backend, Measurement } from "./lib/types";
import process from "node:process";
import { parseArgs } from "node:util";
import { pushContenders } from "./contenders/push/index";
import { compare, reportComparison, toBaseline } from "./lib/compare";
import { backendAvailable, backendUrl, unavailableHint } from "./lib/env";
import { childArgs, emit, runChild } from "./lib/harness";
import { runPushScenario } from "./lib/push-scenarios";
import { byBackend, footnotes, throughputTable } from "./lib/report";

/**
 * Push-mode benchmarks: jobs claimed by a remote worker and run by a remote
 * executor on this machine, over each binding.
 *
 *   bun push.ts --verify                  prove every binding is correct
 *   bun push.ts                           every scenario, every reachable backend
 *   bun push.ts -s push-batch -b redis    one scenario, one backend
 *   bun push.ts --json > push.json        machine-readable output
 *
 * What is measured is the protocol between the worker and the executor (the
 * signing, the JSON, the framing of each binding), with the network taken
 * out: everything is on loopback. There is no local rival to rank against;
 * the README's "Push mode" section says why, and each figure is guarded only
 * against its own baseline.
 *
 * `target-local` runs the same drain without leaving the machine, on each
 * local target (in-process, a fresh Worker, a fresh child process), as the
 * frame the push figures are read against.
 *
 * Like the other suites, every contender runs in its own freshly spawned
 * process, and its executor in another.
 */

/** Every scenario, in the order they are run. */
const ALL_SCENARIOS: PushScenario[] = [
  "push-loopback",
  "push-batch",
  "push-workerd",
  "gateway-loopback",
  "target-local",
];

/** What each scenario measures, for the report heading. */
const SCENARIO_BLURB: Record<PushScenario, string> = {
  "push-loopback":
    "drain a backlog through a remote executor under Bun on loopback, one job per invoke, per binding",
  "push-batch":
    "the same drain with several jobs per invoke, at each --batches size: where batching stops paying",
  "push-workerd":
    "the same drain against the Cloudflare adapter in a real workerd (miniflare)",
  "gateway-loopback":
    "the same drain with the worker listening and the executor dialling in",
  "target-local":
    "the same drain run on this machine: in-process, in a fresh Worker, in a fresh child process",
};

/** The jobs each contender drains under --verify: a handful, for correctness. */
const VERIFY_JOBS = 50;

/** The batch size --verify checks push-batch at. */
const VERIFY_BATCH = 5;

/** Prints the usage banner. */
function printHelp(): void {
  console.log(`
Usage: bun push.ts [options]

Options:
  -s, --scenario <names>  Scenario(s): comma list or 'all'   (default: all)
                          ${ALL_SCENARIOS.join(" | ")}
  -c, --contenders <ids>  Contender(s): comma list or 'all'  (default: all)
  -b, --backends <names>  Backend(s): comma list or 'all'    (default: all)
                          memory | redis
  -n, --jobs <n>          Jobs per run                       (default: 2000)
      --concurrency <n>   Attempts the worker keeps in flight (default: 16)
      --batches <list>    Batch sizes for 'push-batch'       (default: 1,5,25,100)
      --budget <s>        Seconds before a run is abandoned  (default: 120)
      --verify            Drain ${VERIFY_JOBS} jobs through every contender, checking each
                          ran and completed exactly once, then exit without
                          timing anything
      --verbose           Show each child's stderr
      --json              Emit raw JSON results
      --save-baseline     Record this run as the committed baseline
      --compare           Fail if anything regressed against the baseline
  -h, --help              Show this help

Examples:
  bun push.ts --verify
  bun push.ts -s push-loopback -b memory
  bun push.ts -s push-batch -b redis --batches 1,25
`);
}

const { values } = parseArgs({
  options: {
    scenario: { type: "string", short: "s", default: "all" },
    contenders: { type: "string", short: "c", default: "all" },
    backends: { type: "string", short: "b", default: "all" },
    jobs: { type: "string", short: "n", default: "2000" },
    concurrency: { type: "string", default: "16" },
    batches: { type: "string", default: "1,5,25,100" },
    budget: { type: "string", default: "120" },
    verify: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    "save-baseline": { type: "boolean", default: false },
    compare: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
    // Internal: the driver re-invokes this file per contender.
    child: { type: "string" },
    "child-scenario": { type: "string" },
    "child-name": { type: "string" },
    batch: { type: "string", default: "1" },
  },
  allowPositionals: false,
});

if (values.help) {
  printHelp();
  process.exit(0);
}

/** Parses an integer option, falling back when it is absent or malformed. */
function toInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Where the committed baseline for this benchmark lives. */
const BASELINE = new URL("baselines/push.json", import.meta.url).pathname;

const config = {
  jobs: Math.max(1, toInt(values.jobs, 2000)),
  concurrency: Math.max(1, toInt(values.concurrency, 16)),
  batches: String(values.batches)
    .split(",")
    .map((part) => toInt(part.trim(), 0))
    .filter((size) => size > 0),
  batch: Math.max(1, toInt(values.batch, 1)),
  budget: Math.max(5, toInt(values.budget, 120)),
  verify: !!values.verify,
  verbose: !!values.verbose,
  json: !!values.json,
  saveBaseline: !!values["save-baseline"],
  compare: !!values.compare,
};

const registry = pushContenders();

/** Every contender is ours: there is no rival in this suite. */
const OURS: ReadonlySet<string> = new Set(registry.map((entry) => entry.id));

/** Splits a comma list, or returns every value when it reads "all". */
function select<T extends string>(raw: string | undefined, all: T[]): T[] {
  if (!raw || raw === "all") return all;
  return String(raw)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean) as T[];
}

/* ------------------------------------------------------------------ *
 * Child mode: one contender, one scenario, one batch size, one JSON line
 * ------------------------------------------------------------------ */

if (values.child) {
  const contender = registry.find((entry) => entry.id === values.child);

  if (!contender) {
    console.error(`Unknown contender: ${values.child}`);
    process.exit(1);
  }

  const measurement = await runPushScenario(
    contender,
    String(values["child-scenario"]) as PushScenario,
    {
      jobs: config.jobs,
      concurrency: config.concurrency,
      batch: config.batch,
      budgetSeconds: config.budget,
      name: String(values["child-name"] ?? "bench"),
      url: backendUrl(contender.backend),
    },
  );

  emit([measurement]);
  process.exit(0);
}

/* ------------------------------------------------------------------ *
 * Driver mode
 * ------------------------------------------------------------------ */

const scenarios = select<PushScenario>(values.scenario, ALL_SCENARIOS);
for (const scenario of scenarios) {
  if (!ALL_SCENARIOS.includes(scenario)) {
    console.error(`Unknown scenario: "${scenario}"`);
    process.exit(1);
  }
}
if (config.batches.length === 0) {
  console.error("--batches needs at least one positive size, e.g. 1,25");
  process.exit(1);
}

const ALL_BACKENDS: Backend[] = ["memory", "redis"];
const backends = select<Backend>(values.backends, ALL_BACKENDS);
const wantedIds = select(
  values.contenders,
  registry.map((entry) => entry.id),
);

const chosen = registry.filter(
  (entry) =>
    wantedIds.includes(entry.id) &&
    backends.includes(entry.backend) &&
    entry.scenarios.some((scenario) => scenarios.includes(scenario)),
);

if (chosen.length === 0) {
  console.error("No contender matched the selection.");
  process.exit(1);
}

/* A backend that does not answer is announced, never silently dropped. */
const reachable = new Set<Backend>();
const neededBackends = [...new Set(chosen.map((entry) => entry.backend))];

console.log(`\nBun ${Bun.version} — push-mode benchmarks\n`);
console.log("Backends");
for (const backend of neededBackends) {
  if (await backendAvailable(backend)) {
    reachable.add(backend);
    console.log(
      `  ok    ${backend.padEnd(9)} ${backendUrl(backend) || "(in this process)"}`,
    );
  } else {
    console.log(`  --    ${unavailableHint(backend)}`);
  }
}

const runnable = chosen.filter((entry) => reachable.has(entry.backend));
if (runnable.length === 0) {
  console.error(
    "\nNo backend is reachable. Start one with scripts/setup-databases.ts --docker.",
  );
  process.exit(1);
}

/** A fresh queue name per run, so nothing a previous run left behind is seen. */
const runId = Date.now().toString(36);

/** One child run: a contender, a scenario and a batch size. */
interface Plan {
  /** Who runs. */
  contender: PushContender;
  /** What it runs. */
  scenario: PushScenario;
  /** Jobs per invoke. */
  batch: number;
}

/** Every child run the selection asks for, in order. */
function plans(sizes: readonly number[]): Plan[] {
  const out: Plan[] = [];
  for (const scenario of scenarios) {
    for (const contender of runnable) {
      if (!contender.scenarios.includes(scenario)) continue;
      for (const batch of scenario === "push-batch" ? sizes : [1]) {
        out.push({ contender, scenario, batch });
      }
    }
  }
  return out;
}

/** Runs one plan in a child process. */
async function run(
  plan: Plan,
  jobs: number,
  tag: string,
): Promise<Measurement[]> {
  const { contender, scenario, batch } = plan;
  return await runChild(
    {
      script: import.meta.path,
      args: childArgs({
        child: contender.id,
        "child-scenario": scenario,
        "child-name": `${tag}-${runId}-${contender.id}-${batch}`,
        jobs: String(jobs),
        concurrency: String(config.concurrency),
        batch: String(batch),
        budget: String(config.budget),
      }),
      timeoutMs: (config.budget + 60) * 1000,
      verbose: config.verbose,
    },
    { contender: contender.id, scenario, backend: contender.backend },
  );
}

/* ------------------------------------------------------------------ *
 * Verify: correctness, nothing timed
 * ------------------------------------------------------------------ */

if (config.verify) {
  console.log(
    `\nVerifying — each contender must run and complete ${VERIFY_JOBS} jobs exactly once\n`,
  );

  let failures = 0;
  let skipped = 0;
  const all = plans([VERIFY_BATCH]);

  for (const plan of all) {
    const [measurement] = await run(plan, VERIFY_JOBS, "v");
    const bad = measurement?.failed;
    const skip = measurement?.skipped;

    if (bad) failures++;
    else if (skip) skipped++;

    const status = bad ? "FAIL" : skip ? "skip" : "ok";
    const what = measurement?.scenario ?? plan.scenario;
    const detail =
      bad ??
      skip ??
      `${VERIFY_JOBS} jobs, exactly once, ${(measurement?.elapsedMs ?? 0).toFixed(0)}ms`;

    console.log(
      `  ${status.padEnd(6)}${plan.contender.label.padEnd(32)}${what.padEnd(28)}${detail}`,
    );
  }

  const checked = all.length - skipped;
  console.log(
    failures === 0
      ? `\n${checked} of ${all.length} runs complete every job exactly once${
          skipped > 0 ? `; ${skipped} could not run here.\n` : ".\n"
        }`
      : `\n${failures} of ${all.length} runs failed verification.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

/* ------------------------------------------------------------------ *
 * Measure
 * ------------------------------------------------------------------ */

const all: Measurement[] = [];
const labels = new Map<string, string>();
const notes = new Map<string, string>();

for (const scenario of scenarios) {
  console.log(`\n\n══ ${scenario} ══  ${SCENARIO_BLURB[scenario]}`);
  const scenarioResults: Measurement[] = [];

  for (const plan of plans(config.batches)) {
    if (plan.scenario !== scenario) continue;
    process.stdout.write(".");
    const measurements = await run(plan, config.jobs, "b");
    // One row per batch size: the batch goes into the row's id and label.
    for (const measurement of measurements) {
      const id =
        scenario === "push-batch"
          ? `${plan.contender.id}@${plan.batch}`
          : plan.contender.id;
      labels.set(
        id,
        scenario === "push-batch"
          ? `${plan.contender.label} ×${plan.batch}`
          : plan.contender.label,
      );
      if (plan.contender.note) notes.set(id, plan.contender.note);
      scenarioResults.push({ ...measurement, contender: id });
    }
  }

  process.stdout.write("\n");
  all.push(...scenarioResults);

  if (config.json) continue;

  const context = {
    ours: new Set(scenarioResults.map((measurement) => measurement.contender)),
    labels,
    notes,
  };
  for (const [backend, group] of byBackend(scenarioResults)) {
    console.log(`\n  ── ${backend} ──`);
    throughputTable(group, context);
    footnotes(group, context);
  }
}

/** Every row id the run produced, batch sizes included: all of them ours. */
const ours: ReadonlySet<string> = new Set([
  ...OURS,
  ...all.map((measurement) => measurement.contender),
]);

if (config.saveBaseline) {
  const baseline = toBaseline(all, {
    bun: Bun.version,
    jobs: config.jobs,
    ours,
  });
  await Bun.write(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(
    `\nRecorded ${Object.keys(baseline.entries).length} figures to ${BASELINE}.\n`,
  );
  process.exit(0);
}

if (config.compare) {
  const file = Bun.file(BASELINE);

  if (!(await file.exists())) {
    console.log(
      `\nNo baseline at ${BASELINE}. Record one with --save-baseline.\n`,
    );
    process.exit(1);
  }

  const baseline = (await file.json()) as Baseline;
  const held = reportComparison(baseline, compare(baseline, all, ours));
  process.exit(held ? 0 : 1);
}

if (config.json) {
  console.log(
    JSON.stringify({ bun: Bun.version, config, results: all }, null, 2),
  );
} else {
  console.log(
    `\n\nEvery figure is a drain of ${config.jobs} jobs at concurrency ${config.concurrency}, ` +
      `timed from the worker starting to the last completion recorded, on loopback.\n`,
  );
}

process.exit(0);
