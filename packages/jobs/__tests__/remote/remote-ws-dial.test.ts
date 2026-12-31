/**
 * `dialWebSocket` end to end: a real executor dials a remote worker that
 * listens over WebSockets (`ws-reverse`), over `ws:` on loopback, `wss:`
 * with a certificate made here, and `ws+unix:`. Sockets are cut through a
 * TCP proxy, so the resume is what a dropped connection gives: inside the
 * worker's window the session resumes and the attempt runs once; past it a
 * new session is opened and the worker asks about the attempt there.
 */

import { getPort, noopLogger } from "@bunnery/common";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote/index";
import { dialWebSocket } from "../../lib/remote/serve/index";
import { testNamespace, waitFor } from "../helpers";
import { gate, SECRET } from "../helpers/remoteExecutor";
import { startTcpProxy } from "../helpers/tcpProxy";

setDefaultTimeout(30_000);

const open: {
  jobs: BunJobs[];
  stops: (() => unknown)[];
} = { jobs: [], stops: [] };

afterEach(async () => {
  for (const stop of open.stops.splice(0).reverse()) {
    await stop();
  }
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  open.jobs = [];
});

let dir = "";
let cert = "";
let key = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "bun-jobs-ws-dial-"));
  const made = Bun.spawnSync([
    "openssl",
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=worker.test",
    "-addext",
    "subjectAltName=DNS:worker.test,IP:127.0.0.1",
    "-keyout",
    join(dir, "key.pem"),
    "-out",
    join(dir, "cert.pem"),
  ]);
  if (made.exitCode === 0) {
    cert = await Bun.file(join(dir, "cert.pem")).text();
    key = await Bun.file(join(dir, "key.pem")).text();
  }
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function context() {
  const jobs = new BunJobs({
    namespace: testNamespace("rwd"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/** A worker listening at `listen`, its run started. */
function listening(
  jobs: BunJobs,
  listen: string | Record<string, unknown>,
  resumeWindowMs?: number,
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      secret: SECRET,
      listen,
      health: { canary: false, readinessIntervalMs: 0 },
      ...(resumeWindowMs === undefined
        ? {}
        : { heartbeat: { resumeWindowMs } }),
    } as never,
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, concurrency: 8 },
  );
  void worker.run();
  return worker;
}

/** An executor whose `resize` waits until `release()`, counting its runs. */
function executorWith(max = 2) {
  const release = gate();
  const runs: string[] = [];
  const logs: { level: string; message: string }[] = [];
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: "media-executor",
    maxConcurrency: max,
    onLog: (level, message) => logs.push({ level, message }),
    handlers: {
      resize: async (job) => {
        runs.push(job.id);
        await release.promise;
        return `resized ${String((job.data as { n?: number }).n)}`;
      },
    },
  });
  return { executor, runs, logs, release: () => release.open() };
}

/** Dials, and stops the dialler after the test. */
function dial(...args: Parameters<typeof dialWebSocket>) {
  const dialer = dialWebSocket(...args);
  open.stops.push(() => dialer.stop(true));
  return dialer;
}

async function completed(jobs: BunJobs, id: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    {
      timeout: 10_000,
      message: async () =>
        `job ${id} is ${(await jobs.queue("media").getJob(id))?.state}`,
    },
  );
  return (await jobs.queue("media").getJob(id))!;
}

/** A loopback `ws:` address on a free port. */
async function loopback(scheme = "ws"): Promise<{ url: string; port: number }> {
  const port = await getPort();
  return { url: `${scheme}://127.0.0.1:${port}/jobs`, port };
}

describe("dialWebSocket: an executor dialling a listening worker", () => {
  it("runs the worker's jobs over ws: on loopback", async () => {
    const jobs = context();
    const { url } = await loopback();
    const worker = listening(jobs, url);
    const { executor, release } = executorWith();
    const dialer = dial(executor, { url });
    expect(dialer.url.href).toBe(url);
    const job = await jobs.queue("media").add("resize", { n: 1 });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    expect(dialer.sessions).toBe(1);
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 1");
    expect(worker.target.remote?.binding).toBe("ws-reverse");
    expect(worker.target.remote?.sessions?.open).toBe(1);
  });

  it.skipIf(process.platform === "win32")(
    "runs them over wss: with the worker's certificate trusted, and not without it (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the wss: case is skipped");
        return;
      }
      const jobs = context();
      const { url } = await loopback("wss");
      listening(jobs, { url, tls: { cert, key } });
      const untrusting = executorWith();
      const refused = dial(untrusting.executor, { url });
      const { executor, release } = executorWith();
      const dialer = dial(executor, { url, tls: { ca: cert } });
      const job = await jobs.queue("media").add("resize", { n: 2 });
      await waitFor(() => dialer.connected, { timeout: 5_000 });
      release();
      untrusting.release();
      expect((await completed(jobs, job.id)).returnValue).toBe("resized 2");
      expect(refused.connected, "a certificate it does not trust").toBe(false);
      expect(
        untrusting.logs.some((log) => log.message.includes("could not reach")),
      ).toBe(true);
    },
  );

  it.skipIf(process.platform === "win32")(
    "runs them over ws+unix:",
    async () => {
      const jobs = context();
      const url = `ws+unix://${join(dir, `worker-${Date.now()}.sock`)}`;
      listening(jobs, url);
      const { executor, release } = executorWith();
      const dialer = dial(executor, { url });
      const job = await jobs.queue("media").add("resize", { n: 3 });
      await waitFor(() => dialer.connected, { timeout: 5_000 });
      release();
      expect((await completed(jobs, job.id)).returnValue).toBe("resized 3");
    },
  );

  it("resumes a session whose socket was cut, and the attempt runs once", async () => {
    const jobs = context();
    const { url, port } = await loopback();
    const worker = listening(jobs, url);
    const proxy = startTcpProxy("127.0.0.1", port);
    open.stops.push(() => proxy.stop());
    const { executor, runs, release } = executorWith();
    const dialer = dial(executor, {
      url: `ws://127.0.0.1:${proxy.port}/jobs`,
    });
    const job = await jobs.queue("media").add("resize", { n: 4 });
    await waitFor(() => runs.length === 1, { timeout: 5_000 });
    proxy.cut();
    await waitFor(() => !dialer.connected, { timeout: 5_000 });
    await Bun.sleep(300);
    proxy.restore();
    await waitFor(() => dialer.connected, { timeout: 10_000 });
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 4");
    expect(runs, "the attempt ran once").toEqual([job.id]);
    expect(worker.target.remote?.sessions?.resumed).toBe(1);
  });

  it("resumes at the worker's own address while the shared one is down", async () => {
    const jobs = context();
    const { url, port } = await loopback();
    const worker = listening(jobs, { url, advertise: url });
    const proxy = startTcpProxy("127.0.0.1", port);
    open.stops.push(() => proxy.stop());
    const { executor, runs, release } = executorWith();
    const dialer = dial(executor, {
      url: `ws://127.0.0.1:${proxy.port}/jobs`,
    });
    const job = await jobs.queue("media").add("resize", { n: 5 });
    await waitFor(() => runs.length === 1, { timeout: 5_000 });
    // The shared address stays down: only the worker's own reaches it.
    proxy.cut();
    await waitFor(() => !dialer.connected, { timeout: 5_000 });
    await waitFor(() => dialer.connected, { timeout: 10_000 });
    release();
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 5");
    expect(worker.target.remote?.sessions?.resumed).toBe(1);
  });

  it("opens a new session past the worker's resume window, and the worker asks about the attempt there", async () => {
    const jobs = context();
    const { url, port } = await loopback();
    const worker = listening(jobs, url, 1_000);
    const proxy = startTcpProxy("127.0.0.1", port);
    open.stops.push(() => proxy.stop());
    const { executor, runs, release } = executorWith();
    const dialer = dial(executor, {
      url: `ws://127.0.0.1:${proxy.port}/jobs`,
    });
    const job = await jobs.queue("media").add("resize", { n: 6 });
    await waitFor(() => runs.length === 1, { timeout: 5_000 });
    proxy.cut();
    await Bun.sleep(1_600);
    release();
    await Bun.sleep(50);
    proxy.restore();
    await waitFor(() => dialer.connected, { timeout: 10_000 });
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 6");
    expect(runs, "the attempt ran once").toEqual([job.id]);
    expect(worker.target.remote?.sessions?.resumed ?? 0).toBe(0);
  });

  it("is refused with 4403 EXECUTOR_UNKNOWN by a worker that does not accept its name", async () => {
    const jobs = context();
    const { url } = await loopback();
    listening(jobs, { url, executors: ["media-executor"] });
    const intruder = executorWith();
    const refused = dial(intruder.executor, { url, name: "intruder" });
    await waitFor(
      () =>
        intruder.logs.some((log) => log.message.includes("EXECUTOR_UNKNOWN")),
      { timeout: 5_000 },
    );
    expect(refused.connected).toBe(false);
    // The control: the executor's own name is let in.
    const named = executorWith();
    const accepted = dial(named.executor, { url });
    await waitFor(() => accepted.connected, { timeout: 5_000 });
  });

  it("counts capacity once per executor across its sessions", async () => {
    const jobs = context();
    const { url } = await loopback();
    listening(jobs, url);
    const { executor, runs, release } = executorWith(2);
    const dialer = dial(executor, { url, sessions: 3 });
    await waitFor(() => dialer.sessions === 3, { timeout: 5_000 });
    const ids = (
      await Promise.all(
        [1, 2, 3, 4, 5].map((n) => jobs.queue("media").add("resize", { n })),
      )
    ).map((job) => job.id);
    await waitFor(() => runs.length === 2, { timeout: 5_000 });
    await Bun.sleep(250);
    expect(runs, "its two free slots, not six").toHaveLength(2);
    release();
    for (const id of ids) {
      await completed(jobs, id);
    }
  });

  it("drains on stop: the attempt finishes and is delivered, then the socket closes", async () => {
    const jobs = context();
    const { url } = await loopback();
    const worker = listening(jobs, url);
    const { executor, runs, release } = executorWith();
    const dialer = dial(executor, { url });
    const job = await jobs.queue("media").add("resize", { n: 7 });
    await waitFor(() => runs.length === 1, { timeout: 5_000 });
    let stopped = false;
    const stopping = dialer.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(150);
    expect(stopped, "waits for the attempt").toBe(false);
    release();
    await stopping;
    expect(dialer.connected).toBe(false);
    expect((await completed(jobs, job.id)).returnValue).toBe("resized 7");
    await waitFor(() => worker.target.remote?.sessions?.open === 0, {
      timeout: 3_000,
    });
  });

  it("refuses unusable options before dialling", () => {
    const { executor } = executorWith();
    expect(() =>
      dialWebSocket(executor, { url: "ws://10.0.0.5/jobs" }),
    ).toThrow(/url must be wss: unless it is a loopback address/);
    expect(() =>
      dialWebSocket(executor, { url: "https://jobs.example.com" }),
    ).toThrow(/url must be wss:/);
    expect(() =>
      dialWebSocket(executor, {
        url: "ws://127.0.0.1:1/jobs",
        tls: { ca: "pem" },
      }),
    ).toThrow(/tls is for a wss: url/);
    expect(() =>
      dialWebSocket(executor, {
        url: "wss://jobs.example.com",
        headers: { "Sec-WebSocket-Protocol": "x" },
      }),
    ).toThrow(/headers cannot set sec-websocket-protocol/);
    expect(() =>
      dialWebSocket(executor, { url: "wss://jobs.example.com", sessions: 65 }),
    ).toThrow(/sessions must be a whole number from 1 to 64/);
    expect(() =>
      dialWebSocket(executor, {
        url: "wss://jobs.example.com",
        port: 1,
      } as never),
    ).toThrow(/dialWebSocket\(\) does not take port/);
    expect(() =>
      dialWebSocket((() => {}) as never, { url: "wss://jobs.example.com" }),
    ).toThrow(/the first argument is the executor/);
  });
});
