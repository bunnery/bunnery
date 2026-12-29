/**
 * A remote worker behind what real paths do to its traffic, on loopback:
 * a proxy that buffers streamed answers (whole, or in blocks, as nginx or a
 * CDN does), and a load balancer that cuts a connection idle for too long.
 * Each case has a control on a clean path, or a setting that differs only in
 * what the fault meets.
 */
import type { LogEvent } from "@bunnery/common";
import type { RemoteJobHandler } from "../../lib/remote";
import type { HttpProxy } from "../helpers/faultProxies";
import { createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import {
  bufferingHttpProxy,
  idleCuttingProxy,
  interceptingHttpProxy,
} from "../helpers/faultProxies";
import { SECRET } from "../helpers/remoteExecutor";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

const KEEPALIVE = 1_000;

/** The reference executor on a server that records each invoke's `accept`. */
function executor(handlers: Record<string, RemoteJobHandler>) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "proxied-executor",
    heartbeatMs: KEEPALIVE,
  });
  /** The `accept` header of each invoke, in order. */
  const accepts: string[] = [];
  /** Each POST's `op`, and an invoke's job names, in order. */
  const ops: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(request) {
      if (request.method === "POST") {
        const body = (await request
          .clone()
          .json()
          .catch(() => ({}))) as { op?: string; jobs?: { name?: string }[] };
        ops.push(
          body.op === "invoke"
            ? `invoke ${body.jobs?.map((entry) => entry.name).join(",")}`
            : (body.op ?? ""),
        );
        if (body.op === "invoke") {
          accepts.push(request.headers.get("accept") ?? "");
        }
      }
      return await handle(request);
    },
  });
  cleanups.push(() => server.stop(true));
  return { server, origin: `http://127.0.0.1:${server.port}`, accepts, ops };
}

/** A proxy, stopped after the test. */
function proxied(proxy: HttpProxy): string {
  cleanups.push(() => proxy.stop());
  return `${proxy.origin}/jobs`;
}

/** A context and a running remote worker of `media` at `url`. */
function worker(
  url: string,
  options: { binding?: "http" | "http-stream"; canary?: boolean } = {},
) {
  const { logger, events } = createTestLogger();
  const jobs = new BunJobs({
    namespace: testNamespace("proxied"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanups.push(() => jobs.close());
  const remote = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      ...(options.binding === undefined ? {} : { binding: options.binding }),
      heartbeat: {
        keepaliveMs: KEEPALIVE,
        livenessTimeoutMs: KEEPALIVE * 2,
        attemptSilenceMs: KEEPALIVE * 2,
      },
      transportRetry: { attempts: 3, maxDelay: 50 },
      health: { canary: options.canary ?? true, readinessIntervalMs: 0 },
    },
    { pollInterval: 10, maxBlock: 20, lockDuration: 30_000 },
  );
  void remote.run();
  return { jobs, events };
}

/** Waits for a job to complete, and returns its record. */
async function completes(jobs: BunJobs, id: string, timeout = 10_000) {
  const queue = jobs.queue("media");
  await waitFor(async () => (await queue.getJob(id))?.state === "completed", {
    timeout,
    message: async () =>
      `job never completed: ${JSON.stringify(await queue.getJob(id))}`,
  });
  return (await queue.getJob(id))!;
}

/** Whether the log says the path holds streamed answers back. */
function heldBack(events: readonly LogEvent[]): boolean {
  return events.some(
    (event) =>
      event.level === "warn" &&
      event.message.includes("holds its streamed answers back"),
  );
}

/** A handler that counts its runs and takes `ms`, or `data.ms`. */
function counted(ms: number) {
  const runs = new Map<string, number>();
  const handler: RemoteJobHandler = async (job) => {
    runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
    const wait = (job.data as { ms?: number } | null)?.ms ?? ms;
    await Bun.sleep(wait);
    return { ran: runs.get(job.id) };
  };
  return { handler, runs };
}

describe("a proxy that buffers streamed answers", () => {
  it("whole: found by the probe, said once, and the worker asks for answers at the end", async () => {
    const { handler, runs } = counted(50);
    const real = executor({ resize: handler });
    const url = proxied(bufferingHttpProxy(real.origin, { mode: "hold" }));
    const { jobs, events } = worker(url);
    const job = await jobs.queue("media").add("resize", {});
    const record = await completes(jobs, job.id);
    expect(record.returnValue).toEqual({ ran: 1 });
    expect(runs.get(job.id)).toBe(1);
    expect(heldBack(events)).toBe(true);
    // The job's own invoke came after the probe, and asked for one answer.
    expect(real.accepts.at(-1)).not.toContain("text/event-stream");
  });

  it("in blocks larger than the probe: found the same way", async () => {
    const { handler } = counted(50);
    const real = executor({ resize: handler });
    const url = proxied(
      bufferingHttpProxy(real.origin, { mode: "blocks", blockBytes: 65_536 }),
    );
    const { jobs, events } = worker(url);
    const job = await jobs.queue("media").add("resize", {});
    await completes(jobs, job.id);
    expect(heldBack(events)).toBe(true);
    expect(real.accepts.at(-1)).not.toContain("text/event-stream");
  });

  it("the control: blocks of one byte pass the stream on live, and it keeps streaming", async () => {
    const { handler } = counted(50);
    const real = executor({ resize: handler });
    const url = proxied(
      bufferingHttpProxy(real.origin, { mode: "blocks", blockBytes: 1 }),
    );
    const { jobs, events } = worker(url);
    const job = await jobs.queue("media").add("resize", {});
    await completes(jobs, job.id);
    expect(heldBack(events)).toBe(false);
    expect(real.accepts.at(-1)).toContain("text/event-stream");
  });

  it("the control: a clean proxy keeps the stream", async () => {
    const { handler } = counted(50);
    const real = executor({ resize: handler });
    const url = proxied(interceptingHttpProxy(real.origin));
    const { jobs, events } = worker(url);
    const job = await jobs.queue("media").add("resize", {});
    await completes(jobs, job.id);
    expect(heldBack(events)).toBe(false);
    expect(real.accepts.at(-1)).toContain("text/event-stream");
  });

  it('with binding "http-stream": streams on, and a job longer than the liveness timeout is not cut', async () => {
    const { handler, runs } = counted(50);
    const real = executor({ resize: handler });
    // Blocks, so the answer's head passes at once and its frames do not: a
    // whole-body hold would keep the head back too, and no stream would start.
    const url = proxied(
      bufferingHttpProxy(real.origin, { mode: "blocks", blockBytes: 65_536 }),
    );
    const { jobs, events } = worker(url, { binding: "http-stream" });
    // Three liveness timeouts long: no frame arrives until it ends.
    const job = await jobs
      .queue("media")
      .add("resize", { ms: KEEPALIVE * 6 }, { attempts: 1 });
    const record = await completes(jobs, job.id, 20_000);
    expect(record.returnValue).toEqual({ ran: 1 });
    expect(record.attemptsMade).toBe(1);
    expect(runs.get(job.id)).toBe(1);
    expect(heldBack(events)).toBe(true);
    expect(real.accepts.at(-1)).toContain("text/event-stream");
    // One invoke, and asked about once: by the accept check, whose frame is
    // held back too. A silence taken for a cut asks again, and again.
    expect(
      real.ops.filter((op) => op === "invoke resize"),
      JSON.stringify(real.ops),
    ).toHaveLength(1);
    expect(
      real.ops.filter((op) => op === "status"),
      JSON.stringify(real.ops),
    ).toHaveLength(1);
  }, 30_000);
});

describe("a load balancer that cuts idle connections", () => {
  /** The executor behind an idle-cutting proxy, and a worker through it. */
  function behindIdleCut(binding: "http" | "http-stream") {
    const { handler, runs } = counted(KEEPALIVE * 3);
    const real = executor({ resize: handler });
    const proxy = idleCuttingProxy("127.0.0.1", real.server.port!, {
      idleMs: KEEPALIVE * 1.5,
    });
    cleanups.push(() => proxy.stop());
    const { jobs } = worker(`http://127.0.0.1:${proxy.port}/jobs`, {
      binding,
      canary: false,
    });
    return { jobs, runs, proxy };
  }

  it('over "http-stream": the heartbeats keep the connection, and nothing is cut', async () => {
    const { jobs, runs, proxy } = behindIdleCut("http-stream");
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await completes(jobs, job.id, 15_000);
    expect(record.returnValue).toEqual({ ran: 1 });
    expect(runs.get(job.id)).toBe(1);
    expect(proxy.cuts).toBe(0);
  }, 25_000);

  it('the contrast, over "http": the silent wait is cut, and the job still runs once', async () => {
    const { jobs, runs, proxy } = behindIdleCut("http");
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await completes(jobs, job.id, 15_000);
    expect(proxy.cuts).toBeGreaterThan(0);
    // The worker asked what became of it, and joined or read its outcome.
    expect(runs.get(job.id)).toBe(1);
    expect(record.attemptsMade).toBe(1);
  }, 25_000);
});
