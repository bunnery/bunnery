/**
 * Summoning workers on a Google Cloud Run worker pool: `cloudRunWorkerPool`
 * from `@bunnery/jobs/providers/google`, which raises the pool's manual
 * instance count and sets it back to zero once the queues are idle.
 *
 * ```bash
 * bun 02-queues/cloud-run-worker-pool.ts
 * ```
 *
 * ```ts
 * summon: [{ queues: ["emails", "images"], group: { name: "media", unit: "shared" },
 *   summoner: cloudRunWorkerPool({ project: "my-project", region: "europe-west1", workerPool: "jobs-pool", maxInstances: 2 }) }]
 * ```
 *
 * Nothing here reaches Google: `endpoint` points at a local stand-in for the
 * Cloud Run Admin API's worker pools, which starts nothing, and the token is
 * a placeholder handed over by a function. The pool's instance is this
 * process: it looks its attempt up with `lookupSummon`, as the worker file
 * a real pool runs does.
 *
 * The points that are easy to get wrong:
 *
 * - **The pool is deployed once with `summonStaticArgs()`'s arguments** as
 *   its worker container's `args`: every summon argument but the id, plus
 *   `--bun-jobs-summon-lookup=1`. Each instance looks its attempt up.
 * - **A summon raises the pool's own count by `count`**, up to
 *   `maxInstances`, sending only `scaling.manualInstanceCount` and the
 *   pool's `etag`. At `maxInstances` it answers `at-capacity`, at no cost.
 * - **A pool deployed for another policy is refused** as `misconfigured`,
 *   which opens the circuit at once.
 * - **The release sets the count to zero**, once every queue is idle and the
 *   attempt has registered.
 */
import type { SummonCheckResult } from "@bunnery/jobs";
import { noopLogger } from "@bunnery/common";
import { BunJobs, lookupSummon, summonStaticArgs } from "@bunnery/jobs";
import { cloudRunWorkerPool } from "@bunnery/jobs/providers/google";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Summoning workers on a Cloud Run worker pool: cloudRunWorkerPool");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-cloud-run-pool");
const opened: BunJobs[] = [];
const MEDIA = ["emails", "images"] as const;

/** The pool's resource name. */
const POOL = "projects/my-project/locations/europe-west1/workerPools/jobs-pool";

/** The stand-in pool: its deployed `args`, its count and its etag's revision. */
const pool = { args: [] as string[], count: 0, revision: 1 };
/** Every `PATCH` body the stand-in received. */
const patches: Record<string, unknown>[] = [];

// A stand-in for the Cloud Run Admin API's worker pools.
const cloudRun = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    if (request.headers.get("authorization") !== "Bearer placeholder-token") {
      return Response.json(
        { error: { code: 401, status: "UNAUTHENTICATED" } },
        { status: 401 },
      );
    }
    const etag = `W/"${pool.revision}"`;
    if (request.method === "GET" && path === `/v2/${POOL}`) {
      return Response.json({
        name: POOL,
        etag,
        scaling: { manualInstanceCount: pool.count },
        template: { containers: [{ name: "worker", args: pool.args }] },
      });
    }
    if (request.method === "PATCH" && path === `/v2/${POOL}`) {
      const body = (await request.json()) as {
        etag?: string;
        scaling: { manualInstanceCount: number };
      };
      patches.push({ mask: url.searchParams.get("updateMask"), ...body });
      if (body.etag !== etag) {
        return Response.json(
          { error: { code: 409, status: "ABORTED" } },
          { status: 409 },
        );
      }
      pool.count = body.scaling.manualInstanceCount;
      pool.revision += 1;
      return Response.json({ name: `${POOL}/operations/op-${pool.revision}` });
    }
    if (path === `/v2/${POOL}:testIamPermissions`) {
      const body = (await request.json()) as { permissions: string[] };
      return Response.json({ permissions: body.permissions });
    }
    return Response.json(
      { error: { code: 404, status: "NOT_FOUND" } },
      { status: 404 },
    );
  },
});

/** The stand-in's origin and the placeholder token. */
const ACCESS = {
  project: "my-project",
  region: "europe-west1",
  workerPool: "jobs-pool",
  maxInstances: 2,
  credentials: () => "placeholder-token",
  endpoint: `http://127.0.0.1:${cloudRun.port}`,
};

/** A check's outcome, or `skipped <reason>`. */
const said = (result: SummonCheckResult): string =>
  result.action === "summoned"
    ? result.outcome
    : result.action === "skipped"
      ? `skipped ${result.reason}`
      : result.action;

/** A producer whose queues `emails` and `images` share one pool; no trigger runs on its own. */
function producer(label: string): BunJobs {
  const jobs = new BunJobs({
    namespace: `${namespace}-${label}`,
    driver,
    logger: noopLogger,
    summon: [
      {
        queues: [...MEDIA],
        group: { name: "media", unit: "shared" },
        summoner: cloudRunWorkerPool(ACCESS),
        maxLifetime: 900_000,
        cooldown: 0,
        // Release as soon as both queues are idle (the default waits).
        scaleDown: { after: 0 },
        triggers: { onAdd: false, events: false, poll: false },
      },
    ],
  });
  opened.push(jobs);
  return jobs;
}

try {
  step("1. Deploy the pool with the policy's static arguments");
  const jobs = producer("pool");
  const controller = jobs.summonController("emails");
  const statics = summonStaticArgs(jobs, "media");
  pool.args = ["worker.ts", ...statics];
  show("the worker container's args", pool.args);
  checkEqual(
    "no id, both queues, and the lookup flag last",
    [
      statics.some((arg) => arg.startsWith("--bun-jobs-summon-id=")),
      statics.filter((arg) => arg.startsWith("--bun-jobs-summon-queue=")),
      statics.at(-1),
    ],
    [
      false,
      MEDIA.map((queue) => `--bun-jobs-summon-queue=${queue}`),
      "--bun-jobs-summon-lookup=1",
    ],
  );

  step("2. A waiting job raises the pool's count by one");
  for (const queue of MEDIA) {
    await jobs.queue(queue).add("work", { queue });
  }
  checkEqual("the attempt started", said(await controller.check()), "started");
  show("the PATCH", patches[0]);
  checkEqual("only the count changes, sent with the pool's etag", patches[0], {
    mask: "scaling.manualInstanceCount",
    scaling: { manualInstanceCount: 1 },
    etag: 'W/"1"',
  });

  step("3. The instance looks its attempt up and serves both queues");
  const unit = new BunJobs({
    namespace: jobs.namespace,
    driver,
    logger: noopLogger,
  });
  opened.push(unit);
  const summon = await lookupSummon(unit, pool.args);
  checkEqual(
    "it found the pending attempt, for both queues",
    [summon?.queues, summon?.group, summon?.mode],
    [[...MEDIA], "media", "until-stopped"],
  );
  const workers = MEDIA.map((queue) =>
    unit.worker(queue, async () => {}, { summon }),
  );
  for (const worker of workers) void worker.run();
  await waitFor(
    "the attempt to register on both queues",
    async () => {
      await controller.check();
      const status = await controller.status();
      return (
        status.last?.outcome === "registered" && status.pending.length === 0
      );
    },
    { timeout: 20_000 },
  );

  step("4. Once both queues are idle, the release sets the count to zero");
  await waitFor(
    "the release",
    async () => {
      await controller.check();
      return pool.count === 0;
    },
    { timeout: 20_000 },
  );
  checkEqual("the last PATCH set zero", patches.at(-1)?.scaling, {
    manualInstanceCount: 0,
  });
  await Promise.all(workers.map(async (worker) => await worker.close()));

  step("5. At maxInstances the pool answers at-capacity, at no cost");
  const full = producer("full");
  // Each policy has a pool of its own, deployed with its arguments.
  pool.args = ["worker.ts", ...summonStaticArgs(full, "media")];
  pool.count = ACCESS.maxInstances;
  pool.revision += 1;
  await full.queue("emails").add("work", {});
  const fullController = full.summonController("emails");
  checkEqual(
    "the attempt is at capacity",
    said(await fullController.check()),
    "at-capacity",
  );
  const after = await fullController.status();
  check("nothing counted as a failure", after.failures === 0);
  checkEqual(
    "the next check waits for capacityUntil",
    said(await fullController.check()),
    "skipped at-capacity",
  );

  step("6. A pool deployed for another policy is refused");
  pool.count = 0;
  const other = producer("other");
  pool.args = ["worker.ts", ...summonStaticArgs(other, "media")].map((arg) =>
    arg === "--bun-jobs-summon-queue=images"
      ? "--bun-jobs-summon-queue=videos"
      : arg,
  );
  await other.queue("emails").add("work", {});
  const otherController = other.summonController("emails");
  checkEqual(
    "the attempt failed",
    said(await otherController.check()),
    "failed",
  );
  const refused = await otherController.status();
  show("last", refused.last);
  checkEqual(
    "misconfigured: the circuit opens at once, and the count is unchanged",
    [refused.circuitOpenUntil !== undefined, pool.count],
    [true, 0],
  );

  step("7. validate() checks the pool, its lookup container and permissions");
  pool.args = ["worker.ts", ...summonStaticArgs(other, "media")];
  const checks = await cloudRunWorkerPool(ACCESS).validate();
  checkEqual(
    "all pass",
    checks.map((one) => `${one.id}:${one.status}`),
    [
      "credentials:pass",
      "worker-pool:pass",
      "lookup:pass",
      "instances:pass",
      "permissions:pass",
    ],
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await cloudRun.stop(true);
}

summary();
