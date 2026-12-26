/**
 * Requiring isolation in Nest, asserted: a queue registered with a summon
 * policy whose `requireIsolation` the summoner meets boots, and one it does
 * not meet stops the application with a `ConfigError`.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/summon-isolation.ts
 * ```
 *
 * `registerQueue({ name, summon })` builds the queue's summon controller when
 * the module starts, and that is when the policy's `requireIsolation` is
 * checked against what the summoner declares (`capabilities.isolation`). So a
 * summoner that declares less is refused at boot, naming what it lacks,
 * rather than at the first job. What is checked:
 *
 * - A provider declaring a microVM per job with no egress meets
 *   `{ boundary: "gvisor", perJob: true }`, and `@InjectSummonController`'s
 *   `status()` shows both the declaration and the requirement.
 * - `localCompute` declares no isolation (`boundary: "none"`), so a policy
 *   asking for a container stops the boot with a `ConfigError` whose message
 *   names the missing boundary.
 * - The same `localCompute` boots under a requirement of `"none"`.
 *
 * Every trigger is off, so nothing is summoned. Decorators on parameters need
 * the working directory's `tsconfig.json` (oven-sh/bun#28605): run this from
 * `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type {
  SummonCapabilities,
  SummonIsolation,
} from "@bunnery/jobs/provider";
import type { Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defineComputeProvider,
  localCompute,
  toStandardSchema,
} from "@bunnery/jobs/provider";
import { BunJobsModule, InjectSummonController } from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

/** A microVM per job, with no network access. */
const MICROVM: SummonIsolation = {
  boundary: "microvm",
  perJob: true,
  egress: "none",
};

/** What the sandbox declares, its isolation included. */
const CAPABILITIES: SummonCapabilities = {
  style: "launch",
  dedupe: { kind: "none" },
  passes: "argv",
  bootBudgetMs: 60_000,
  shutdown: { signal: "SIGTERM", graceMs: 10_000 },
  maxLifetimeMs: null,
  enforcesLifetime: false,
  isolation: MICROVM,
};

/** A compute provider that declares {@link MICROVM}, and starts nothing. */
const sandbox = defineComputeProvider<{ pool: string }, { pool: string }>({
  name: "example-sandbox",
  version: "1.0.0",
  kind: "sandbox",
  apiVersion: { core: "0.1", summon: "0.1" },
  config: toStandardSchema<{ pool: string }, { pool: string }>((input) => ({
    value: input as { pool: string },
  })),
  summon: () => ({
    capabilities: CAPABILITIES,
    // Never called: the triggers are off.
    summon: () => Promise.resolve({ status: "started", handles: [] }),
  }),
});

/** Every trigger off: nothing summons on its own. */
const QUIET = { onAdd: false, events: false, poll: false } as const;

/** Holds the controller `@InjectSummonController` injects. */
@Injectable()
class Ops {
  constructor(
    @InjectSummonController("untrusted") readonly controller: SummonController,
  ) {}
}

title("requireIsolation in Nest: checked when the module starts");

const dir = await mkdtemp(join(tmpdir(), "bun-nest-summon-isolation-"));
// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};

/** An application whose queue `untrusted` summons with `policy`. */
function appWith(
  label: string,
  policy: Omit<SummonPolicy, "triggers">,
): Type<unknown> {
  @Module({
    imports: [
      BunJobsModule.forRoot({
        namespace: `examples-nest-summon-isolation-${label}`,
        driver,
        logger: false,
      }),
      BunJobsModule.registerQueue({
        name: "untrusted",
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

/** A `localCompute` summoner; it declares no isolation. */
const local = localCompute({
  entry: join(import.meta.dir, "helpers/summoned-worker.ts"),
});

try {
  /* ------------------------------------------------------------------ */
  step("A summoner that declares enough: the application boots");

  const app = await boot(
    appWith("met", {
      summoner: sandbox({ pool: "jobs" }),
      requireIsolation: { boundary: "gvisor", perJob: true },
    }),
  );
  try {
    const status = await app.get(Ops).controller.status();
    show("declared", status.summoner?.capabilities?.isolation);
    show("required", status.policy?.requireIsolation);
    checkEqual(
      "the status carries what the summoner declares",
      status.summoner?.capabilities?.isolation,
      MICROVM,
    );
    checkEqual(
      "and the requirement, as it was given",
      status.policy?.requireIsolation,
      { boundary: "gvisor", perJob: true },
    );
  } finally {
    await app.close();
  }

  /* ------------------------------------------------------------------ */
  step("localCompute, for a container: the boot stops with a ConfigError");

  await checkRejects(
    "the application refuses to start",
    () =>
      boot(
        appWith("refused", { summoner: local, requireIsolation: "container" }),
      ),
    {
      name: "ConfigError",
      message:
        /^requireIsolation is not met: the summoner lacks a "container" boundary \(it declares "none"\)$/,
    },
  );

  /* ------------------------------------------------------------------ */
  step("The same localCompute, for none: it boots");

  const none = await boot(
    appWith("none", { summoner: local, requireIsolation: "none" }),
  );
  try {
    // Reaching here is the boot: the requirement of none is met.
    checkEqual(
      "it booted, and localCompute declares no boundary",
      (await none.get(Ops).controller.status()).summoner?.capabilities
        ?.isolation?.boundary,
      "none",
    );
  } finally {
    await none.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

summary();
