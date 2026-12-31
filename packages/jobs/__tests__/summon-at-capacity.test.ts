import type {
  JobsDriver,
  QueueRef,
  SummonControllerOptions,
  SummonEventPayload,
  SummonFailure,
  SummonPolicy,
  SummonResult,
} from "../lib/index";
import { join } from "node:path";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import {
  BunQueue,
  createDriver,
  defineSummoner,
  SummonController,
} from "../lib/index";
import { ProviderError } from "../lib/provider/index";
import {
  summonGroupRef,
  summonGroupStateName,
  SUMMON_GROUP_PREFIX,
} from "../lib/summon/group";
import { SUMMON_MARKER } from "../lib/summon/marker";
import { makeTmpDir, testNamespace } from "./helpers";

/**
 * The `at-capacity` answer: a provider at its own ceiling (a pool at its
 * most instances) declines without failing. The attempt leaves `pending`
 * with its hour, day and group budget given back; failures, backoff, the
 * circuit and the run of throttles stay as they were; `capacityUntil` holds
 * the next attempt back unless forced, and a reset, a release or a started
 * attempt clears it.
 */

const dir = await makeTmpDir("bun-jobs-summon-at-capacity");
afterAll(dir.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

/** Triggers off, no cooldown, a 1 ms backoff: every check is one the test asked for. */
const QUIET: Partial<SummonControllerOptions> = {
  triggers: { onAdd: false, events: false, poll: false },
  cooldown: 0,
  backoff: { initial: 1, max: 1 },
  logger: noopLogger,
};

let unique = 0;

/** A fresh file driver with a job waiting on `work`, and a controller factory. */
async function setup(on?: (driver: JobsDriver) => JobsDriver) {
  const root = join(dir.path, `root-${++unique}`);
  const driver = createDriver({ type: "file", root });
  await driver.connect();
  const namespace = testNamespace("summon-at-capacity");
  const queue = new BunQueue("work", { namespace, driver, logger: noopLogger });
  const owned: SummonController[] = [];
  perTest.push(async () => {
    await Promise.allSettled(owned.map(async (one) => await one.close()));
    await queue.close().catch(() => {});
    await driver.purge(namespace).catch(() => {});
    await driver.close();
  });
  const job = await queue.add("a", {});
  return {
    driver,
    namespace,
    queue,
    job,
    controller: (
      policy: Partial<SummonControllerOptions> & Pick<SummonPolicy, "summoner">,
    ) => {
      const controller = new SummonController({
        ...QUIET,
        ...policy,
        driver: on === undefined ? driver : on(driver),
        namespace,
        queue: "work",
      });
      const events: SummonEventPayload[] = [];
      controller.on("summon", (event) => events.push(event));
      owned.push(controller);
      return { controller, events };
    },
    /** The queue's marker, as stored. */
    marker: async () =>
      (
        await driver.getQueueState!(
          { ns: namespace, queue: "work" },
          SUMMON_MARKER,
        )
      )?.value as Record<string, unknown> | undefined,
    /** A group's entry, as stored. */
    entry: async (group: string) =>
      (
        await driver.getQueueState!(
          summonGroupRef(namespace),
          summonGroupStateName(group),
        )
      )?.value as Record<string, unknown> | undefined,
  };
}

/** A summoner answering `answers` in turn (the last one again once spent), recording each call. */
function answering(
  answers: (() => SummonResult)[],
  style: "launch" | "scale" = "launch",
) {
  let calls = 0;
  const releases: number[] = [];
  const summoner = defineSummoner({
    kind: "pool",
    style,
    invoke: async () => {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls++;
      return answer();
    },
    ...(style === "scale"
      ? {
          release: async () => {
            releases.push(Date.now());
          },
        }
      : {}),
  });
  return { summoner, calls: () => calls, releases };
}

/** The ceiling answer. */
const atCapacity = (retryAfterMs?: number) => (): SummonResult => ({
  status: "at-capacity",
  reason: "maxInstances 3 reached",
  ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
});

/** A hook that records what it is told. */
function recording() {
  const failures: SummonFailure[] = [];
  return {
    failures,
    onSummonFailed: (failure: SummonFailure): void => {
      failures.push(failure);
    },
  };
}

describe("an at-capacity answer", () => {
  it("removes the attempt, gives its budget back and counts no failure", async () => {
    const { controller } = await setup();
    const { summoner } = answering([atCapacity(60_000)]);
    const hook = recording();
    const { controller: summon, events } = controller({
      summoner,
      ...hook,
      backoff: { initial: 1, max: 120_000 },
    });
    const before = Date.now();
    expect(await summon.check()).toMatchObject({
      action: "summoned",
      outcome: "at-capacity",
    });
    const status = await summon.status();
    expect(status.pending).toEqual([]);
    expect(status.failures).toBe(0);
    expect(status.backoffUntil).toBeUndefined();
    expect(status.circuitOpenUntil).toBeUndefined();
    expect(status.budget).toMatchObject({ hour: 0, day: 0 });
    expect(status.capacityUntil).toBeGreaterThanOrEqual(before + 60_000);
    expect(status.capacityUntil).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(status.last).toMatchObject({
      outcome: "at-capacity",
      detail: "maxInstances 3 reached",
    });
    expect(events.map((event) => event.outcome)).toEqual(["at-capacity"]);
    expect(events[0]).toMatchObject({ kind: "pool", count: 1 });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(hook.failures).toEqual([]);
  });

  it("holds the next check back until capacityUntil, unless forced", async () => {
    const { controller } = await setup();
    const { summoner, calls } = answering([atCapacity(60_000)]);
    const { controller: summon } = controller({
      summoner,
      backoff: { initial: 1, max: 120_000 },
    });
    await summon.check();
    expect(await summon.check()).toMatchObject({
      action: "skipped",
      reason: "at-capacity",
    });
    expect(calls()).toBe(1);
    expect(await summon.check({ force: true })).toMatchObject({
      action: "summoned",
      outcome: "at-capacity",
    });
    expect(calls()).toBe(2);
  });

  it("waits the cooldown when the provider names no wait, and clamps a long one", async () => {
    const { controller } = await setup();
    const { summoner } = answering([atCapacity()]);
    const { controller: summon } = controller({ summoner, cooldown: 45_000 });
    const before = Date.now();
    await summon.check({ force: true });
    const plain = (await summon.status()).capacityUntil!;
    expect(plain).toBeGreaterThanOrEqual(before + 45_000);
    expect(plain).toBeLessThanOrEqual(Date.now() + 45_000);

    const long = await setup();
    const { summoner: slow } = answering([atCapacity(86_400_000)]);
    const { controller: clamped } = long.controller({
      summoner: slow,
      backoff: { initial: 1, max: 120_000 },
      circuit: { failures: 5, resetAfter: 300_000 },
    });
    await clamped.check();
    // The larger of backoff.max and circuit.resetAfter.
    expect((await clamped.status()).capacityUntil).toBeLessThanOrEqual(
      Date.now() + 300_000,
    );
  });

  it("is cleared by a started attempt: the platform has just shown there is room", async () => {
    const { controller } = await setup();
    const { summoner, calls } = answering([
      atCapacity(60_000),
      () => ({ status: "started", handles: ["unit-2"] }),
    ]);
    const { controller: summon } = controller({
      summoner,
      backoff: { initial: 1, max: 120_000 },
      maxWorkers: 5,
      maxPending: 5,
    });
    await summon.check();
    expect((await summon.status()).capacityUntil).toBeNumber();
    expect(await summon.check({ force: true })).toMatchObject({
      action: "summoned",
      outcome: "started",
    });
    expect((await summon.status()).capacityUntil).toBeUndefined();
    expect(calls()).toBe(2);
  });

  it("is left by any answer but started", async () => {
    const { controller } = await setup();
    const { summoner } = answering([
      atCapacity(60_000),
      () => ({ status: "unavailable", reason: "no room in the region" }),
    ]);
    const { controller: summon } = controller({
      summoner,
      backoff: { initial: 1, max: 120_000 },
    });
    await summon.check();
    const until = (await summon.status()).capacityUntil;
    expect(until).toBeNumber();
    expect(await summon.check({ force: true })).toMatchObject({
      outcome: "unavailable",
    });
    expect((await summon.status()).capacityUntil).toBe(until);
  });

  it("is cleared by reset()", async () => {
    const { controller } = await setup();
    const { summoner } = answering([atCapacity(60_000)]);
    const { controller: summon } = controller({
      summoner,
      backoff: { initial: 1, max: 120_000 },
    });
    await summon.check();
    expect((await summon.status()).capacityUntil).toBeDefined();
    await summon.reset();
    expect((await summon.status()).capacityUntil).toBeUndefined();
    expect(await summon.check()).toMatchObject({ action: "summoned" });
  });

  it("is cleared by a release: the platform at 0 is below any ceiling", async () => {
    const { controller, queue, job, marker } = await setup();
    const { summoner, releases } = answering([atCapacity(60_000)], "scale");
    const { controller: summon } = controller({
      summoner,
      backoff: { initial: 1, max: 120_000 },
      scaleDown: { after: 0 },
    });
    await summon.check();
    expect((await marker())?.capacityUntil).toBeNumber();
    await queue.remove(job.id);
    expect(await summon.check()).toMatchObject({ action: "released" });
    expect(releases).toHaveLength(1);
    expect((await marker())?.capacityUntil).toBeUndefined();
  });

  it("leaves the run of throttles as it was", async () => {
    const { controller } = await setup();
    const throttled = (): SummonResult => {
      throw new ProviderError("pool API answered 429", "throttled", {
        retryAfterMs: 0,
      });
    };
    const { summoner } = answering([
      throttled,
      throttled,
      atCapacity(0),
      throttled,
    ]);
    const { logger, events: logs } = createTestLogger();
    const { controller: summon } = controller({
      summoner,
      logger,
      circuit: { failures: 3 },
    });
    for (let round = 0; round < 4; round++) {
      await Bun.sleep(5);
      await summon.check({ force: true });
    }
    expect(
      logs.filter((event) =>
        event.message.startsWith(
          "the platform has throttled 3 summon attempts in a row",
        ),
      ),
    ).toHaveLength(1);
  });
});

describe("an at-capacity answer in a group", () => {
  it("gives the group's charge back", async () => {
    const { controller, entry } = await setup();
    const { summoner } = answering([atCapacity(60_000)]);
    const { controller: summon } = controller({
      summoner,
      group: { name: "g" },
      backoff: { initial: 1, max: 120_000 },
    });
    expect(await summon.check()).toMatchObject({ outcome: "at-capacity" });
    expect(await entry("g")).toMatchObject({
      budget: { hour: 0, day: 0 },
      queues: { work: { day: 0 } },
    });
  });

  it("keeps the group's charge when the answer could not be written: the attempt stays pending", async () => {
    let answered = false;
    const { controller, entry } = await setup(
      (driver) =>
        // Once the provider has answered, every write to the queue's marker
        // is lost, as if other controllers kept winning.
        new Proxy(driver, {
          get(target, property) {
            if (property === "setQueueState") {
              return async (
                q: QueueRef,
                name: string,
                value: unknown,
                expected: number | null,
                options?: { internal?: symbol },
              ) =>
                answered && !name.startsWith(SUMMON_GROUP_PREFIX)
                  ? null
                  : await target.setQueueState!(
                      q,
                      name,
                      value,
                      expected,
                      options,
                    );
            }
            const value: unknown = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }),
    );
    const { summoner } = answering([
      () => {
        answered = true;
        return atCapacity(60_000)();
      },
    ]);
    const { controller: summon, events } = controller({
      summoner,
      group: { name: "g" },
    });
    await summon.check();
    expect(events).toEqual([]);
    expect(await entry("g")).toMatchObject({
      budget: { hour: 1, day: 1 },
      queues: { work: { day: 1 } },
    });
    answered = false;
    expect((await summon.status()).pending).toHaveLength(1);
  });
});
