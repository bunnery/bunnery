import type {
  JobsDriver,
  SummonController,
  SummonControllerOptions,
  SummonEventPayload,
  SummonFailure,
  SummonReleaseRequest,
} from "../lib/index";
import { join } from "node:path";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import {
  BunQueue,
  createDriver,
  defineSummoner,
  SummonController as Controller,
} from "../lib/index";
import { ProviderError } from "../lib/provider/index";
import { setReservedState } from "../lib/queue/windows";
import {
  readGroup,
  summonGroupRef,
  summonGroupStateName,
} from "../lib/summon/group";
import { freshMarker, SUMMON_MARKER } from "../lib/summon/marker";
import { makeTmpDir, testNamespace } from "./helpers";

/**
 * A scale-style summoner's release to zero (worker-runtimes 1.5d, the
 * lookup's controller rules): never while an attempt is pending, a
 * `releasingUntil` stamp that holds every claim back while the call is in
 * flight, an `auth` or `misconfigured` refusal recorded into the circuit
 * with an `id: ""` event, and no release while the queue's or the group's
 * circuit is open, then one (half-open). On one file backend.
 */

const dir = await makeTmpDir("bun-jobs-summon-release");
afterAll(dir.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

/** Triggers off, no cooldown, a 1 ms backoff, released as soon as idle. */
const QUIET: Partial<SummonControllerOptions> = {
  triggers: { onAdd: false, events: false, poll: false },
  cooldown: 0,
  backoff: { initial: 1, max: 1 },
  scaleDown: { after: 0 },
  logger: noopLogger,
};

let unique = 0;

/** A fresh file driver on a fresh root, purged and closed after the test. */
async function freshDriver(): Promise<{
  driver: JobsDriver;
  namespace: string;
}> {
  const namespace = testNamespace("summon-release");
  const driver = createDriver({
    type: "file",
    root: join(dir.path, `root-${++unique}`),
  });
  await driver.connect();
  perTest.push(async () => {
    await driver.purge(namespace).catch(() => {});
    await driver.close();
  });
  return { driver, namespace };
}

/** A queue handle, closed after the test. */
function queueOf(
  driver: JobsDriver,
  namespace: string,
  name: string,
): BunQueue {
  const queue = new BunQueue(name, { namespace, driver, logger: noopLogger });
  perTest.unshift(async () => await queue.close());
  return queue;
}

/** A scale-style summoner whose release does what `release` says. */
function scaler(release: () => Promise<void> = async () => {}): {
  summoner: ReturnType<typeof defineSummoner>;
  summons: number[];
  releases: SummonReleaseRequest[];
} {
  const summons: number[] = [];
  const releases: SummonReleaseRequest[] = [];
  return {
    summons,
    releases,
    summoner: defineSummoner({
      kind: "fake",
      style: "scale",
      invoke: async (request) => {
        summons.push(request.count);
        return { status: "started", handles: ["svc"] };
      },
      release: async (request) => {
        releases.push(request);
        await release();
      },
    }),
  };
}

/** Builds a controller closed after the test, collecting its events and failures. */
function build(options: SummonControllerOptions): {
  controller: SummonController;
  events: SummonEventPayload[];
  failures: SummonFailure[];
} {
  const events: SummonEventPayload[] = [];
  const failures: SummonFailure[] = [];
  const controller = new Controller({
    ...options,
    onSummonFailed: (failure) => {
      failures.push(failure);
    },
  });
  controller.on("summon", (event: SummonEventPayload) => {
    events.push(event);
  });
  perTest.unshift(async () => await controller.close());
  return { controller, events, failures };
}

/** The queue's stored marker, as written. */
async function storedMarker(
  driver: JobsDriver,
  namespace: string,
  queue: string,
): Promise<Record<string, unknown> | undefined> {
  const stored = await driver.getQueueState!(
    { ns: namespace, queue },
    SUMMON_MARKER,
  );
  return stored?.value as Record<string, unknown> | undefined;
}

/** An event or a failure without its time and event id, for comparing. */
function plain<T extends object>(value: T): Omit<T, "at" | "eventId"> {
  const {
    at: _at,
    eventId: _eventId,
    ...rest
  } = value as T & {
    at?: unknown;
    eventId?: unknown;
  };
  return rest;
}

/** Waits for `setImmediate`-scheduled hooks to have run. */
async function hooksRun(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

describe("summon release: never while an attempt is on its way", () => {
  it("holds the release while an attempt is pending, and releases once it is settled", async () => {
    const { driver, namespace } = await freshDriver();
    const renders = queueOf(driver, namespace, "renders");
    const { summoner, releases } = scaler();
    const { controller } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
      bootBudget: 600,
    });
    const job = await renders.add("a", {});
    expect((await controller.check()).action).toBe("summoned");
    await renders.remove(job.id);
    // Idle, but the attempt's unit may still be booting.
    expect((await controller.check()).action).toBe("none");
    expect(releases).toHaveLength(0);
    expect((await controller.status()).pending).toHaveLength(1);
    // Its boot budget passes: lost, off the list, and the pool goes to zero.
    await Bun.sleep(800);
    const after = await controller.check();
    const again =
      after.action === "released" ? after : await controller.check();
    expect(again.action).toBe("released");
    expect(releases).toHaveLength(1);
  });
});

describe("summon release: the releasingUntil stamp", () => {
  it("holds every claim back while a release is in flight, then clears its stamp", async () => {
    const { driver, namespace } = await freshDriver();
    const renders = queueOf(driver, namespace, "renders");
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let called!: () => void;
    const calling = new Promise<void>((resolve) => {
      called = resolve;
    });
    const releasing = scaler(async () => {
      called();
      await held;
    });
    const { controller: a } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner: releasing.summoner,
      summonTimeout: 30_000,
    });
    // A replica of the same queue, summoning on the same platform.
    const replica = scaler();
    const { controller: b } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner: replica.summoner,
    });
    const before = Date.now();
    const releasingCheck = a.check();
    await calling;
    const stamped = await storedMarker(driver, namespace, "renders");
    expect(typeof stamped?.releasingUntil).toBe("number");
    expect(stamped?.releasingUntil as number).toBeGreaterThanOrEqual(
      before + 30_000,
    );
    await renders.add("a", {});
    // B would PATCH the count up, and A's zero would land after it.
    expect(await b.check()).toMatchObject({
      action: "skipped",
      reason: "pending",
    });
    expect(replica.summons).toHaveLength(0);
    finish();
    expect((await releasingCheck).action).toBe("released");
    expect(
      "releasingUntil" in
        ((await storedMarker(driver, namespace, "renders")) ?? {}),
    ).toBe(false);
    expect((await b.check()).action).toBe("summoned");
    expect(replica.summons).toEqual([1]);
  });

  it("lets a stamp a stopped process left lapse at its time", async () => {
    const { driver, namespace } = await freshDriver();
    const renders = queueOf(driver, namespace, "renders");
    const { summoner, summons } = scaler();
    const { controller } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
    });
    const marker = {
      ...freshMarker(Date.now()),
      releasingUntil: Date.now() + 150,
    };
    expect(
      await setReservedState(
        driver,
        { ns: namespace, queue: "renders" },
        SUMMON_MARKER,
        marker,
        null,
      ),
    ).not.toBeNull();
    await renders.add("a", {});
    expect(await controller.check()).toMatchObject({
      action: "skipped",
      reason: "pending",
    });
    await Bun.sleep(200);
    expect((await controller.check()).action).toBe("summoned");
    expect(summons).toEqual([1]);
  });

  it("does not release while another release's stamp holds", async () => {
    const { driver, namespace } = await freshDriver();
    const { summoner, releases } = scaler();
    const { controller } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
    });
    await setReservedState(
      driver,
      { ns: namespace, queue: "renders" },
      SUMMON_MARKER,
      { ...freshMarker(Date.now()), releasingUntil: Date.now() + 60_000 },
      null,
    );
    expect((await controller.check()).action).toBe("none");
    expect(releases).toHaveLength(0);
  });
});

describe("summon release: a refusal opens the circuit", () => {
  for (const kind of ["auth", "misconfigured"] as const) {
    it(`records a ${kind} refusal at once, announced with no attempt id, and holds the next release`, async () => {
      const { driver, namespace } = await freshDriver();
      const renders = queueOf(driver, namespace, "renders");
      const log = createTestLogger();
      const { summoner, releases } = scaler(async () => {
        throw new ProviderError("the platform refused", kind);
      });
      const { controller, events, failures } = build({
        ...QUIET,
        driver,
        namespace,
        queue: "renders",
        summoner,
        logger: log.logger,
        circuit: { failures: 3, resetAfter: 60_000 },
      });
      const detail = `release:PROVIDER_${kind.toUpperCase()}`;
      expect((await controller.check()).action).toBe("none");
      expect(releases).toHaveLength(1);
      const status = await controller.status();
      expect(status.failures).toBe(3);
      expect(status.circuitOpenUntil).toBeGreaterThan(Date.now() + 50_000);
      expect(status.last).toMatchObject({ id: "", outcome: "failed", detail });
      expect(events.map(plain)).toEqual([
        { id: "", outcome: "failed", kind: "fake", detail },
      ]);
      const errors = log.events.filter((event) => event.level === "error");
      expect(errors.map((event) => event.message)).toEqual([
        `compute provider ${summoner.provider.name} refused the release to zero (PROVIDER_${kind.toUpperCase()}): the summon circuit is open at once, and no release or summon is tried until it resets or is reset`,
      ]);
      await hooksRun();
      expect(failures.map(plain)).toEqual([
        {
          outcome: "failed",
          kind: "fake",
          namespace,
          queue: "renders",
          detail,
        },
        {
          outcome: "circuit-open",
          kind: "fake",
          namespace,
          queue: "renders",
          detail,
          until: status.circuitOpenUntil,
        },
      ]);
      expect(
        "releasingUntil" in
          ((await storedMarker(driver, namespace, "renders")) ?? {}),
      ).toBe(false);
      // Open: no release is tried, however often it is idle, and no error.
      expect((await controller.check()).action).toBe("none");
      expect(releases).toHaveLength(1);
      expect(
        log.events.filter((event) => event.level === "error"),
      ).toHaveLength(1);
      // Nor a summon.
      await renders.add("a", {});
      expect(await controller.check()).toMatchObject({
        action: "skipped",
        reason: "circuit-open",
      });
    });
  }

  it("half-open: one release after resetAfter, a failure reopening it and a success leaving the count", async () => {
    const { driver, namespace } = await freshDriver();
    let refuse = true;
    const { summoner, releases } = scaler(async () => {
      if (refuse) {
        throw new ProviderError("the platform refused", "auth");
      }
    });
    const { controller } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
      circuit: { failures: 3, resetAfter: 80 },
    });
    expect((await controller.check()).action).toBe("none");
    const first = (await controller.status()).circuitOpenUntil!;
    await Bun.sleep(120);
    // Half-open: one release, refused again, opens it again.
    expect((await controller.check()).action).toBe("none");
    expect(releases).toHaveLength(2);
    const second = await controller.status();
    expect(second.circuitOpenUntil).toBeGreaterThan(first);
    expect(second.failures).toBe(4);
    await Bun.sleep(120);
    refuse = false;
    expect((await controller.check()).action).toBe("released");
    expect(releases).toHaveLength(3);
    // The platform's API works, but no unit has been proven to.
    expect((await controller.status()).failures).toBe(4);
  });

  it("throws any other failure as before, counted nowhere, and clears its stamp", async () => {
    const { driver, namespace } = await freshDriver();
    const { summoner, releases } = scaler(async () => {
      throw new Error("socket hang up");
    });
    const { controller, events } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
    });
    expect(
      await controller.check().catch((error: unknown) => error),
    ).toMatchObject({
      message: "socket hang up",
    });
    const status = await controller.status();
    expect([status.failures, status.circuitOpenUntil, status.last]).toEqual([
      0,
      undefined,
      undefined,
    ]);
    expect(events).toEqual([]);
    expect(
      "releasingUntil" in
        ((await storedMarker(driver, namespace, "renders")) ?? {}),
    ).toBe(false);
    // Tried again at the next check.
    expect(
      await controller.check().catch((error: unknown) => error),
    ).toMatchObject({
      message: "socket hang up",
    });
    expect(releases).toHaveLength(2);
  });

  it("warns and counts nothing when every write of the failure loses", async () => {
    const { driver: real, namespace } = await freshDriver();
    let losing = false;
    const driver = new Proxy(real, {
      get(target, property, receiver) {
        if (property === "setQueueState") {
          return async (
            ...args: Parameters<NonNullable<JobsDriver["setQueueState"]>>
          ) =>
            losing && args[1] === SUMMON_MARKER
              ? null
              : await target.setQueueState!(...args);
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const log = createTestLogger();
    const { summoner } = scaler(async () => {
      losing = true;
      throw new ProviderError("the platform refused", "auth");
    });
    const { controller, events } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner,
      logger: log.logger,
    });
    expect((await controller.check()).action).toBe("none");
    losing = false;
    expect(
      log.events
        .filter(
          (event) =>
            (event.level === "warn" || event.level === "error") &&
            event.message.includes("release"),
        )
        .map((event) => [event.level, event.message]),
    ).toEqual([
      [
        "warn",
        "could not record the failed release: the marker kept changing; it is not counted, and a later check releases again",
      ],
    ]);
    const status = await controller.status();
    expect([status.failures, status.circuitOpenUntil]).toEqual([0, undefined]);
    expect(events).toEqual([]);
  });
});

describe("summon release: the group's circuit", () => {
  it("counts a refusal on the group's circuit, names the group on its event, and an open group circuit holds a release", async () => {
    const { driver, namespace } = await freshDriver();
    const group = {
      name: "media",
      circuit: { failures: 2, resetAfter: 60_000 },
    };
    const refusing = scaler(async () => {
      throw new ProviderError("the platform refused", "auth");
    });
    const { controller: renders, events } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "renders",
      summoner: refusing.summoner,
      group,
    });
    expect((await renders.check()).action).toBe("none");
    expect(events.map(plain)).toEqual([
      {
        id: "",
        outcome: "failed",
        kind: "fake",
        detail: "release:PROVIDER_AUTH",
        group: "media",
      },
    ]);
    const { entry } = await readGroup(driver, namespace, "media", Date.now());
    expect(entry.circuits?.fake).toMatchObject({
      failures: 2,
      openedBy: { queue: "renders", id: "", detail: "release:PROVIDER_AUTH" },
    });
    expect(entry.circuits?.fake?.openUntil).toBeGreaterThan(Date.now());
    // Another queue of the group, on the same kind, whose own circuit is
    // closed: the group's holds its release.
    const fine = scaler();
    const { controller: thumbs } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "thumbs",
      summoner: fine.summoner,
      group,
    });
    expect((await thumbs.check()).action).toBe("none");
    expect(fine.releases).toHaveLength(0);
    expect((await thumbs.status()).circuitOpenUntil).toBeUndefined();
    // The control: a queue outside the group releases.
    const outside = scaler();
    const { controller: previews } = build({
      ...QUIET,
      driver,
      namespace,
      queue: "previews",
      summoner: outside.summoner,
    });
    expect((await previews.check()).action).toBe("released");
  });

  it("a shared unit's refusal is its group's: the event names the group and its queues", async () => {
    const { driver, namespace } = await freshDriver();
    const { summoner, releases } = scaler(async () => {
      throw new ProviderError("the platform refused", "misconfigured");
    });
    const { controller, events } = build({
      ...QUIET,
      driver,
      namespace,
      queues: ["renders", "thumbs"],
      group: { name: "media", unit: "shared" },
      summoner,
    });
    expect((await controller.check()).action).toBe("none");
    expect(releases[0]).toMatchObject({ group: "media", target: 0 });
    expect(events.map(plain)).toEqual([
      {
        id: "",
        outcome: "failed",
        kind: "fake",
        detail: "release:PROVIDER_MISCONFIGURED",
        group: "media",
        queues: ["renders", "thumbs"],
      },
    ]);
    const stored = await driver.getQueueState!(
      summonGroupRef(namespace),
      summonGroupStateName("media"),
    );
    const value = stored?.value as { circuitOpenUntil?: number };
    expect(value.circuitOpenUntil).toBeGreaterThan(Date.now());
    // Open: held.
    expect((await controller.check()).action).toBe("none");
    expect(releases).toHaveLength(1);
  });
});
