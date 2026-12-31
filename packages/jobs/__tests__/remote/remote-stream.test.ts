import type { RemoteEndpointTarget } from "../../lib/index";
import type { RemoteJobHandler } from "../../lib/remote";
import { createTestLogger, noopLogger, SseParser } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import {
  createRemoteExecutor,
  signEnvelope,
  verifyEnvelope,
} from "../../lib/remote";
import { decodeTextFrame } from "../../lib/remote/protocol/frame";
import {
  NDJSON_CONTENT_TYPE,
  reattachSignedBase,
  SSE_CONTENT_TYPE,
  STREAM_ACCEPT,
} from "../../lib/remote/protocol/http-stream";
import { testNamespace, waitFor } from "../helpers";
import {
  invoke,
  job,
  nextId,
  SECRET,
  signedPost,
} from "../helpers/remoteExecutor";

/**
 * The `http-stream` binding: the executor answering an invoke with a
 * stream of signed frames, the signed re-attach, and a remote worker
 * applying the frames live, re-attaching after a cut and stepping down
 * when something on the way buffers.
 */

const KEY = new TextEncoder().encode(SECRET);
const URL_BASE = "http://executor.test/jobs";

/** What each test starts, so `afterEach` ends it. */
const open: {
  jobs: BunJobs[];
  servers: { stop: (force?: boolean) => unknown }[];
} = {
  jobs: [],
  servers: [],
};

/** Every gate a test made, opened after it so a failed test leaves no job waiting. */
const gates: (() => void)[] = [];

afterEach(async () => {
  for (const release of gates.splice(0)) {
    release();
  }
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  await Promise.all(open.servers.map((server) => server.stop(true)));
  open.jobs = [];
  open.servers = [];
});

/** A promise and its resolver. */
function gate(): { promise: Promise<void>; open: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>();
  gates.push(resolve);
  return { promise, open: () => resolve() };
}

/** Every frame line of a streamed body, in order, as text. */
async function lines(
  body: ReadableStream<Uint8Array>,
  format: "sse" | "ndjson",
): Promise<{ id?: string; data: string }[]> {
  const out: { id?: string; data: string }[] = [];
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let rest = "";
  for await (const chunk of body) {
    const text = decoder.decode(chunk, { stream: true });
    if (format === "sse") {
      for (const item of parser.push(text)) {
        if (item.kind === "event") {
          out.push({ id: item.id ?? undefined, data: item.data });
        }
      }
    } else {
      rest += text;
      const parts = rest.split("\n");
      rest = parts.pop() ?? "";
      for (const part of parts) {
        if (part !== "") {
          out.push({ data: part });
        }
      }
    }
  }
  return out;
}

/** Decodes a stream's frames under `sid`, failing on any that does not verify. */
async function frames(
  sid: string,
  found: { data: string }[],
): Promise<{ seq: number; op: string; message: Record<string, unknown> }[]> {
  const out = [];
  for (const { data } of found) {
    const decoded = await decodeTextFrame(data, { keys: [KEY], sid, dir: "e" });
    if (!decoded.ok) {
      throw new Error(`a frame did not verify: ${decoded.detail}`);
    }
    out.push({
      seq: decoded.frame.seq,
      op: String(decoded.frame.message.op),
      message: decoded.frame.message as Record<string, unknown>,
    });
  }
  return out;
}

/** A signed re-attach `GET`, signed over `signed` but sent with `sent`. */
async function reattach(
  signed: { stream: string; last: string },
  sent: { stream: string; last: string } = signed,
  accept = SSE_CONTENT_TYPE,
): Promise<Request> {
  const id = nextId("ra");
  const url = new URL(URL_BASE);
  url.searchParams.set("stream", sent.stream);
  return new Request(url.href, {
    headers: {
      accept,
      "last-event-id": sent.last,
      "bun-jobs-protocol": "1",
      "bun-jobs-id": id,
      "bun-jobs-signature": await signEnvelope(
        reattachSignedBase(signed.stream, signed.last, id),
        { direction: "request", secret: SECRET },
      ),
    },
  });
}

describe("the executor's streamed invoke", () => {
  it("answers in SSE, opening the stream before the job ends, and every frame verifies", async () => {
    const release = gate();
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: {
        echo: async (j) => {
          await j.updateProgress(40);
          await j.log("half way");
          await release.promise;
          return { done: true };
        },
      },
    });
    const envelope = invoke([job({ name: "echo" })]);
    const response = await executor(
      await signedPost(URL_BASE, envelope, {
        headers: { accept: STREAM_ACCEPT },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toStartWith(SSE_CONTENT_TYPE);
    expect(response.headers.get("cache-control")).toContain("no-transform");
    expect(response.headers.get("x-accel-buffering")).toBe("no");

    // The first bytes come while the job is still waiting on the gate.
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toStartWith(": open");
    reader.releaseLock();

    release.open();
    const decoded = await frames(
      envelope.id,
      await lines(response.body!, "sse"),
    );
    expect(decoded.map((frame) => frame.op)).toEqual([
      "accepted",
      "progress",
      "log",
      "result",
      "close",
    ]);
    expect(decoded.map((frame) => frame.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(decoded[1]!.message).toMatchObject({ progress: 40, pseq: 1 });
    expect(decoded[2]!.message).toMatchObject({ message: "half way" });
    // The lines already sent as frames are not repeated in the outcome.
    expect(decoded[3]!.message).toMatchObject({ result: { done: true } });
    expect(decoded[3]!.message.logs).toBeUndefined();
    expect(decoded[4]!.message).toMatchObject({ code: "COMPLETE" });
  });

  it("answers in NDJSON when that is what the request prefers", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { echo: async () => 1 },
    });
    const envelope = invoke([job({ name: "echo" })]);
    const response = await executor(
      await signedPost(URL_BASE, envelope, {
        headers: {
          accept: `${NDJSON_CONTENT_TYPE}, ${SSE_CONTENT_TYPE};q=0.5`,
        },
      }),
    );
    expect(response.headers.get("content-type")).toStartWith(
      NDJSON_CONTENT_TYPE,
    );
    const decoded = await frames(
      envelope.id,
      await lines(response.body!, "ndjson"),
    );
    expect(decoded.map((frame) => frame.op)).toEqual([
      "accepted",
      "result",
      "close",
    ]);
  });

  it("answers once, as JSON, when the request does not ask for a stream (the control)", async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: { echo: async () => 1 },
    });
    const response = await executor(
      await signedPost(URL_BASE, invoke([job({ name: "echo" })])),
    );
    expect(response.headers.get("content-type")).toStartWith(
      "application/json",
    );
    expect(await response.json()).toMatchObject({ op: "invoke-result" });
  });

  it("advertises progress-stream and stream-resume in its handshake", async () => {
    const executor = createRemoteExecutor({ secret: SECRET, handlers: {} });
    const id = nextId("hs");
    const response = await executor(
      new Request(URL_BASE, {
        headers: {
          "bun-jobs-id": id,
          "bun-jobs-signature": await signEnvelope(null, {
            direction: "request",
            secret: SECRET,
            id,
          }),
        },
      }),
    );
    const body = (await response.json()) as {
      features: Record<string, string>;
    };
    expect(body.features["progress-stream"]).toBe("v1");
    expect(body.features["stream-resume"]).toBe("v1");
  });
});

describe("re-attaching to a stream", () => {
  /** An executor with one finished, held stream of five frames, and another of three. */
  async function held() {
    const executor = createRemoteExecutor({
      secret: SECRET,
      handlers: {
        echo: async (j) => {
          await j.updateProgress(1);
          await j.updateProgress(2);
          return "ok";
        },
        quick: async () => "ok",
      },
    });
    const one = invoke([job({ name: "echo" })]);
    const other = invoke([job({ name: "quick" })]);
    for (const envelope of [one, other]) {
      const response = await executor(
        await signedPost(URL_BASE, envelope, {
          headers: { accept: STREAM_ACCEPT },
        }),
      );
      await response.text();
    }
    return { executor, one: one.id, other: other.id };
  }

  it("answers the frames after Last-Event-ID, signed over the stream and the event id", async () => {
    const { executor, one } = await held();
    const response = await executor(await reattach({ stream: one, last: "2" }));
    expect(response.status).toBe(200);
    const decoded = await frames(one, await lines(response.body!, "sse"));
    expect(decoded.map((frame) => frame.seq)).toEqual([3, 4, 5]);
    expect(decoded.map((frame) => frame.op)).toEqual([
      "progress",
      "result",
      "close",
    ]);

    const whole = await executor(await reattach({ stream: one, last: "0" }));
    expect((await frames(one, await lines(whole.body!, "sse"))).length).toBe(5);
  });

  it("refuses a stream= changed after signing with a 401, not a 404", async () => {
    const { executor, one, other } = await held();
    const response = await executor(
      await reattach({ stream: one, last: "0" }, { stream: other, last: "0" }),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "SIGNATURE_INVALID" });
  });

  it("refuses a Last-Event-ID changed after signing with a 401", async () => {
    const { executor, one } = await held();
    const response = await executor(
      await reattach({ stream: one, last: "4" }, { stream: one, last: "0" }),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "SIGNATURE_INVALID" });
  });

  it("answers a correctly signed request for a stream it does not hold with a signed 404", async () => {
    const { executor } = await held();
    const response = await executor(
      await reattach({ stream: "inv_not-held", last: "0" }),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("bun-jobs-signature")).not.toBeNull();
    expect(await response.json()).toMatchObject({ code: "ATTEMPT_UNKNOWN" });
  });

  it("refuses a GET signed without the query (the negative control: a base without it would let any stream= through)", async () => {
    const { executor, one, other } = await held();
    const id = nextId("ra");
    // A GET's usual bodyless signature binds the id alone, no query.
    const signature = await signEnvelope(null, {
      direction: "request",
      secret: SECRET,
      id,
    });
    // Planted: a verifier whose base leaves the query out accepts that
    // signature whatever stream= says, so a tampered stream= would pass.
    const planted = await verifyEnvelope(null, signature, {
      direction: "request",
      secret: SECRET,
      id,
    });
    expect(planted.ok).toBe(true);

    for (const stream of [one, other]) {
      const url = new URL(URL_BASE);
      url.searchParams.set("stream", stream);
      const response = await executor(
        new Request(url.href, {
          headers: {
            accept: SSE_CONTENT_TYPE,
            "last-event-id": "0",
            "bun-jobs-id": id,
            "bun-jobs-signature": signature,
          },
        }),
      );
      expect({ stream, status: response.status }).toEqual({
        stream,
        status: 401,
      });
    }
  });
});

/** A request the proxy saw. */
interface Seen {
  method: string;
  url: string;
  accept: string | null;
  /** Whether it is the buffering probe's canary invoke. */
  canary: boolean;
}

/** An executor on port 0 behind a proxy whose hook may answer first. */
function served(
  handlers: Record<string, RemoteJobHandler>,
  hook?: (
    request: Request,
    forward: () => Promise<Response>,
    seen: Seen,
  ) => Promise<Response>,
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "stream-executor",
  });
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    async fetch(request) {
      const entry: Seen = {
        method: request.method,
        url: request.url,
        accept: request.headers.get("accept"),
        canary:
          request.method === "POST" &&
          (await request.clone().text()).includes("bun-jobs:canary"),
      };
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
    seen,
    invokes: () => seen.filter((entry) => entry.method === "POST"),
  };
}

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rs"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/** A fast-polling remote worker of `media`, running. */
function remote(
  jobs: BunJobs,
  url: string,
  extra: Partial<RemoteEndpointTarget> = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      transportRetry: { attempts: 3, maxDelay: 20 },
      ...extra,
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000 },
  );
  void worker.run();
  return worker;
}

/** The stored record of a job. */
async function stored(jobs: BunJobs, id: string) {
  const record = await jobs.queue("media").getJob(id);
  if (!record) {
    throw new Error(`job ${id} is gone`);
  }
  return record;
}

/** A response whose body passes `keep` frames' worth of events and then errors. */
function cutAfter(response: Response, events: number): Response {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let passed = 0;
  let text = "";
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      text += decoder.decode(value, { stream: true });
      let end = text.indexOf("\n\n");
      while (end !== -1) {
        const event = text.slice(0, end + 2);
        text = text.slice(end + 2);
        if (event.includes("data:")) {
          passed += 1;
        }
        controller.enqueue(new TextEncoder().encode(event));
        if (passed >= events) {
          await reader.cancel().catch(() => {});
          controller.close();
          return;
        }
        end = text.indexOf("\n\n");
      }
    },
  });
  return new Response(body, {
    status: response.status,
    headers: response.headers,
  });
}

/** A response held until its body has ended, then answered whole: a buffering proxy. */
async function heldWhole(response: Response): Promise<Response> {
  const bytes = await response.arrayBuffer();
  return new Response(bytes, {
    status: response.status,
    headers: response.headers,
  });
}

describe("a remote worker over http-stream", () => {
  it("applies progress and logs while the job runs, and reports the binding", async () => {
    const release = gate();
    const executor = served({
      resize: async (j) => {
        await j.updateProgress(50);
        await j.log("resizing");
        await release.promise;
        return { bytes: 1 };
      },
    });
    const jobs = context();
    const worker = remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(async () => (await stored(jobs, added.id)).progress === 50, {
      timeout: 5_000,
      message: "progress never arrived while the job ran",
    });
    expect((await stored(jobs, added.id)).state).toBe("active");
    await waitFor(
      async () =>
        (await jobs.queue("media").getJobLogs(added.id)).logs.includes(
          "resizing",
        ),
      {
        timeout: 5_000,
        message: "the log line never arrived while the job ran",
      },
    );
    expect(worker.target.remote?.binding).toBe("http-stream");
    release.open();
    await waitFor(
      async () => (await stored(jobs, added.id)).state === "completed",
      {
        timeout: 5_000,
      },
    );
    const record = await stored(jobs, added.id);
    expect(record.returnValue).toEqual({ bytes: 1 });
    expect(record.attemptsMade).toBe(1);
    // The log line is recorded once: the outcome did not carry it again.
    expect(
      (await jobs.queue("media").getJobLogs(added.id)).logs.filter(
        (line) => line === "resizing",
      ),
    ).toHaveLength(1);
    // The probe's canary, then the job.
    expect(
      executor.invokes().every((entry) => entry.accept === STREAM_ACCEPT),
    ).toBe(true);
  });

  for (const binding of ["http-stream", "http"] as const) {
    it(`emits each progress value once over ${binding}, the outcome's own included`, async () => {
      const executor = served({
        resize: async (j) => {
          await j.updateProgress(30);
          await j.updateProgress(80);
          return 1;
        },
      });
      const jobs = context();
      const worker = remote(jobs, executor.url, { binding });
      const heard: number[] = [];
      worker.on("progress", (_job, value) => {
        if (typeof value === "number") heard.push(value);
      });
      const added = await jobs.queue("media").add("resize", {});
      await waitFor(
        async () => (await stored(jobs, added.id)).state === "completed",
        { timeout: 5_000 },
      );
      // Over http only the outcome's final value arrives; streamed, each one.
      expect(heard).toEqual(binding === "http" ? [80] : [30, 80]);
      expect((await stored(jobs, added.id)).progress).toBe(80);
    });
  }

  it('with binding "http", nothing arrives before the end (the control)', async () => {
    const release = gate();
    const executor = served({
      resize: async (j) => {
        await j.updateProgress(50);
        await release.promise;
        return 1;
      },
    });
    const jobs = context();
    const worker = remote(jobs, executor.url, { binding: "http" });
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(() => executor.invokes().length === 1, { timeout: 5_000 });
    await Bun.sleep(300);
    expect((await stored(jobs, added.id)).progress ?? null).not.toBe(50);
    expect(worker.target.remote?.binding).toBe("http");
    release.open();
    await waitFor(
      async () => (await stored(jobs, added.id)).state === "completed",
      {
        timeout: 5_000,
      },
    );
    expect(executor.invokes()[0]?.accept).not.toBe(STREAM_ACCEPT);
  });

  it("re-attaches after a cut with Last-Event-ID, and the job runs once", async () => {
    const release = gate();
    let runs = 0;
    let cut = false;
    const executor = served(
      {
        resize: async (j) => {
          runs += 1;
          await j.updateProgress(10);
          await release.promise;
          await j.updateProgress(90);
          return "done";
        },
      },
      async (request, forward, entry) => {
        const response = await forward();
        const isJob = request.method === "POST" && !entry.canary;
        if (
          isJob &&
          !cut &&
          response.headers.get("content-type")?.startsWith(SSE_CONTENT_TYPE)
        ) {
          cut = true;
          setTimeout(release.open, 100);
          return cutAfter(response, 2);
        }
        return response;
      },
    );
    const jobs = context();
    remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(
      async () => (await stored(jobs, added.id)).state === "completed",
      {
        timeout: 8_000,
        message: async () =>
          JSON.stringify({
            seen: executor.seen,
            record: await stored(jobs, added.id),
          }),
      },
    );
    expect(runs).toBe(1);
    const rejoin = executor.seen.find(
      (entry) =>
        entry.method === "GET" && new URL(entry.url).searchParams.has("stream"),
    );
    expect(rejoin).toBeDefined();
    expect((await stored(jobs, added.id)).progress).toBe(90);
    expect((await stored(jobs, added.id)).attemptsMade).toBe(1);
  });

  it("steps down to unary answers when the path holds the stream back, and says so", async () => {
    const { logger, events } = createTestLogger();
    const executor = served(
      { resize: async () => "ok" },
      async (_request, forward) => {
        const response = await forward();
        return response.headers
          .get("content-type")
          ?.startsWith(SSE_CONTENT_TYPE)
          ? await heldWhole(response)
          : response;
      },
    );
    const jobs = context(logger);
    const worker = remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(
      async () => (await stored(jobs, added.id)).state === "completed",
      {
        timeout: 8_000,
      },
    );
    expect(worker.target.remote?.binding).toBe("http");
    expect(
      events.some(
        (event) =>
          event.level === "warn" &&
          event.message.includes("holds its streamed answers back"),
      ),
    ).toBe(true);
    // The canary went out asking for a stream; the job, after it, did not.
    const posts = executor.invokes();
    expect(posts[0]?.accept).toBe(STREAM_ACCEPT);
    expect(posts.at(-1)?.accept).not.toBe(STREAM_ACCEPT);
  });

  it("keeps streaming and says nothing when the path is live (the control)", async () => {
    const { logger, events } = createTestLogger();
    const executor = served({ resize: async () => "ok" });
    const jobs = context(logger);
    const worker = remote(jobs, executor.url);
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(
      async () => (await stored(jobs, added.id)).state === "completed",
      {
        timeout: 8_000,
      },
    );
    expect(worker.target.remote?.binding).toBe("http-stream");
    expect(events.filter((event) => event.level === "warn")).toEqual([]);
  });

  it("refuses a stream whose frames do not verify, and fails no job for it", async () => {
    const executor = served(
      { resize: async () => "ok" },
      async (_request, forward) => {
        const response = await forward();
        if (
          !response.headers.get("content-type")?.startsWith(SSE_CONTENT_TYPE)
        ) {
          return response;
        }
        // One character of every frame's MAC changed on the way.
        const text = (await response.text()).replace(
          /^data: (BJ1 \d+ \d+ )(.)/gm,
          (_all, head: string, c: string) =>
            `data: ${head}${c === "A" ? "B" : "A"}`,
        );
        return new Response(text, { status: 200, headers: response.headers });
      },
    );
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = remote(jobs, executor.url, { binding: "http-stream" });
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(
      () =>
        events.some(
          (event) =>
            event.level === "error" &&
            event.message.includes("frames do not verify"),
        ),
      {
        timeout: 5_000,
        message: () => JSON.stringify(events.map((event) => event.message)),
      },
    );
    const record = await stored(jobs, added.id);
    expect(record.state).not.toBe("completed");
    expect(record.state).not.toBe("failed");
    // The claim waits for the breaker; a forced close ends that wait.
    await worker.close({ force: true });
  });

  it('refuses an executor that does not stream when binding is "http-stream"', async () => {
    const executor = served(
      { resize: async () => "ok" },
      async (request, forward) => {
        const response = await forward();
        if (request.method !== "GET") {
          return response;
        }
        // The same handshake, re-signed without progress-stream.
        const body = (await response.json()) as {
          features: Record<string, string>;
        };
        delete body.features["progress-stream"];
        const text = JSON.stringify(body);
        const headers = new Headers(response.headers);
        headers.set(
          "bun-jobs-signature",
          await signEnvelope(text, { direction: "response", secret: SECRET }),
        );
        headers.delete("content-length");
        return new Response(text, { status: response.status, headers });
      },
    );
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = remote(jobs, executor.url, { binding: "http-stream" });
    const added = await jobs.queue("media").add("resize", {});
    await waitFor(
      () =>
        events.some(
          (event) =>
            event.level === "error" &&
            event.message.includes("does not advertise progress-stream"),
        ),
      {
        timeout: 5_000,
        message: () => JSON.stringify(events.map((event) => event.message)),
      },
    );
    expect(executor.invokes()).toHaveLength(0);
    const record = await stored(jobs, added.id);
    expect(record.state).not.toBe("completed");
    expect(record.state).not.toBe("failed");
    // The claim waits for the breaker; a forced close ends that wait.
    await worker.close({ force: true });
  });
});

describe("the endpoint target's binding and tls", () => {
  const base = {
    kind: "endpoint" as const,
    url: "https://executor.example.com/jobs",
    secret: SECRET,
  };
  const make = (extra: Record<string, unknown>) =>
    context().remoteWorker("media", {
      ...base,
      ...extra,
    } as RemoteEndpointTarget);

  it("refuses a binding it does not know", () => {
    expect(() => make({ binding: "websocket" })).toThrow(ConfigError);
    expect(() => make({ binding: "websocket" })).toThrow(
      'binding must be "http", "http-stream" or "sse"',
    );
  });

  it("refuses a client certificate without its key, and keys tls does not take", () => {
    expect(() =>
      make({ tls: { cert: "-----BEGIN CERTIFICATE-----" } }),
    ).toThrow("tls.cert and tls.key go together");
    expect(() => make({ tls: { rejectUnauthorized: false } })).toThrow(
      "tls does not take rejectUnauthorized",
    );
    expect(() => make({ tls: { ca: [] } })).toThrow("tls.ca must be");
  });

  it("takes both bindings and a full tls (the control)", () => {
    expect(() => make({ binding: "http" })).not.toThrow();
    expect(() => make({ binding: "http-stream" })).not.toThrow();
    expect(() =>
      make({
        tls: {
          ca: "pem",
          serverName: "executor.internal",
          cert: "pem",
          key: "pem",
        },
      }),
    ).not.toThrow();
  });
});
