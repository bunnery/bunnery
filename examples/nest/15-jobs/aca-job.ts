/**
 * `acaJob` in Nest, asserted: a queue registered with an Azure Container
 * Apps summoner starts the job for a waiting job, its template sent back
 * with the summon arguments after the worker container's `args`, and a job
 * whose worker container cannot be told fails the attempt without starting
 * anything.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/aca-job.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: acaJob({ … }) } })` builds the
 * queue's summon controller when the module starts. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   read the job and call `jobs/start` once, the summon arguments after the
 *   container's own `args`.
 * - A job with two containers and no `container` option: the attempt fails
 *   as misconfigured, and nothing starts.
 *
 * Quotas and `validate()` are the plain example
 * `examples/jobs/02-queues/aca-job.ts`.
 *
 * Nothing reaches Azure: `endpoint` points at a local stand-in for Azure
 * Resource Manager, which starts nothing, and the token is a placeholder.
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
import { acaJob } from "@bunnery/jobs/providers/azure";
import {
  BunJobsModule,
  InjectQueue,
  InjectSummonController,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("acaJob in Nest: a Container Apps job execution per summoned worker");

/** The jobs' paths under Azure Resource Manager, by name. */
const JOBS =
  "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/jobs/providers/Microsoft.App/jobs";

/** Every `jobs/start` body the stand-in received. */
const starts: { containers: { name: string; args?: string[] }[] }[] = [];

// A stand-in for Azure Resource Manager: two jobs, one with a sidecar.
const arm = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const worker = { name: "worker", args: ["worker.ts"] };
    const containers: Record<string, unknown[]> = {
      [`${JOBS}/jobs-worker`]: [worker],
      [`${JOBS}/jobs-sidecar`]: [{ name: "proxy" }, worker],
    };
    if (request.method === "GET" && containers[path] !== undefined) {
      return Response.json({
        properties: {
          configuration: { triggerType: "Manual", replicaTimeout: 1_800 },
          template: { containers: containers[path] },
        },
      });
    }
    if (request.method === "POST" && path.endsWith("/start")) {
      starts.push((await request.json()) as (typeof starts)[number]);
      const name = `jobs-worker-0000${starts.length}`;
      return Response.json({
        id: `${JOBS}/jobs-worker/executions/${name}`,
        name,
      });
    }
    return Response.json(
      { error: { code: "ResourceNotFound" } },
      { status: 404 },
    );
  },
});

/** The summoner's options for one of the stand-in's jobs. */
function optionsFor(job: string) {
  return {
    subscription: "00000000-0000-0000-0000-000000000000",
    resourceGroup: "jobs",
    job,
    // A placeholder: the stand-in checks no token.
    credentials: () => "placeholder-token",
    endpoint: `http://127.0.0.1:${arm.port}`,
  };
}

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

const dir = await mkdtemp(join(tmpdir(), "bun-nest-aca-job-"));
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
        namespace: `examples-nest-aca-${label}`,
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

/** Adds a job in `module`'s queue and forces one check, answering its outcome. */
async function summonOnce(module: Type<unknown>): Promise<string> {
  const app = await boot(module);
  try {
    const ops = app.get(Ops);
    await ops.queue.add("welcome", { to: "ada@example.com" });
    const result = await ops.controller.check({ force: true });
    return result.action === "summoned" ? result.outcome : result.action;
  } finally {
    await app.close();
  }
}

try {
  /* ------------------------------------------------------------------ */
  step("A waiting job starts the job, the summon arguments after its args");

  checkEqual(
    "the attempt started",
    await summonOnce(
      appWith("start", {
        summoner: acaJob(optionsFor("jobs-worker")),
        maxLifetime: 1_200_000,
      }),
    ),
    "started",
  );
  checkEqual("one jobs/start", starts.length, 1);
  const args = starts[0]!.containers[0]!.args!;
  show("args", args.slice(0, 2));
  checkEqual("the container's own args first", args[0], "worker.ts");
  check(
    "then the summon arguments",
    args.length > 1 &&
      args.slice(1).every((arg) => arg.startsWith("--bun-jobs-summon-")),
  );

  /* ------------------------------------------------------------------ */
  step(
    "Two containers and no container option: the attempt fails, nothing starts",
  );

  checkEqual(
    "the attempt failed",
    await summonOnce(
      appWith("sidecar", {
        summoner: acaJob(optionsFor("jobs-sidecar")),
        maxLifetime: 1_200_000,
      }),
    ),
    "failed",
  );
  checkEqual("still one jobs/start", starts.length, 1);
} finally {
  await arm.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
