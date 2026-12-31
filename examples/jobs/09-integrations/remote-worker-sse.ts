/**
 * A remote worker over SSE sessions: `binding: "sse"` on the worker, and
 * nothing new on the executor, whose fetch handler serves it.
 *
 * ```bash
 * bun 09-integrations/remote-worker-sse.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-sse.ts
 * ```
 *
 * A session is one event stream from the executor, opened by
 * `POST ?session=open` with the worker's `hello` as its body; the worker's
 * own frames go as signed `POST ?session=<sid>` requests. It suits a path
 * that carries HTTP/1.1 streams but strips WebSockets, to ONE executor
 * instance: the sessions are held in that process's memory. On a real
 * network the url is `https:`; `http:` is accepted only to a loopback
 * address, as here.
 *
 * It checks:
 *
 * - jobs run over one session, on the `sse` binding, the executor
 *   advertising `sse-session`;
 * - a session `POST` sent without its signature, or signed for another
 *   session, is refused `401`; one sent again byte for byte is `REPLAYED`;
 * - a stream cut mid-job is resumed through the `hello`'s `resume`, the
 *   handler run once and the session counted `resumed`; that open carries
 *   an informative `Last-Event-ID` (the hello's `resume.received`), the
 *   first open none;
 * - behind two instances (the stream on one, the posts on the other) the
 *   post is answered `409 SESSION_ELSEWHERE`, and the worker falls back to
 *   `http-stream`, the job still run once, with a `warn` saying why;
 * - what `binding: "sse"` refuses;
 * - an executor without the `sse-session` feature: the open is refused as
 *   `UNSUPPORTED_OP`, and the worker's breaker opens at once, naming the
 *   feature.
 */
import type { RemoteExecutor } from "@bunnery/jobs/remote";
import type { Server } from "bun";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker over SSE sessions");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** How many times each executor's handler started, and a gate it waits on. */
interface Runs {
  count: number;
  gate: Promise<void>;
}

/** An executor whose `resize` handler counts its runs and may wait. */
function executorOf(runs: Runs): RemoteExecutor {
  return createRemoteExecutor({
    secret,
    name: "media-executor",
    heartbeatMs: 1_000,
    handlers: {
      resize: async (job) => {
        runs.count += 1;
        await job.updateProgress(50);
        await runs.gate;
        return { width: (job.data as { width: number }).width };
      },
    },
  });
}

/** One request the front passed on. */
interface Seen {
  session: string | null;
  headers: Record<string, string>;
  body: string;
  status: number;
}

const servers: Server<undefined>[] = [];
/**
 * Serves on loopback a front that hands each request to `pick`'s executor
 * and records it: what a proxy in front of the executor would see.
 */
function front(
  pick: (url: URL) => RemoteExecutor,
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
      const response = await pick(url)(passed);
      seen.push({
        session: url.searchParams.get("session"),
        headers: Object.fromEntries(request.headers),
        body: body === undefined ? "" : new TextDecoder().decode(body),
        status: response.status,
      });
      return respond(response, url);
    },
  });
  servers.push(server);
  return { server, seen };
}

/** What the worker logged, for the fallback's warning. */
const logged: { level: string; message: string }[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-sse"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    logged.push({ level: event.level, message: event.message });
  },
});

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];

let queues = 0;
/** A fresh queue and its remote worker over the sse binding to `url`. */
function workerOf(url: string) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      url,
      binding: "sse",
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000 },
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  workers.push(worker);
  return { worker, queue: jobs.queue(name) };
}

/** Adds one job and resolves its stored record once completed. */
async function runOne(queue: ReturnType<typeof jobs.queue>, width: number) {
  const job = await queue.add("resize", { width });
  await waitFor(
    `job ${job.id} completed`,
    async () => (await queue.getJob(job.id))?.state === "completed",
    { timeout: 20_000 },
  );
  return (await queue.getJob(job.id))!;
}

/** Posts `body` into session `sid`: signed over `signedFor`'s base, or not at all. */
async function postInto(
  server: Server<undefined>,
  sid: string,
  body: string,
  signedFor: string | null,
): Promise<{ status: number; code: unknown }> {
  const bytes = new TextEncoder().encode(body);
  const head = new TextEncoder().encode(`BJ1-SESSION\n${signedFor}\n`);
  const base = new Uint8Array(head.byteLength + bytes.byteLength);
  base.set(head);
  base.set(bytes, head.byteLength);
  const url = new URL(server.url);
  url.searchParams.set("session", sid);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "bun-jobs-protocol": "1",
      "bun-jobs-id": `ss-${crypto.randomUUID()}`,
      ...(signedFor === null
        ? {}
        : {
            "bun-jobs-signature": await signEnvelope(base, {
              direction: "request",
              secret,
            }),
          }),
    },
    body: bytes,
  });
  const answer = (await response.json().catch(() => ({}))) as {
    code?: unknown;
  };
  return { status: response.status, code: answer.code };
}

try {
  step('1. binding: "sse": one session, every job over it');
  {
    const runs: Runs = { count: 0, gate: Promise.resolve() };
    const executor = executorOf(runs);
    const { server, seen } = front(() => executor);
    show("executor at", server.url.href);
    // The handshake, a signed GET, lists what the executor serves.
    const id = `op-${crypto.randomUUID()}`;
    const handshake = (await (
      await fetch(server.url, {
        headers: {
          "bun-jobs-protocol": "1",
          "bun-jobs-id": id,
          "bun-jobs-signature": await signEnvelope(null, {
            direction: "request",
            secret,
            id,
          }),
        },
      })
    ).json()) as { features?: Record<string, string> };
    checkEqual(
      "the executor advertises sse-session",
      handshake.features?.["sse-session"],
      "v1",
    );
    const { worker, queue } = workerOf(server.url.href);
    const first = await runOne(queue, 640);
    const second = await runOne(queue, 320);
    checkEqual(
      "the handler's results",
      [first.returnValue, second.returnValue],
      [{ width: 640 }, { width: 320 }],
    );
    checkEqual("the binding", worker.target.remote?.binding, "sse");
    checkEqual("one session", worker.target.remote?.sessions, {
      open: 1,
      resumed: 0,
      lost: 0,
    });
    const opens = seen.filter((entry) => entry.session === "open");
    checkEqual("one open", opens.length, 1);
    const posts = seen.filter(
      (entry) => entry.session !== null && entry.session !== "open",
    );
    check(
      "every post signed and answered 204",
      posts.length > 0 &&
        posts.every(
          (post) =>
            post.status === 204 &&
            post.headers["bun-jobs-signature"] !== undefined,
        ),
      posts.map((post) => post.status),
    );

    step("2. A session's posts: unsigned, signed for another or replayed");
    const post = posts[0];
    const sid = post.session!;
    show("session", `${sid.slice(0, 12)}…`);
    const unsigned = await postInto(server, sid, post.body, null);
    checkEqual("unsigned", unsigned, {
      status: 401,
      code: "SIGNATURE_MISSING",
    });
    const other = await postInto(
      server,
      sid,
      post.body,
      `${sid.split(".")[0]}.AAAAAAAAAAAAAAAAAAAAAA`,
    );
    checkEqual("signed for another session", other, {
      status: 401,
      code: "SIGNATURE_INVALID",
    });
    const url = new URL(server.url);
    url.searchParams.set("session", sid);
    const again = await fetch(url, {
      method: "POST",
      headers: {
        "bun-jobs-protocol": "1",
        "bun-jobs-id": post.headers["bun-jobs-id"],
        "bun-jobs-signature": post.headers["bun-jobs-signature"],
      },
      body: post.body,
    });
    checkEqual("sent again byte for byte", again.status, 401);
    checkEqual(
      "refused as",
      ((await again.json()) as { code?: unknown }).code,
      "REPLAYED",
    );
    checkEqual(
      "the session carries on",
      (await runOne(queue, 80)).returnValue,
      { width: 80 },
    );
  }

  step("3. A stream cut mid-job: resumed through hello.resume");
  {
    const { promise, resolve } = Promise.withResolvers<void>();
    const runs: Runs = { count: 0, gate: promise };
    const executor = executorOf(runs);
    let cut: (() => void) | undefined;
    const { server, seen } = front(
      () => executor,
      (response, url) => {
        if (url.searchParams.get("session") !== "open" || cut !== undefined) {
          return response;
        }
        // The first stream only, passed through until it is cut.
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
            const next = await reader
              .read()
              .catch(() => ({ done: true as const, value: undefined }));
            if (ended) {
              return;
            }
            if (next.done) {
              ended = true;
              controller.close();
            } else {
              controller.enqueue(next.value as Uint8Array);
            }
          },
        });
        return new Response(body, {
          status: response.status,
          headers: response.headers,
        });
      },
    );
    const { worker, queue } = workerOf(server.url.href);
    const job = await queue.add("resize", { width: 800 });
    await waitFor("the handler started", () => runs.count === 1, {
      timeout: 10_000,
    });
    cut!();
    await waitFor(
      "a second open",
      () => seen.filter((entry) => entry.session === "open").length >= 2,
      { timeout: 10_000 },
    );
    resolve();
    await waitFor(
      `job ${job.id} completed`,
      async () => (await queue.getJob(job.id))?.state === "completed",
      { timeout: 20_000 },
    );
    const resumed = seen.filter((entry) => entry.session === "open")[1];
    check(
      "the second open's hello names the session",
      resumed.body.includes('"resume":{'),
      resumed.body.slice(0, 80),
    );
    const first = seen.filter((entry) => entry.session === "open")[0];
    checkEqual(
      "the first open sends no Last-Event-ID",
      first.headers["last-event-id"],
      undefined,
    );
    const received = /"received":(\d+)/.exec(resumed.body)?.[1];
    checkEqual(
      "the resume sends Last-Event-ID, the hello's resume.received (informative)",
      resumed.headers["last-event-id"],
      received,
    );
    checkEqual("the handler ran once", runs.count, 1);
    checkEqual(
      "counted resumed",
      (worker.target.remote?.sessions as { resumed?: number }).resumed,
      1,
    );
  }

  step("4. Two instances behind one url: 409, then http-stream");
  {
    const holder = executorOf({ count: 0, gate: Promise.resolve() });
    const runs: Runs = { count: 0, gate: Promise.resolve() };
    const instance = executorOf(runs);
    // The stream lands on one instance, the posts on the other.
    const { server, seen } = front((url) =>
      url.searchParams.get("session") === "open" ? holder : instance,
    );
    const { worker, queue } = workerOf(server.url.href);
    const done = await runOne(queue, 100);
    checkEqual("the job's result", done.returnValue, { width: 100 });
    const refused = seen.find(
      (entry) =>
        entry.session !== null &&
        entry.session !== "open" &&
        entry.status === 409,
    );
    check("a post answered 409", refused !== undefined);
    checkEqual("the handler ran once", runs.count, 1);
    checkEqual("the binding now", worker.target.remote?.binding, "http-stream");
    const warning = logged.find((event) =>
      event.message.includes("cannot hold sse sessions"),
    );
    show("warn", warning?.message);
    checkEqual("logged as", warning?.level, "warn");
  }

  step('5. What binding: "sse" refuses');
  {
    /** The message `run` throws, as a ConfigError. */
    const refused = (run: () => unknown): string => {
      try {
        run();
      } catch (error) {
        if (error instanceof ConfigError) {
          return error.message;
        }
        throw error;
      }
      return "(nothing thrown)";
    };
    const wss = refused(() =>
      jobs.remoteWorker("refused-1", {
        url: "wss://media.example.com/jobs",
        binding: "sse",
        secret,
      }),
    );
    show("a wss: url", wss);
    check(
      "an https: url only",
      wss.includes('binding "sse" takes an https: url'),
      wss,
    );
    const plain = refused(() =>
      jobs.remoteWorker("refused-2", {
        url: "http://media.example.com/jobs",
        binding: "sse",
        secret,
      }),
    );
    show("http: to another host", plain);
    check(
      "http: only to a loopback address",
      plain.includes("url must be https: unless it is a loopback address"),
      plain,
    );
  }

  step("6. An executor without sse-session: the breaker names the feature");
  {
    // An executor that predates SSE sessions reads `?session=open` as any
    // other POST: here, a front that drops the query does the same to an
    // executor of today. The open is refused as an operation it lacks.
    const executor = executorOf({ count: 0, gate: Promise.resolve() });
    const older = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        const url = new URL(request.url);
        url.searchParams.delete("session");
        return executor(new Request(url.href, request));
      },
    });
    servers.push(older);
    logged.length = 0;
    const { queue } = workerOf(older.url.href);
    const job = await queue.add("resize", { width: 100 });
    await waitFor(
      "the breaker to open",
      () => logged.some((entry) => entry.level === "error"),
      { timeout: 10_000 },
    );
    const said = logged.find((entry) => entry.level === "error")!.message;
    show("the worker said", said);
    check(
      "it names the refusal and the feature the executor lacks",
      said.includes("refused the session's hello (UNSUPPORTED_OP)") &&
        said.includes("without the sse-session feature"),
      said,
    );
    check(
      "one refusal opened it, not failures in a row",
      !said.includes("in a row"),
      said,
    );
    checkEqual(
      "the job waits in its claim, unfailed",
      (await queue.getJob(job.id))?.state,
      "active",
    );
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  await jobs.purge();
  await jobs.close();
  await Promise.all(servers.map((server) => server.stop(true)));
}

summary();
process.exit(process.exitCode ?? 0);
