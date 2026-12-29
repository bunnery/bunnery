/**
 * `renderJob` in Nest, asserted: a queue registered with a Render summoner
 * creates a one-off job for a waiting job, its start command the
 * configured command then the summon arguments, and a policy with `env` is
 * refused when the module starts.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/render-job.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: renderJob({ … }) } })` builds
 * the queue's summon controller when the module starts. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   create one Render job whose `startCommand` is `bun worker.ts` followed
 *   by the summon arguments, each a plain word.
 * - A policy with `env`: the module does not start, since a Render job
 *   takes its service's environment.
 *
 * Rate limits and `validate()` are the plain example
 * `examples/jobs/02-queues/render-job.ts`.
 *
 * Nothing reaches Render: `endpoint` points at a local stand-in for Render's
 * REST API, which starts nothing, and the key is a placeholder. Every
 * trigger is off. Decorators on parameters need the working directory's
 * `tsconfig.json` (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunQueue } from "@bunnery/jobs";
import { renderJob } from "@bunnery/jobs/providers/render";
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

title("renderJob in Nest: a Render one-off job per summoned worker");

/** The base service's id. */
const SERVICE = "srv-cph1rs3idesc73a2b2mg";

/** Every job create body the stand-in received. */
const creates: { startCommand: string }[] = [];

// A stand-in for Render's REST API.
const render = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path === `/v1/services/${SERVICE}/jobs`) {
      creates.push((await request.json()) as (typeof creates)[number]);
      return Response.json(
        {
          id: `job-${String(creates.length).padStart(20, "0")}`,
          serviceId: SERVICE,
          status: "pending",
        },
        { status: 201 },
      );
    }
    return Response.json({ message: "not found" }, { status: 404 });
  },
});

/** The summoner, against the stand-in. */
const summoner = renderJob({
  service: SERVICE,
  command: "bun worker.ts",
  // A placeholder: the stand-in checks no key.
  apiKey: "placeholder-key",
  endpoint: `http://127.0.0.1:${render.port}/v1`,
});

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

const dir = await mkdtemp(join(tmpdir(), "bun-nest-render-job-"));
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
        namespace: `examples-nest-render-${label}`,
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
  step("A waiting job creates a Render job: the command, then the arguments");

  const app = await boot(
    appWith("start", { summoner, maxLifetime: 1_200_000 }),
  );
  try {
    const ops = app.get(Ops);
    await ops.queue.add("welcome", { to: "ada@example.com" });
    const result = await ops.controller.check({ force: true });
    checkEqual(
      "the attempt started",
      result.action === "summoned" ? result.outcome : result.action,
      "started",
    );
  } finally {
    await app.close();
  }
  checkEqual("one job created", creates.length, 1);
  const words = creates[0].startCommand.split(" ");
  show("startCommand", `${words.slice(0, 3).join(" ")} …`);
  checkEqual("the command first", words.slice(0, 2), ["bun", "worker.ts"]);
  check(
    "then the summon arguments, each a plain word",
    words.length > 2 &&
      words.slice(2).every((word) => /^--bun-jobs-summon-[\w.=-]+$/.test(word)),
  );

  /* ------------------------------------------------------------------ */
  step("A policy with env: the module does not start");

  let refused: unknown;
  try {
    const failing = await boot(
      appWith("env", {
        summoner,
        env: { APP_ENV: "production" },
        maxLifetime: 1_200_000,
      }),
    );
    await failing.close();
  } catch (error) {
    refused = error;
  }
  check(
    "refused, naming the service's environment",
    refused instanceof Error &&
      refused.message.includes(
        "a Render job's environment is its base service's",
      ),
  );
  checkEqual("still one job created", creates.length, 1);
} finally {
  await render.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
