/**
 * `flyMachines` in Nest, asserted: a queue registered with a Fly summoner
 * wakes a stopped Machine of its pool for a waiting job, and a policy with
 * `env` stops the boot.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/fly-machines.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: flyMachines({ … }) } })` builds
 * the queue's summon controller when the module starts. What is checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   start the pool's first stopped Machine under a lease, which is released.
 * - A policy with `env` stops the boot with a `ConfigError`: a pool
 *   Machine's environment was fixed when it was created.
 *
 * `"create"` mode, a Machine per unit, is the plain example
 * `examples/jobs/02-queues/fly-machines.ts`.
 *
 * Nothing reaches Fly: `endpoint` points at a local stand-in for the
 * Machines API, which starts nothing, and the token is a placeholder. Every
 * trigger is off. Decorators on parameters need the working directory's
 * `tsconfig.json` (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunQueue } from "@bunnery/jobs";
import { flyMachines } from "@bunnery/jobs/providers/fly";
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

title("flyMachines in Nest: waking a Fly Machine per summoned worker");

/** The stand-in's pool: one Machine, stopped, and what each call did. */
const machine: { state: string; lease?: string } = { state: "stopped" };
const MACHINE_ID = "148ed193b95389";
const calls: string[] = [];

// A stand-in for the Machines API: list, read, lease and start one Machine.
const fly = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    const base = `/v1/apps/jobs-workers/machines`;
    calls.push(`${request.method} ${pathname.replace(base, "…")}`);
    const nonce = request.headers.get("fly-machine-lease-nonce");
    switch (`${request.method} ${pathname}`) {
      case `GET ${base}`:
        return Response.json([{ id: MACHINE_ID, state: machine.state }]);
      case `GET ${base}/${MACHINE_ID}`:
        return Response.json({ id: MACHINE_ID, state: machine.state });
      case `POST ${base}/${MACHINE_ID}/lease`:
        machine.lease = crypto.randomUUID();
        return Response.json(
          { status: "success", data: { nonce: machine.lease } },
          { status: 201 },
        );
      case `DELETE ${base}/${MACHINE_ID}/lease`:
        if (nonce === machine.lease) machine.lease = undefined;
        return Response.json({ status: "success" });
      case `POST ${base}/${MACHINE_ID}/start`:
        if (nonce !== machine.lease) {
          return Response.json({ error: "lease nonce" }, { status: 412 });
        }
        machine.state = "started";
        return Response.json({ previous_state: "stopped" });
      default:
        return Response.json({ error: "not found" }, { status: 404 });
    }
  },
});

/** The summoner's options, for the stand-in. */
const OPTIONS = {
  app: "jobs-workers",
  machines: [MACHINE_ID],
  // A placeholder: the stand-in checks no token.
  token: "placeholder-token",
  endpoint: `http://127.0.0.1:${fly.port}`,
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

const dir = await mkdtemp(join(tmpdir(), "bun-nest-fly-machines-"));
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
        namespace: `examples-nest-fly-${label}`,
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
  step("A waiting job wakes the pool's stopped Machine, under a lease");

  const app = await boot(appWith("run", { summoner: flyMachines(OPTIONS) }));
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
    show("calls", calls);
    checkEqual("the Machine is started", machine.state, "started");
    check(
      "it was started under the lease, then released",
      calls.includes("POST …/148ed193b95389/start") &&
        calls.at(-1) === "DELETE …/148ed193b95389/lease" &&
        machine.lease === undefined,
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
          summoner: flyMachines(OPTIONS),
          env: { APP_ENV: "staging" },
        }),
      ),
    {
      name: "ConfigError",
      message:
        /^The summoner refused this policy: a pool Machine's environment is fixed when it is created/,
    },
  );
} finally {
  await fly.stop(true);
  await rm(dir, { recursive: true, force: true });
}

summary();
