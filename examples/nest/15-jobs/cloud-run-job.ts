/**
 * `cloudRunJob` in Nest, asserted: a queue registered with a Cloud Run
 * summoner runs the job for a waiting job, its summon arguments as the
 * container's `args`, and a `maxLifetime` over Cloud Run's 168-hour cap
 * stops the boot.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/cloud-run-job.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: cloudRunJob({ … }) } })` builds
 * the queue's summon controller when the module starts. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   call `jobs.run` once, with the summon arguments as the container's
 *   `args` and `maxLifetime` as the task's timeout.
 * - A policy whose `maxLifetime` is over 168 hours stops the boot with a
 *   `ConfigError`: Cloud Run would kill the task mid-job.
 *
 * Rate limits and `validate()` are the plain example
 * `examples/jobs/02-queues/cloud-run-job.ts`.
 *
 * Nothing reaches Google: `endpoint` points at a local stand-in for the
 * Cloud Run Admin API, which starts nothing, and the token is a placeholder.
 * Every trigger is off. Decorators on parameters need the working
 * directory's `tsconfig.json` (oven-sh/bun#28605): run this from
 * `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunQueue } from "@bunnery/jobs";
import { cloudRunJob } from "@bunnery/jobs/providers/google";
import {
  BunJobsModule,
  InjectQueue,
  InjectSummonController,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("cloudRunJob in Nest: a Cloud Run job execution per summoned worker");

/** The job's resource name. */
const JOB = "projects/my-project/locations/europe-west1/jobs/jobs-worker";

/** Every `jobs.run` body the stand-in received. */
const runs: {
  overrides: { containerOverrides: { args: string[] }[]; timeout: string };
}[] = [];

// A stand-in for the Cloud Run Admin API: jobs.run, answering an operation.
const cloudRun = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (request.method === "POST" && path === `/v2/${JOB}:run`) {
      runs.push((await request.json()) as (typeof runs)[number]);
      return Response.json({
        name: `projects/my-project/locations/europe-west1/operations/op-${runs.length}`,
        metadata: { name: `${JOB}/executions/jobs-worker-0000${runs.length}` },
      });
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
  job: "jobs-worker",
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
    @InjectSummonController("emails") readonly controller: SummonController,
    @InjectQueue("emails") readonly queue: BunQueue,
  ) {}
}

const dir = await mkdtemp(join(tmpdir(), "bun-nest-cloud-run-job-"));
// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};

/** An application whose queue `emails` summons with `policy`. */
function appWith(
  label: string,
  policy: Omit<SummonPolicy, "triggers">,
): Type<unknown> {
  @Module({
    imports: [
      BunJobsModule.forRoot({
        namespace: `examples-nest-cloud-run-${label}`,
        driver,
        logger: false,
      }),
      BunJobsModule.registerQueue({
        name: "emails",
        summon: { ...policy, triggers: QUIET },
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

try {
  /* ------------------------------------------------------------------ */
  step("A waiting job runs the job, the summon arguments as its args");

  const app = await boot(
    appWith("run", { summoner: cloudRunJob(OPTIONS), maxLifetime: 1_800_000 }),
  );
  try {
    const ops = app.get(Ops);
    await ops.queue.add("welcome", { to: "ada@example.com" });
    const result = await ops.controller.check({ force: true });
    if (result.action !== "summoned") {
      throw new Error(
        `expected an attempt, the check answered ${result.action}`,
      );
    }
    checkEqual("the attempt started", result.outcome, "started");
    checkEqual("one jobs.run", runs.length, 1);
    const args = runs[0]!.overrides.containerOverrides[0]!.args;
    show("args", args.slice(0, 2));
    check(
      "the args are the summon arguments",
      args.length > 0 &&
        args.every((arg) => arg.startsWith("--bun-jobs-summon-")),
    );
    checkEqual(
      "maxLifetime as the task's timeout",
      runs[0]!.overrides.timeout,
      "1800s",
    );
  } finally {
    await app.close();
  }

  /* ------------------------------------------------------------------ */
  step("A maxLifetime over 168 hours: the boot stops with a ConfigError");

  await checkRejects(
    "the application refuses to start",
    () =>
      boot(
        appWith("lifetime", {
          summoner: cloudRunJob(OPTIONS),
          maxLifetime: 200 * 3_600_000,
        }),
      ),
    {
      name: "ConfigError",
      message: /^maxLifetime is above the platform's own cap/,
    },
  );
} finally {
  await cloudRun.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
