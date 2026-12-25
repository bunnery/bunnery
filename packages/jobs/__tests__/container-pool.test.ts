import type { ContainerTarget } from "../lib/index";
import type { FakeEngine, FakeEngineConfig } from "./helpers/fakeEngine";
import { join } from "node:path";
import process from "node:process";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import {
  BunQueue,
  BunQueueWorker,
  ConfigError,
  MemoryDriver,
} from "../lib/index";
import { WorkerTargetInfoSchema } from "../lib/api/schemas/workers";
import { toWorkerDto } from "../lib/api/serialize";
import { resolveContainerTarget } from "../lib/queue/container/target";
import { testNamespace, waitFor } from "./helpers";
import { installFakeEngine } from "./helpers/fakeEngine";

/**
 * The `container` target's pool, against the fake engine
 * (`helpers/fakeEngine.ts`), whose "containers" are local processes running
 * the exact command the target asked for: spares started ahead and used
 * once (`reuse: "never"`), and containers reused across attempts on a fresh
 * thread each (`reuse: "worker"`). The guarantee above all: with
 * `reuse: "never"`, no attempt ever gets a container, or anything left in
 * it, that another attempt used.
 */

const fixture = (name: string) =>
  join(import.meta.dir, "fixtures", "container", `${name}.ts`);

const cleanups: (() => Promise<unknown> | unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await Promise.resolve(cleanup()).catch(() => undefined);
  }
}, 60_000);

/** A fake engine for one test, with the test image present. */
function engine(config: FakeEngineConfig = {}): FakeEngine {
  const fake = installFakeEngine({ images: ["fake/bun:1"], ...config });
  cleanups.push(() => fake.uninstall());
  return fake;
}

/** A queue and a worker on a container target, not yet running. */
function setup(
  target: Partial<ContainerTarget> = {},
  options: {
    concurrency?: number;
    logger?: ReturnType<typeof createTestLogger>["logger"];
  } = {},
) {
  const driver = new MemoryDriver();
  const namespace = testNamespace("i2");
  const queue = new BunQueue("pooled", {
    namespace,
    driver,
    logger: noopLogger,
  });
  const worker = new BunQueueWorker("pooled", fixture("pool-probe"), {
    namespace,
    driver,
    key: `i2test-${namespace}`,
    logger: options.logger ?? noopLogger,
    pollInterval: 5,
    waitToExit: false,
    concurrency: options.concurrency ?? 1,
    target: {
      kind: "container",
      image: "fake/bun:1",
      closeTimeout: 1000,
      ...target,
    },
  });
  cleanups.push(
    () => queue.close(),
    () => worker.close({ force: true }),
  );
  return { queue, worker };
}

/** What `pool-probe.ts` returns. */
interface Found {
  pid: number;
  runId: string | null;
  global: string | null;
  env: string | null;
}

/** A settled job, as `getJob` returns it. */
type SettledJob = NonNullable<Awaited<ReturnType<BunQueue["getJob"]>>>;

/** Waits for a job to settle, and returns its record. */
async function settled(queue: BunQueue, id: string): Promise<SettledJob> {
  await waitFor(
    async () =>
      ["completed", "dead", "failed"].includes(
        (await queue.getJob(id))?.state ?? "",
      ),
    {
      timeout: 20_000,
      message: async () => `job ${id} is ${(await queue.getJob(id))?.state}`,
    },
  );
  return (await queue.getJob(id))!;
}

/** Runs jobs one after another, each after the last has settled. */
async function runInTurn(
  queue: BunQueue,
  jobs: { secret: string; do?: string; timeout?: number }[],
): Promise<SettledJob[]> {
  const records: SettledJob[] = [];
  for (const data of jobs) {
    const job = await queue.add(
      "probe",
      { secret: data.secret, ...(data.do ? { do: data.do } : {}) },
      { attempts: 1, ...(data.timeout ? { timeout: data.timeout } : {}) },
    );
    records.push(await settled(queue, job.id));
  }
  return records;
}

describe("the pool's options", () => {
  it("defaults to single-use containers, with spares the pool decides", () => {
    const resolved = resolveContainerTarget({ kind: "container", image: "i" });
    expect(resolved.reuse).toBe("never");
    expect(resolved.spares).toBeUndefined();
    expect(resolved.recycleAfter).toBe(100);
  });

  it.each([
    [
      "spares with reuse: worker",
      { reuse: "worker", spares: 1 },
      /spares applies to reuse: "never"/,
    ],
    [
      "recycleAfter without reuse: worker",
      { recycleAfter: 5 },
      /recycleAfter applies to reuse: "worker"/,
    ],
    ["a reuse it does not know", { reuse: "always" }, /reuse must be/],
    ["negative spares", { spares: -1 }, /spares must be a whole number/],
    ["too many spares", { spares: 65 }, /from 0 to 64/],
    ["fractional spares", { spares: 1.5 }, /spares must be a whole number/],
    [
      "a zero recycleAfter",
      { reuse: "worker", recycleAfter: 0 },
      /recycleAfter must be a whole number of at least 1/,
    ],
  ])("refuses %s", (_name, extra, message) => {
    expect(() =>
      resolveContainerTarget({ kind: "container", image: "i", ...extra }),
    ).toThrow(message);
    expect(() =>
      resolveContainerTarget({ kind: "container", image: "i", ...extra }),
    ).toThrow(ConfigError);
  });
});

describe('reuse: "never", the default', () => {
  it("starts the spares at run(): the smaller of the concurrency and 2", async () => {
    engine();
    const one = setup();
    const four = setup({}, { concurrency: 4 });
    void one.worker.run();
    void four.worker.run();
    await waitFor(
      () =>
        one.worker.target.container?.pool?.idle === 1 &&
        four.worker.target.container?.pool?.idle === 2,
      { timeout: 15_000 },
    );
    expect(one.worker.target.container?.pool).toEqual({
      reuse: "never",
      spares: 1,
      idle: 1,
      starting: 0,
      busy: 0,
      started: 1,
    });
    expect(four.worker.target.container?.pool?.spares).toBe(2);
    expect(four.worker.target.container?.pool?.started).toBe(2);
  }, 30_000);

  it("gives every attempt a container no other attempt used, and leaves nothing of one job to the next", async () => {
    const fake = engine();
    const { queue, worker } = setup({ spares: 2 });
    void worker.run();
    const records = await runInTurn(queue, [
      { secret: "tenant-a" },
      { secret: "tenant-b" },
      { secret: "tenant-c" },
      { secret: "tenant-d" },
    ]);
    const found = records.map((record) => record.returnValue as Found);
    for (const [index, record] of records.entries()) {
      expect(record.state).toBe("completed");
      // The run id is the runner's, set when the attempt started: the spare
      // was started before its job existed.
      expect(found[index]!.runId).toBe(`${record.id}.1`);
      // Nothing an earlier job left: its globals, its environment.
      expect(found[index]!.global).toBeNull();
      expect(found[index]!.env).toBeNull();
    }
    // A container per attempt, every one different.
    expect(new Set(found.map((f) => f.pid)).size).toBe(4);
    // Each attempt's container ran once and is gone; two spares wait.
    await waitFor(() => worker.target.container?.pool?.idle === 2, {
      timeout: 15_000,
    });
    expect(fake.containers()).toHaveLength(2);
    expect(worker.target.container?.pool?.started).toBe(6);
  }, 60_000);

  it("runs a spare's attempt without waiting for the engine's start", async () => {
    const fake = engine({ createDelayMs: 1500 });
    const { queue, worker } = setup({ spares: 1 });
    void worker.run();
    await waitFor(() => worker.target.container?.pool?.idle === 1, {
      timeout: 15_000,
    });
    const started = performance.now();
    const [record] = await runInTurn(queue, [{ secret: "s" }]);
    expect(record!.state).toBe("completed");
    // The spare was already up: the attempt did not pay the 1.5 s start.
    expect(performance.now() - started).toBeLessThan(1400);
    expect(fake.callsOf("run").length).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("starts each attempt's container on demand with spares: 0", async () => {
    engine();
    const { queue, worker } = setup({ spares: 0 });
    void worker.run();
    const [record] = await runInTurn(queue, [{ secret: "s" }]);
    expect(record!.state).toBe("completed");
    await waitFor(() => worker.target.container?.pool?.busy === 0, {
      timeout: 15_000,
    });
    expect(worker.target.container?.pool).toEqual({
      reuse: "never",
      spares: 0,
      idle: 0,
      starting: 0,
      busy: 0,
      started: 1,
    });
  }, 30_000);

  it("retires its spares on close, and leaves no container behind", async () => {
    const fake = engine();
    const { worker } = setup({ spares: 3 });
    void worker.run();
    await waitFor(() => fake.containers().length === 3, { timeout: 15_000 });
    await worker.close();
    await waitFor(() => fake.containers().length === 0, { timeout: 5_000 });
    expect(worker.target.container?.pool?.idle).toBe(0);
  }, 30_000);

  it("kills its spares on a forced close", async () => {
    const fake = engine();
    const { worker } = setup({ spares: 2 });
    void worker.run();
    await waitFor(() => fake.containers().length === 2, { timeout: 15_000 });
    await worker.close({ force: true });
    await waitFor(() => fake.containers().length === 0, { timeout: 5_000 });
  }, 30_000);

  it("waits longer each time spares fail to start, says so once, and still fails an attempt with the engine's words", async () => {
    const fake = engine({
      runFails: { code: 125, stderr: "no space left on device" },
    });
    const { logger, events } = createTestLogger();
    const { queue, worker } = setup({ spares: 1 }, { logger });
    void worker.run();
    // The probe passed; the spare's run fails, and the retry waits 1 s, 2 s…
    await Bun.sleep(2_500);
    const runs = fake.callsOf("run").filter((call) => {
      const name = call.args.find((arg) => arg.startsWith("--name="));
      return !name?.endsWith("-probe");
    }).length;
    // Not a spin: at most the first spare and the two retries.
    expect(runs).toBeGreaterThanOrEqual(1);
    expect(runs).toBeLessThanOrEqual(3);
    const warned = events.filter((event) =>
      event.message.startsWith("A spare container failed to start"),
    );
    expect(warned).toHaveLength(1);
    expect(JSON.stringify(warned[0]!.fields)).toContain("no space left");

    const [record] = await runInTurn(queue, [{ secret: "s" }]);
    expect(record!.state).not.toBe("completed");
    expect(record!.failedReason?.name).toBe("ChildExitError");
    expect(
      (record!.failedReason as { context?: unknown }).context,
    ).toMatchObject({
      reason: "the container could not be started",
      stderr: "no space left on device",
    });
  }, 30_000);

  it("stops its spares soon after the worker's process is killed", async () => {
    const fake = engine();
    const child = Bun.spawn(
      [
        process.execPath,
        fixture("pool-worker-process"),
        fixture("pool-probe"),
        "fake/bun:1",
        "i2test-watchdog",
      ],
      {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "/tmp",
        },
        stdout: "pipe",
        stderr: "inherit",
      },
    );
    cleanups.push(() => child.kill("SIGKILL"));
    const reader = child.stdout.getReader();
    let said = "";
    while (!said.includes("READY")) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      said += new TextDecoder().decode(value);
    }
    expect(fake.containers()).toHaveLength(2);
    child.kill("SIGKILL");
    // Their stdin closed with the worker: each runner exits, nothing to unwind.
    await waitFor(() => fake.containers().length === 0, { timeout: 10_000 });
  }, 30_000);
});

describe('reuse: "worker"', () => {
  it("runs attempt after attempt in one container, each on a fresh thread", async () => {
    const fake = engine();
    const { queue, worker } = setup({ reuse: "worker" });
    void worker.run();
    const records = await runInTurn(queue, [
      { secret: "first" },
      { secret: "second" },
      { secret: "third" },
    ]);
    const found = records.map((record) => record.returnValue as Found);
    expect(records.map((record) => record.state)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    // One container…
    expect(new Set(found.map((f) => f.pid)).size).toBe(1);
    // …and nothing of one job's thread in the next: no global, no env.
    for (const [index, record] of records.entries()) {
      expect(found[index]!.global).toBeNull();
      expect(found[index]!.env).toBeNull();
      expect(found[index]!.runId).toBe(`${record.id}.1`);
    }
    expect(worker.target.container?.pool).toEqual({
      reuse: "worker",
      idle: 1,
      starting: 0,
      busy: 0,
      started: 1,
    });
    expect(fake.containers()).toHaveLength(1);
  }, 60_000);

  it("keeps a container after a job that failed cleanly", async () => {
    engine();
    const { queue, worker } = setup({ reuse: "worker" });
    void worker.run();
    const records = await runInTurn(queue, [
      { secret: "a", do: "throw" },
      { secret: "b" },
    ]);
    expect(records[0]!.state).not.toBe("completed");
    expect(records[1]!.state).toBe("completed");
    expect(worker.target.container?.pool?.started).toBe(1);
  }, 30_000);

  it.each([
    ["exits the process", "exit", undefined],
    ["is stopped by its timeout", "hang", 300],
  ])(
    "retires a container whose job %s, and runs the next in a fresh one",
    async (_name, misbehave, timeout) => {
      const fake = engine();
      const { queue, worker } = setup({ reuse: "worker" });
      void worker.run();
      const [first] = await runInTurn(queue, [
        { secret: "a", do: misbehave, ...(timeout ? { timeout } : {}) },
      ]);
      expect(first!.state).not.toBe("completed");
      const [second] = await runInTurn(queue, [{ secret: "b" }]);
      expect(second!.state).toBe("completed");
      expect(worker.target.container?.pool?.started).toBe(2);
      await waitFor(() => fake.containers().length === 1, { timeout: 10_000 });
    },
    30_000,
  );

  it("replaces a container after recycleAfter attempts", async () => {
    engine();
    const { queue, worker } = setup({ reuse: "worker", recycleAfter: 2 });
    void worker.run();
    const records = await runInTurn(queue, [
      { secret: "1" },
      { secret: "2" },
      { secret: "3" },
    ]);
    const pids = records.map((record) => (record.returnValue as Found).pid);
    expect(pids[0]).toBe(pids[1]!);
    expect(pids[2]).not.toBe(pids[0]!);
    expect(worker.target.container?.pool?.started).toBe(2);
  }, 30_000);

  it("keeps up to the concurrency, and retires the containers above it", async () => {
    const fake = engine();
    const { queue, worker } = setup({ reuse: "worker" }, { concurrency: 3 });
    void worker.run();
    const jobs = await Promise.all(
      ["a", "b", "c"].map(
        async (secret) =>
          await queue.add("probe", { secret, do: "throw" }, { attempts: 1 }),
      ),
    );
    for (const job of jobs) {
      await settled(queue, job.id);
    }
    await waitFor(() => worker.target.container?.pool?.idle === 3, {
      timeout: 15_000,
    });
    worker.concurrency = 1;
    const [record] = await runInTurn(queue, [{ secret: "d" }]);
    expect(record!.state).toBe("completed");
    await waitFor(() => fake.containers().length <= 2, { timeout: 10_000 });
    await worker.close();
    await waitFor(() => fake.containers().length === 0, { timeout: 5_000 });
  }, 60_000);
});

describe("the pool on the worker's record", () => {
  it("goes out through the management API field by field, and matches its schema", async () => {
    engine();
    const { queue, worker } = setup({ spares: 1 });
    void worker.run();
    await waitFor(() => worker.target.container?.pool?.idle === 1, {
      timeout: 15_000,
    });
    await waitFor(
      async () =>
        (await queue.listWorkers())[0]?.target?.container?.pool?.idle === 1,
      { timeout: 15_000 },
    );
    const [record] = await queue.listWorkers();
    // A field the record does not define, as a later or a tampered writer
    // might store: not served.
    const stored = {
      ...record!,
      target: {
        ...record!.target!,
        container: {
          ...record!.target!.container!,
          pool: { ...record!.target!.container!.pool!, names: ["c1"] },
        },
      },
    };
    const dto = toWorkerDto(stored, { exposeHosts: false });
    expect(dto.target?.container?.pool).toEqual({
      reuse: "never",
      spares: 1,
      idle: 1,
      starting: 0,
      busy: 0,
      started: 1,
    });
    const checked = await WorkerTargetInfoSchema["~standard"].validate(
      dto.target,
    );
    expect(checked.issues).toBeUndefined();
    const bad = await WorkerTargetInfoSchema["~standard"].validate({
      ...dto.target,
      container: {
        ...dto.target!.container!,
        pool: { ...dto.target!.container!.pool!, reuse: "always" },
      },
    });
    expect(bad.issues?.length).toBeGreaterThan(0);
  }, 30_000);

  it("is a fresh, frozen read each time", async () => {
    engine();
    const { worker } = setup({ spares: 1 });
    const before = worker.target;
    expect(Object.isFrozen(before)).toBe(true);
    void worker.run();
    await waitFor(() => worker.target.container?.pool?.idle === 1, {
      timeout: 15_000,
    });
    expect(before.container?.pool?.idle).toBe(0);
  }, 30_000);
});
