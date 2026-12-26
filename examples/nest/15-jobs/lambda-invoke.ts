/**
 * `lambdaInvoke` in Nest, asserted: a queue registered with a Lambda
 * summoner invokes the function asynchronously for a waiting job, with the
 * summon in the payload, and a policy with `env` stops the boot.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/lambda-invoke.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: lambdaInvoke({ … }) } })` builds
 * the queue's summon controller when the module starts. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   send one `Event` invoke whose payload, under `SUMMON_PAYLOAD_KEY`, holds
 *   the attempt id and asks for `"in-invocation"`, since Lambda sends no stop
 *   signal.
 * - A policy with `env` stops the boot with a `ConfigError`: a function's
 *   environment is its own configuration.
 *
 * The function's own side, a handler that runs the worker inside the
 * invocation, is the plain example `examples/jobs/02-queues/lambda-invoke.ts`:
 * it builds no Nest module, since a Lambda handler is a function.
 *
 * Nothing reaches AWS: `endpoint` points at a local stand-in for Lambda's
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
import { lambdaInvoke, SUMMON_PAYLOAD_KEY } from "@bunnery/jobs/providers/aws";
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

title("lambdaInvoke in Nest: a Lambda invocation per summoned worker");

/** What the stand-in received: each invoke's type and payload. */
const invokes: { type: string | null; payload: Record<string, unknown> }[] = [];

// A stand-in for Lambda's invoke: it answers 202 as Lambda does.
const lambda = Bun.serve({
  port: 0,
  async fetch(request) {
    if (
      new URL(request.url).pathname ===
      "/2015-03-31/functions/jobs-worker/invocations"
    ) {
      invokes.push({
        type: request.headers.get("x-amz-invocation-type"),
        payload: (await request.json()) as Record<string, unknown>,
      });
      return new Response(null, {
        status: 202,
        headers: { "x-amzn-requestid": "6f1a2b3c-request-id" },
      });
    }
    return new Response(null, { status: 404 });
  },
});

/** The summoner's options, for the stand-in. */
const OPTIONS = {
  region: "eu-west-1",
  functionName: "jobs-worker",
  // Placeholders: the stand-in checks no signature.
  credentials: {
    accessKeyId: "AKIDEXAMPLEPLACEHOLDER",
    secretAccessKey: "placeholder-secret-not-a-key",
  },
  endpoint: `http://127.0.0.1:${lambda.port}`,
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

const dir = await mkdtemp(join(tmpdir(), "bun-nest-lambda-invoke-"));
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
        namespace: `examples-nest-lambda-${label}`,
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
  step("A waiting job invokes the function once, the summon in its payload");

  const app = await boot(appWith("run", { summoner: lambdaInvoke(OPTIONS) }));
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
    checkEqual(
      "one asynchronous invoke",
      invokes.map((one) => one.type),
      ["Event"],
    );
    const argv =
      (invokes[0]?.payload[SUMMON_PAYLOAD_KEY] as { argv?: string[] })?.argv ??
      [];
    show("payload argv", argv.slice(0, 3));
    check(
      "the payload carries the attempt id",
      argv.includes(`--bun-jobs-summon-id=${result.id}`),
    );
    check(
      "and asks for in-invocation",
      argv.includes("--bun-jobs-summon-mode=in-invocation"),
    );
  } finally {
    await app.close();
  }

  /* ------------------------------------------------------------------ */
  step("A policy with env: the boot stops with a ConfigError");

  await checkRejects(
    "the application refuses to start",
    () =>
      boot(
        appWith("env", {
          summoner: lambdaInvoke(OPTIONS),
          env: { APP_ENV: "staging" },
        }),
      ),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: a Lambda function's environment is its own configuration/,
    },
  );
} finally {
  await lambda.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
