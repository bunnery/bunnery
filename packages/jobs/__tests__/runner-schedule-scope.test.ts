import type {
  BunRunnerOptions,
  DriverConfig,
  JobsDriver,
  RunnerConfigValues,
  TriggerOutcome,
} from "../lib/index";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { createTestLogger, noopLogger } from "@bunnery/common";
import {
  BunRunner,
  ConfigError,
  createDriver,
  MemoryDriver,
  RunnerController,
  runnerKey,
} from "../lib/index";
import {
  describeRunnerConfig,
  resolveOwnerConfig,
  resolveRunnerConfig,
  RUNNER_CONFIG_STATE,
  runnerConfigFields,
  runnerConfigResetFields,
} from "../lib/runner/config";
import type { FireClaim } from "../lib/runner/fireClaim";
import {
  claimFire,
  FIRE_CLAIM_PREFIX,
  fireClaimName,
  fireClaimRef,
  fireClaimUntil,
} from "../lib/runner/fireClaim";
import { normalizeSchedule } from "../lib/shared/schedule";
import {
  makeTmpDir,
  testNamespace,
  waitFor,
  UNDER_LOAD_TIMEOUT,
} from "./helpers";
import { crossProcessBackends } from "./helpers/backends";

// Database servers, processes or bundles: see UNDER_LOAD_TIMEOUT.
setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * `scheduleScope` (#1004): a scheduled fire runs once across every process
 * that owns the runner (`"cluster"`), or in each of them (`"process"`).
 *
 * The claim is checked on every backend, both as a primitive (first wins,
 * concurrent claims elect one) and end to end: two runners on one backend,
 * each with its own driver instance, firing a once-a-second schedule.
 */

const cleanups: (() => Promise<void>)[] = [];
const purges: (() => Promise<void>)[] = [];

/** The memory backend, then every backend that crosses processes. */
const BACKENDS: { name: string; config?: DriverConfig; available: boolean }[] =
  [
    { name: "memory", available: true },
    ...(await crossProcessBackends({ cleanups })),
  ];

afterAll(async () => {
  await Promise.allSettled(purges.map((purge) => purge()));
  await Promise.allSettled(cleanups.map((cleanup) => cleanup()));
});

/** A handler fixture by name. */
function fixture(name: string): string {
  return join(import.meta.dir, "fixtures", "handlers", `${name}.ts`);
}

/** Arguments of the `append` fixture. */
interface AppendArgs {
  /** Written at the start of each line. */
  marker?: string;
  /** The file each run appends a line to. */
  log?: string;
  /** How long a run lasts, ms. */
  ms?: number;
}

/** A fire claim an owner won: which owner, and the scheduled instant. */
interface FireWin {
  /** The owner's marker. */
  owner: string;
  /** The fire's scheduled instant, epoch ms. */
  at: number;
}

/**
 * `driver`, recording in `wins` every fire claim `owner` writes: the claim
 * is a compare-and-set, so a write that lands is a fire won.
 */
function recordingFireWins(
  driver: JobsDriver,
  owner: string,
  wins: FireWin[],
): JobsDriver {
  return new Proxy(driver, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") {
        return value;
      }
      if (property !== "setQueueState") {
        return value.bind(target);
      }
      const set = value as NonNullable<JobsDriver["setQueueState"]>;
      return async (
        ...args: Parameters<NonNullable<JobsDriver["setQueueState"]>>
      ) => {
        const written = await set.apply(target, args);
        const [, name, claim] = args;
        if (written !== null && name.startsWith(FIRE_CLAIM_PREFIX)) {
          wins.push({ owner, at: (claim as FireClaim).at });
        }
        return written;
      };
    },
  });
}

/** Purges `namespace` on `backend` after the file. */
function purgeLater(
  backend: (typeof BACKENDS)[number],
  namespace: string,
): void {
  const config = backend.config;
  if (!config) {
    return;
  }
  purges.push(async () => {
    const janitor = createDriver(config);
    await janitor.connect();
    try {
      await janitor.purge(namespace);
    } finally {
      await janitor.close();
    }
  });
}

/* --- resolution, without a driver ---------------------------------------- */

/** An owner's code values, with `overrides` on top. */
function code(overrides: Partial<RunnerConfigValues> = {}): RunnerConfigValues {
  return {
    executionMode: "in-process",
    runMode: "single",
    maxConcurrency: null,
    scheduleScope: "cluster",
    ...overrides,
  };
}

describe("schedule scope: resolution", () => {
  it("defaults to cluster in single mode and process in parallel mode", () => {
    const single = new BunRunner({
      id: "scope-single",
      namespace: testNamespace("scope"),
      file: fixture("append"),
      driver: new MemoryDriver(),
      logger: noopLogger,
    });
    const parallel = new BunRunner({
      id: "scope-parallel",
      namespace: testNamespace("scope"),
      file: fixture("append"),
      runMode: "parallel",
      driver: new MemoryDriver(),
      logger: noopLogger,
    });
    expect(single.scheduleScope).toBe("cluster");
    expect(single.config.code?.scheduleScope).toBe("cluster");
    expect(parallel.scheduleScope).toBe("process");

    const chosen = new BunRunner({
      id: "scope-chosen",
      namespace: testNamespace("scope"),
      file: fixture("append"),
      runMode: "parallel",
      scheduleScope: "cluster",
      driver: new MemoryDriver(),
      logger: noopLogger,
    });
    expect(chosen.scheduleScope).toBe("cluster");
  });

  it("refuses a scope that is not one, at construction", () => {
    expect(
      () =>
        new BunRunner({
          id: "scope-bad",
          namespace: testNamespace("scope"),
          file: fixture("append"),
          scheduleScope: "everywhere" as never,
          driver: new MemoryDriver(),
          logger: noopLogger,
        }),
    ).toThrow(/scheduleScope must be one of cluster, process/);
  });

  it("an unset scope follows the run mode in force, a set one does not", () => {
    const toParallel = { runMode: "parallel", maxConcurrency: "unlimited" };
    // Left out in code: a remote switch to parallel goes back to per-process.
    const following = resolveOwnerConfig(
      {
        override: toParallel,
        code: code(),
        allowed: ["in-process"],
        hasChildDriver: false,
      },
      true,
    );
    expect(following.effective.scheduleScope).toBe("process");
    expect(following.overridden).toEqual(["runMode", "maxConcurrency"]);

    // Chosen in code: it stays.
    const pinned = resolveOwnerConfig(
      {
        override: toParallel,
        code: code(),
        allowed: ["in-process"],
        hasChildDriver: false,
      },
      false,
    );
    expect(pinned.effective.scheduleScope).toBe("cluster");

    // The public resolver treats the code's value as chosen.
    expect(
      resolveRunnerConfig({
        override: toParallel,
        code: code(),
        allowed: ["in-process"],
        hasChildDriver: false,
      }).effective.scheduleScope,
    ).toBe("cluster");
  });

  it("an override wins, and a malformed one is refused by name", () => {
    const adopted = resolveOwnerConfig(
      {
        override: { scheduleScope: "process" },
        code: code(),
        allowed: ["in-process"],
        hasChildDriver: false,
      },
      true,
    );
    expect(adopted.effective.scheduleScope).toBe("process");
    expect(adopted.overridden).toEqual(["scheduleScope"]);
    expect(adopted.refusedKeys).toEqual([]);

    const refused = resolveOwnerConfig(
      {
        override: { scheduleScope: "galaxy" },
        code: code(),
        allowed: ["in-process"],
        hasChildDriver: false,
      },
      true,
    );
    expect(refused.effective.scheduleScope).toBe("cluster");
    expect(refused.refusedKeys).toEqual(["scheduleScope"]);
    expect(refused.refusals).toEqual([
      'scheduleScope "galaxy" is not a schedule scope',
    ]);
  });

  it("a patch stores the scope, clears it with null, and refuses anything else", () => {
    expect(runnerConfigFields({ scheduleScope: "process" })).toEqual({
      [RUNNER_CONFIG_STATE.scheduleScope]: "process",
    });
    expect(runnerConfigFields({ scheduleScope: null })).toEqual({
      [RUNNER_CONFIG_STATE.scheduleScope]: null,
    });
    let error: unknown;
    try {
      runnerConfigFields({ scheduleScope: "all" as never });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).context).toMatchObject({
      reason: "invalid",
      field: "scheduleScope",
    });
    expect(() => runnerConfigFields({})).toThrow(
      /must set executionMode, concurrency or scheduleScope/,
    );
    expect(runnerConfigResetFields()).toMatchObject({
      [RUNNER_CONFIG_STATE.scheduleScope]: null,
    });
  });

  it("an owner that predates the setting reads as firing in every process", () => {
    const described = describeRunnerConfig({
      [RUNNER_CONFIG_STATE.code]: JSON.stringify({
        executionMode: "in-process",
        runMode: "single",
        maxConcurrency: null,
      }),
      runMode: "single",
      executionMode: "in-process",
    });
    expect(described?.code?.scheduleScope).toBe("process");
    expect(described?.effective.scheduleScope).toBe("process");
  });

  it("a claim holds nine tenths of the way to the next fire", () => {
    const at = new Date(Date.UTC(2026, 11, 8, 9, 0, 0));
    const t = at.getTime();
    expect(
      fireClaimUntil(normalizeSchedule("* * * * * *"), at, 30_000) - t,
    ).toBe(900);
    expect(fireClaimUntil(normalizeSchedule("0 9 * * *"), at, 30_000) - t).toBe(
      Math.floor(86_400_000 * 0.9),
    );
    expect(fireClaimUntil(normalizeSchedule(5_000), at, 30_000) - t).toBe(
      4_500,
    );
    // A one-shot has no next fire: nine tenths of the lock's TTL.
    expect(fireClaimUntil(normalizeSchedule(at), at, 30_000) - t).toBe(27_000);
  });
});

/* --- the claim and two runners, on every backend -------------------------- */

for (const backend of BACKENDS) {
  describe.skipIf(!backend.available)(
    `schedule scope on ${backend.name}`,
    () => {
      it("the first claim of a fire wins; the next fire is free again", async () => {
        const namespace = testNamespace("claim");
        purgeLater(backend, namespace);
        const drivers = [0, 1].map(() =>
          backend.config ? createDriver(backend.config) : new MemoryDriver(),
        );
        // Memory cannot share across instances: both use the first.
        if (!backend.config) {
          drivers[1] = drivers[0]!;
        }
        try {
          await Promise.all(drivers.map((driver) => driver.connect()));
          const at = new Date(Date.now());
          const until = at.getTime() + 600;
          const [a, b] = [drivers[0]!, drivers[1]!];

          expect(
            await claimFire(a, namespace, "r1", until, at, "a", Date.now()),
          ).toBe(true);
          expect(
            await claimFire(b, namespace, "r1", until, at, "b", Date.now()),
          ).toBe(false);
          // Another runner's fire is its own.
          expect(
            await claimFire(b, namespace, "r2", until, at, "b", Date.now()),
          ).toBe(true);
          // Past `until`, a tick for the same fire still loses: a process
          // starved for most of the gap must not run it a second time.
          expect(
            await claimFire(b, namespace, "r1", until + 600, at, "b", until),
          ).toBe(false);
          const earlier = new Date(at.getTime() - 1_000);
          expect(
            await claimFire(b, namespace, "r1", until, earlier, "b", until),
          ).toBe(false);
          // Past `until`, the next fire is anyone's.
          const next = new Date(at.getTime() + 1_000);
          expect(
            await claimFire(
              b,
              namespace,
              "r1",
              until + 1_000,
              next,
              "b",
              until,
            ),
          ).toBe(true);

          // The claim is no runner: listings are unchanged.
          expect(await a.listRunners(namespace)).toEqual([]);
          expect(await a.listQueues(namespace)).toEqual([]);
        } finally {
          await Promise.all(
            [...new Set(drivers)].map((driver) => driver.close()),
          );
        }
      });

      it("of many concurrent claims, exactly one wins", async () => {
        const namespace = testNamespace("claim-race");
        purgeLater(backend, namespace);
        const shared = backend.config ? undefined : new MemoryDriver();
        const drivers = Array.from(
          { length: 6 },
          () => shared ?? createDriver(backend.config!),
        );
        try {
          await Promise.all(drivers.map((driver) => driver.connect()));
          const at = new Date();
          const until = at.getTime() + 5_000;
          const wins = await Promise.all(
            drivers.map((driver, index) =>
              claimFire(
                driver,
                namespace,
                "race",
                until,
                at,
                `p${index}`,
                Date.now(),
              ),
            ),
          );
          expect(wins.filter(Boolean)).toHaveLength(1);
        } finally {
          await Promise.all(
            [...new Set(drivers)].map((driver) => driver.close()),
          );
        }
      });

      /**
       * Two runners, one id, one backend, each with its own driver: a
       * once-a-second schedule, a short handler and `queueRuns` on, which
       * under `process` makes every fire run once per instance (the issue's
       * reproduction).
       */
      async function twoOwners(
        scope: "cluster" | "process" | undefined,
        extra: Partial<BunRunnerOptions<AppendArgs>> = {},
        enough?: (lines: string[]) => boolean,
      ): Promise<{ lines: string[]; claimed: number; claims: FireWin[] }> {
        const namespace = testNamespace("scope-e2e");
        purgeLater(backend, namespace);
        const tmp = await makeTmpDir("bun-jobs-scope");
        cleanups.push(tmp.cleanup);
        const log = join(tmp.path, "runs.log");
        await writeFile(log, "");
        const shared = new MemoryDriver();

        let claimed = 0;
        const claims: FireWin[] = [];
        // Each owner's own driver instance (memory's shared), not owned by
        // its runner, so closed here.
        const drivers = ["A", "B"].map((): JobsDriver =>
          backend.config ? createDriver(backend.config) : shared,
        );
        const runners = ["A", "B"].map((marker, index) => {
          const runner = new BunRunner<AppendArgs, string>({
            id: "nightly",
            namespace,
            file: fixture("append"),
            executionMode: "in-process",
            schedule: "* * * * * *",
            queueRuns: true,
            args: { marker, log, ms: 20 },
            driver: recordingFireWins(drivers[index], marker, claims),
            logger: noopLogger,
            syncInterval: 0,
            ...(scope ? { scheduleScope: scope } : {}),
            ...extra,
          });
          const count = (outcome: TriggerOutcome): void => {
            if (outcome.outcome === "skipped") {
              if (outcome.reason === "fire-claimed") {
                claimed += 1;
              }
            }
          };
          runner.on("skipped", count);
          runner.on("error", () => {});
          return runner;
        });

        const readLines = async (): Promise<string[]> =>
          (await readFile(log, "utf8"))
            .split("\n")
            .filter((line) => line.length > 0);
        await Promise.all(runners.map((runner) => runner.start()));
        await Bun.sleep(4_300);
        // A control that needs runs to count keeps both owners going until
        // it has them: an owner starved past a fire skips it rather than
        // run it late, so 4.3 s on a loaded machine held five runs, not six
        // (16 busy threads beside the suite).
        if (enough) {
          await waitFor(async () => enough(await readLines()), {
            timeout: 12_000,
            message: "the owners never ran enough fires",
          });
        }
        await Promise.all(runners.map((runner) => runner.stop()));

        const lines = await readLines();
        await Promise.all(
          [...new Set(drivers)].map(async (driver) => await driver.close()),
        );
        return { lines, claimed, claims };
      }

      /**
       * When each run started, from its run id: a UUIDv7, whose first 48
       * bits are the epoch ms it was made at.
       */
      function startedAt(line: string): number {
        const runId = line.slice(line.indexOf(":") + 1);
        return Number.parseInt(runId.replaceAll("-", "").slice(0, 12), 16);
      }

      /** The shortest time between two consecutive runs, ms. */
      function closestRuns(lines: string[]): number {
        const starts = lines.map(startedAt).sort((a, b) => a - b);
        let closest = Number.POSITIVE_INFINITY;
        for (let index = 1; index < starts.length; index += 1) {
          closest = Math.min(closest, starts[index]! - starts[index - 1]!);
        }
        return closest;
      }

      /**
       * Each fire ran once: no fire was claimed twice, by either owner, and
       * no owner ran more than it claimed, so every run had a fire of its
       * own. Read from the claims each owner's driver wrote, not from the
       * runs' timing. Counting claimed skips against runs was wrong at the
       * edges (an owner still connecting ticks a fire alone, and a claim
       * won just before the stop has its run cut short, both measured), and
       * the gap between two runs' starts was wrong under load: a slow claim
       * or start put two fires' runs 358 ms apart (16 busy threads beside
       * the suite).
       */
      function expectDeduped(
        lines: string[],
        claimed: number,
        claims: FireWin[],
      ): void {
        expect(lines.length).toBeGreaterThanOrEqual(3);
        expect(claimed).toBeGreaterThanOrEqual(1);
        const fires = claims.map((claim) => claim.at);
        expect(new Set(fires).size).toBe(fires.length);
        for (const marker of ["A", "B"]) {
          const runs = lines.filter((line) => line.startsWith(`${marker}:`));
          const won = claims.filter((claim) => claim.owner === marker);
          expect(
            runs.length,
            `${marker} ran ${runs.length} times on ${won.length} fires won`,
          ).toBeLessThanOrEqual(won.length);
        }
      }

      it("cluster: each fire runs once across both owners", async () => {
        const { lines, claimed, claims } = await twoOwners(undefined);
        // Four fires in 4.3 s, give or take one at either edge.
        expect(lines.length).toBeLessThanOrEqual(5);
        expectDeduped(lines, claimed, claims);
      }, 20_000);

      it("process (the negative control): each fire runs once per owner", async () => {
        const { lines, claimed } = await twoOwners(
          "process",
          {},
          (seen) => seen.length >= 6,
        );
        expect(claimed).toBe(0);
        // Twice per fire, give or take one at either edge, and the two runs
        // of a fire close together: what expectDeduped refuses.
        expect(lines.length).toBeGreaterThanOrEqual(6);
        expect(closestRuns(lines)).toBeLessThan(500);
        const markers = new Set(lines.map((line) => line.split(":")[0]));
        expect(markers).toEqual(new Set(["A", "B"]));
      }, 30_000);

      it("parallel mode fires in every process unless cluster is chosen", async () => {
        const parallel = await twoOwners(
          undefined,
          { runMode: "parallel" },
          (seen) => seen.length >= 6,
        );
        expect(parallel.claimed).toBe(0);
        expect(parallel.lines.length).toBeGreaterThanOrEqual(6);
        expect(closestRuns(parallel.lines)).toBeLessThan(500);

        const deduped = await twoOwners("cluster", { runMode: "parallel" });
        expect(deduped.lines.length).toBeLessThanOrEqual(5);
        expectDeduped(deduped.lines, deduped.claimed, deduped.claims);
      }, 45_000);
    },
  );
}

/* --- failing closed, pausing, and the remote setting (memory) ------------ */

describe("schedule scope: edges", () => {
  /** A runner on `driver` firing every second, with quiet defaults. */
  function ticking(
    driver: JobsDriver,
    namespace: string,
    extra: Partial<BunRunnerOptions<AppendArgs>> = {},
  ): BunRunner<AppendArgs, string> {
    return new BunRunner<AppendArgs, string>({
      id: "ticker",
      namespace,
      file: fixture("append"),
      executionMode: "in-process",
      schedule: "* * * * * *",
      args: { ms: 5 },
      driver,
      logger: noopLogger,
      syncInterval: 0,
      ...extra,
    });
  }

  it("fails closed: a claim that cannot be checked skips the fire and reports it", async () => {
    const inner = new MemoryDriver();
    const broken = new Proxy(inner, {
      get(target, property, receiver) {
        if (property === "getQueueState") {
          return async () => {
            throw new Error("store unreachable");
          };
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const runner = ticking(broken, testNamespace("closed"));
    const skips: string[] = [];
    const errors: string[] = [];
    runner.on("skipped", (outcome) => skips.push(outcome.reason));
    runner.on("error", (_error, context) => errors.push(context));
    let runs = 0;
    runner.on("finished", () => {
      runs += 1;
    });

    await runner.start();
    await waitFor(() => skips.length >= 1, { timeout: 3_000 });
    await runner.stop();
    await inner.close();

    expect(skips.every((reason) => reason === "fire-claimed")).toBe(true);
    expect(errors).toContain("claimFire");
    expect(runs).toBe(0);
  }, 10_000);

  it("without the claim's compare-and-set, every process fires, said once", async () => {
    const inner = new MemoryDriver();
    const partial = new Proxy(inner, {
      get(target, property, receiver) {
        if (property === "getQueueState" || property === "setQueueState") {
          return undefined;
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const { logger, events } = createTestLogger();
    const runner = ticking(partial, testNamespace("partial"), { logger });
    let runs = 0;
    runner.on("finished", () => {
      runs += 1;
    });
    await runner.start();
    await waitFor(() => runs >= 2, { timeout: 4_000 });
    await runner.stop();
    await inner.close();
    expect(
      events.filter(
        (event) =>
          event.level === "warn" &&
          event.message.includes('scheduleScope "cluster"'),
      ),
    ).toHaveLength(1);
  }, 10_000);

  it("paused, a fire spends no claim", async () => {
    const driver = new MemoryDriver();
    const namespace = testNamespace("paused");
    const runner = ticking(driver, namespace, { startPaused: true });
    const skips: string[] = [];
    runner.on("skipped", (outcome) => skips.push(outcome.reason));
    await runner.start();
    await waitFor(() => skips.length >= 1, { timeout: 3_000 });
    await runner.stop();
    expect(skips[0]).toBe("paused");
    expect(
      await driver.getQueueState(
        fireClaimRef(namespace),
        fireClaimName("ticker"),
      ),
    ).toBeNull();
    await driver.close();
  }, 10_000);

  it("a manual trigger is never claimed", async () => {
    const driver = new MemoryDriver();
    const namespace = testNamespace("manual");
    const runner = ticking(driver, namespace, { schedule: undefined });
    await runner.start();
    const first = await runner.trigger();
    expect(first.outcome).toBe("started");
    await waitFor(() => runner.activeRuns.size === 0);
    const second = await runner.trigger();
    expect(second.outcome).toBe("started");
    await runner.stop();
    await driver.close();
  });

  it("the management side changes it at run time, and the owner adopts it", async () => {
    const driver = new MemoryDriver();
    const namespace = testNamespace("remote-scope");
    const runner = ticking(driver, namespace, { schedule: undefined });
    await runner.start();
    const remote = new RunnerController({
      id: "ticker",
      namespace,
      driver,
      logger: noopLogger,
    });
    // A controller in this process delegates to the runner; one without it
    // writes the override, so take the runner out of the picture.
    const configured: string[] = [];
    runner.on("configured", (config) =>
      configured.push(config.effective.scheduleScope),
    );

    const changed = await runner.updateConfig({ scheduleScope: "process" });
    expect(changed.effective.scheduleScope).toBe("process");
    expect(changed.overridden).toEqual(["scheduleScope"]);
    expect(runner.scheduleScope).toBe("process");
    expect(configured).toEqual(["process"]);
    expect((await remote.info()).scheduleScope).toBe("process");
    expect((await remote.config())?.effective.scheduleScope).toBe("process");

    const reset = await runner.resetConfig();
    expect(reset.effective.scheduleScope).toBe("cluster");
    expect(runner.scheduleScope).toBe("cluster");

    // Unset in code: switching to parallel takes the scope with it.
    await runner.updateConfig({
      concurrency: { runMode: "parallel", maxConcurrency: 2 },
    });
    expect(runner.scheduleScope).toBe("process");

    await runner.stop();
    await driver.close();
  });

  it("a controller elsewhere writes it, and refuses an owner that predates it", async () => {
    const driver = new MemoryDriver();
    const namespace = testNamespace("remote-old");
    const runner = ticking(driver, namespace, { schedule: undefined });
    await runner.start();
    await runner.stop();

    // A controller in a process without the runner.
    const remote = new RunnerController({
      id: "ticker",
      namespace,
      driver,
      logger: noopLogger,
    });
    const written = await remote.updateConfig({ scheduleScope: "process" });
    expect(written.overridden).toEqual(["scheduleScope"]);
    const state = await driver.getState(namespace, runnerKey("ticker"));
    expect(state[RUNNER_CONFIG_STATE.scheduleScope]).toBe("process");

    // The same owner as an older version would have written it.
    const code = JSON.parse(state[RUNNER_CONFIG_STATE.code]!) as Record<
      string,
      unknown
    >;
    delete code.scheduleScope;
    await driver.setState(namespace, runnerKey("ticker"), {
      [RUNNER_CONFIG_STATE.code]: JSON.stringify(code),
    });
    let error: unknown;
    try {
      await remote.updateConfig({ scheduleScope: "cluster" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).context).toMatchObject({
      reason: "not-configurable",
      field: "scheduleScope",
    });
    // Clearing it is still allowed: nothing would need adopting.
    expect(
      (await remote.updateConfig({ scheduleScope: null })).overridden,
    ).toEqual([]);
    await driver.close();
  });
});
