/**
 * The WebSocket binding end to end: `serveWebSocket` in front of a real
 * `createRemoteExecutor()`, and a remote worker reaching it with a plain
 * `ws:` url, with `wsExecute`, and over a Unix socket. The upgrade is
 * signed and refused when it is not; a socket the server cuts is resumed;
 * each ending has its close code.
 */

import type { RemoteExecutor } from "../../lib/remote";
import type { RemoteWebSocketServer } from "../../lib/remote/serve";
import type { Logger } from "@bunnery/common";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import type { ExecuteOpenContext } from "../../lib/provider/execute";
import { ProviderError } from "../../lib/provider/index";
import { wsExecute } from "../../lib/providers/ws";
import { wsFacet, wssServerNameProblem } from "../../lib/providers/ws/facet";
import {
  WS_CLOSE,
  wsCloseCode,
  wsCloseReason,
} from "../../lib/providers/ws/protocol";
import { createRemoteExecutor, signEnvelope } from "../../lib/remote";
import { serveWebSocket } from "../../lib/remote/serve";
import { ConfigError } from "../../lib/shared/errors";
import { testNamespace, waitFor } from "../helpers";
import { SECRET, WRONG_SECRET } from "../helpers/remoteExecutor";

const opened: {
  jobs: BunJobs[];
  servers: RemoteWebSocketServer[];
  dirs: string[];
} = { jobs: [], servers: [], dirs: [] };

afterEach(async () => {
  await Promise.all(opened.jobs.map((jobs) => jobs.close()));
  await Promise.all(opened.servers.map((server) => server.stop(true)));
  for (const dir of opened.dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  opened.jobs = [];
  opened.servers = [];
  opened.dirs = [];
});

/** A context on a memory driver, closed after the test. */
function context(logger: Logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rws"),
    driver: new MemoryDriver(),
    logger,
  });
  opened.jobs.push(jobs);
  return jobs;
}

/** The handler's controls: how often it ran, and a gate it waits on. */
interface Gate {
  /** Handler starts. */
  runs: number;
  /** Resolves the running handler. */
  open: () => void;
  /** What it waits on. */
  wait: Promise<void>;
}

/** An executor whose `resize` handler can be held at a gate. */
function executorOf(gate?: Gate): RemoteExecutor {
  return createRemoteExecutor({
    secret: SECRET,
    handlers: {
      resize: async (job) => {
        if (gate !== undefined) {
          gate.runs += 1;
          await gate.wait;
        }
        return { width: (job.data as { width: number }).width };
      },
    },
  });
}

/** A gate, closed. */
function gateOf(): Gate {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { runs: 0, open: resolve, wait: promise };
}

/** Serves `executor` on loopback, stopped after the test. */
function serve(
  executor: RemoteExecutor,
  options: Parameters<typeof serveWebSocket>[1] = {},
): RemoteWebSocketServer {
  const server = serveWebSocket(executor, {
    port: 0,
    hostname: "127.0.0.1",
    path: "/bun-jobs",
    ...options,
  });
  opened.servers.push(server);
  return server;
}

/** The stored record of a job, once it reaches `state`. */
async function settles(jobs: BunJobs, id: string, state: string) {
  const read = async () => (await jobs.queue("media").getJob(id))!;
  await waitFor(async () => (await read())?.state === state, {
    timeout: 15_000,
    message: async () =>
      `job ${id} never reached ${state}: ${JSON.stringify(await read())}`,
  });
  return await read();
}

/** A remote worker for `media`, its health probes off. */
function workerOf(jobs: BunJobs, target: Record<string, unknown>) {
  const worker = jobs.remoteWorker(
    "media",
    {
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000 },
      ...target,
    },
    { pollInterval: 5, maxBlock: 10 },
  );
  void worker.run();
  return worker;
}

/** The signed headers of an upgrade, as the worker sends them. */
async function signedHeaders(secret = SECRET): Promise<Record<string, string>> {
  const id = `op-${crypto.randomUUID()}`;
  return {
    "bun-jobs-protocol": "1",
    "bun-jobs-id": id,
    "bun-jobs-signature": await signEnvelope(null, {
      direction: "request",
      secret,
      id,
    }),
  };
}

/** Dials `url` by hand: how the socket opened or why it did not, and how it closed. */
async function dial(
  url: string,
  headers: Record<string, string>,
  protocols: string[] = ["bun-jobs.v1"],
  then: (ws: WebSocket) => void = () => {},
): Promise<{ opened: boolean; error?: string; code: number; reason: string }> {
  const ws = new WebSocket(url, { headers, protocols } as unknown as string[]);
  let opened = false;
  let error: string | undefined;
  return await new Promise((resolve) => {
    ws.addEventListener("open", () => {
      opened = true;
      then(ws);
    });
    ws.addEventListener("error", (event) => {
      error = (event as ErrorEvent).message;
    });
    ws.addEventListener("close", (event) => {
      resolve({
        opened,
        ...(error === undefined ? {} : { error }),
        code: event.code,
        reason: event.reason,
      });
    });
  });
}

/**
 * The status an upgrade request is answered with, sent with `fetch`: the
 * WebSocket client's own error names it only on newer Buns.
 */
async function upgradeStatus(
  url: URL,
  headers: Record<string, string>,
  protocol = "bun-jobs.v1",
): Promise<number> {
  const http = new URL(url.href.replace(/^ws/, "http"));
  const response = await fetch(http, {
    headers: {
      ...headers,
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      "sec-websocket-protocol": protocol,
    },
  });
  await response.body?.cancel();
  return response.status;
}

/** The problem code an upgrade is refused with. */
async function upgradeCode(
  url: URL,
  headers: Record<string, string>,
): Promise<unknown> {
  const response = await fetch(new URL(url.href.replace(/^ws/, "http")), {
    headers: {
      ...headers,
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      "sec-websocket-protocol": "bun-jobs.v1",
    },
  });
  return ((await response.json()) as { code?: unknown }).code;
}

describe("a remote worker over WebSockets", () => {
  it("runs a job with a plain ws: url, on a session the record names", async () => {
    const server = serve(executorOf());
    const jobs = context();
    const worker = workerOf(jobs, { url: server.url.href });
    const job = await jobs.queue("media").add("resize", { width: 640 });
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 640 });
    expect(worker.target.remote?.sessions).toEqual({
      open: 1,
      resumed: 0,
      lost: 0,
    });
  });

  it("runs a job through wsExecute, and over a Unix socket", async () => {
    const tcp = serve(executorOf());
    const jobs = context();
    workerOf(jobs, { provider: wsExecute({ url: tcp.url.href }) });
    const first = await jobs.queue("media").add("resize", { width: 320 });
    expect((await settles(jobs, first.id, "completed")).returnValue).toEqual({
      width: 320,
    });

    const dir = mkdtempSync(join(tmpdir(), "rws-"));
    opened.dirs.push(dir);
    const unix = serve(executorOf(), { unix: join(dir, "executor.sock") });
    expect(unix.url.protocol).toBe("ws+unix:");
    expect(unix.port).toBeUndefined();
    const local = context();
    workerOf(local, { url: unix.url.href });
    const second = await local.queue("media").add("resize", { width: 160 });
    expect((await settles(local, second.id, "completed")).returnValue).toEqual({
      width: 160,
    });
  });

  it("opens the breaker at once when the upgrade's signature is refused, naming why, on a port and on a Unix socket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rws-key-"));
    opened.dirs.push(dir);
    const tcp = serve(executorOf());
    const unix = serve(executorOf(), { unix: join(dir, "media.sock") });
    for (const url of [tcp.url.href, unix.url.href]) {
      const { logger, events } = createTestLogger();
      const jobs = context(logger);
      const worker = workerOf(jobs, { url, secret: WRONG_SECRET });
      const job = await jobs.queue("media").add("resize", { width: 1 });
      await waitFor(() => events.some((event) => event.level === "error"), {
        timeout: 5_000,
      });
      const alert = events.find((event) => event.level === "error")!.message;
      expect(alert).toContain("cannot be used");
      expect(alert).toContain(
        "refused the WebSocket upgrade (SIGNATURE_INVALID)",
      );
      expect(alert).toContain("do not share the key");
      // One refusal opened it: not five failures to connect in a row.
      expect(alert).not.toContain("in a row");
      expect((await jobs.queue("media").getJob(job.id))?.state).toBe("active");
      // Its attempt waits in its claim behind the breaker: not waited for.
      await worker.close({ force: true });
    }
  });

  it("refuses a job over the server's maxMessageBytes itself, before Bun would close the socket for it", async () => {
    const server = serve(executorOf(), { maxMessageBytes: 65_536 });
    const jobs = context();
    const worker = workerOf(jobs, { url: server.url.href });
    const big = await jobs.queue("media").add("resize", {
      width: 1,
      pad: "x".repeat(100_000),
    });
    const small = await jobs.queue("media").add("resize", { width: 2 });
    const refused = await settles(jobs, big.id, "dead");
    expect(JSON.stringify(refused)).toContain("TOO_LARGE");
    expect((await settles(jobs, small.id, "completed")).returnValue).toEqual({
      width: 2,
    });
    // The socket was never closed for it.
    expect(worker.target.remote?.sessions).toEqual({
      open: 1,
      resumed: 0,
      lost: 0,
    });
  });

  it("resumes a session the server cut, on a new socket to the same executor", async () => {
    const gate = gateOf();
    const executor = executorOf(gate);
    const first = serve(executor);
    const port = first.port!;
    const jobs = context();
    const worker = workerOf(jobs, { url: first.url.href });
    const job = await jobs.queue("media").add("resize", { width: 800 });
    await waitFor(() => gate.runs === 1, { timeout: 10_000 });
    // Every socket cut; then the same executor listens again on the port.
    await first.stop(true);
    opened.servers = opened.servers.filter((server) => server !== first);
    serve(executor, { port });
    gate.open();
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 800 });
    expect(gate.runs).toBe(1);
    expect(worker.target.remote?.sessions).toMatchObject({
      resumed: 1,
      lost: 0,
    });
  }, 30_000);
});

describe("serveWebSocket's upgrade", () => {
  it("opens a signed upgrade offering bun-jobs.v1, and refuses an unsigned, a wrongly signed or a replayed one with 401", async () => {
    const server = serve(executorOf());
    const url = server.url.href;
    const headers = await signedHeaders();
    // The control: signed, it opens (and closes for want of a hello).
    expect(
      (await dial(url, headers, undefined, (ws) => ws.close())).opened,
    ).toBe(true);
    // Replayed, unsigned, wrongly signed: refused before any socket opens.
    expect((await dial(url, headers)).opened).toBe(false);
    expect(await upgradeStatus(server.url, headers)).toBe(401);
    expect(await upgradeStatus(server.url, {})).toBe(401);
    expect(
      await upgradeStatus(server.url, await signedHeaders(WRONG_SECRET)),
    ).toBe(401);
    expect((await dial(url, {})).opened).toBe(false);
    // Each refusal names its reason, as a refused signed GET does.
    expect(await upgradeCode(server.url, headers)).toBe("REPLAYED");
    expect(await upgradeCode(server.url, {})).toBe("SIGNATURE_MISSING");
    expect(
      await upgradeCode(server.url, await signedHeaders(WRONG_SECRET)),
    ).toBe("SIGNATURE_INVALID");
  });

  it("refuses an upgrade without the subprotocol, or to another path", async () => {
    const server = serve(executorOf());
    expect(await upgradeStatus(server.url, await signedHeaders(), "chat")).toBe(
      400,
    );
    expect(
      (await dial(server.url.href, await signedHeaders(), ["chat"])).opened,
    ).toBe(false);
    expect(
      await upgradeStatus(
        new URL("/elsewhere", server.url),
        await signedHeaders(),
      ),
    ).toBe(404);
  });

  it("answers the probes, and 426 to a plain request at the mount", async () => {
    const server = serve(executorOf());
    const http = `http://127.0.0.1:${server.port}`;
    expect((await fetch(`${http}/healthz`)).status).toBe(200);
    expect((await fetch(`${http}/bun-jobs/readyz`)).status).toBe(200);
    const plain = await fetch(`${http}/bun-jobs`);
    expect(plain.status).toBe(426);
    expect(plain.headers.get("upgrade")).toBe("websocket");
    expect((await fetch(`${http}/nowhere`)).status).toBe(404);
  });

  it("closes a socket that sends a binary message with 4400", async () => {
    const server = serve(executorOf());
    const closed = await dial(
      server.url.href,
      await signedHeaders(),
      undefined,
      (ws) => ws.send(new Uint8Array([1, 2, 3])),
    );
    expect(closed.opened).toBe(true);
    expect(closed.code).toBe(4400);
  });

  it("closes the sockets with 4503 when it stops gracefully", async () => {
    const server = serve(executorOf());
    const jobs = context();
    const worker = workerOf(jobs, { url: server.url.href });
    const job = await jobs.queue("media").add("resize", { width: 1 });
    await settles(jobs, job.id, "completed");
    const { promise, resolve } = Promise.withResolvers<number>();
    // A second, hand-made socket sees the draining close itself.
    void dial(server.url.href, await signedHeaders(), undefined).then(
      (closed) => resolve(closed.code),
    );
    await Bun.sleep(50);
    await server.stop();
    opened.servers = [];
    // Its hello had not come, so no session ended it: the stop did.
    expect(await promise).toBe(WS_CLOSE.draining);
    await waitFor(() => worker.target.remote?.sessions?.open === 0, {
      timeout: 10_000,
    });
  });
});

describe("the close codes", () => {
  it("maps each ending to its code", () => {
    expect(wsCloseCode(undefined)).toBe(1000);
    expect(wsCloseCode("COMPLETE")).toBe(1000);
    expect(wsCloseCode("SIGNATURE_INVALID")).toBe(4401);
    expect(wsCloseCode("REPLAYED")).toBe(4401);
    expect(wsCloseCode("LIVENESS")).toBe(4408);
    expect(wsCloseCode("SUPERSEDED")).toBe(4409);
    expect(wsCloseCode("FRAME_TOO_LARGE")).toBe(4413);
    expect(wsCloseCode("BUSY")).toBe(4429);
    expect(wsCloseCode("DRAINING")).toBe(4503);
    expect(wsCloseCode("SEQUENCE_GAP")).toBe(4400);
    expect(wsCloseReason("é".repeat(100))).toHaveLength(61);
  });
});

describe("the options", () => {
  it("refuses what it cannot serve or reach", () => {
    const executor = executorOf();
    const refused = (make: () => unknown): string => {
      try {
        make();
        return "accepted";
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
    };
    expect(
      refused(() => serveWebSocket(executor, { port: 0, maxMessageBytes: 10 })),
    ).toContain("maxMessageBytes must be a whole number from 65536");
    expect(
      refused(() =>
        serveWebSocket(executor, { port: 0, maxBufferedBytes: 2 ** 40 }),
      ),
    ).toContain("maxBufferedBytes must be a whole number from 16384");
    expect(
      refused(() =>
        serveWebSocket(
          (async () => new Response(null)) as unknown as RemoteExecutor,
          { port: 0 },
        ),
      ),
    ).toContain("the executor createRemoteExecutor() returns");

    const jobs = context();
    const target = (url: string) => () =>
      jobs.remoteWorker("media", { url, secret: SECRET });
    expect(refused(target("ws://media.example.com/jobs"))).toContain(
      "url must be wss: unless it is a loopback address",
    );
    expect(refused(target("ftp://media.example.com/jobs"))).toBe(
      'target { kind: "endpoint" } url must be https:, wss:, tcp+tls: or tcp: (or http: or ws: to a loopback address), or ws+unix: or unix: for a Unix socket, not ftp:',
    );
    expect(refused(target("ws+unix:///"))).toContain(
      "url must name the socket's path",
    );
    expect(refused(target("wss://media.example.com/jobs"))).toBe("accepted");
    expect(
      refused(() => wsExecute({ url: "https://media.example.com/jobs" })),
    ).toContain("url must be wss:");
    expect(
      refused(() =>
        wsExecute({
          url: "wss://media.example.com/jobs",
          headers: { "sec-websocket-protocol": "x" },
        }),
      ),
    ).toContain("headers cannot set sec-websocket-protocol");
    expect(
      refused(() =>
        wsExecute({ url: "wss://media.example.com/jobs", maxBufferedBytes: 1 }),
      ),
    ).toContain("maxBufferedBytes must be a whole number from 16384");
  });
});

describe("tls.serverName on a wss: url", () => {
  // Bun 1.4.2 and 1.4.3's WebSocket client ignores serverName and checks
  // the URL's host: docs/bun-bugs/websocket-ignores-tls-server-name.md.
  const PROBLEM = wssServerNameProblem();

  it("is refused below Bun 1.4.4, by the version and not a probe", () => {
    expect(wssServerNameProblem("1.4.2")).toBe(
      "tls.serverName on a wss: url needs Bun 1.4.4 or later, whose WebSocket client checks the executor's certificate against it, and this is Bun 1.4.2",
    );
    expect(wssServerNameProblem("1.4.3")).toContain("this is Bun 1.4.3");
    expect(wssServerNameProblem("1.4.3-canary.2+abc")).toContain(
      "1.4.3-canary.2+abc",
    );
    // The controls: the releases that check the name.
    expect(wssServerNameProblem("1.4.4")).toBeUndefined();
    expect(wssServerNameProblem("1.4.5-canary.1+abc")).toBeUndefined();
    expect(wssServerNameProblem("1.5.0")).toBeUndefined();
  });

  it("a target with it is refused at setup on such a Bun, and accepted on a later one; without it, or on https:, always accepted", () => {
    const jobs = context();
    const outcome = (url: string, serverName?: string): string => {
      try {
        jobs.remoteWorker(`media-${Math.random()}`, {
          url,
          secret: SECRET,
          tls: serverName === undefined ? { ca: "x" } : { serverName },
        });
        return "accepted";
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
    };
    expect(outcome("wss://10.0.0.5/jobs", "media.internal")).toBe(
      PROBLEM === undefined
        ? "accepted"
        : `target { kind: "endpoint" } ${PROBLEM}`,
    );
    expect(outcome("wss://10.0.0.5/jobs")).toBe("accepted");
    expect(outcome("https://10.0.0.5/jobs", "media.internal")).toBe("accepted");
  });

  it.if(PROBLEM !== undefined)(
    "a url a provider located is refused when the socket opens, as misconfigured",
    async () => {
      const facet = wsFacet({ url: new URL("wss://10.0.0.5/jobs") });
      const ctx = {
        kind: "job",
        endpoint: { url: "wss://10.0.0.5/jobs" },
        headers: {},
        tls: { serverName: "media.internal" },
        signal: new AbortController().signal,
      } as unknown as ExecuteOpenContext;
      const error = await facet.open!(ctx).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ kind: "misconfigured", message: PROBLEM });
    },
  );
});
