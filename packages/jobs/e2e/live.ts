/* eslint-disable no-console, n/no-top-level-await -- a command-line entry: its output is its product, and it awaits its run at the top level. */
/**
 * Live checks of the first-party summon providers against real accounts:
 * ECS, Lambda, Fly, Cloud Run (jobs and worker pools), Container Apps,
 * Render and SSH. `README.md` beside it says what each section needs.
 *
 * ```bash
 * bun e2e/live.ts --dry-run                       # the plan and its cost; calls nothing
 * bun e2e/live.ts --env-template > ~/bunnery-live.env   # a template of every setting, to fill in
 * bun --no-env-file e2e/live.ts --only ecs,fly    # a run, on what you exported for it
 * ```
 *
 * It reads its settings and credentials only from the environment of the
 * run, and refuses a run that Bun could have given a `.env` file. Every
 * line it prints goes through a redactor: secret settings, tokens, account
 * ids. It refuses a plan whose cost bound is over `--budget` (default $1),
 * and ends by stopping what it started. Unpublished: `e2e/` is outside the
 * package's `files`.
 *
 * Exit codes: 0 every step ok, 1 a step failed or the run was stopped,
 * 2 refused (the usage, a setting, the budget), before anything is called.
 */
import type { LiveEnv } from "./plan";
import type { LiveOutput } from "./run";
import process from "node:process";
import {
  describePlan,
  envTemplate,
  LiveUsageError,
  liveRedactor,
  parseArgs,
  planRun,
  usage,
} from "./plan";

/** Where the CLI writes, before redaction. */
export interface LiveIo {
  /** Writes one line to the output. */
  out: (text: string) => void;
}

/** Runs the CLI and answers its exit code. Calls no platform unless every check before it passes. */
export async function main(
  argv: readonly string[],
  env: LiveEnv,
  io: LiveIo,
  options: {
    /** Whether Bun was started with `--no-env-file`. */
    noEnvFile: boolean;
    /** Aborted when the run is asked to stop. */
    signal: AbortSignal;
  },
): Promise<number> {
  const redact = liveRedactor(env);
  const out: LiveOutput = { line: (text) => io.out(redact(text)) };
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof LiveUsageError) {
      out.line(`refused: ${error.message}`);
      return 2;
    }
    throw error;
  }
  if (args.help) {
    for (const line of usage()) {
      out.line(line);
    }
    return 0;
  }
  if (args.envTemplate) {
    for (const line of envTemplate(args.only)) {
      out.line(line);
    }
    return 0;
  }
  const plan = planRun(args, env, { noEnvFile: options.noEnvFile });
  if (args.dryRun) {
    out.line("dry run: nothing is called");
    for (const line of describePlan(plan, env)) {
      out.line(line);
    }
    if (args.only === undefined || args.only.includes("cloud-run-pool")) {
      // Fixed for every pool and read without a call, so a dry run can give
      // them for the deploy, before the pool or its settings exist.
      const { poolStaticArgs } = await import("./run");
      out.line(
        `cloud-run-pool: deploy the pool with these static arguments: ${(await poolStaticArgs()).join(" ")}`,
      );
    }
  }
  if (plan.refusals.length > 0) {
    for (const refusal of plan.refusals) {
      out.line(`refused: ${refusal}`);
    }
    return 2;
  }
  if (args.dryRun) {
    out.line(`within --budget: a run would call what is listed above`);
    return 0;
  }
  out.line(
    `running ${plan.running.map((one) => one.section.id).join(", ")}, up to $${plan.boundUsd.toFixed(2)}`,
  );
  // Loaded only now: a refusal never builds a provider, and a dry run builds
  // only the pool's, for its static arguments, calling nothing.
  const { runLive } = await import("./run");
  return await runLive({
    sections: plan.running.map((one) => one.section.id),
    env,
    out,
    signal: options.signal,
  });
}

if (import.meta.main) {
  const stop = new AbortController();
  let stops = 0;
  const onSignal = (): void => {
    stops++;
    if (stops === 1) {
      console.log(
        "stopping: finishing the step, then stopping what the run started",
      );
      stop.abort();
    } else {
      console.log("stopping now: check the platforms by hand");
      process.exit(130);
    }
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  const code = await main(
    Bun.argv.slice(2),
    process.env,
    { out: (text) => console.log(text) },
    {
      noEnvFile: process.execArgv.includes("--no-env-file"),
      signal: stop.signal,
    },
  );
  process.exit(code);
}
