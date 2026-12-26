/**
 * `ecsRunTask` in Nest, asserted: a queue registered with an ECS summoner
 * starts a task for a waiting job, `requireIsolation: "microvm"` is met on
 * Fargate, and a policy RunTask cannot carry stops the boot.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/ecs-run-task.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: ecsRunTask({ … }) } })` builds
 * the queue's summon controller when the module starts. The provider's own
 * limit, RunTask's 8,192 characters of overrides, is checked then too, so a
 * policy whose env cannot fit stops the application rather than failing at
 * the first job. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   send one `RunTask` whose `clientToken` is the attempt id.
 * - Fargate declares a microVM per task, which meets `requireIsolation:
 *   "microvm"`; EC2 capacity declares a container, which does not.
 * - An env of 9,000 characters stops the boot with a `ConfigError`.
 *
 * Nothing reaches AWS: `endpoint` points at a local stand-in for the ECS
 * API, which starts nothing, and the credentials are placeholders. Every
 * trigger is off. Decorators on parameters need the working directory's
 * `tsconfig.json` (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunQueue } from "@bunnery/jobs";
import { ecsRunTask } from "@bunnery/jobs/providers/aws";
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

title("ecsRunTask in Nest: an ECS task per summoned worker");

/** What the stand-in was sent to RunTask. */
const runTasks: Record<string, unknown>[] = [];

// A stand-in for the ECS JSON API: it answers RunTask as ECS does.
const ecs = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as Record<string, unknown>;
    if (request.headers.get("x-amz-target")?.endsWith(".RunTask") === true) {
      runTasks.push(body);
      return Response.json(
        {
          tasks: [
            {
              taskArn: "arn:aws:ecs:eu-west-1:000000000000:task/jobs/0f1e2d3c",
            },
          ],
          failures: [],
        },
        { headers: { "content-type": "application/x-amz-json-1.1" } },
      );
    }
    return Response.json(
      { __type: "UnknownOperationException" },
      { status: 400 },
    );
  },
});

/** The summoner's options, for the stand-in. */
const OPTIONS = {
  region: "eu-west-1",
  cluster: "jobs",
  taskDefinition: "jobs-worker:3",
  container: "worker",
  subnets: ["subnet-0abc"],
  securityGroups: ["sg-0abc"],
  // Placeholders: the stand-in checks no signature.
  credentials: {
    accessKeyId: "AKIDEXAMPLEPLACEHOLDER",
    secretAccessKey: "placeholder-secret-not-a-key",
  },
  endpoint: `http://127.0.0.1:${ecs.port}`,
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

const dir = await mkdtemp(join(tmpdir(), "bun-nest-ecs-run-task-"));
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
        namespace: `examples-nest-ecs-${label}`,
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
  step("A waiting job starts one ECS task, and Fargate meets a microVM");

  const app = await boot(
    appWith("run", {
      summoner: ecsRunTask(OPTIONS),
      requireIsolation: "microvm",
    }),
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
    show("outcome", result.outcome);
    checkEqual("the attempt started", result.outcome, "started");
    checkEqual(
      "one RunTask, its token the attempt id",
      runTasks.map((body) => body.clientToken),
      [result.id],
    );
    const status = await ops.controller.status();
    check(
      "the status shows the microVM it declares",
      status.summoner?.capabilities?.isolation?.boundary === "microvm",
    );
  } finally {
    await app.close();
  }

  /* ------------------------------------------------------------------ */
  step("EC2 capacity, for a microVM: the boot stops with a ConfigError");

  await checkRejects(
    "the application refuses to start",
    () =>
      boot(
        appWith("ec2", {
          summoner: ecsRunTask({ ...OPTIONS, capacity: "ec2-workers" }),
          requireIsolation: "microvm",
        }),
      ),
    {
      name: "ConfigError",
      message:
        /^requireIsolation is not met: the summoner lacks a "microvm" boundary \(it declares "container"\)$/,
    },
  );

  /* ------------------------------------------------------------------ */
  step("An env RunTask cannot carry: the boot stops with a ConfigError");

  await checkRejects(
    "the application refuses to start",
    () =>
      boot(
        appWith("big", {
          summoner: ecsRunTask(OPTIONS),
          env: { PAYLOAD: "x".repeat(9_000) },
        }),
      ),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: the task's overrides are \d+ characters, over RunTask's 8192/,
    },
  );
} finally {
  await ecs.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
