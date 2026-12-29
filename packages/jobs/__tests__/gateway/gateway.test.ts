/**
 * `createWorkerGateway` end to end: real executors dial a gateway mounted
 * in an application (a `BunHttpAdapter`, and a plain `Bun.serve` through
 * `upgrade()` and `handler`), each queue's executors reach that queue's
 * worker alone, the refusals answer as documented, `/healthz` follows the
 * gateway's state, `requireIsolation` refuses an executor that declares
 * less, and `close()` drains.
 */

import type { Server } from "bun";
import type { WebSocketClientData } from "@bunnery/common";
import {
  BunHttpAdapter,
  BunRouter,
  createTestLogger,
  noopLogger,
} from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { createWorkerGateway } from "../../lib/gateway/index";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote/index";
import { dialWebSocket } from "../../lib/remote/serve/index";
import { testNamespace, waitFor } from "../helpers";
import { gate, SECRET } from "../helpers/remoteExecutor";

setDefaultTimeout(30_000);

const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A jobs context, closed after the test. */
function context(
  logger: ReturnType<typeof createTestLogger>["logger"] = noopLogger,
): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("gw"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanups.push(() => jobs.close());
  return jobs;
}

/** The options a test queue's worker takes. */
const QUEUE = {
  pollInterval: 5,
  maxBlock: 10,
  lockDuration: 5_000,
  concurrency: 4,
  health: { canary: false, readinessIntervalMs: 0 },
} as const;

/** The gateway's one key. */
const KEYS = [{ kid: "test", secret: SECRET }];

/** An executor answering `job` with `<tag> <n>`, whose runs wait until `release()`. */
function executorWith(
  tag: string,
  extra: {
    isolation?: Parameters<typeof createRemoteExecutor>[0]["isolation"];
  } = {},
) {
  const release = gate();
  const runs: string[] = [];
  const logs: { level: string; message: string }[] = [];
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: `${tag}-executor`,
    maxConcurrency: 2,
    onLog: (level, message) => logs.push({ level, message }),
    handlers: {
      job: async (job) => {
        runs.push(job.id);
        await release.promise;
        return `${tag} ${String((job.data as { n?: number }).n)}`;
      },
    },
    ...extra,
  });
  return { executor, runs, logs, release: () => release.open() };
}

/** Dials `url`, and stops the dialler after the test. */
function dial(...args: Parameters<typeof dialWebSocket>) {
  const dialer = dialWebSocket(...args);
  cleanups.push(() => dialer.stop(true));
  return dialer;
}

/** Serves `gateway` on a `BunHttpAdapter` on port 0; returns its origin. */
async function mounted(gateway: ReturnType<typeof createWorkerGateway>) {
  const adapter = new BunHttpAdapter(0, { logger: noopLogger });
  adapter.use(gateway.basePath, gateway.router);
  gateway.attach(adapter);
  const server = await adapter.listen(0);
  cleanups.push(async () => {
    await gateway.close();
    await adapter.close();
  });
  return { origin: `127.0.0.1:${server.port!}`, adapter };
}

/** Waits for job `id` of `queue` to complete; returns it. */
async function completed(jobs: BunJobs, queue: string, id: string) {
  await waitFor(
    async () => (await jobs.queue(queue).getJob(id))?.state === "completed",
    {
      timeout: 10_000,
      message: async () =>
        `job ${id} is ${(await jobs.queue(queue).getJob(id))?.state}`,
    },
  );
  return (await jobs.queue(queue).getJob(id))!;
}

/** Opens a WebSocket and resolves how it ended: opened, or the close. */
function tryUpgrade(
  url: string,
  protocols: string[],
): Promise<{ opened: boolean; code?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, protocols);
    ws.addEventListener("open", () => {
      ws.close();
      resolve({ opened: true });
    });
    ws.addEventListener("close", (event) =>
      resolve({ opened: false, code: event.code }),
    );
  });
}

describe("createWorkerGateway on a router", () => {
  it("routes each queue's executors to that queue's worker alone", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE, media: QUEUE },
    });
    const { origin } = await mounted(gateway);
    const reports = executorWith("reports");
    const media = executorWith("media");
    const reportsDial = dial(reports.executor, {
      url: `ws://${origin}/jobs-gateway/queues/reports`,
    });
    const mediaDial = dial(media.executor, {
      url: `ws://${origin}/jobs-gateway/queues/media`,
    });
    await waitFor(() => reportsDial.connected && mediaDial.connected, {
      timeout: 5_000,
    });
    const a = await jobs.queue("reports").add("job", { n: 1 });
    const b = await jobs.queue("media").add("job", { n: 2 });
    reports.release();
    media.release();
    expect((await completed(jobs, "reports", a.id)).returnValue).toBe(
      "reports 1",
    );
    expect((await completed(jobs, "media", b.id)).returnValue).toBe("media 2");
    expect(reports.runs).toEqual([a.id]);
    expect(media.runs).toEqual([b.id]);
    expect(gateway.info.queues).toEqual({
      reports: { path: "/jobs-gateway/queues/reports", sockets: 1 },
      media: { path: "/jobs-gateway/queues/media", sockets: 1 },
    });
    expect(gateway.info.keys).toEqual(["test"]);
    expect(gateway.info.bindings).toEqual(["ws-reverse"]);
  });

  it("answers /healthz with each queue's sessions, and 503 once closed", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      basePath: "/gw",
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const { origin } = await mounted(gateway);
    const one = executorWith("reports");
    const dialer = dial(one.executor, {
      url: `ws://${origin}/gw/queues/reports`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const healthy = await fetch(`http://${origin}/gw/healthz`);
    expect(healthy.status).toBe(200);
    expect(healthy.headers.get("cache-control")).toBe("no-store");
    expect(await healthy.json()).toEqual({
      status: "ok",
      queues: { reports: { sessions: 1 } },
    });
    await gateway.close();
    const closed = await fetch(`http://${origin}/gw/healthz`);
    expect(closed.status).toBe(503);
    expect(await closed.json()).toEqual({ status: "closed" });
    expect(gateway.info.closed).toBe(true);
  });

  it("refuses what is not an executor's dial: 404, 426, 400 and, once closed, 503", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const { origin } = await mounted(gateway);
    const plain = await fetch(`http://${origin}/jobs-gateway/queues/reports`);
    expect(plain.status).toBe(426);
    expect(plain.headers.get("upgrade")).toBe("websocket");
    expect(await plain.text()).toBe(
      "Executors dial /jobs-gateway/queues/reports over a WebSocket, with the subprotocol bun-jobs.v1",
    );
    const unknown = await fetch(`http://${origin}/jobs-gateway/queues/nope`);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe(
      'The worker gateway serves no queue named "nope"',
    );
    const headers = {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    };
    const unknownUpgrade = await fetch(
      `http://${origin}/jobs-gateway/queues/nope`,
      { headers: { ...headers, "sec-websocket-protocol": "bun-jobs.v1" } },
    );
    expect(unknownUpgrade.status).toBe(404);
    const noProtocol = await fetch(
      `http://${origin}/jobs-gateway/queues/reports`,
      { headers },
    );
    expect(noProtocol.status).toBe(400);
    expect(noProtocol.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
    expect(await noProtocol.json()).toMatchObject({
      type: "urn:bun-jobs:error:VALIDATION",
      status: 400,
      code: "VALIDATION",
      detail:
        "Executors dial this queue over a WebSocket that offers the subprotocol bun-jobs.v1",
    });
    // The control: the same upgrade with the subprotocol opens.
    expect(
      await tryUpgrade(`ws://${origin}/jobs-gateway/queues/reports`, [
        "bun-jobs.v1",
      ]),
    ).toEqual({ opened: true });
    await gateway.close();
    const closed = await fetch(`http://${origin}/jobs-gateway/queues/reports`, {
      headers: { ...headers, "sec-websocket-protocol": "bun-jobs.v1" },
    });
    // The upgrade route is gone, and the router's guard answers.
    expect(closed.status).toBe(503);
    expect(await closed.json()).toMatchObject({
      type: "urn:bun-jobs:error:DRAINING",
      status: 503,
      code: "DRAINING",
      detail: "The worker gateway is closed: dial another host",
    });
  });

  it("refuses an attach it cannot serve", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    cleanups.push(() => gateway.close());
    expect(() => gateway.attach(new BunRouter())).toThrow(
      "attach() needs a router with a BunWebSocket",
    );
    const adapter = new BunHttpAdapter(0, { logger: noopLogger });
    cleanups.push(() => adapter.close());
    gateway.attach({ instance: adapter });
    expect(() => gateway.attach(adapter)).toThrow(
      "attach(): the worker gateway is attached already",
    );
    await gateway.close();
    expect(() => gateway.attach(adapter)).toThrow(
      "attach(): the worker gateway is closed",
    );
  });
});

describe("createWorkerGateway on a plain Bun.serve", () => {
  it("serves executors through upgrade() and handler, and leaves other paths to the host", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const server: Server<WebSocketClientData<never>> = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req, srv) {
        const answer = await gateway.upgrade(req, srv);
        if (answer === undefined) return undefined;
        if (answer !== null) return answer;
        return new Response("the host's own", { status: 200 });
      },
      websocket: gateway.handler,
    });
    cleanups.push(async () => {
      await gateway.close();
      await server.stop(true);
    });
    const origin = `127.0.0.1:${server.port!}`;
    expect(await (await fetch(`http://${origin}/elsewhere`)).text()).toBe(
      "the host's own",
    );
    // A plain GET at a queue path is not an upgrade: the host answers it.
    expect(
      await (
        await fetch(`http://${origin}/jobs-gateway/queues/reports`)
      ).text(),
    ).toBe("the host's own");
    expect(
      await tryUpgrade(`ws://${origin}/jobs-gateway/queues/nope`, [
        "bun-jobs.v1",
      ]),
    ).toMatchObject({ opened: false });
    const one = executorWith("plain");
    const dialer = dial(one.executor, {
      url: `ws://${origin}/jobs-gateway/queues/reports`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const job = await jobs.queue("reports").add("job", { n: 7 });
    one.release();
    expect((await completed(jobs, "reports", job.id)).returnValue).toBe(
      "plain 7",
    );
  });

  it("answers its refusals from upgrade() as Responses", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const upgradeHeaders = {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    };
    const server: Server<WebSocketClientData<never>> = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req, srv) {
        return (
          (await gateway.upgrade(req, srv)) ??
          new Response("the host's own", { status: 200 })
        );
      },
      websocket: gateway.handler,
    });
    cleanups.push(() => server.stop(true));
    const origin = `127.0.0.1:${server.port!}`;
    const unknown = await fetch(`http://${origin}/jobs-gateway/queues/nope`, {
      headers: { ...upgradeHeaders, "sec-websocket-protocol": "bun-jobs.v1" },
    });
    expect(unknown.status).toBe(404);
    const bare = await fetch(`http://${origin}/jobs-gateway/queues/reports`, {
      headers: upgradeHeaders,
    });
    expect(bare.status).toBe(400);
    expect(await bare.json()).toMatchObject({ code: "VALIDATION" });
    await gateway.close();
    await gateway.close();
    const closed = await fetch(`http://${origin}/jobs-gateway/queues/reports`, {
      headers: { ...upgradeHeaders, "sec-websocket-protocol": "bun-jobs.v1" },
    });
    expect(closed.status).toBe(503);
    expect(await closed.json()).toMatchObject({ code: "DRAINING" });
  });
});

describe("requireIsolation", () => {
  it("refuses an executor that declares less, with ISOLATION_REQUIRED, and takes one that declares enough", async () => {
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: {
        reports: {
          ...QUEUE,
          requireIsolation: { boundary: "container", egress: "none" },
        },
      },
    });
    const { origin } = await mounted(gateway);
    const url = `ws://${origin}/jobs-gateway/queues/reports`;
    const bare = executorWith("bare");
    dial(bare.executor, { url });
    const weak = executorWith("weak", {
      isolation: { boundary: "container", perJob: false, egress: "open" },
    });
    dial(weak.executor, { url });
    await waitFor(
      () =>
        bare.logs.some((log) => log.message.includes("ISOLATION_REQUIRED")) &&
        weak.logs.some((log) => log.message.includes("ISOLATION_REQUIRED")),
      { timeout: 5_000 },
    );
    expect(
      bare.logs.find((log) => log.message.includes("ISOLATION_REQUIRED"))
        ?.level,
    ).toBe("warn");
    const refusals = events
      .filter((event) =>
        event.message.includes("was refused (ISOLATION_REQUIRED)"),
      )
      .map((event) =>
        event.message.slice(event.message.indexOf("requireIsolation")),
      );
    expect(refusals).toContain(
      'requireIsolation is not met: the executor lacks a "container" boundary (it declares "none"), egress "none" or stricter (it declares "open"); it declares no isolation, which counts as none',
    );
    expect(refusals).toContain(
      'requireIsolation is not met: the executor lacks egress "none" or stricter (it declares "open")',
    );
    // The queue is named by its host-less address, with no empty authority.
    expect(
      events.find((event) =>
        event.message.includes("was refused (ISOLATION_REQUIRED)"),
      )?.message,
    ).toStartWith(
      "An executor's connection to gateway:/jobs-gateway/queues/reports was refused",
    );
    const strong = executorWith("strong", {
      isolation: { boundary: "microvm", perJob: true, egress: "none" },
    });
    const ok = dial(strong.executor, { url });
    await waitFor(() => ok.connected, { timeout: 5_000 });
    const job = await jobs.queue("reports").add("job", { n: 3 });
    strong.release();
    bare.release();
    weak.release();
    expect((await completed(jobs, "reports", job.id)).returnValue).toBe(
      "strong 3",
    );
    expect(bare.runs).toEqual([]);
    expect(weak.runs).toEqual([]);
    expect(gateway.info.queues.reports?.sockets).toBe(1);
  });

  it("negative control: without requireIsolation the same bare executor is taken", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const { origin } = await mounted(gateway);
    const bare = executorWith("bare");
    const dialer = dial(bare.executor, {
      url: `ws://${origin}/jobs-gateway/queues/reports`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const job = await jobs.queue("reports").add("job", { n: 4 });
    bare.release();
    expect((await completed(jobs, "reports", job.id)).returnValue).toBe(
      "bare 4",
    );
    expect(
      bare.logs.some((log) => log.message.includes("ISOLATION_REQUIRED")),
    ).toBe(false);
  });
});

describe("close()", () => {
  it("lets the attempt in flight finish, then ends the sessions", async () => {
    const jobs = context();
    const gateway = createWorkerGateway({
      jobs,
      keys: KEYS,
      queues: { reports: QUEUE },
    });
    const { origin } = await mounted(gateway);
    const one = executorWith("drain");
    const dialer = dial(one.executor, {
      url: `ws://${origin}/jobs-gateway/queues/reports`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const job = await jobs.queue("reports").add("job", { n: 5 });
    await waitFor(() => one.runs.length === 1, { timeout: 5_000 });
    const closing = gateway.close();
    expect(gateway.info.closed).toBe(true);
    one.release();
    await closing;
    expect((await jobs.queue("reports").getJob(job.id))?.state).toBe(
      "completed",
    );
    await waitFor(() => !dialer.connected, { timeout: 5_000 });
    expect(gateway.info.queues.reports?.sockets).toBe(0);
    await expect(gateway.close()).resolves.toBeUndefined();
  });
});

describe("createWorkerGateway's options", () => {
  const jobsFor = () => context();
  const cases: [string, () => unknown, string][] = [
    [
      "no jobs",
      () =>
        createWorkerGateway({
          keys: KEYS,
          queues: { a: {} },
        } as unknown as Parameters<typeof createWorkerGateway>[0]),
      "createWorkerGateway() needs jobs: the BunJobs whose queues it serves",
    ],
    [
      "no keys",
      () =>
        createWorkerGateway({ jobs: jobsFor(), keys: [], queues: { a: {} } }),
      "createWorkerGateway() needs keys: at least one { kid, secret }",
    ],
    [
      "a short secret",
      () =>
        createWorkerGateway({
          jobs: jobsFor(),
          keys: [{ kid: "k", secret: "short" }],
          queues: { a: {} },
        }),
      'createWorkerGateway(): the secret of key "k" must be at least 32 bytes, as the executors require',
    ],
    [
      "a key id twice",
      () =>
        createWorkerGateway({
          jobs: jobsFor(),
          keys: [...KEYS, ...KEYS],
          queues: { a: {} },
        }),
      'createWorkerGateway(): the key id "test" appears twice in keys',
    ],
    [
      "no queue",
      () => createWorkerGateway({ jobs: jobsFor(), keys: KEYS, queues: {} }),
      "createWorkerGateway() needs queues: at least one queue to serve, by name",
    ],
    [
      "a bad basePath",
      () =>
        createWorkerGateway({
          jobs: jobsFor(),
          basePath: "gw",
          keys: KEYS,
          queues: { a: {} },
        }),
      'createWorkerGateway(): basePath must be a path starting with "/", e.g. "/jobs-gateway"',
    ],
    [
      "a queue option no gateway queue takes",
      () =>
        createWorkerGateway({
          jobs: jobsFor(),
          keys: KEYS,
          queues: {
            a: { url: "https://x.example.com" },
          } as unknown as Parameters<typeof createWorkerGateway>[0]["queues"],
        }),
      "createWorkerGateway(): queues.a does not take url: executors dial the gateway, which needs no executor address",
    ],
    [
      "an unknown requireIsolation boundary",
      () =>
        createWorkerGateway({
          jobs: jobsFor(),
          keys: KEYS,
          queues: {
            a: {
              requireIsolation: "steel" as "vm",
            },
          },
        }),
      "createWorkerGateway(): queues.a.",
    ],
  ];
  for (const [what, make, message] of cases) {
    it(`refuses ${what}`, () => {
      expect(make).toThrow(ConfigError);
      expect(make).toThrow(message);
    });
  }
});
