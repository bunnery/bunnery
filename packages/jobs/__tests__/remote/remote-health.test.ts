import type { LogEvent } from "@bunnery/common";
import type { RemoteEndpointTarget } from "../../lib/index";
import type { RemoteExecutorOptions, RemoteJobHandler } from "../../lib/remote";
import { createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import {
  defineComputeProvider,
  exchangeTransport,
} from "../../lib/provider/index";
import { createRemoteExecutor } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

/**
 * A remote executor's health as the worker sees it: the canary that proves
 * the executor before any attempt goes to it, the periodic canary and its
 * breaker rule, the readiness question, and `remote.health` on the record.
 */

/** What each test starts, so `afterEach` ends it. */
const open: {
  jobs: BunJobs[];
  servers: { stop: (force?: boolean) => unknown }[];
} = { jobs: [], servers: [] };

afterEach(async () => {
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  await Promise.all(open.servers.map((server) => server.stop(true)));
  open.jobs = [];
  open.servers = [];
});

/** A request the proxy saw. */
interface Seen {
  /** `GET` (the handshake) or `POST`. */
  method: string;
  /** The envelope's `op`, for a `POST`. */
  op?: string;
  /** Whether it is a canary invoke. */
  canary: boolean;
  /** When it arrived. */
  at: number;
}

/** The reference executor on port 0, behind a proxy whose hook may answer first. */
function served(
  handlers: Record<string, RemoteJobHandler>,
  options: Pick<RemoteExecutorOptions, "health" | "heartbeatMs"> = {},
  hook?: (
    request: Request,
    forward: () => Promise<Response>,
    seen: Seen,
  ) => Promise<Response>,
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "health-executor",
    ...options,
  });
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    async fetch(request) {
      const entry: Seen = {
        method: request.method,
        canary: false,
        at: Date.now(),
      };
      if (request.method === "POST") {
        const text = await request.clone().text();
        try {
          entry.op = (JSON.parse(text) as { op?: string }).op;
        } catch {
          // Not JSON: only recorded.
        }
        entry.canary = text.includes("bun-jobs:canary");
      }
      seen.push(entry);
      const forward = () => handle(request);
      return hook === undefined
        ? await forward()
        : await hook(request, forward, entry);
    },
  });
  open.servers.push(server);
  return {
    url: `http://127.0.0.1:${server.port}/jobs`,
    origin: `http://127.0.0.1:${server.port}`,
    seen,
    handle,
    canaries: () => seen.filter((entry) => entry.canary),
    jobs: () => seen.filter((entry) => entry.op === "invoke" && !entry.canary),
    healths: () => seen.filter((entry) => entry.op === "health"),
  };
}

/** A context on a memory driver, closed after the test. */
function context() {
  const { logger, events } = createTestLogger();
  const driver = new MemoryDriver();
  const namespace = testNamespace("rh");
  const jobs = new BunJobs({ namespace, driver, logger });
  open.jobs.push(jobs);
  return { jobs, events, driver, namespace };
}

/** A fast-polling remote worker of `media`, running. */
function remote(
  jobs: BunJobs,
  url: string,
  extra: Partial<RemoteEndpointTarget> = {},
  options: { publish?: boolean } = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      transportRetry: { attempts: 3, maxDelay: 20 },
      ...extra,
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, ...options },
  );
  void worker.run();
  return worker;
}

/** Every message logged at `level`. */
function logged(events: LogEvent[], level: string): string[] {
  return events
    .filter((event) => event.level === level)
    .map((event) => event.message);
}

/** The job's stored state, once it is `state`. */
async function settles(jobs: BunJobs, id: string, state: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === state,
    { timeout: 10_000, message: `job ${id} never became ${state}` },
  );
  return (await jobs.queue("media").getJob(id))!;
}

/** Runs one job through, so the worker has met the executor. */
async function warm(jobs: BunJobs): Promise<void> {
  const added = await jobs.queue("media").add("resize", {});
  await settles(jobs, added.id, "completed");
}

describe("the canary before any work", () => {
  it("runs once after the handshake, before the first job, and reports healthy", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    const worker = remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await settles(jobs, added.id, "completed");

    const first = executor.seen.findIndex((entry) => entry.canary);
    const job = executor.seen.findIndex(
      (entry) => entry.op === "invoke" && !entry.canary,
    );
    expect(executor.seen[0]?.method).toBe("GET");
    expect(first).toBeGreaterThan(0);
    expect(job).toBeGreaterThan(first);
    expect(executor.canaries()).toHaveLength(1);
    const health = worker.target.remote?.health;
    expect(health?.state).toBe("healthy");
    expect(health?.reason).toBeUndefined();
    expect(health?.canary).toMatchObject({ ok: true });
    expect(health?.canary?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('is answered once with binding "http", and reads degraded: no-in-attempt-reporting', async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    const worker = remote(jobs, executor.url, { binding: "http" });
    const added = await jobs.queue("media").add("resize", {});
    await settles(jobs, added.id, "completed");
    expect(executor.canaries()).toHaveLength(1);
    expect(worker.target.remote?.health).toMatchObject({
      state: "degraded",
      reason: "no-in-attempt-reporting",
      canary: { ok: true },
    });
  });

  it("with health.canary false, sends none and reads not-functionally-probed once readiness answers", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    const worker = remote(jobs, executor.url, { health: { canary: false } });
    const added = await jobs.queue("media").add("resize", {});
    await settles(jobs, added.id, "completed");
    await waitFor(() => executor.healths().length > 0, {
      message: "no readiness question",
    });
    await waitFor(() => worker.target.remote?.health?.state === "degraded", {
      message: "never degraded",
    });
    expect(executor.canaries()).toHaveLength(0);
    expect(worker.target.remote?.health?.reason).toBe(
      "not-functionally-probed",
    );
    expect(worker.target.remote?.health?.capacity).toMatchObject({
      max: expect.any(Number),
      accepting: true,
    });
  });

  it("holds the work while the canary fails, warns once, and runs it once a canary passes", async () => {
    let failing = true;
    const executor = served(
      { resize: async () => "ok" },
      {
        health: {
          check: async () => [
            failing
              ? { id: "db", status: "fail", detail: "no connection" }
              : { id: "db", status: "pass" },
          ],
        },
      },
    );
    const { jobs, events } = context();
    const worker = remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(() => executor.canaries().length >= 2, {
      message: "the canary was not retried",
    });
    expect(executor.jobs()).toHaveLength(0);
    expect(worker.target.remote?.health).toMatchObject({
      state: "degraded",
      reason: "canary-failed",
      canary: { ok: false, detail: "its check db (no connection) failed" },
    });
    const warns = logged(events, "warn").filter((message) =>
      message.includes("failed its canary"),
    );
    expect(warns).toEqual([
      `The remote executor at ${executor.origin} failed its canary: its check db (no connection) failed. It takes no work until a canary passes`,
    ]);

    failing = false;
    const record = await settles(jobs, added.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(logged(events, "info")).toContain(
      `The remote executor at ${executor.origin} is healthy again`,
    );
    expect(worker.target.remote?.health?.state).toBe("healthy");
  });
});

describe("the periodic canary", () => {
  it("one failure is degraded; two in a row open the breaker; a pass closes it", async () => {
    let failing = false;
    let failed = 0;
    const executor = served(
      { resize: async () => "ok" },
      {
        health: {
          check: async () => {
            if (!failing) {
              return [{ id: "gpu", status: "pass" }];
            }
            failed += 1;
            return [{ id: "gpu", status: "fail", detail: "no device" }];
          },
        },
      },
    );
    const { jobs, events, driver, namespace } = context();
    const reasons: string[] = [];
    await driver.connect();
    const unsubscribe = await driver.subscribe(
      namespace,
      "worker",
      "media",
      (event: { type: string; payload: unknown }) => {
        const reason = (event.payload as { reason?: string }).reason;
        if (event.type === "state" && reason?.startsWith("remote ")) {
          reasons.push(reason);
        }
      },
    );
    const worker = remote(
      jobs,
      executor.url,
      { health: { canaryIntervalMs: 150, readinessIntervalMs: 0 } },
      { publish: true },
    );
    await warm(jobs);
    await waitFor(() => worker.target.remote?.health?.state === "healthy", {
      message: "never healthy",
    });
    failing = true;
    await waitFor(() => worker.target.remote?.health?.state === "unhealthy", {
      message: "the breaker never opened",
      timeout: 5_000,
    });
    // Exactly two canaries failed: the first left it degraded, the second
    // opened the breaker.
    expect(failed).toBe(2);
    expect(worker.target.remote?.health?.reason).toBe("breaker-open");
    await waitFor(() => reasons.includes("remote unhealthy (breaker-open)"), {
      message: "no unhealthy event",
    });
    const degraded = reasons.indexOf("remote degraded (canary-failed)");
    expect(degraded).toBeGreaterThanOrEqual(0);
    expect(degraded).toBeLessThan(
      reasons.indexOf("remote unhealthy (breaker-open)"),
    );
    expect(
      logged(events, "warn").some((message) =>
        message.includes("failed its canary: its check gpu (no device) failed"),
      ),
    ).toBe(true);

    failing = false;
    const added = await jobs.queue("media").add("resize", {});
    await settles(jobs, added.id, "completed");
    expect(worker.target.remote?.health?.state).toBe("healthy");
    await unsubscribe();
  });

  it("one that times out opens the breaker at once", async () => {
    let slow = false;
    const executor = served(
      { resize: async () => "ok" },
      {},
      async (_request, forward, seen) => {
        if (seen.canary && slow) {
          await Bun.sleep(1_500);
        }
        return await forward();
      },
    );
    const { jobs } = context();
    const worker = remote(jobs, executor.url, {
      health: {
        canaryIntervalMs: 150,
        canaryTimeoutMs: 1_000,
        readinessIntervalMs: 0,
      },
    });
    await warm(jobs);
    await waitFor(() => worker.target.remote?.health?.state === "healthy", {
      message: "never healthy",
    });
    slow = true;
    const before = executor.canaries().length;
    await waitFor(() => worker.target.remote?.health?.state === "unhealthy", {
      message: "the breaker never opened",
      timeout: 5_000,
    });
    // One periodic canary, timed out, was enough.
    expect(executor.canaries().length - before).toBe(1);
  });

  it("a canary before work that times out opens the breaker at once too", async () => {
    const executor = served(
      { resize: async () => "ok" },
      {},
      async (_request, forward, seen) => {
        if (seen.canary) {
          await Bun.sleep(1_500);
        }
        return await forward();
      },
    );
    const { jobs, events } = context();
    const worker = remote(jobs, executor.url, {
      health: { canaryTimeoutMs: 1_000, readinessIntervalMs: 0 },
    });
    await jobs.queue("media").add("resize", {});
    await waitFor(() => worker.target.remote?.health?.state === "unhealthy", {
      message: "the breaker never opened",
      timeout: 5_000,
    });
    expect(executor.canaries()).toHaveLength(1);
    expect(executor.jobs()).toHaveLength(0);
    expect(logged(events, "error")[0]).toContain(
      "its canary timed out: no answer within 1000ms",
    );
    // The job waits in its claim while the breaker is open: stop at once.
    await worker.close({ force: true });
  });

  it("with canaryIntervalMs 0, runs only before work starts", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    remote(jobs, executor.url, {
      health: { canaryIntervalMs: 0, readinessIntervalMs: 0 },
    });
    for (let index = 0; index < 3; index += 1) {
      const added = await jobs.queue("media").add("resize", {});
      await settles(jobs, added.id, "completed");
    }
    await Bun.sleep(300);
    expect(executor.canaries()).toHaveLength(1);
  });
});

describe("the readiness question", () => {
  it("holds new attempts while the executor says it is not ready, without counting, and resumes", async () => {
    let failing = false;
    const executor = served(
      { resize: async () => "ok" },
      {
        health: {
          check: async () => [
            failing
              ? { id: "disk", status: "fail", detail: "full" }
              : { id: "disk", status: "pass" },
          ],
        },
      },
    );
    const { jobs, events } = context();
    const worker = remote(jobs, executor.url, {
      health: { readinessIntervalMs: 100 },
    });
    await warm(jobs);
    await waitFor(() => worker.target.remote?.health?.state === "healthy", {
      message: "never healthy",
    });
    failing = true;
    await waitFor(
      () => worker.target.remote?.health?.reason === "no-capacity",
      { message: "never not ready" },
    );
    const sent = executor.jobs().length;
    const added = await jobs.queue("media").add("resize", {});
    await Bun.sleep(400);
    expect(executor.jobs()).toHaveLength(sent);
    expect(worker.target.remote?.failures).toBe(0);
    expect(worker.target.remote?.health?.state).toBe("degraded");
    expect(
      logged(events, "warn").filter((message) =>
        message.includes("says it is not ready"),
      ),
    ).toEqual([
      `The remote executor at ${executor.origin} says it is not ready (disk (full) failing): no new attempts go to it until it is`,
    ]);

    failing = false;
    await settles(jobs, added.id, "completed");
    expect(logged(events, "info")).toContain(
      `The remote executor at ${executor.origin} is healthy again`,
    );
  });

  it("reads a draining executor as not ready", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    const worker = remote(jobs, executor.url, {
      health: { readinessIntervalMs: 100 },
    });
    await warm(jobs);
    await waitFor(() => worker.target.remote?.health?.state === "healthy", {
      message: "never healthy",
    });
    await executor.handle.drain({ graceMs: 0 });
    await waitFor(
      () => worker.target.remote?.health?.reason === "no-capacity",
      { message: "the drain never showed" },
    );
    expect(worker.target.remote?.health?.capacity?.accepting).toBe(false);
  });
});

describe("the health on the record", () => {
  it("publishes a change as a state event, the worker's own state unchanged", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs, driver, namespace } = context();
    const seen: { state?: string; previous?: string; reason?: string }[] = [];
    await driver.connect();
    const unsubscribe = await driver.subscribe(
      namespace,
      "worker",
      "media",
      (event: { type: string; payload: unknown }) => {
        if (event.type === "state") {
          seen.push(event.payload as (typeof seen)[number]);
        }
      },
    );
    remote(jobs, executor.url, { binding: "http" }, { publish: true });
    await warm(jobs);
    await waitFor(
      () => seen.some((event) => event.reason?.startsWith("remote ") === true),
      { message: "no health state event" },
    );
    const health = seen.find((event) => event.reason?.startsWith("remote "));
    expect(health?.previous).toBe(health?.state);
    expect(health?.reason).toBe("remote degraded (no-in-attempt-reporting)");
    await unsubscribe();
  });

  it("refuses health options of the wrong shape", () => {
    const { jobs } = context();
    const make = (health: unknown) => () =>
      jobs.remoteWorker("media", {
        url: "http://127.0.0.1:1/jobs",
        secret: SECRET,
        health: health as RemoteEndpointTarget["health"],
      });
    expect(make({ canary: "yes" })).toThrow(ConfigError);
    expect(make({ canary: "yes" })).toThrow(
      'target { kind: "endpoint" } health.canary must be true or false',
    );
    expect(make({ probePlatform: true })).toThrow(
      'target { kind: "endpoint" } health.probePlatform needs a provider whose execute facet has probe()',
    );
    expect(make({ canaryEvery: 1 })).toThrow(ConfigError);
    expect(make({ canaryTimeoutMs: 0 })).toThrow(ConfigError);
  });
});

describe("the platform's own probe (probePlatform)", () => {
  /** A provider over `url` whose facet's probe() answers `answer`, a token in its config. */
  function probed(
    url: string,
    answer: () => Promise<{ ok: boolean; detail?: string; latencyMs?: number }>,
  ) {
    const make = defineComputeProvider<{ fn: string; token: string }>({
      name: "@acme/bun-jobs-provider-probed",
      version: "1.0.0",
      kind: "probed",
      apiVersion: { core: "0.1", execute: "0.2" },
      secrets: ["token"],
      execute: () => ({
        ...exchangeTransport({
          binding: "probed",
          maxDurationMs: 60_000,
          maxMessageBytes: 1_000_000,
          send: async (request, ctx) =>
            await ctx.fetch(new Request(url, request)),
        }),
        probe: async () => await answer(),
      }),
    });
    return make({ fn: "media", token: "probe-token-not-a-real-one" });
  }

  it("records the platform's answer on remote.health.platform, its secrets redacted", async () => {
    const executor = served({ resize: async () => "ok" });
    const { jobs } = context();
    let probes = 0;
    const worker = remote(jobs, executor.url, {
      provider: probed(executor.url, async () => {
        probes += 1;
        return {
          ok: false,
          detail: "throttled for token probe-token-not-a-real-one",
          latencyMs: 12,
        };
      }),
      health: { canary: false, probePlatform: true, readinessIntervalMs: 100 },
    } as Partial<RemoteEndpointTarget>);
    await warm(jobs);
    await waitFor(() => worker.target.remote?.health?.platform !== undefined, {
      timeout: 5_000,
      message: () => JSON.stringify(worker.target.remote?.health),
    });
    const platform = worker.target.remote!.health!.platform!;
    expect(platform.ok).toBe(false);
    expect(platform.latencyMs).toBe(12);
    expect(platform.detail).not.toContain("probe-token-not-a-real-one");
    expect(platform.detail).toContain("throttled for token");
    expect(probes).toBeGreaterThanOrEqual(1);
    // A platform that says it is down holds no work: the executor decides.
    const added = await jobs.queue("media").add("resize", {});
    await settles(jobs, added.id, "completed");
  });

  it("is refused without a provider whose facet has probe()", () => {
    const { jobs } = context();
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://executor.invalid/jobs",
        secret: SECRET,
        health: { probePlatform: true },
      }),
    ).toThrow(
      "health.probePlatform needs a provider whose execute facet has probe()",
    );
  });
});
