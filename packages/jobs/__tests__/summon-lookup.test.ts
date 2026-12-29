import type {
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
} from "../lib/provider/index";
import type { JobsDriver, SummonedArgs, SummonOption } from "../lib/index";
import type { SummonMarker } from "../lib/summon/types";
import { join } from "node:path";
import process from "node:process";
import { createTestLogger, noopLogger } from "@bunnery/common";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import {
  BunJobs,
  ConfigError,
  createDriver,
  lookupSummon,
  SUMMON_ARGS,
  SummonController,
  summonedFromArgs,
  summonStaticArgs,
} from "../lib/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
} from "../lib/provider/index";
import { hasLookupFlag } from "../lib/summon/args";
import {
  claimSummonAttempt,
  markSummonClaimExit,
  summonClaimName,
  tallySummonClaim,
} from "../lib/summon/claim";
import { inSummonedProcess } from "../lib/summon/controller";
import { summonGroupRef, summonGroupStateName } from "../lib/summon/group";
import { freshMarker, SUMMON_MARKER } from "../lib/summon/marker";
import { setReservedState } from "../lib/queue/windows";
import { makeTmpDir, testNamespace, UNDER_LOAD_TIMEOUT } from "./helpers";

setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * `passes: "lookup"` (summon 0.3): a unit deployed once on a pool's static
 * arguments looks its attempt up at boot. The controller's rules for such a
 * summoner, `summonStaticArgs()`, `lookupSummon()` and its park on a queue
 * mismatch, and `inSummonedProcess()` reading the flag. One SQLite file:
 * none of it depends on the backend.
 */

const tmp = await makeTmpDir("bun-jobs-summon-lookup");
const DRIVER = {
  type: "sql",
  url: `sqlite://${join(tmp.path, "jobs.db")}`,
} as const;
afterAll(tmp.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

/** Triggers off and no cooldown: every check is one the test asked for. */
const QUIET = {
  triggers: { onAdd: false, events: false, poll: false },
  cooldown: 0,
} as const;

let unique = 0;

/** A scale provider declaring `passes`, at the summon version given, recording its calls. */
function pool(
  options: { passes?: SummonCapabilities["passes"]; summon?: string } = {},
) {
  const calls: SummonRequest[] = [];
  const capabilities: SummonCapabilities = {
    style: "scale",
    dedupe: { kind: "none" },
    passes: options.passes ?? "lookup",
    bootBudgetMs: 60_000,
    shutdown: { signal: "SIGTERM", graceMs: 10_000 },
    maxLifetimeMs: null,
    enforcesLifetime: false,
  };
  const facet = (): SummonFacet => ({
    capabilities,
    summon: async (request) => {
      calls.push(request);
      return { status: "started", handles: ["pool"] };
    },
    release: async () => {},
  });
  const configured = defineComputeProvider({
    name: `test-lookup-${++unique}`,
    version: "1.0.0",
    kind: "pool",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      summon: options.summon ?? COMPUTE_PROVIDER_API.summon,
    },
    summon: facet,
  });
  return { calls, summoner: configured({}) };
}

/** A driver closed after the test. */
async function driver(): Promise<JobsDriver> {
  const one = createDriver(DRIVER);
  await one.connect();
  perTest.push(async () => await one.close());
  return one;
}

/** A context on a fresh namespace with this `summon` option, closed and purged after the test. */
async function context(
  summon: SummonOption,
  logger = noopLogger,
): Promise<{ jobs: BunJobs; driver: JobsDriver; namespace: string }> {
  const backend = await driver();
  const namespace = testNamespace("summon-lookup");
  const jobs = new BunJobs({ namespace, driver: backend, logger, summon });
  perTest.unshift(async () => {
    await jobs.close();
    await backend.purge(namespace);
  });
  return { jobs, driver: backend, namespace };
}

/** A shared unit of `emails` and `images` in group `media`, on a lookup pool, with a job on each. */
async function sharedPool() {
  const { calls, summoner } = pool();
  const made = await context([
    {
      queues: ["emails", "images"],
      group: { name: "media", unit: "shared" },
      summoner,
      ...QUIET,
    },
  ]);
  await made.jobs.queue("emails").add("a", {});
  await made.jobs.queue("images").add("b", {});
  const controller = made.jobs.summonController("emails");
  const marker = async (): Promise<SummonMarker & { members?: string[] }> =>
    (
      await made.driver.getQueueState!(
        summonGroupRef(made.namespace),
        summonGroupStateName("media"),
      )
    )?.value as SummonMarker & { members?: string[] };
  return { ...made, calls, controller, marker };
}

/** Runs `run` with `BUN_JOBS_CHILD` set to `value`, then puts it back. */
async function withChildMarker<T>(
  value: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  const before = process.env.BUN_JOBS_CHILD;
  if (value === undefined) delete process.env.BUN_JOBS_CHILD;
  else process.env.BUN_JOBS_CHILD = value;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.BUN_JOBS_CHILD;
    else process.env.BUN_JOBS_CHILD = before;
  }
}

describe("the lookup flag", () => {
  it("is --bun-jobs-summon-lookup, read with a value or bare, never empty", () => {
    expect(SUMMON_ARGS.lookup).toBe("--bun-jobs-summon-lookup");
    expect(hasLookupFlag(["--bun-jobs-summon-lookup=1"])).toBe(true);
    expect(hasLookupFlag(["--bun-jobs-summon-lookup"])).toBe(true);
    expect(hasLookupFlag(["--bun-jobs-summon-lookup="])).toBe(false);
    expect(hasLookupFlag(["--bun-jobs-summon-lookups=1"])).toBe(false);
    expect(hasLookupFlag([])).toBe(false);
  });

  it("makes a process summoned for inSummonedProcess(), as an id does", () => {
    expect(inSummonedProcess(["bun", "w.ts"], undefined)).toBe(false);
    expect(
      inSummonedProcess(
        ["bun", "w.ts", "--bun-jobs-summon-lookup=1"],
        undefined,
      ),
    ).toBe(true);
    expect(
      inSummonedProcess(["bun", "w.ts", "--bun-jobs-summon-lookup"], undefined),
    ).toBe(true);
    // Negative control: the empty value is absent, like an empty id.
    expect(
      inSummonedProcess(
        ["bun", "w.ts", "--bun-jobs-summon-lookup="],
        undefined,
      ),
    ).toBe(false);
  });

  it("does not make arguments without an id a summon for summonedFromArgs()", () => {
    expect(summonedFromArgs(["--bun-jobs-summon-lookup=1"])).toBeUndefined();
  });
});

describe('the controller with passes: "lookup"', () => {
  it("refuses a provider below summon 0.3", async () => {
    const { summoner } = pool({ summon: "0.2" });
    const backend = await driver();
    expect(
      () =>
        new SummonController({
          ...QUIET,
          logger: noopLogger,
          driver: backend,
          namespace: testNamespace("summon-lookup-old"),
          queue: "work",
          summoner,
        }),
    ).toThrow(/passes: "lookup" needs a provider written for summon 0\.3/);
  });

  it("refuses a shared unit of one queue, and names per-queue", async () => {
    const { summoner } = pool();
    const backend = await driver();
    let thrown: unknown;
    try {
      void new SummonController({
        ...QUIET,
        logger: noopLogger,
        driver: backend,
        namespace: testNamespace("summon-lookup-one"),
        queues: ["work"],
        group: { name: "solo", unit: "shared" },
        summoner,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as Error).message).toContain('unit: "per-queue"');
  });

  it("accepts a per-queue controller, and a shared unit of two queues", async () => {
    const { summoner } = pool();
    const backend = await driver();
    const one = new SummonController({
      ...QUIET,
      logger: noopLogger,
      driver: backend,
      namespace: testNamespace("summon-lookup-per-queue"),
      queue: "work",
      summoner,
    });
    perTest.push(async () => await one.close());
    expect((await one.status()).policy?.maxPending).toBe(1);
    const { controller } = await sharedPool();
    expect(controller.queues).toEqual(["emails", "images"]);
  });

  it("clamps maxPending to 1, warning only when it was set above", async () => {
    const { summoner } = pool();
    const backend = await driver();
    const { logger, events } = createTestLogger();
    const controller = new SummonController({
      ...QUIET,
      logger,
      driver: backend,
      namespace: testNamespace("summon-lookup-clamp"),
      queue: "work",
      summoner,
      maxWorkers: 4,
      maxPending: 3,
    });
    perTest.push(async () => await controller.close());
    expect((await controller.status()).policy?.maxPending).toBe(1);
    expect(
      events.some((event) => event.message.includes("maxPending is above 1")),
    ).toBe(true);

    // maxWorkers alone (maxPending's default) clamps without a warning.
    const quiet = createTestLogger();
    const second = new SummonController({
      ...QUIET,
      logger: quiet.logger,
      driver: backend,
      namespace: testNamespace("summon-lookup-clamp-default"),
      queue: "work",
      summoner,
      maxWorkers: 4,
    });
    perTest.push(async () => await second.close());
    expect((await second.status()).policy?.maxPending).toBe(1);
    expect(
      quiet.events.some((event) => event.message.includes("maxPending")),
    ).toBe(false);

    // Negative control: an argv pool keeps its maxPending.
    const argv = pool({ passes: "argv" });
    const third = new SummonController({
      ...QUIET,
      logger: noopLogger,
      driver: backend,
      namespace: testNamespace("summon-lookup-clamp-argv"),
      queue: "work",
      summoner: argv.summoner,
      maxWorkers: 4,
      maxPending: 3,
    });
    perTest.push(async () => await third.close());
    expect((await third.status()).policy?.maxPending).toBe(3);
  });
});

describe("summonStaticArgs", () => {
  it("is every argument an attempt passes, in order, without the id, with the lookup flag last", async () => {
    const { jobs, calls, controller, namespace } = await sharedPool();
    const statics = summonStaticArgs(jobs, "media");
    expect(statics).toEqual([
      "--bun-jobs-summon-kind=pool",
      "--bun-jobs-summon-mode=until-stopped",
      `--bun-jobs-summon-namespace=${namespace}`,
      "--bun-jobs-summon-group=media",
      "--bun-jobs-summon-queue=emails",
      "--bun-jobs-summon-queue=images",
      expect.stringMatching(/^--bun-jobs-summon-max-lifetime-ms=\d+$/),
      "--bun-jobs-summon-grace-ms=10000",
      "--bun-jobs-summon-lookup=1",
    ]);
    // By any of its queues, the same.
    expect(summonStaticArgs(jobs, "images")).toEqual(statics);
    // What a real attempt passes, less its id.
    await controller.check({ force: true });
    expect(calls).toHaveLength(1);
    expect([...calls[0].argv.slice(1), "--bun-jobs-summon-lookup=1"]).toEqual(
      statics,
    );
    expect(calls[0].argv[0]).toStartWith("--bun-jobs-summon-id=");
  });

  it("refuses a summoner that is not a lookup one, and a name nothing serves", async () => {
    const { summoner } = pool({ passes: "argv" });
    const { jobs } = await context([
      {
        queues: ["emails", "images"],
        group: { name: "media", unit: "shared" },
        summoner,
        ...QUIET,
      },
    ]);
    expect(() => summonStaticArgs(jobs, "emails")).toThrow(
      /only a summoner with passes: "lookup" runs units on static arguments/,
    );
    expect(() => summonStaticArgs(jobs, "nope")).toThrow(
      /No summon controller here serves "nope"/,
    );
  });

  it("asks for a queue when a group is summoned per queue", async () => {
    const { summoner } = pool();
    const { jobs } = await context([
      {
        queues: ["emails", "images"],
        group: { name: "media" },
        summoner,
        ...QUIET,
      },
    ]);
    expect(() => summonStaticArgs(jobs, "media")).toThrow(
      /summoned per queue.*name one of emails, images/,
    );
    expect(summonStaticArgs(jobs, "images")).toContain(
      "--bun-jobs-summon-queue=images",
    );
    // A per-queue controller passes no group.
    expect(
      summonStaticArgs(jobs, "images").some((arg) =>
        arg.startsWith("--bun-jobs-summon-group="),
      ),
    ).toBe(false);
  });
});

describe("lookupSummon", () => {
  it("reads an argument platform's command line as summonedFromArgs() does, and nothing as nothing", async () => {
    const { jobs } = await sharedPool();
    expect(await lookupSummon(jobs, ["bun", "w.ts"])).toBeUndefined();
    const argv = [
      "--bun-jobs-summon-id=abc",
      "--bun-jobs-summon-kind=pool",
      "--bun-jobs-summon-queue=emails",
    ];
    expect(await lookupSummon(jobs, argv)).toEqual(summonedFromArgs(argv));
  });

  it("takes the one pending attempt of its kind, with the static arguments' provenance", async () => {
    const { jobs, controller, marker } = await sharedPool();
    const statics = summonStaticArgs(jobs, "media");
    // Before any claim, the entry names no members: not this unit's.
    expect(await lookupSummon(jobs, statics)).toBeUndefined();
    await controller.check({ force: true });
    const stored = await marker();
    expect(stored.members).toEqual(["emails", "images"]);
    expect(stored.pending).toHaveLength(1);
    const found = (await lookupSummon(jobs, statics)) as SummonedArgs;
    expect(found).toMatchObject({
      id: stored.pending[0].id,
      kind: "pool",
      mode: "until-stopped",
      group: "media",
      queue: "emails",
      queues: ["emails", "images"],
      graceMs: 10_000,
    });
    expect(found.deadlineAt).toBeGreaterThan(Date.now());

    // Another kind's unit finds nothing.
    const other = statics.map((arg) =>
      arg === "--bun-jobs-summon-kind=pool"
        ? "--bun-jobs-summon-kind=elsewhere"
        : arg,
    );
    expect(await lookupSummon(jobs, other)).toBeUndefined();
  });

  it("answers undefined inside a runner child", async () => {
    const { jobs, controller } = await sharedPool();
    await controller.check({ force: true });
    const statics = summonStaticArgs(jobs, "media");
    expect(
      await withChildMarker("1", async () => await lookupSummon(jobs, statics)),
    ).toBeUndefined();
  });

  it("refuses static arguments without a kind or for another namespace", async () => {
    const { jobs } = await sharedPool();
    const statics = summonStaticArgs(jobs, "media");
    await expect(
      lookupSummon(
        jobs,
        statics.filter((arg) => !arg.startsWith("--bun-jobs-summon-kind=")),
      ),
    ).rejects.toThrow(/static arguments need --bun-jobs-summon-kind=/);
    await expect(
      lookupSummon(
        jobs,
        statics.map((arg) =>
          arg.startsWith("--bun-jobs-summon-namespace=")
            ? "--bun-jobs-summon-namespace=elsewhere"
            : arg,
        ),
      ),
    ).rejects.toThrow(/name namespace "elsewhere"/);
  });

  it("parks on queues that are not its group's, marks the attempt on every member queue, and the controller settles it lost", async () => {
    const { calls, summoner } = pool();
    const logger = createTestLogger();
    const made = await context(
      [
        {
          queues: ["emails", "images"],
          group: { name: "media", unit: "shared" },
          summoner,
          ...QUIET,
        },
      ],
      logger.logger,
    );
    const { jobs, driver: backend, namespace } = made;
    await jobs.queue("emails").add("a", {});
    const controller = jobs.summonController("emails");
    await controller.check({ force: true });
    expect(calls).toHaveLength(1);
    const id = calls[0].id;
    // The pool deployed with the queues the other way round.
    const swapped = summonStaticArgs(jobs, "media").map((arg) =>
      arg === "--bun-jobs-summon-queue=emails"
        ? "--bun-jobs-summon-queue=images"
        : arg === "--bun-jobs-summon-queue=images"
          ? "--bun-jobs-summon-queue=emails"
          : arg,
    );
    let settled = false;
    const parked = lookupSummon(jobs, swapped).finally(() => {
      settled = true;
    });
    parked.catch(() => {});
    // It marks both queues' claims, then waits.
    const deadline = Date.now() + 5_000;
    const marks = async () =>
      await Promise.all(
        ["emails", "images"].map(
          async (queue) =>
            (
              await backend.getQueueState!(
                { ns: namespace, queue },
                summonClaimName(id),
              )
            )?.value as
              | { holders: { exit?: { reason: string; code: number } }[] }
              | undefined,
        ),
      );
    while (
      (await marks()).some((claim) => claim?.holders[0]?.exit === undefined) &&
      Date.now() < deadline
    ) {
      await Bun.sleep(10);
    }
    for (const claim of await marks()) {
      expect(claim?.holders[0]?.exit).toMatchObject({
        reason: "lookup-members",
        code: 1,
      });
    }
    await Bun.sleep(20);
    expect(settled).toBe(false);
    expect(
      logger.events.filter(
        (event) =>
          event.level === "error" &&
          event.message.includes("images, emails") &&
          event.message.includes("serves emails, images"),
      ),
    ).toHaveLength(1);

    // The platform's stop ends the park with the refusal.
    process.emit("SIGTERM");
    const refusal = await parked.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(ConfigError);
    expect(process.listenerCount("SIGTERM")).toBe(0);

    // The next check settles the attempt lost, with the reason.
    await controller.check();
    const status = await controller.status();
    expect(status.last).toMatchObject({
      id,
      outcome: "lost",
      detail: "exited-with-error:lookup-members",
    });
  });

  it("takes a restarted instance's place back while the attempt is watched, and not once its holder lives", async () => {
    const { summoner } = pool();
    const {
      jobs,
      driver: backend,
      namespace,
    } = await context({
      work: { summoner, ...QUIET },
    });
    const ref = { ns: namespace, queue: "work" };
    const statics = summonStaticArgs(jobs, "work");
    const now = Date.now();
    const write = async (marker: SummonMarker): Promise<void> => {
      const current = await backend.getQueueState!(ref, SUMMON_MARKER);
      await setReservedState(
        backend,
        ref,
        SUMMON_MARKER,
        marker,
        current?.version ?? null,
      );
    };
    const marker = freshMarker(now);
    marker.watching = [
      {
        id: "attempt-w",
        at: now - 1_000,
        until: now + 60_000,
        count: 1,
        kind: "pool",
      },
    ];
    await write(marker);
    // The claim's holder is gone: no record, its first-heartbeat window past.
    expect(
      await claimSummonAttempt(backend, ref, "attempt-w", {
        worker: "w-gone",
        host: "h",
        pid: 1,
        at: now - 1_000,
        until: now - 500,
      }),
    ).toBe(true);
    expect((await lookupSummon(jobs, statics))?.id).toBe("attempt-w");

    // Negative control: a holder whose window is still open keeps its place.
    marker.watching = [
      {
        id: "attempt-x",
        at: now - 1_000,
        until: now + 60_000,
        count: 1,
        kind: "pool",
      },
    ];
    await write(marker);
    await claimSummonAttempt(backend, ref, "attempt-x", {
      worker: "w-starting",
      host: "h",
      pid: 1,
      at: now,
      until: now + 60_000,
    });
    expect(await lookupSummon(jobs, statics)).toBeUndefined();

    // Past the watch window, nothing.
    marker.watching = [
      {
        id: "attempt-w",
        at: now - 120_000,
        until: now - 60_000,
        count: 1,
        kind: "pool",
      },
    ];
    await write(marker);
    expect(await lookupSummon(jobs, statics)).toBeUndefined();
  });

  it("reads a per-queue pool's marker by its queue", async () => {
    const { summoner, calls } = pool();
    const { jobs } = await context({ work: { summoner, ...QUIET } });
    await jobs.queue("work").add("a", {});
    await jobs.summonController("work").check({ force: true });
    const found = await lookupSummon(jobs, summonStaticArgs(jobs, "work"));
    expect(found?.id).toBe(calls[0].id);
    expect(found?.group).toBeUndefined();
  });
});

describe("the lookup-members mark", () => {
  it("counts as a failing exit, and is told apart", async () => {
    const backend = await driver();
    const ref = { ns: testNamespace("summon-lookup-mark"), queue: "work" };
    perTest.push(async () => await backend.purge(ref.ns));
    const now = Date.now();
    await claimSummonAttempt(backend, ref, "a1", {
      worker: "w1",
      host: "h",
      pid: 1,
      at: now,
      until: now + 1_000,
    });
    await markSummonClaimExit(
      backend,
      ref,
      "a1",
      "w1",
      { exitedAt: now, reason: "lookup-members", code: 1 },
      true,
    );
    const claim = (await backend.getQueueState!(ref, summonClaimName("a1")))!
      .value as Parameters<typeof tallySummonClaim>[0];
    expect(tallySummonClaim(claim, new Set(), now, 0, now)).toMatchObject({
      exitedWithError: 1,
      lookupMembers: 1,
    });
  });
});
