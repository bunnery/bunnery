/**
 * A provider at its own ceiling in Nest: a queue registered with a summon
 * policy whose summoner answers `at-capacity`, read through
 * `@InjectSummonController`.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/summon-at-capacity.ts
 * ```
 *
 * What is checked:
 *
 * - With a job waiting, a forced check's outcome is `at-capacity`, and it costs nothing: the
 *   controller's `status()` shows no failure, the budget's attempt given
 *   back, no backoff, the circuit closed, and `capacityUntil` the provider's
 *   `retryAfterMs` ahead.
 * - The next plain check is skipped with the reason `"at-capacity"` and
 *   calls nothing; `reset()` clears the wait, and the next check calls the
 *   provider again.
 *
 * Every trigger is off, so nothing summons on its own. Decorators on
 * parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type {
  BunQueue,
  SummonCheckResult,
  SummonController,
  SummonRequest,
} from "@bunnery/jobs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineSummoner } from "@bunnery/jobs";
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

/** How long the platform asks to be left alone once full, in ms. */
const RETRY_AFTER_MS = 120_000;

/** Every request the full platform was sent. */
const calls: SummonRequest[] = [];

/** A summoner for an account at its unit limit: every call answers at-capacity. */
const full = defineSummoner({
  kind: "example-full-account",
  invoke: async (request: SummonRequest) => {
    calls.push(request);
    return {
      status: "at-capacity",
      reason: "AccountUnitLimit",
      retryAfterMs: RETRY_AFTER_MS,
    };
  },
});

/** Holds the queue and the controller Nest injects. */
@Injectable()
class Ops {
  constructor(
    @InjectQueue("renders") readonly queue: BunQueue,
    @InjectSummonController("renders") readonly controller: SummonController,
  ) {}
}

/** A check's outcome, or `skipped <reason>`. */
const said = (result: SummonCheckResult): string =>
  result.action === "summoned"
    ? result.outcome
    : result.action === "skipped"
      ? `skipped ${result.reason}`
      : result.action;

title("at-capacity in Nest: a provider at its own ceiling");

const dir = await mkdtemp(join(tmpdir(), "bun-nest-summon-at-capacity-"));
// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "examples-nest-summon-at-capacity",
      driver,
      logger: false,
    }),
    BunJobsModule.registerQueue({
      name: "renders",
      summon: {
        summoner: full,
        triggers: { onAdd: false, events: false, poll: false },
        budget: { perHour: 5, perDay: 20 },
        circuit: { failures: 1, resetAfter: 600_000 },
      },
    }),
  ],
  providers: [Ops],
})
class AppModule {}

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: false,
  abortOnError: false,
});
try {
  const { queue, controller } = app.get(Ops);
  await queue.add("render", { page: 1 });

  /* ------------------------------------------------------------------ */
  step("A forced check meets the ceiling");

  const before = Date.now();
  const first = await controller.check({ force: true });
  const status = await controller.status();
  show("the status after it", {
    outcome: said(first),
    detail: status.last?.detail,
    failures: status.failures,
    budget: { hour: status.budget?.hour, day: status.budget?.day },
    capacityUntilIn: (status.capacityUntil ?? 0) - before,
  });
  checkEqual(
    "at-capacity, at no cost: no failure, the budget's attempt given back, no backoff, the circuit closed",
    [
      said(first),
      status.last?.detail,
      status.failures,
      status.budget?.hour,
      status.backoffUntil,
      status.circuitOpenUntil,
    ],
    ["at-capacity", "AccountUnitLimit", 0, 0, undefined, undefined],
  );
  check(
    "capacityUntil is the provider's retryAfterMs ahead",
    status.capacityUntil !== undefined &&
      status.capacityUntil >= before + RETRY_AFTER_MS &&
      status.capacityUntil <= Date.now() + RETRY_AFTER_MS,
  );

  /* ------------------------------------------------------------------ */
  step("Until then a check is skipped; reset() clears the wait");

  checkEqual(
    "the next check is skipped as at-capacity, and calls nothing",
    [said(await controller.check()), calls.length],
    ["skipped at-capacity", 1],
  );
  await controller.reset();
  checkEqual(
    "after reset(), the next forced check calls the provider again",
    [
      (await controller.status()).capacityUntil,
      said(await controller.check({ force: true })),
      calls.length,
    ],
    [undefined, "at-capacity", 2],
  );
} finally {
  await app.close();
  await rm(dir, { recursive: true, force: true });
}

summary();
