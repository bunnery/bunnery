/**
 * The runner every `examples/<dir>/run-all.ts` calls: it runs the directory's
 * examples a few at a time and reports which passed.
 *
 * ```bash
 * bun run-all.ts                    # every example, the directory's width, longest first
 * bun run-all.ts 02 07              # only folders starting 02 or 07
 * bun run-all.ts --jobs 8           # 8 at a time (EXAMPLE_JOBS=8 is the same)
 * bun run-all.ts --serial           # one at a time, in folder order (EXAMPLE_JOBS=1 is the same)
 * bun run-all.ts --phase pooled     # the pool only, leaving out the RUN_ALONE examples
 * bun run-all.ts --phase alone      # the RUN_ALONE examples only, one after another
 * bun run-all.ts --update-timings   # also record each passing example's time in example-timings.json
 * ```
 *
 * An example passes when it exits 0. An example that needs something this
 * machine lacks skips itself (printing a line starting `skipped:`) and still
 * exits 0. Output is shown only for failures, so a green run is one screen:
 * each example's output is buffered and printed whole when it finishes, so a
 * pool never interleaves two examples' lines.
 *
 * **Order.** The pool starts the longest examples first, by the directory's
 * `example-timings.json` (`{ "version": 1, "files": { "<path>": ms } }`, the
 * shape of `bun test --timings`), so it is not left waiting on one straggler
 * at the end; an example with no entry starts before every timed one, as in
 * `bun test`, and the rest follow in folder order. `--update-timings` merges
 * this run's figures into the file: every example that passed (not one that
 * skipped, whose time says nothing), keeping the entries of those that did
 * not run. A stale entry costs only order, never a failure.
 *
 * **The alone examples.** A directory's `runAlone` list names the examples
 * that assert on a duration (a sweep that must fire inside its interval, a
 * lock that must still be held, a wake that must arrive inside a second):
 * starved, they read as broken although the behaviour is right. They run one
 * after another once the pool has drained. `--phase pooled` and
 * `--phase alone` split the two, so a gate can run several directories'
 * pools side by side and then every alone example on a quieter machine.
 *
 * A run of fewer than {@link MIN_POOLED_FILES} examples goes one at a time,
 * in folder order, unless a width is named: that little has nothing to
 * overlap, and folder order reads better.
 *
 * This module starts nothing when imported: a directory's `run-all.ts` calls
 * {@link runExamples}.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import type { LoadSource } from "./load-guard";
import {
  cpuSeconds,
  LOAD_REFUSED,
  loadVerdict,
  MACHINE,
  waitForQuiet,
} from "./load-guard";

/** The name of a directory's timings file, beside its `run-all.ts`. */
export const EXAMPLE_TIMINGS = "example-timings.json";

/**
 * Below this many examples a pool cannot pay for itself: at four wide there is
 * barely anything to overlap, and the run is a few seconds either way, so the
 * plain folder-ordered walk is the more useful output. A prefix run like
 * `bun run-all.ts 01` is the usual case. Naming a width overrides it.
 *
 * It is deliberately only a *count*: "this package has no slow examples" is not
 * a reason to go serial. Measured on @bunnery/nest, 16 sub-second examples, all three
 * back to back under one machine load: the old one-at-a-time runner 6.5 s, this
 * runner serial 6.8 s, this runner at four wide 2.8 s.
 */
export const MIN_POOLED_FILES = 8;

/** One examples directory's settings. */
export interface ExampleDirectory {
  /** The directory, where each example runs. */
  root: string;
  /** How many examples run at once when neither `--jobs` nor `EXAMPLE_JOBS` says otherwise. */
  defaultJobs: number;
  /** Examples that get the machine to themselves, after the pool (see the module's notes). */
  runAlone: readonly string[];
  /** Files under the numbered folders that examples run, not run on their own (handlers, helpers). */
  exclude: readonly RegExp[];
  /** How long one example may take before it is killed, in milliseconds. */
  timeoutMs: number;
  /** Appended to the summary line, such as ` (EXAMPLE_DRIVER=memory)`; empty by default. */
  summarySuffix?: string;
}

/** Which examples a run takes. */
export type Phase = "all" | "pooled" | "alone";

/** What a command line asked for. */
export interface ExampleOptions {
  /** Folder prefixes; every numbered folder when empty. */
  only: string[];
  /** How many examples run at once. */
  jobs: number;
  /** Whether the width was named (`--jobs`, `--serial`, `EXAMPLE_JOBS`), which wins over the small-run fallback. */
  widthWasAsked: boolean;
  /** Which examples to run. */
  phase: Phase;
  /** Merge this run's times into the directory's timings file. */
  updateTimings: boolean;
}

/**
 * Reads a runner's command line and `EXAMPLE_JOBS`, or returns why not.
 */
export function parseExampleArgs(
  argv: readonly string[],
  defaultJobs: number,
  envJobs: string | undefined,
): { ok: true; options: ExampleOptions } | { ok: false; message: string } {
  const options: ExampleOptions = {
    only: [],
    jobs: Number(envJobs ?? defaultJobs),
    widthWasAsked: envJobs !== undefined,
    phase: "all",
    updateTimings: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--serial") {
      options.jobs = 1;
      options.widthWasAsked = true;
    } else if (arg === "--jobs" || arg === "-j") {
      options.jobs = Number(argv[++index]);
      options.widthWasAsked = true;
    } else if (arg.startsWith("--jobs=")) {
      options.jobs = Number(arg.slice("--jobs=".length));
      options.widthWasAsked = true;
    } else if (arg === "--phase" || arg.startsWith("--phase=")) {
      const value = arg === "--phase" ? argv[++index] : arg.slice(8);
      if (value !== "pooled" && value !== "alone" && value !== "all")
        return {
          ok: false,
          message: `--phase takes pooled, alone or all, not ${value}`,
        };
      options.phase = value;
    } else if (arg === "--update-timings") {
      options.updateTimings = true;
    } else if (arg.startsWith("-")) {
      return { ok: false, message: `unknown option ${arg}` };
    } else {
      options.only.push(arg);
    }
  }
  if (!Number.isInteger(options.jobs) || options.jobs < 1)
    return {
      ok: false,
      message: `--jobs takes a positive integer, not ${options.jobs}`,
    };
  return { ok: true, options };
}

/**
 * The per-example durations (ms) in a timings file, or an empty record when
 * it is missing or not that shape.
 */
export function readExampleTimings(path: string): Record<string, number> {
  try {
    const files = (
      JSON.parse(readFileSync(path, "utf8")) as { files?: unknown }
    ).files;
    if (typeof files !== "object" || files === null) return {};
    return Object.fromEntries(
      Object.entries(files).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === "number" && Number.isFinite(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

/** The numbered folders' examples under `root`, sorted, without the excluded files. */
export function discoverExamples(
  root: string,
  exclude: readonly RegExp[],
): string[] {
  return [...new Bun.Glob("[0-9][0-9]-*/**/*.ts").scanSync({ cwd: root })]
    .filter((file) => !exclude.some((pattern) => pattern.test(file)))
    .sort();
}

/** The examples a run takes, in the order it starts them. */
export interface Plan {
  /** Run `jobs` at a time. */
  pooled: string[];
  /** Run one after another, after the pool. */
  alone: string[];
  /** The width of the pool: 1 when the run is serial. */
  width: number;
}

/**
 * Decides what runs, and in what order. A serial run (`--serial`, or a small
 * one with no width named) is every example in folder order, nothing held
 * back, unless a phase was named. Otherwise the pool starts with the untimed
 * examples (in folder order), then the timed ones longest first; the alone
 * examples keep folder order.
 */
export function planRun(
  files: readonly string[],
  runAlone: readonly string[],
  options: ExampleOptions,
  timings: Readonly<Record<string, number>>,
): Plan {
  const serial =
    options.jobs === 1 ||
    (!options.widthWasAsked && files.length < MIN_POOLED_FILES);
  const split = !serial || options.phase !== "all";
  const alone = split ? files.filter((file) => runAlone.includes(file)) : [];
  const rest = files.filter((file) => !alone.includes(file));
  const pooled = serial
    ? rest
    : [
        ...rest.filter((file) => timings[file] === undefined),
        ...rest
          .filter((file) => timings[file] !== undefined)
          .sort((a, b) => timings[b] - timings[a] || (a < b ? -1 : 1)),
      ];
  return {
    pooled: options.phase === "alone" ? [] : pooled,
    alone: options.phase === "pooled" ? [] : alone,
    width: serial ? 1 : options.jobs,
  };
}

/** What running one example produced. */
interface Outcome {
  /** The example's path, relative to the directory. */
  file: string;
  /** The process's exit code; 0 is a pass. */
  exitCode: number;
  /** Everything it wrote to stdout, followed by everything it wrote to stderr. */
  output: string;
  /** Wall-clock milliseconds it took. */
  ms: number;
  /** The CPU seconds its process tree used. */
  cpu: number;
}

/**
 * Runs one example to completion, capturing its output instead of letting it
 * share ours: with a pool, interleaved output would be unreadable.
 */
async function runExample(
  directory: ExampleDirectory,
  file: string,
): Promise<Outcome> {
  const started = performance.now();
  const child = Bun.spawn({
    cmd: [process.execPath, file],
    cwd: directory.root,
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: directory.timeoutMs,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return {
    file,
    exitCode,
    output: `${stdout}${stderr}`,
    ms: performance.now() - started,
    cpu: cpuSeconds(child.resourceUsage()),
  };
}

/**
 * The runner: reads the command line, runs the plan, prints a line per
 * example and the summary, and resolves the exit status (0 when nothing
 * failed, 1 when an example did, 2 for a bad command line or a stale list,
 * and {@link LOAD_REFUSED} when everything passed but `--update-timings`
 * wrote nothing because the machine was over its core count).
 */
export async function runExamples(
  directory: ExampleDirectory,
  argv: readonly string[],
  loadSource: LoadSource = MACHINE,
): Promise<number> {
  const parsed = parseExampleArgs(
    argv,
    directory.defaultJobs,
    process.env.EXAMPLE_JOBS,
  );
  if (!parsed.ok) {
    console.error(`run-all: ${parsed.message}`);
    return 2;
  }
  const { options } = parsed;
  const everything = discoverExamples(directory.root, directory.exclude);

  // A renamed example would drop out of the list unnoticed, and start racing
  // the pool again. Say so instead.
  const stale = directory.runAlone.filter((file) => !everything.includes(file));
  if (stale.length > 0) {
    console.error(`run-all: no such example: ${stale.join(", ")}`);
    return 2;
  }

  const files = everything.filter(
    (file) =>
      options.only.length === 0 ||
      options.only.some((prefix) => file.startsWith(prefix)),
  );
  // Under --update-timings, measure only on a quiet machine (the load guard).
  let quietStart = 0;
  if (options.updateTimings) {
    const quiet = await waitForQuiet(`run-all: ${EXAMPLE_TIMINGS}`, loadSource);
    if (!quiet.ok) {
      console.log(quiet.message);
      return LOAD_REFUSED;
    }
    quietStart = quiet.start;
  }
  const runStarted = performance.now();
  let cpu = 0;
  const timingsPath = join(directory.root, EXAMPLE_TIMINGS);
  const timings = readExampleTimings(timingsPath);
  const plan = planRun(files, directory.runAlone, options, timings);

  let failed = 0;
  let skipped = 0;
  const measured: Record<string, number> = {};

  /** Prints one example's verdict line, and its output only when it failed. */
  const report = (outcome: Outcome): void => {
    const { file, exitCode, output, ms } = outcome;
    cpu += outcome.cpu;
    const name = relative(directory.root, `${directory.root}/${file}`).padEnd(
      52,
    );
    const elapsed = `${(ms / 1000).toFixed(1)}s`;
    if (exitCode === 0 && output.startsWith("skipped:")) {
      skipped++;
      console.log(`  skip  ${name} ${output.split("\n")[0]}`);
    } else if (exitCode === 0) {
      measured[file] = Math.round(ms);
      console.log(`  ok    ${name} ${elapsed.padStart(6)}`);
    } else {
      failed++;
      console.log(`  FAIL  ${name} ${elapsed.padStart(6)}`);
      console.log(
        output
          .trimEnd()
          .split("\n")
          .map((line) => `        ${line}`)
          .join("\n"),
      );
    }
  };

  /** Runs a list `limit` at a time, reporting each example as it finishes. */
  const runAll = async (list: string[], limit: number): Promise<void> => {
    const queue = [...list];
    await Promise.all(
      Array.from({ length: Math.min(limit, queue.length) }, async () => {
        for (let file = queue.shift(); file; file = queue.shift()) {
          report(await runExample(directory, file));
        }
      }),
    );
  };

  await runAll(plan.pooled, plan.width);
  await runAll(plan.alone, 1);

  const ran = plan.pooled.length + plan.alone.length;
  console.log(
    `\n${ran} examples: ${ran - failed - skipped} passed, ${skipped} skipped, ${failed} failed${directory.summarySuffix ?? ""}`,
  );

  if (options.updateTimings) {
    const verdict = loadVerdict(
      `run-all: ${EXAMPLE_TIMINGS}`,
      quietStart,
      loadSource.load(),
      loadSource.cores,
      cpu / ((performance.now() - runStarted) / 1000),
    );
    console.log(verdict.message);
    if (!verdict.ok) return failed === 0 ? LOAD_REFUSED : 1;
    const merged = { ...timings, ...measured };
    const kept = Object.fromEntries(
      Object.entries(merged)
        .filter(([file]) => everything.includes(file))
        .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)),
    );
    writeFileSync(
      timingsPath,
      `${JSON.stringify({ version: 1, files: kept }, null, 2)}\n`,
    );
    console.log(
      `run-all: ${Object.keys(measured).length} examples' times merged into ${EXAMPLE_TIMINGS} (${Object.keys(kept).length} entries)`,
    );
  }
  return failed === 0 ? 0 : 1;
}
