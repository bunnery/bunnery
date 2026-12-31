/**
 * A pool on fixed arguments in Nest: a shared unit in `BunJobsModule.forRoot`'s
 * `summon` option on a provider with `passes: "lookup"`, its static arguments
 * read from the injected `BunJobs`, and a second application, the unit,
 * looking its attempt up at boot.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/summon-lookup.ts
 * ```
 *
 * What is checked:
 *
 * - `summonStaticArgs(jobs, "media")` on the injected context: no id, both
 *   queues in the policy's order, and `--bun-jobs-summon-lookup=1` last.
 * - A forced check on the unit's controller starts one attempt, whose
 *   arguments are those plus its id.
 * - The unit's application, built without a `summon` option, calls
 *   `lookupSummon(jobs, staticArgs)` on its own injected context and gets
 *   that attempt, in `until-stopped` mode, for both queues: what it passes
 *   to its workers and to `runSummoned`.
 * - A unit of another kind finds nothing, and runs unsummoned.
 *
 * The pool is made up: a provider that only counts. Every trigger is off, so
 * nothing summons on its own. Decorators on parameters need the working
 * directory's `tsconfig.json` (oven-sh/bun#28605): run this from
 * `examples/nest`.
 */
import type { SummonRequest } from "@bunnery/jobs";
import type { SummonCapabilities } from "@bunnery/jobs/provider";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, lookupSummon, summonStaticArgs } from "@bunnery/jobs";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
} from "@bunnery/jobs/provider";
import { BunJobsModule, InjectBunJobs } from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

/** Every request the pool was sent. */
const calls: SummonRequest[] = [];

/** A made-up pool whose units start from one fixed command line. */
const pool = defineComputeProvider({
  name: "bun-jobs-provider-example-pool",
  version: "1.0.0",
  kind: "example-pool",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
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
        calls.push(request);
        return { status: "started", handles: ["example-pool"] };
      },
      release: async () => {},
    };
  },
});

/** The controlling application's context, whose summon option builds the shared unit's controller. */
@Injectable()
class Ops {
  constructor(@InjectBunJobs() readonly jobs: BunJobs) {}
}

/** The unit's own context, built without a summon option. */
@Injectable()
class Unit {
  constructor(@InjectBunJobs() readonly jobs: BunJobs) {}
}

title("passes lookup in Nest: a pool on fixed arguments");

const dir = await mkdtemp(join(tmpdir(), "bun-nest-summon-lookup-"));
// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};
const namespace = "examples-nest-summon-lookup";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace,
      driver,
      logger: false,
      summon: [
        {
          queues: ["emails", "images"],
          group: { name: "media", unit: "shared" },
          summoner: pool({}),
          triggers: { onAdd: false, events: false, poll: false },
        },
      ],
    }),
  ],
  providers: [Ops],
})
class AppModule {}

@Module({
  imports: [BunJobsModule.forRoot({ namespace, driver, logger: false })],
  providers: [Unit],
})
class UnitModule {}

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: false,
  abortOnError: false,
});
const unitApp = await NestFactory.createApplicationContext(UnitModule, {
  logger: false,
  abortOnError: false,
});
try {
  const { jobs } = app.get(Ops);
  // A shared unit's controller, for any of its queues.
  const controller = jobs.summonController("emails");

  /* ------------------------------------------------------------------ */
  step("The static arguments, from the injected context");

  const statics = summonStaticArgs(jobs, "media");
  show('summonStaticArgs(jobs, "media")', statics);
  checkEqual(
    "no id, both queues in order, and the lookup flag last",
    [
      statics.some((arg) => arg.startsWith("--bun-jobs-summon-id=")),
      statics.filter((arg) => arg.startsWith("--bun-jobs-summon-queue=")),
      statics.at(-1),
    ],
    [
      false,
      ["--bun-jobs-summon-queue=emails", "--bun-jobs-summon-queue=images"],
      "--bun-jobs-summon-lookup=1",
    ],
  );

  /* ------------------------------------------------------------------ */
  step("A summon, and the unit looking it up");

  await jobs.queue("emails").add("send", { to: "ada@example.com" });
  await controller.check({ force: true });
  checkEqual(
    "one attempt, whose arguments are the static ones plus its id",
    [calls.length, [...calls[0].argv.slice(1), "--bun-jobs-summon-lookup=1"]],
    [1, statics],
  );
  const unit = unitApp.get(Unit);
  const summon = await lookupSummon(unit.jobs, statics);
  show("lookupSummon(unitJobs, staticArgs)", summon);
  checkEqual(
    "the unit's application finds that attempt, until-stopped, for both queues",
    [summon?.id, summon?.mode, summon?.queues],
    [calls[0].id, "until-stopped", ["emails", "images"]],
  );

  // A unit of another kind (another platform's pool) takes no attempt of this one.
  const other = statics.map((arg) =>
    arg.startsWith("--bun-jobs-summon-kind=")
      ? "--bun-jobs-summon-kind=elsewhere"
      : arg,
  );
  checkEqual(
    "a unit of another kind finds nothing and runs unsummoned",
    await lookupSummon(unit.jobs, other),
    undefined,
  );
} finally {
  await unitApp.close();
  await app.close();
  await rm(dir, { recursive: true, force: true });
}
summary();
