/**
 * A remote executor's health as its worker sees it: the canary, the
 * readiness question, the platform's own probe, and `remote.health` on the
 * worker's record.
 *
 * ```bash
 * bun 09-integrations/remote-health.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-health.ts
 * ```
 *
 * The canary is a test job (`bun-jobs:canary`, about 300 ms) the worker sends
 * after each handshake, before any real work, and then every
 * `health.canaryIntervalMs` (5 minutes by default). The executor runs its
 * `health.check` inside it, so a canary proves the handlers' process works,
 * not only that the URL answers. On a platform billed per call each periodic
 * canary is one invocation: `canaryIntervalMs: 0` keeps only the one before
 * work starts, and `canary: false` turns it off.
 *
 * It checks each state `remote.health` can read, and why:
 *
 * - `healthy`: the canary passed and the answers stream;
 * - `degraded`, for `no-in-attempt-reporting` (binding `"http"`), `buffering`
 *   (a proxy holds the stream back), `canary-slow` (over half its
 *   `canaryTimeoutMs`), `canary-failed` (a check failed: the job waits,
 *   unfailed, until a canary passes) and `not-functionally-probed`
 *   (`canary: false`, readiness only);
 * - `unknown`: `canary: false` and no readiness question
 *   (`readinessIntervalMs: 0`), so nothing judges the executor;
 * - `unhealthy` (`breaker-open`): two periodic canaries failing in a row,
 *   or one that times out, open the breaker; the state events on the
 *   `workers` channel say each change;
 * - `canaryIntervalMs: 0`: one canary for three jobs;
 * - `no-capacity`: the executor says it is not ready (a check failing in
 *   its readiness answer, or `drain()`), and the job waits uncounted;
 * - `probePlatform`: the platform's own probe through a provider's
 *   `probe()`, on `remote.health.platform`, with the provider's secrets
 *   redacted;
 * - each health, heartbeat and sessions option it refuses.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import type { RemoteHealthCheck } from "@bunnery/jobs/remote";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import {
  defineComputeProvider,
  exchangeTransport,
} from "@bunnery/jobs/provider";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote executor's health");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** What each step's executor proxy saw: `canary` for a canary, else the op. */
type Seen = "handshake" | "canary" | "invoke" | "health" | "other";

/** Every server started, stopped at the end. */
const servers: { stop: (force?: boolean) => unknown }[] = [];

/**
 * An executor on port 0 whose `health.check` answers `checks()`, behind a
 * proxy that records each request and may hold the canary back (`delayMs`)
 * or buffer every streamed answer (`buffer`).
 */
function executorAt(
  options: {
    checks?: () => RemoteHealthCheck[];
    canaryDelayMs?: () => number;
    buffer?: boolean;
  } = {},
) {
  const handle = createRemoteExecutor({
    secret,
    name: "media-executor",
    handlers: { resize: async () => "resized" },
    ...(options.checks === undefined
      ? {}
      : { health: { check: async () => options.checks!() } }),
  });
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    fetch: async (request) => {
      if (request.method === "GET") {
        seen.push(new URL(request.url).search === "" ? "handshake" : "other");
        return await handle(request);
      }
      const text = await request.clone().text();
      const canary = text.includes("bun-jobs:canary");
      const op = (JSON.parse(text) as { op?: string }).op;
      seen.push(
        canary
          ? "canary"
          : op === "invoke"
            ? "invoke"
            : op === "health"
              ? "health"
              : "other",
      );
      if (canary && options.canaryDelayMs !== undefined) {
        await Bun.sleep(options.canaryDelayMs());
      }
      const response = await handle(request);
      if (options.buffer === true && op === "invoke") {
        // A proxy that holds a streamed answer until it is complete.
        return new Response(await response.arrayBuffer(), response);
      }
      return response;
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}/jobs`, seen, handle };
}

/** Messages logged at each level, for the warnings this example reads. */
const logs: { level: string; message: string }[] = [];
const namespace = exampleNamespace("remote-health");
const jobs = new BunJobs({
  namespace,
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    logs.push({ level: event.level, message: event.message });
  },
});

let queues = 0;
/** A fresh queue and a remote worker of it over `target`, running. */
function workerOf(
  target: Partial<RemoteEndpointTarget>,
  options: { publish?: boolean } = {},
) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    { secret, ...target } as RemoteEndpointTarget,
    {
      pollInterval: 10,
      maxBlock: 20,
      lockDuration: 10_000,
      ...options,
    },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name), name };
}

/** A job's stored record, once it reaches `state`. */
async function settled(
  queue: ReturnType<typeof jobs.queue>,
  id: string,
  state: string,
) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

/** Adds one job and waits for it, so the worker has met its executor. */
async function runOne(queue: ReturnType<typeof jobs.queue>) {
  const job = await queue.add("resize", {});
  return await settled(queue, job.id, "completed");
}

/** The error a call threw, or `undefined`. */
function thrown(call: () => unknown): Error | undefined {
  try {
    call();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

/** The messages logged at `level` since index `from`. */
function logged(level: string, from = 0): string[] {
  return logs
    .slice(from)
    .filter((entry) => entry.level === level)
    .map((entry) => entry.message);
}

const workers: { close: () => Promise<void> }[] = [];

try {
  step("1. healthy: one canary after the handshake, before the first job");
  {
    const executor = executorAt();
    const { worker, queue } = workerOf({ url: executor.url });
    workers.push(worker);
    await runOne(queue);
    show("seen", executor.seen);
    checkEqual(
      "the handshake, the canary, then the job",
      executor.seen.filter((entry) => entry !== "other"),
      ["handshake", "canary", "invoke"],
    );
    show("health", worker.target.remote?.health);
    checkEqual("healthy", worker.target.remote?.health?.state, "healthy");
    check(
      "the last canary passed and took its time",
      worker.target.remote?.health?.canary?.ok === true &&
        (worker.target.remote?.health?.canary?.latencyMs ?? 0) >= 200,
      worker.target.remote?.health?.canary,
    );
  }

  step('2. degraded: binding "http" answers once, at the end');
  {
    const executor = executorAt();
    const { worker, queue } = workerOf({ url: executor.url, binding: "http" });
    workers.push(worker);
    await runOne(queue);
    show("health", worker.target.remote?.health);
    checkEqual(
      "degraded: no-in-attempt-reporting",
      [
        worker.target.remote?.health?.state,
        worker.target.remote?.health?.reason,
      ],
      ["degraded", "no-in-attempt-reporting"],
    );
  }

  step("3. degraded: a proxy holds the streamed answers back");
  {
    const executor = executorAt({ buffer: true });
    const { worker, queue } = workerOf({ url: executor.url });
    workers.push(worker);
    await runOne(queue);
    show("health", worker.target.remote?.health);
    checkEqual(
      "degraded: buffering",
      [
        worker.target.remote?.health?.state,
        worker.target.remote?.health?.reason,
      ],
      ["degraded", "buffering"],
    );
  }

  step("4. degraded: a canary that takes over half its canaryTimeoutMs");
  {
    const executor = executorAt({ canaryDelayMs: () => 450 });
    const { worker, queue } = workerOf({
      url: executor.url,
      health: { canaryTimeoutMs: 1_000 },
    });
    workers.push(worker);
    await runOne(queue);
    show("health", worker.target.remote?.health);
    checkEqual(
      "degraded: canary-slow, the canary still passed",
      [
        worker.target.remote?.health?.state,
        worker.target.remote?.health?.reason,
        worker.target.remote?.health?.canary?.ok,
      ],
      ["degraded", "canary-slow", true],
    );
  }

  step("5. degraded: a check fails in the canary, and the job waits for it");
  {
    let failing = true;
    const executor = executorAt({
      checks: () => [
        failing
          ? { id: "db", status: "fail", detail: "no connection" }
          : { id: "db", status: "pass" },
      ],
    });
    const from = logs.length;
    const { worker, queue } = workerOf({ url: executor.url });
    workers.push(worker);
    const job = await queue.add("resize", {});
    await waitFor(
      "the canary to be retried",
      () => executor.seen.filter((entry) => entry === "canary").length >= 2,
    );
    show("health", worker.target.remote?.health);
    checkEqual(
      "degraded: canary-failed, the check's detail on the record",
      [
        worker.target.remote?.health?.state,
        worker.target.remote?.health?.reason,
        worker.target.remote?.health?.canary?.detail,
      ],
      ["degraded", "canary-failed", "its check db (no connection) failed"],
    );
    check(
      "no job reached the executor, and the job is not failed",
      !executor.seen.includes("invoke") &&
        (await queue.getJob(job.id))?.state !== "failed",
    );
    const origin = new URL(executor.url).origin;
    show("warn", logged("warn", from)[0]);
    checkEqual(
      "one warning, naming the check",
      logged("warn", from).filter((line) => line.includes("failed its canary")),
      [
        `The remote executor at ${origin} failed its canary: its check db (no connection) failed. It takes no work until a canary passes`,
      ],
    );
    failing = false;
    const done = await settled(queue, job.id, "completed");
    checkEqual(
      "the job ran once the canary passed, on its first attempt",
      done.attemptsMade,
      1,
    );
    check(
      "and an info line says so",
      logged("info", from).includes(
        `The remote executor at ${origin} is healthy again`,
      ),
    );
  }

  step("6. unknown, then not-functionally-probed: canary: false");
  {
    const executor = executorAt({
      checks: () => [{ id: "db", status: "pass" }],
    });
    const blind = workerOf({
      url: executor.url,
      health: { canary: false, readinessIntervalMs: 0 },
    });
    workers.push(blind.worker);
    await runOne(blind.queue);
    show("no readiness question", blind.worker.target.remote?.health);
    checkEqual(
      "unknown: nothing judges the executor",
      blind.worker.target.remote?.health?.state,
      "unknown",
    );
    const asking = workerOf({
      url: executor.url,
      health: { canary: false, readinessIntervalMs: 60_000 },
    });
    workers.push(asking.worker);
    await runOne(asking.queue);
    await waitFor(
      "the readiness answer",
      () => asking.worker.target.remote?.health?.capacity !== undefined,
    );
    show("readiness only", asking.worker.target.remote?.health);
    checkEqual(
      "degraded: not-functionally-probed, with the executor's capacity",
      [
        asking.worker.target.remote?.health?.state,
        asking.worker.target.remote?.health?.reason,
        asking.worker.target.remote?.health?.capacity?.accepting,
      ],
      ["degraded", "not-functionally-probed", true],
    );
  }

  step("7. unhealthy: two periodic canaries failing in a row open the breaker");
  {
    let failing = false;
    const executor = executorAt({
      checks: () => [
        failing
          ? { id: "gpu", status: "fail", detail: "no device" }
          : { id: "gpu", status: "pass" },
      ],
    });
    const { worker, queue, name } = workerOf(
      {
        url: executor.url,
        health: { canaryIntervalMs: 200, readinessIntervalMs: 0 },
      },
      { publish: true },
    );
    workers.push(worker);
    const reasons: string[] = [];
    // The worker publishes on its context's driver; the API's workers
    // channel carries the same events to the jobs UI.
    const unsubscribe = await jobs.driver.subscribe(
      namespace,
      "worker",
      name,
      (event: { type: string; payload: unknown }) => {
        const reason = (event.payload as { reason?: string }).reason;
        if (event.type === "state" && reason?.startsWith("remote ")) {
          reasons.push(reason);
        }
      },
    );
    await runOne(queue);
    failing = true;
    await waitFor(
      "the breaker",
      () => worker.target.remote?.health?.state === "unhealthy",
    );
    show("health", worker.target.remote?.health);
    checkEqual(
      "unhealthy: breaker-open",
      worker.target.remote?.health?.reason,
      "breaker-open",
    );
    // The breaker's probe is a canary, sent when an attempt waits for it.
    failing = false;
    const after = await runOne(queue);
    checkEqual(
      "a job after the breaker ran once its probe passed",
      after.state,
      "completed",
    );
    await waitFor(
      "healthy again",
      () => worker.target.remote?.health?.state === "healthy",
    );
    // The first "remote healthy" came before the canary failed, so wait for
    // one after the breaker opened: a driver that polls (SQLite) delivers it a
    // little after the worker's own state changes.
    await waitFor(
      "the state events",
      () =>
        reasons.lastIndexOf("remote healthy") >
        reasons.indexOf("remote unhealthy (breaker-open)"),
    );
    show("state events", reasons);
    check(
      "the workers channel said degraded, then unhealthy, then healthy",
      reasons.indexOf("remote degraded (canary-failed)") <
        reasons.indexOf("remote unhealthy (breaker-open)") &&
        reasons.lastIndexOf("remote healthy") >
          reasons.indexOf("remote unhealthy (breaker-open)"),
      reasons,
    );
    await unsubscribe();
  }

  step("8. unhealthy at once: a canary that times out");
  {
    const executor = executorAt({ canaryDelayMs: () => 1_500 });
    const from = logs.length;
    const { worker, queue } = workerOf({
      url: executor.url,
      health: { canaryTimeoutMs: 1_000, canaryIntervalMs: 0 },
    });
    workers.push(worker);
    void queue.add("resize", {});
    await waitFor(
      "the breaker",
      () =>
        worker.target.remote?.health?.state === "unhealthy" ||
        logged("error", from).some((line) => line.includes("cannot be used")),
    );
    show("alert", logged("error", from)[0]);
    checkEqual(
      "one canary was enough",
      executor.seen.filter((entry) => entry === "canary").length,
      1,
    );
    check(
      "the alert says it timed out",
      logged("error", from).some((line) => line.includes("timed out")) ||
        logged("warn", from).some((line) =>
          line.includes("no answer within 1000ms"),
        ),
      logs.slice(from),
    );
    await worker.close();
  }

  step("9. canaryIntervalMs: 0 runs the canary only before work starts");
  {
    const executor = executorAt();
    const { worker, queue } = workerOf({
      url: executor.url,
      health: { canaryIntervalMs: 0 },
    });
    workers.push(worker);
    for (let index = 0; index < 3; index += 1) {
      await runOne(queue);
    }
    checkEqual(
      "one canary for three jobs",
      executor.seen.filter((entry) => entry === "canary").length,
      1,
    );
  }

  step("10. no-capacity: the executor says it is not ready");
  {
    let full = true;
    const executor = executorAt({
      checks: () => [
        full
          ? { id: "disk", status: "fail", detail: "full" }
          : { id: "disk", status: "pass" },
      ],
    });
    const from = logs.length;
    const { worker, queue } = workerOf({
      url: executor.url,
      health: { canary: false, readinessIntervalMs: 100 },
    });
    workers.push(worker);
    const job = await queue.add("resize", {});
    await waitFor(
      "not ready",
      () => worker.target.remote?.health?.reason === "no-capacity",
    );
    show("health", worker.target.remote?.health);
    const origin = new URL(executor.url).origin;
    checkEqual(
      "one warning, naming the failing check",
      logged("warn", from).filter((line) => line.includes("not ready")),
      [
        `The remote executor at ${origin} says it is not ready (disk (full) failing): no new attempts go to it until it is`,
      ],
    );
    full = false;
    const done = await settled(queue, job.id, "completed");
    checkEqual(
      "the job ran once it was ready, its wait not counted as a failure",
      [done.attemptsMade, worker.target.remote?.failures],
      [1, 0],
    );
    await executor.handle.drain({ graceMs: 0 });
    await waitFor(
      "the drain",
      () => worker.target.remote?.health?.capacity?.accepting === false,
    );
    show("drained", worker.target.remote?.health);
    checkEqual(
      "a drained executor reads no-capacity, taking no new work",
      [
        worker.target.remote?.health?.reason,
        worker.target.remote?.health?.capacity?.accepting,
      ],
      ["no-capacity", false],
    );
  }

  step("11. probePlatform: the platform's own probe, its secrets redacted");
  {
    const executor = executorAt();
    const platformToken = "platform-token-not-a-real-one";
    const acme = defineComputeProvider<{ fn: string; token: string }>({
      name: "@acme/bun-jobs-provider-probed",
      version: "1.0.0",
      kind: "acme",
      apiVersion: { core: "0.1", execute: "0.2" },
      secrets: ["token"],
      execute: () => ({
        ...exchangeTransport({
          binding: "acme-invoke",
          maxDurationMs: 60_000,
          maxMessageBytes: 1_000_000,
          send: async (request, ctx) =>
            await ctx.fetch(new Request(executor.url, request)),
        }),
        // The platform's own status call: here it says it is throttled, and
        // quotes the token, as a careless API might.
        probe: async () => ({
          ok: false,
          detail: `throttled for token ${platformToken}`,
          latencyMs: 8,
        }),
      }),
    });
    const { worker, queue } = workerOf({
      provider: acme({ fn: "media", token: platformToken }),
      url: executor.url,
      health: { probePlatform: true, readinessIntervalMs: 100 },
    });
    workers.push(worker);
    await runOne(queue);
    await waitFor(
      "the platform's answer",
      () => worker.target.remote?.health?.platform !== undefined,
    );
    const platform = worker.target.remote?.health?.platform;
    show("platform", platform);
    check(
      "remote.health.platform says it is down, without the token",
      platform?.ok === false &&
        platform.detail?.includes("throttled for token") === true &&
        !platform.detail.includes(platformToken),
      platform,
    );
  }

  step("12. what it refuses");
  const refusals: [string, Partial<RemoteEndpointTarget>, string][] = [
    [
      "canaryTimeoutMs of 0",
      { health: { canaryTimeoutMs: 0 } },
      "canaryTimeoutMs",
    ],
    [
      "an unknown health key",
      { health: { canaryEvery: 1 } as never },
      "canaryEvery",
    ],
    [
      "probePlatform without a provider whose facet has probe()",
      { health: { probePlatform: true } },
      "health.probePlatform needs a provider whose execute facet has probe()",
    ],
    [
      "keepaliveMs under a second",
      { heartbeat: { keepaliveMs: 500 } },
      "heartbeat.keepaliveMs",
    ],
    [
      "livenessTimeoutMs under twice the keepalive",
      { heartbeat: { keepaliveMs: 5_000, livenessTimeoutMs: 6_000 } },
      "heartbeat.livenessTimeoutMs (at least 2 × keepaliveMs)",
    ],
    [
      "attemptSilenceMs under twice the keepalive",
      { heartbeat: { keepaliveMs: 5_000, attemptSilenceMs: 6_000 } },
      "heartbeat.attemptSilenceMs (at least 2 × keepaliveMs)",
    ],
    ["sessions of 0", { sessions: 0 }, "sessions"],
    ["sessions over 64", { sessions: 65 }, "sessions"],
  ];
  for (const [label, extra, message] of refusals) {
    const error = thrown(() =>
      jobs.remoteWorker("refused", {
        url: "https://executor.invalid/jobs",
        secret,
        ...extra,
      } as RemoteEndpointTarget),
    );
    show(label, error?.message);
    check(
      `${label}: a ConfigError saying so`,
      error instanceof ConfigError && error.message.includes(message),
      error,
    );
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close()));
  await jobs.purge();
  await jobs.close();
  for (const server of servers) {
    await server.stop(true);
  }
}

summary();
process.exit(process.exitCode ?? 0);
