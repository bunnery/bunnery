/**
 * A pool whose units all start from one fixed command line: a provider with
 * `passes: "lookup"`, the static arguments it is deployed with
 * (`summonStaticArgs`), and the unit looking its attempt up at boot
 * (`lookupSummon`).
 *
 * ```bash
 * bun 02-queues/summon-lookup.ts
 * ```
 *
 * ```ts
 * // Once, where the policy lives: what the pool's command takes.
 * console.log(summonStaticArgs(jobs, "media").join(" "));
 *
 * // In the unit, before it builds its workers:
 * const summon = await lookupSummon(jobs);          // undefined: run unsummoned
 * const workers = queues.map((q) => jobs.worker(q, handlers[q], { summon }));
 * await runSummoned(workers, { summon, mode: "until-stopped", grace: 10_000 });
 * ```
 *
 * The pool here is made up: a count in memory that each summon raises, and
 * the unit runs in this process on a second context. Summoning needs a
 * backend another process can reach, so on the memory driver this runs on a
 * temporary SQLite file.
 *
 * The points that are easy to get wrong:
 *
 * - **The static arguments are every argument an attempt passes but the
 *   id**, with `--bun-jobs-summon-lookup=1` last. They change with the
 *   policy's queues and their order, the group's name, `maxLifetime` and the
 *   platform's grace: redeploy the pool, at zero instances, when they do.
 * - **The unit finds the one pending attempt of its kind**; with none it
 *   answers `undefined` and the unit runs unsummoned, so always pass
 *   `mode: "until-stopped"` to `runSummoned`, or an idle instance exits and
 *   the pool restarts it.
 * - **A shared unit's queues must be its group's.** Deployed with the queues
 *   in another order, the unit logs one error, marks the attempt on every
 *   member queue (reason `"lookup-members"`, code 1), and parks rather than
 *   exit into a restart loop; the controller settles the attempt `lost` with
 *   the detail `exited-with-error:lookup-members` at its next check.
 * - **A lookup summoner is held to one pending attempt** (`maxPending` is
 *   clamped to 1), needs a provider of summon 0.3, and cannot serve a shared
 *   unit of one queue, whose arguments name no group.
 * - **A lookup provider's fake needs `deploy(argv)`** under the conformance
 *   kit: nothing on the wire says what the pool was deployed with, so the
 *   kit tells the fake each policy's static arguments, as a user's deploy
 *   does. Without it the kit refuses to run, naming it.
 */
import type { SummonCheckResult, SummonRequest } from "@bunnery/jobs";
import type { SummonCapabilities } from "@bunnery/jobs/provider";
import process from "node:process";
import { createTestLogger, noopLogger } from "@bunnery/common";
import {
  BunJobs,
  ConfigError,
  lookupSummon,
  summonStaticArgs,
} from "@bunnery/jobs";
import type { ConformanceReport } from "@bunnery/jobs/provider/testing";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "@bunnery/jobs/provider";
import {
  fakePlatform,
  runProviderConformance,
} from "@bunnery/jobs/provider/testing";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A pool on fixed arguments: passes lookup");

const config = crossProcessDriver();
const namespace = exampleNamespace("summon-lookup");
const MEDIA = ["emails", "images"] as const;
const QUIET = {
  triggers: { onAdd: false, events: false, poll: false },
  cooldown: 0,
} as const;

/** A check's outcome, or `skipped <reason>`. */
const said = (result: SummonCheckResult): string =>
  result.action === "summoned"
    ? result.outcome
    : result.action === "skipped"
      ? `skipped ${result.reason}`
      : result.action;

/* ------------------------------------------------------------------ */
step("1. A provider whose pool takes no per-attempt arguments");

/** Every request the pool was sent, and its instance count. */
const calls: SummonRequest[] = [];
let instances = 0;

/** A made-up pool provider, at the summon version given. */
function poolProvider(summon: string = COMPUTE_PROVIDER_API.summon) {
  return defineComputeProvider({
    name: "bun-jobs-provider-example-pool",
    version: "1.0.0",
    kind: "example-pool",
    apiVersion: { core: COMPUTE_PROVIDER_API.core, summon },
    summon: () => {
      const capabilities: SummonCapabilities = {
        style: "scale",
        dedupe: { kind: "none" },
        passes: "lookup",
        bootBudgetMs: 60_000,
        shutdown: { signal: "SIGTERM", graceMs: 10_000 },
        maxLifetimeMs: null,
        enforcesLifetime: false,
      };
      return {
        capabilities,
        summon: async (request) => {
          // A real pool compares request.argv with its fixed command line
          // rather than sending it; this one only counts.
          calls.push(request);
          instances += request.count;
          return { status: "started", handles: ["example-pool"] };
        },
        release: async () => {
          instances = 0;
        },
      };
    },
  });
}

const errors = createTestLogger();
const jobs = new BunJobs({
  namespace,
  driver: config,
  logger: errors.logger,
  summon: [
    {
      queues: [...MEDIA],
      group: { name: "media", unit: "shared" },
      summoner: poolProvider()({}),
      maxPending: 3,
      ...QUIET,
    },
  ],
});
const controller = jobs.summonController("emails");
const policy = (await controller.status()).policy;
checkEqual(
  "maxPending is clamped to 1, with a warning, since every unit takes the one pending attempt",
  [
    policy?.maxPending,
    errors.events.some(
      (event) =>
        event.level === "warn" &&
        event.message.includes("maxPending is above 1"),
    ),
  ],
  [1, true],
);

/* ------------------------------------------------------------------ */
step("2. The static arguments the pool is deployed with");

const statics = summonStaticArgs(jobs, "media");
show('summonStaticArgs(jobs, "media")', statics);
checkEqual(
  "no id, the group, both queues in the policy's order, and the lookup flag last",
  [
    statics.some((arg) => arg.startsWith("--bun-jobs-summon-id=")),
    statics.includes("--bun-jobs-summon-group=media"),
    statics.filter((arg) => arg.startsWith("--bun-jobs-summon-queue=")),
    statics.at(-1),
  ],
  [
    false,
    true,
    MEDIA.map((queue) => `--bun-jobs-summon-queue=${queue}`),
    "--bun-jobs-summon-lookup=1",
  ],
);
checkEqual(
  "the same by any of its queues",
  summonStaticArgs(jobs, "images"),
  statics,
);

/* ------------------------------------------------------------------ */
step("3. A summon raises the pool's count");

for (const queue of MEDIA) {
  await jobs.queue(queue).add("work", { queue });
}
const first = await controller.check();
const request = calls[0];
show("the check", { outcome: said(first), instances });
checkEqual(
  "it started an attempt, and the request's arguments are the static ones plus its id",
  [
    said(first),
    instances,
    [...request.argv.slice(1), "--bun-jobs-summon-lookup=1"],
  ],
  ["started", 1, statics],
);

/* ------------------------------------------------------------------ */
step("4. The unit boots, looks its attempt up and serves both queues");

const unit = new BunJobs({ namespace, driver: config, logger: noopLogger });
const summon = await lookupSummon(unit, statics);
show("lookupSummon(unit, staticArgs)", summon);
checkEqual(
  "it found the pending attempt, with the static arguments' provenance",
  [summon?.id, summon?.queues, summon?.group, summon?.mode],
  [request.id, [...MEDIA], "media", "until-stopped"],
);
const done: string[] = [];
const workers = MEDIA.map((queue) =>
  unit.worker(
    queue,
    async () => {
      done.push(queue);
    },
    { summon },
  ),
);
for (const worker of workers) void worker.run();
await waitFor(
  "the attempt to register on both queues",
  async () => {
    await controller.check();
    const status = await controller.status();
    return status.last?.outcome === "registered" && status.pending.length === 0;
  },
  { timeout: 20_000 },
);
checkEqual(
  "it registered by id, the jobs ran, and nothing more was summoned",
  [(await controller.status()).last?.id, done.toSorted(), calls.length],
  [request.id, [...MEDIA], 1],
);
await Promise.all(workers.map(async (worker) => await worker.close()));
checkEqual(
  "an instance booting with nothing pending finds nothing, and runs unsummoned",
  await lookupSummon(unit, statics),
  undefined,
);

/* ------------------------------------------------------------------ */
step("5. A pool deployed with the queues in another order");

for (const queue of MEDIA) {
  await jobs.queue(queue).add("work", { queue });
}
await controller.check();
const second = calls[1];
const swapped = statics.map((arg) =>
  arg === "--bun-jobs-summon-queue=emails"
    ? "--bun-jobs-summon-queue=images"
    : arg === "--bun-jobs-summon-queue=images"
      ? "--bun-jobs-summon-queue=emails"
      : arg,
);
const unitLog = createTestLogger();
const misdeployed = new BunJobs({
  namespace,
  driver: config,
  logger: unitLog.logger,
});
let ended = false;
const parked = lookupSummon(misdeployed, swapped).finally(() => {
  ended = true;
});
parked.catch(() => {});
await waitFor(
  "the unit to log its refusal",
  async () => unitLog.events.some((event) => event.level === "error"),
  { timeout: 10_000 },
);
await Bun.sleep(50);
check("the unit parks rather than exit: its lookup has not returned", !ended);
// The platform's stop: the park ends with the refusal.
process.emit("SIGTERM");
const refusal = await parked.then(
  () => undefined,
  (error: unknown) => error,
);
check(
  "on the platform's stop it rejects with the ConfigError, naming both lists",
  refusal instanceof ConfigError &&
    refusal.message.includes("images, emails") &&
    refusal.message.includes("serves emails, images"),
);
await controller.check();
const lost = (await controller.status()).last;
show("the controller's last outcome", lost);
checkEqual(
  "the next check settles the attempt lost, with the reason",
  [lost?.id, lost?.outcome, lost?.detail],
  [second.id, "lost", "exited-with-error:lookup-members"],
);

/* ------------------------------------------------------------------ */
step("6. What a controller refuses");

const refused = (summon: unknown): string => {
  try {
    void new BunJobs({
      namespace: exampleNamespace("summon-lookup-refused"),
      driver: config,
      logger: noopLogger,
      summon: summon as never,
    }).close();
    return "accepted";
  } catch (error) {
    return error instanceof ConfigError ? "ConfigError" : String(error);
  }
};
checkEqual(
  "a provider of summon 0.2, and a shared unit of one queue, are refused",
  [
    refused({ media: { summoner: poolProvider("0.2")({}), ...QUIET } }),
    refused([
      {
        queues: ["solo"],
        group: { name: "solo", unit: "shared" },
        summoner: poolProvider()({}),
        ...QUIET,
      },
    ]),
  ],
  ["ConfigError", "ConfigError"],
);

/* ------------------------------------------------------------------ */
step("7. A third-party lookup provider held to the conformance kit");

/** The most instances the made-up HTTP pool runs. */
const POOL_MAX = 20;

/**
 * A made-up HTTP pool: `GET /v1/pool` answers its count, `POST /v1/pool`
 * sets it, and its instances start on the arguments it was deployed with.
 * `deploy` is how the kit tells it those, as a user's deploy does.
 */
async function httpPool(withDeploy: boolean) {
  let deployedArgv: string[] = [];
  return await fakePlatform(
    {
      "GET /v1/pool": (_request, state) =>
        Response.json({ count: state.count }),
      "POST /v1/pool": async (request, state) => {
        const body = (await request.json()) as { count: number };
        state.scale(body.count, { argv: deployedArgv });
        return Response.json({ count: state.count });
      },
    },
    {
      limits: { maxUnits: POOL_MAX },
      ...(withDeploy
        ? {
            deploy: (argv: readonly string[]) => {
              deployedArgv = [...argv];
            },
          }
        : {}),
    },
  );
}

/** A refusal, as the `ProviderError` kind its status means. */
function poolRefusal(response: Response): ProviderError {
  const kind =
    response.status === 429
      ? "throttled"
      : response.status === 403
        ? "quota"
        : response.status === 401
          ? "auth"
          : response.status === 404
            ? "misconfigured"
            : response.status === 409
              ? "conflict"
              : "transient";
  return new ProviderError(`the pool answered ${response.status}`, kind, {
    status: response.status,
    ...(kind === "throttled" || kind === "quota"
      ? {
          retryAfterMs:
            Number(response.headers.get("retry-after") ?? 1) * 1_000,
        }
      : {}),
  });
}

/** The provider for that pool: raises the count by each summon's `count`. */
const httpPoolProvider = defineComputeProvider<{ url: string }>({
  name: "bun-jobs-provider-example-http-pool",
  version: "1.0.0",
  kind: "example-http-pool",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  summon: (resolved, setup) => {
    const answersAtCapacity = setup.api.summon !== "0.2";
    const capabilities: SummonCapabilities = {
      style: "scale",
      dedupe: { kind: "none" },
      passes: "lookup",
      bootBudgetMs: 60_000,
      shutdown: { signal: "SIGTERM", graceMs: 10_000 },
      maxLifetimeMs: null,
      enforcesLifetime: false,
    };
    /** Reads or sets the count. */
    const pool = async (
      ctx: { fetch: typeof fetch; signal: AbortSignal },
      count?: number,
    ): Promise<{ count: number; failures?: { reason: string }[] }> => {
      const response = await ctx.fetch(
        `${resolved.url}/v1/pool`,
        count === undefined
          ? { signal: ctx.signal }
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ count }),
              signal: ctx.signal,
            },
      );
      if (!response.ok) throw poolRefusal(response);
      return (await response.json()) as {
        count: number;
        failures?: { reason: string }[];
      };
    };
    return {
      capabilities,
      summon: async (request, ctx) => {
        const now = await pool(ctx);
        if (now.count >= POOL_MAX) {
          if (!answersAtCapacity) {
            throw new ProviderError("the pool is full", "throttled", {
              retryAfterMs: 60_000,
            });
          }
          return { status: "at-capacity", reason: "pool-full" };
        }
        // Raised by the summon's count, never set from its target.
        const answer = await pool(
          ctx,
          Math.min(POOL_MAX, now.count + request.count),
        );
        if (answer.failures !== undefined && answer.failures.length > 0) {
          return { status: "unavailable", reason: answer.failures[0].reason };
        }
        return { status: "started", handles: ["example-http-pool"] };
      },
      release: async (_release, ctx) => {
        await pool(ctx, 0);
      },
    };
  },
});

const fake = await httpPool(true);
let report: ConformanceReport;
try {
  report = await runProviderConformance(httpPoolProvider, {
    config: { url: fake.url },
    platform: fake,
    driver: config,
  });
} finally {
  await fake.close();
}
const failed = report.checks
  .filter((one) => one.status === "fail")
  .map((one) => `${one.id}: ${one.detail ?? ""}`);
show(
  "the kit",
  `${report.checks.filter((one) => one.status === "pass").length} passed, ${failed.length} failed`,
);
checkEqual("no check failed", failed, []);
const lookupChecks = report.checks
  .filter(
    (one) =>
      one.id.startsWith("summon.handoff.") ||
      one.id.startsWith("summon.scale."),
  )
  .map((one) => `${one.id}:${one.status}`);
check(
  "the handoffs ran on the deployed arguments and passed",
  lookupChecks.length > 0 &&
    lookupChecks.every(
      (one) => one.endsWith(":pass") || one.endsWith(":skip"),
    ) &&
    lookupChecks.some((one) => one.startsWith("summon.handoff.")),
  lookupChecks,
);

const undeployed = await httpPool(false);
try {
  await checkRejects(
    "a lookup fake without deploy",
    () =>
      runProviderConformance(httpPoolProvider, {
        config: { url: undeployed.url },
        platform: undeployed,
        driver: config,
      }),
    {
      name: "ConfigError",
      message: /its fake needs deploy\(argv\)/,
    },
  );
} finally {
  await undeployed.close();
}

await misdeployed.close();
await unit.close();
await jobs.close();
summary();
