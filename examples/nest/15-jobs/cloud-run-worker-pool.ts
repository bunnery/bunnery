/**
 * `cloudRunWorkerPool` in Nest, asserted: a queue registered with a Cloud
 * Run worker pool summoner raises the pool's instance count for a waiting
 * job, and a pool deployed for another policy is refused.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/cloud-run-worker-pool.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: cloudRunWorkerPool({ … }) } })`
 * builds the queue's summon controller when the module starts. What is
 * checked:
 *
 * - `summonStaticArgs(jobs, "emails")` on the injected context is what the
 *   pool's worker container is deployed with: no id, the lookup flag last.
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   send one `PATCH` that sets the manual instance count to 1, with the
 *   pool's `etag`.
 * - A pool deployed with another policy's arguments is refused as
 *   `misconfigured`, and its count is left alone.
 *
 * The instance's lookup, the release to zero and `at-capacity` are the plain
 * example `examples/jobs/02-queues/cloud-run-worker-pool.ts`.
 *
 * Nothing reaches Google: `endpoint` points at a local stand-in for the
 * Cloud Run Admin API's worker pools, which starts nothing, and the token is
 * a placeholder. Every trigger is off. Decorators on parameters need the
 * working directory's `tsconfig.json` (oven-sh/bun#28605): run this from
 * `examples/nest`.
 */
import type { BunQueue, SummonController } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, summonStaticArgs } from "@bunnery/jobs";
import { cloudRunWorkerPool } from "@bunnery/jobs/providers/google";
import {
  BunJobsModule,
  InjectBunJobs,
  InjectQueue,
  InjectSummonController,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("cloudRunWorkerPool in Nest: a worker pool's instance count");

/** The pool's resource name. */
const POOL = "projects/my-project/locations/europe-west1/workerPools/jobs-pool";

/** The stand-in pool: its deployed `args`, its count and its etag's revision. */
const pool = { args: [] as string[], count: 0, revision: 1 };
/** Every `PATCH` body the stand-in received. */
const patches: { etag?: string; scaling: { manualInstanceCount: number } }[] =
  [];

// A stand-in for the Cloud Run Admin API's worker pools: get and patch.
const cloudRun = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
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
      const body = (await request.json()) as (typeof patches)[number];
      patches.push(body);
      pool.count = body.scaling.manualInstanceCount;
      pool.revision += 1;
      return Response.json({ name: `${POOL}/operations/op-${pool.revision}` });
    }
    return Response.json(
      { error: { code: 404, status: "NOT_FOUND" } },
      { status: 404 },
    );
  },
});

/** The summoner's options, for the stand-in. */
const OPTIONS = {
  project: "my-project",
  region: "europe-west1",
  workerPool: "jobs-pool",
  maxInstances: 4,
  // A placeholder: the stand-in checks no token.
  credentials: () => "placeholder-token",
  endpoint: `http://127.0.0.1:${cloudRun.port}`,
};

/** Every trigger off: nothing summons on its own. */
const QUIET = { onAdd: false, events: false, poll: false } as const;

/** Holds what the module injects. */
@Injectable()
class Ops {
  constructor(
    @InjectBunJobs() readonly jobs: BunJobs,
    @InjectSummonController("emails") readonly controller: SummonController,
    @InjectQueue("emails") readonly queue: BunQueue,
  ) {}
}

const dir = await mkdtemp(join(tmpdir(), "bun-nest-cloud-run-pool-"));
// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};

/** An application whose queue `emails` summons through the pool. */
function appWith(label: string): Type<unknown> {
  @Module({
    imports: [
      BunJobsModule.forRoot({
        namespace: `examples-nest-cloud-run-pool-${label}`,
        driver,
        logger: false,
      }),
      BunJobsModule.registerQueue({
        name: "emails",
        summon: { summoner: cloudRunWorkerPool(OPTIONS), triggers: QUIET },
      }),
    ],
    providers: [Ops],
  })
  class AppModule {}
  return AppModule;
}

/** Boots `module` quietly. */
function boot(module: Type<unknown>) {
  return NestFactory.createApplicationContext(module, {
    logger: false,
    abortOnError: false,
  });
}

/** A forced check's outcome. */
async function summonOnce(ops: Ops): Promise<string> {
  await ops.queue.add("welcome", { to: "ada@example.com" });
  const result = await ops.controller.check({ force: true });
  return result.action === "summoned" ? result.outcome : result.action;
}

try {
  /* ------------------------------------------------------------------ */
  step("The pool, deployed with the queue's static arguments");
  const app = await boot(appWith("pool"));
  try {
    const ops = app.get(Ops);
    const statics = summonStaticArgs(ops.jobs, "emails");
    pool.args = ["worker.ts", ...statics];
    show("the worker container's args", pool.args);
    checkEqual(
      "no id, and the lookup flag last",
      [
        statics.some((arg) => arg.startsWith("--bun-jobs-summon-id=")),
        statics.at(-1),
      ],
      [false, "--bun-jobs-summon-lookup=1"],
    );

    step("A waiting job raises the count to 1, with the pool's etag");
    checkEqual("the attempt started", await summonOnce(ops), "started");
    checkEqual("one PATCH, the count and the etag", patches, [
      { scaling: { manualInstanceCount: 1 }, etag: 'W/"1"' },
    ]);
  } finally {
    await app.close();
  }

  /* ------------------------------------------------------------------ */
  step("A pool deployed for another policy is refused");
  pool.count = 0;
  pool.args = pool.args.map((arg) =>
    arg === "--bun-jobs-summon-queue=emails"
      ? "--bun-jobs-summon-queue=reports"
      : arg,
  );
  const other = await boot(appWith("other"));
  try {
    const ops = other.get(Ops);
    checkEqual("the attempt failed", await summonOnce(ops), "failed");
    const status = await ops.controller.status();
    checkEqual(
      "misconfigured, and the count is left alone",
      [status.last?.detail, pool.count, patches.length],
      ["PROVIDER_MISCONFIGURED", 0, 1],
    );
  } finally {
    await other.close();
  }
} finally {
  await cloudRun.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
