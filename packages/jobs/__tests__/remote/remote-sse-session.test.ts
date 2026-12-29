/**
 * The `sse` binding: a session over plain HTTP/1.1. The worker opens it with
 * `POST ?session=open` (its hello the body), reads the executor's frames
 * from the event stream that answers, and posts its own, signed, to
 * `?session=<sid>`. Each case puts a recording front in front of the
 * executor, which can route, cut or replay what passes.
 */

import type { Server } from "bun";
import type { Logger } from "@bunnery/common";
import type { RemoteExecutor } from "../../lib/remote";
import { afterEach, describe, expect, it } from "bun:test";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor, signEnvelope } from "../../lib/remote";
import {
  readFrameRoute,
  sessionOfWelcome,
  sessionSignedBase,
} from "../../lib/remote/protocol/sse-session";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** One request the front passed on, with its body as sent. */
interface Seen {
  /** The `session` query, or `null` for any other request. */
  session: string | null;
  /** The request's method. */
  method: string;
  /** Its headers. */
  headers: Record<string, string>;
  /** Its body, as text. */
  body: string;
  /** What it was answered with. */
  status: number;
}

/** A gate the handler waits on, and how often it ran. */
interface Gate {
  runs: number;
  open: () => void;
  wait: Promise<void>;
}

/** A gate, closed. */
function gateOf(): Gate {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { runs: 0, open: resolve, wait: promise };
}

/** An executor whose `resize` handler reports progress and may wait at a gate. */
function executorOf(gate?: Gate): RemoteExecutor {
  return createRemoteExecutor({
    secret: SECRET,
    heartbeatMs: 1_000,
    handlers: {
      resize: async (job) => {
        if (gate !== undefined) {
          gate.runs += 1;
        }
        await job.updateProgress(10);
        await gate?.wait;
        return { width: (job.data as { width: number }).width };
      },
    },
  });
}

/**
 * Serves `pick(request)`'s executor on loopback through a front that
 * records every request (its body read once and passed on as bytes).
 */
function front(
  pick: (request: Request, url: URL) => RemoteExecutor,
  respond: (response: Response, url: URL) => Response = (response) => response,
): { server: Server<undefined>; seen: Seen[] } {
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    fetch: async (request) => {
      const url = new URL(request.url);
      const body =
        request.method === "POST" ? await request.arrayBuffer() : undefined;
      const passed = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        ...(body === undefined ? {} : { body }),
        signal: request.signal,
      });
      const response = await pick(passed, url)(passed);
      seen.push({
        session: url.searchParams.get("session"),
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: body === undefined ? "" : new TextDecoder().decode(body),
        status: response.status,
      });
      return respond(response, url);
    },
  });
  cleanup.push(() => server.stop(true));
  return { server, seen };
}

/** A context on a memory driver, closed after the test. */
function context(logger: Logger = noopLogger): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rsse"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** A remote worker for `media` over the sse binding, its health probes off. */
function workerOf(jobs: BunJobs, url: string) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      binding: "sse",
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000 },
    } as never,
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
  void worker.run();
  cleanup.push(() => worker.close({ force: true }));
  return worker;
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

/** Posts `body` to the session `sid`, signed over `signedSid`'s base unless `unsigned`. */
async function postFrames(
  server: Server<undefined>,
  sid: string,
  body: string,
  options: { signedSid?: string; unsigned?: boolean } = {},
): Promise<{ status: number; code: unknown }> {
  const bytes = new TextEncoder().encode(body);
  const id = `ss-${crypto.randomUUID()}`;
  const headers: Record<string, string> = {
    "bun-jobs-protocol": "1",
    "bun-jobs-id": id,
  };
  if (options.unsigned !== true) {
    headers["bun-jobs-signature"] = await signEnvelope(
      sessionSignedBase(options.signedSid ?? sid, bytes),
      { direction: "request", secret: SECRET },
    );
  }
  const url = new URL(server.url);
  url.searchParams.set("session", sid);
  const response = await fetch(url, { method: "POST", headers, body: bytes });
  const text = await response.text();
  let code: unknown;
  try {
    code = (JSON.parse(text) as { code?: unknown }).code;
  } catch {
    code = undefined;
  }
  return { status: response.status, code };
}

describe("a remote worker over the sse binding", () => {
  it("runs a job on one session: the open, then signed posts naming it", async () => {
    const executor = executorOf();
    const { server, seen } = front(() => executor);
    const jobs = context();
    const worker = workerOf(jobs, server.url.href);
    const job = await jobs.queue("media").add("resize", { width: 640 });
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 640 });
    expect(worker.target.remote?.binding).toBe("sse");
    expect(worker.target.remote?.sessions).toEqual({
      open: 1,
      resumed: 0,
      lost: 0,
    });
    const opens = seen.filter((entry) => entry.session === "open");
    expect(opens).toHaveLength(1);
    expect(opens[0].body.startsWith("BJ1 0 0 ")).toBe(true);
    const posts = seen.filter(
      (entry) => entry.session !== null && entry.session !== "open",
    );
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) {
      expect(post.status).toBe(204);
      expect(post.headers["bun-jobs-signature"]).toBeDefined();
      for (const line of post.body.split("\n")) {
        expect(line.startsWith("BJ1 ")).toBe(true);
      }
    }
    // Every post names the one session the welcome opened.
    expect(new Set(posts.map((post) => post.session)).size).toBe(1);
  });

  it("refuses an unsigned post, one signed for another session and a replayed one, and the session carries on", async () => {
    const gate = gateOf();
    const executor = executorOf(gate);
    const { server, seen } = front(() => executor);
    const jobs = context();
    workerOf(jobs, server.url.href);
    const job = await jobs.queue("media").add("resize", { width: 320 });
    await waitFor(() => gate.runs === 1, { timeout: 10_000 });
    const post = seen.find(
      (entry) => entry.session !== null && entry.session !== "open",
    )!;
    const sid = post.session!;

    const unsigned = await postFrames(server, sid, post.body, {
      unsigned: true,
    });
    expect(unsigned).toEqual({ status: 401, code: "SIGNATURE_MISSING" });
    // Signed for another session: the sid is under the MAC.
    const other = await postFrames(server, sid, post.body, {
      signedSid: `${sid.split(".")[0]}.AAAAAAAAAAAAAAAAAAAAAA`,
    });
    expect(other).toEqual({ status: 401, code: "SIGNATURE_INVALID" });
    // The worker's own post, sent again byte for byte.
    const url = new URL(server.url);
    url.searchParams.set("session", sid);
    const replayed = await fetch(url, {
      method: "POST",
      headers: {
        "bun-jobs-protocol": "1",
        "bun-jobs-id": post.headers["bun-jobs-id"],
        "bun-jobs-signature": post.headers["bun-jobs-signature"],
      },
      body: post.body,
    });
    expect(replayed.status).toBe(401);
    expect(((await replayed.json()) as { code: string }).code).toBe("REPLAYED");

    gate.open();
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 320 });
    expect(gate.runs).toBe(1);
  });

  it("refuses a copied frame: an invoke posted again, signed, does not run twice", async () => {
    const gate = gateOf();
    const executor = executorOf(gate);
    const { server, seen } = front(() => executor);
    const jobs = context();
    const worker = workerOf(jobs, server.url.href);
    const job = await jobs.queue("media").add("resize", { width: 200 });
    await waitFor(() => gate.runs === 1, { timeout: 10_000 });
    const invoke = seen.find(
      (entry) =>
        entry.session !== null &&
        entry.session !== "open" &&
        entry.body.includes('"op":"invoke"'),
    )!;
    // A trailing line break makes it a new request: its frames are copies.
    const copied = await postFrames(
      server,
      invoke.session!,
      `${invoke.body}\n`,
    );
    expect(copied.status).toBe(204);
    // A frame from this session, into a session it was not MAC'd for.
    const elsewhere = await postFrames(
      server,
      `${invoke.session!.split(".")[0]}.BBBBBBBBBBBBBBBBBBBBBB`,
      invoke.body,
    );
    expect(elsewhere).toEqual({ status: 409, code: "SESSION_ELSEWHERE" });
    gate.open();
    await settles(jobs, job.id, "completed");
    await Bun.sleep(100);
    expect(gate.runs).toBe(1);
    // The copy was dropped as a duplicate: the session was not ended for it.
    expect(worker.target.remote?.sessions).toEqual({
      open: 1,
      resumed: 0,
      lost: 0,
    });
  });

  it("resumes a session whose event stream dropped, through hello.resume, the handler run once", async () => {
    const gate = gateOf();
    const executor = executorOf(gate);
    let cut: (() => void) | undefined;
    const { server, seen } = front(
      () => executor,
      (response, url) => {
        if (url.searchParams.get("session") !== "open" || cut !== undefined) {
          return response;
        }
        // The first stream only: passed through until the test cuts it.
        const reader = response.body!.getReader();
        let ended = false;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            cut = () => {
              ended = true;
              controller.close();
              void reader.cancel().catch(() => {});
            };
          },
          async pull(controller) {
            const next = await reader.read().catch(() => ({
              done: true as const,
              value: undefined,
            }));
            if (ended) {
              return;
            }
            if (next.done) {
              ended = true;
              controller.close();
            } else {
              controller.enqueue(next.value);
            }
          },
        });
        return new Response(body, {
          status: response.status,
          headers: response.headers,
        });
      },
    );
    const jobs = context();
    const worker = workerOf(jobs, server.url.href);
    const job = await jobs.queue("media").add("resize", { width: 800 });
    await waitFor(() => gate.runs === 1, { timeout: 10_000 });
    cut!();
    await waitFor(
      () => seen.filter((entry) => entry.session === "open").length >= 2,
      { timeout: 10_000 },
    );
    gate.open();
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 800 });
    expect(gate.runs).toBe(1);
    const [opened, resumed] = seen.filter((entry) => entry.session === "open");
    expect(resumed.body).toContain('"resume":{');
    // Informative, as an event stream's client sends it: the hello's own
    // resume.received, and nothing on a first open.
    expect(opened!.headers["last-event-id"]).toBeUndefined();
    const received = readFrameRoute(resumed.body)?.resumeReceived;
    expect(received).toBeGreaterThanOrEqual(0);
    expect(resumed.headers["last-event-id"]).toBe(String(received));
    expect(worker.target.remote?.sessions).toMatchObject({
      resumed: 1,
      lost: 0,
    });
  }, 30_000);

  it("falls back to http-stream when a post reaches an instance without the session, settling over plain http", async () => {
    // Two instances behind one name: the stream lands on one, the posts on
    // the other.
    const holder = executorOf();
    const other = gateOf();
    const instance = executorOf(other);
    other.open();
    const { server, seen } = front((_request, url) =>
      url.searchParams.get("session") === "open" ? holder : instance,
    );
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = workerOf(jobs, server.url.href);
    const job = await jobs.queue("media").add("resize", { width: 100 });
    const done = await settles(jobs, job.id, "completed");
    expect(done.returnValue).toEqual({ width: 100 });
    expect(
      seen.some(
        (entry) =>
          entry.session !== null &&
          entry.session !== "open" &&
          entry.status === 409,
      ),
    ).toBe(true);
    // The attempt never ran where the post was refused; it ran once, over
    // http-stream.
    expect(other.runs).toBe(1);
    expect(worker.target.remote?.binding).toBe("http-stream");
    const warning = events.find((event) =>
      event.message.includes("cannot hold sse sessions"),
    );
    expect(warning?.level).toBe("warn");
    // A second job goes straight to http-stream: no new open.
    const opens = seen.filter((entry) => entry.session === "open").length;
    const second = await jobs.queue("media").add("resize", { width: 50 });
    await settles(jobs, second.id, "completed");
    expect(seen.filter((entry) => entry.session === "open")).toHaveLength(
      opens,
    );
    expect(seen.at(-1)?.headers.accept).toContain("text/event-stream");
  }, 30_000);

  it("answers an open whose hello it refuses with that refusal's status and code", async () => {
    const executor = executorOf();
    const { server } = front(() => executor);
    // Signed as a POST, so it passes the request check, but the frame is
    // no hello the session layer can verify.
    const bytes = new TextEncoder().encode('BJ1 0 0 {"op":"hello"}');
    const url = new URL(server.url);
    url.searchParams.set("session", "open");
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "bun-jobs-protocol": "1",
        "bun-jobs-id": `ss-${crypto.randomUUID()}`,
        "bun-jobs-signature": await signEnvelope(bytes, {
          direction: "request",
          secret: SECRET,
        }),
      },
      body: bytes,
    });
    const body = (await response.json()) as { code?: string };
    expect(response.status).toBe(401);
    expect(body.code).toBe("SIGNATURE_INVALID");
  });

  it("names an executor that does not serve sse sessions", async () => {
    // An older executor answers the open as an ordinary POST.
    const executor = executorOf();
    const old = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        const url = new URL(request.url);
        url.searchParams.delete("session");
        return await executor(new Request(url.href, request));
      },
    });
    cleanup.push(() => old.stop(true));
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    workerOf(jobs, old.url.href);
    await jobs.queue("media").add("resize", { width: 1 });
    await waitFor(() => events.some((event) => event.level === "error"), {
      timeout: 10_000,
    });
    const alert = events.find((event) => event.level === "error")!.message;
    expect(alert).toContain("UNSUPPORTED_OP");
    expect(alert).toContain("sse-session");
  });
});

describe("the sse session's routing", () => {
  const hello = readFrameRoute(
    'BJ1 0 0 mac {"op":"hello","nonce":"AAAAAAAAAAAAAAAAAAAAAA"}',
  );

  it("routes a resumed session by the sid its welcome names, not a new one", () => {
    const welcome = readFrameRoute(
      'BJ1 0 0 mac {"op":"welcome","nonce":"BBBBBBBBBBBBBBBBBBBBBB","resumed":{"sid":"held.CCCCCCCCCCCCCCCCCCCCCC","received":3}}',
    );
    expect(sessionOfWelcome(hello, welcome)).toBe(
      "held.CCCCCCCCCCCCCCCCCCCCCC",
    );
  });

  it("reads a resuming hello's received, and nothing from one that does not resume", () => {
    expect(
      readFrameRoute(
        'BJ1 0 0 mac {"op":"hello","nonce":"AAAAAAAAAAAAAAAAAAAAAA","resume":{"sid":"a.b","received":7}}',
      )?.resumeReceived,
    ).toBe(7);
    expect(hello?.resumeReceived).toBeUndefined();
    expect(
      readFrameRoute('BJ1 0 0 mac {"op":"hello","resume":{"received":-1}}')
        ?.resumeReceived,
    ).toBeUndefined();
    expect(
      readFrameRoute('BJ1 0 0 mac {"op":"hello","resume":{"received":"7"}}')
        ?.resumeReceived,
    ).toBeUndefined();
  });

  it("routes a new session by the two nonces, and nothing that is not a welcome", () => {
    const welcome = readFrameRoute(
      'BJ1 0 0 mac {"op":"welcome","nonce":"BBBBBBBBBBBBBBBBBBBBBB","resumed":null}',
    );
    expect(sessionOfWelcome(hello, welcome)).toBe(
      "AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
    );
    expect(
      sessionOfWelcome(hello, readFrameRoute('BJ1 0 0 mac {"op":"close"}')),
    ).toBeUndefined();
    expect(readFrameRoute("BJ1 0 0 mac [1,2]")).toBeUndefined();
    expect(readFrameRoute("not a frame")).toBeUndefined();
  });
});

describe("the sse binding's options", () => {
  it("takes only an https: url (or http: to loopback), and no provider", () => {
    const jobs = context();
    expect(() =>
      jobs.remoteWorker("media", {
        url: "wss://worker.example.com/jobs",
        binding: "sse",
        secret: SECRET,
      } as never),
    ).toThrow('binding "sse" takes an https: url, and this one is wss:');
    expect(() =>
      jobs.remoteWorker("media", {
        url: "https://worker.example.com/jobs",
        binding: "rpc",
        secret: SECRET,
      } as never),
    ).toThrow('binding must be "http", "http-stream" or "sse", not "rpc"');
  });
});
