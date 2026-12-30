/**
 * A remote worker whose executor streams: progress and log lines arrive while
 * the job runs, a cut connection is re-attached, and a path that buffers the
 * stream is noticed.
 *
 * ```bash
 * bun 09-integrations/remote-streaming.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-streaming.ts
 * ```
 *
 * `createRemoteExecutor()` answers an invoke that asks for a stream with
 * server-sent events (or NDJSON), one signed frame per event: `accepted` as
 * the job starts, each `progress` and `log`, then the outcome (whose copy
 * of them is not applied again, so each is recorded and heard once). A remote
 * worker's `binding` says how it asks:
 *
 * - unset: it streams when the executor's handshake says it can and a probe
 *   finds the stream arriving live, and otherwise asks for one answer at the
 *   end;
 * - `"http"`: one answer at the end, always;
 * - `"http-stream"`: always streams, and refuses an executor that cannot.
 *
 * A stream cut on the way is asked for again with a signed
 * `GET <url>?stream=<invoke id>` and `Last-Event-ID`; the signature covers
 * both, so neither can be changed on the way.
 *
 * Here the executor runs in this process on `Bun.serve`, behind a small
 * proxy that can hold a stream back until it ends (as a buffering load
 * balancer does), cut it, or tamper with it.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker over a stream");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

// --- the executor ------------------------------------------------------------

/** Opened by the example to let a waiting job finish. */
let release: () => void = () => {};
/** How many times the handler ran, so a re-attach is provably not a re-run. */
let runs = 0;
const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    transcode: async (job) => {
      runs += 1;
      await job.updateProgress(25);
      await job.log("transcoding the first pass");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await job.updateProgress(100);
      return { seconds: 42 };
    },
  },
});

/** What the proxy does on the way. */
const proxy = {
  /** Hold every stream until it ends, as a buffering load balancer does. */
  buffer: false,
  /** Cut the next streamed invoke after its third frame. */
  cutNext: false,
  /** Ask for another stream than the one a re-attach signed. */
  rewriteRejoin: false,
  /** Re-sign the handshake without `progress-stream`. */
  hideStreaming: false,
};
/** The re-attach requests the proxy saw, and what it answered them. */
const rejoins: { lastEventId: string | null; status: number }[] = [];

const isStream = (response: Response) =>
  response.headers.get("content-type")?.startsWith("text/event-stream") ===
  true;

/** Passes the first `events` SSE events of a body, then ends it: a cut connection. */
function cutAfter(response: Response, events: number): Response {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let passed = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        text += decoder.decode(value, { stream: true });
        for (
          let end = text.indexOf("\n\n");
          end !== -1;
          end = text.indexOf("\n\n")
        ) {
          const event = text.slice(0, end + 2);
          text = text.slice(end + 2);
          controller.enqueue(new TextEncoder().encode(event));
          if (event.includes("data:") && ++passed >= events) {
            await reader.cancel();
            controller.close();
            return;
          }
        }
      },
    }),
    { status: response.status, headers: response.headers },
  );
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 30,
  async fetch(request, bunServer) {
    bunServer.timeout(request, 0);
    const url = new URL(request.url);
    const rejoin = request.method === "GET" && url.searchParams.has("stream");
    if (rejoin && proxy.rewriteRejoin) {
      // Somebody on the way asks for another stream than the one signed.
      url.searchParams.set("stream", "inv_somebody-elses");
      request = new Request(url.href, { headers: request.headers });
    }
    const response = await executor(request);
    if (rejoin) {
      rejoins.push({
        lastEventId: request.headers.get("last-event-id"),
        status: response.status,
      });
    }
    if (proxy.hideStreaming && request.method === "GET" && !rejoin) {
      // The same handshake, re-signed without progress-stream: an executor
      // that cannot stream.
      const body = (await response.json()) as {
        features: Record<string, string>;
      };
      delete body.features["progress-stream"];
      const text = JSON.stringify(body);
      const headers = new Headers(response.headers);
      headers.set(
        "bun-jobs-signature",
        await signEnvelope(text, { direction: "response", secret }),
      );
      return new Response(text, { status: response.status, headers });
    }
    if (!isStream(response)) {
      return response;
    }
    if (proxy.buffer) {
      // Held until the whole answer is in, as a buffering proxy does.
      return new Response(await response.arrayBuffer(), {
        status: response.status,
        headers: response.headers,
      });
    }
    if (proxy.cutNext && request.method === "POST") {
      proxy.cutNext = false;
      return cutAfter(response, 3);
    }
    return response;
  },
});
const url = `http://127.0.0.1:${server.port}/jobs`;

// --- the workers ---------------------------------------------------------------

/** Each worker's warnings and errors, by its queue. */
const said: { level: string; message: string }[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-streaming"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "warn" || event.level === "error") {
      said.push({ level: event.level, message: event.message });
    }
  },
});

/** A running remote worker of `queue`, with `binding` and the rest. */
function worker(queue: string, extra: Partial<RemoteEndpointTarget> = {}) {
  const remote = jobs.remoteWorker(
    queue,
    { url, secret, transportRetry: { attempts: 3, maxDelay: 50 }, ...extra },
    { pollInterval: 10, maxBlock: 20 },
  );
  void remote.run();
  return remote;
}

/** A job's stored record. */
async function record(queue: string, id: string) {
  return (await jobs.queue(queue).getJob(id))!;
}

/** Waits for a job to reach `state` and answers its record. */
async function settled(queue: string, id: string, state = "completed") {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await record(queue, id)).state === state;
  });
  return await record(queue, id);
}

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];
try {
  step("1. Unset binding: progress and the log line arrive while the job runs");
  const auto = worker("auto");
  workers.push(auto);
  /** Each progress value the worker's `progress` event gave. */
  const heard: unknown[] = [];
  auto.on("progress", (_job, value) => heard.push(value));
  const live = await jobs.queue("auto").add("transcode", {});
  await waitFor("progress 25 while the job runs", async () => {
    return (await record("auto", live.id)).progress === 25;
  });
  await waitFor("the log line while the job runs", async () => {
    const { logs } = await jobs.queue("auto").getJobLogs(live.id);
    return logs.includes("transcoding the first pass");
  });
  checkEqual(
    "still running when they arrived",
    (await record("auto", live.id)).state,
    "active",
  );
  checkEqual(
    "the worker reports the binding in use",
    auto.target.remote?.binding,
    "http-stream",
  );
  release();
  const done = await settled("auto", live.id);
  checkEqual("the result comes with the stream's end", done.returnValue, {
    seconds: 42,
  });
  checkEqual(
    "the log line is written once, not again with the outcome",
    (await jobs.queue("auto").getJobLogs(live.id)).logs,
    ["transcoding the first pass"],
  );
  checkEqual(
    "each progress value is heard once, not again with the outcome",
    heard,
    [25, 100],
  );

  step('2. binding "http": one answer at the end, nothing before it');
  const unary = worker("unary", { binding: "http" });
  workers.push(unary);
  const once = await jobs.queue("unary").add("transcode", {});
  await waitFor("the job to start", () => runs === 2);
  await Bun.sleep(200);
  check(
    "no progress while it runs",
    (await record("unary", once.id)).progress !== 25,
    await record("unary", once.id),
  );
  release();
  const answered = await settled("unary", once.id);
  checkEqual("its progress arrives with the outcome", answered.progress, 100);
  checkEqual("the binding is http", unary.target.remote?.binding, "http");

  step(
    "3. Behind a buffering proxy, an unset binding steps down to http, and says so",
  );
  proxy.buffer = true;
  said.length = 0;
  const behind = worker("behind");
  workers.push(behind);
  const held = await jobs.queue("behind").add("transcode", {});
  await waitFor("the job to start", () => runs === 3);
  release();
  await settled("behind", held.id);
  checkEqual(
    "the binding is http once the probe saw the frames held",
    behind.target.remote?.binding,
    "http",
  );
  const warning = said.find((entry) =>
    entry.message.includes("holds its streamed answers back"),
  );
  show("warning", warning?.message);
  check("one warning names the cause", warning?.level === "warn", said);

  step(
    '4. The same proxy with binding "http-stream": it keeps streaming, and says so',
  );
  said.length = 0;
  const forced = worker("forced", { binding: "http-stream" });
  workers.push(forced);
  const late = await jobs.queue("forced").add("transcode", {});
  await waitFor("the job to start", () => runs === 4);
  await Bun.sleep(200);
  check(
    "nothing arrives while the proxy holds the stream",
    (await record("forced", late.id)).progress !== 25,
  );
  release();
  const forcedDone = await settled("forced", late.id);
  checkEqual(
    "all of it arrives at the end",
    [forcedDone.progress, forced.target.remote?.binding],
    [100, "http-stream"],
  );
  check(
    "the warning says attempts still stream",
    said.some((entry) => entry.message.includes("attempts still stream")),
    said,
  );
  proxy.buffer = false;

  step(
    "5. A cut stream is asked for again from where it stopped, and the job runs once",
  );
  proxy.cutNext = true;
  rejoins.length = 0;
  const cut = await jobs.queue("auto").add("transcode", {});
  await waitFor("the job to start", () => runs === 5);
  await waitFor("the re-attach", () => rejoins.length > 0);
  release();
  const rejoined = await settled("auto", cut.id);
  show("re-attach", rejoins[0]);
  checkEqual(
    "re-attached after the last frame it had, and answered",
    rejoins[0],
    { lastEventId: "3", status: 200 },
  );
  checkEqual(
    "one run, one attempt, the whole result",
    [runs, rejoined.attemptsMade, rejoined.returnValue],
    [5, 1, { seconds: 42 }],
  );

  step(
    "6. A re-attach changed on the way is refused, and the job still runs once",
  );
  // The proxy cuts the answer and rewrites the re-attach that follows.
  proxy.cutNext = true;
  proxy.rewriteRejoin = true;
  rejoins.length = 0;
  const rewritten = await jobs.queue("auto").add("transcode", {});
  await waitFor("the job to start", () => runs === 6);
  await waitFor("a refused re-attach", () => rejoins.length > 0);
  checkEqual(
    "the executor refused it: 401, not a stream",
    rejoins[0]?.status,
    401,
  );
  release();
  const recovered = await settled("auto", rewritten.id);
  checkEqual(
    "the worker asked the executor instead, and the job ran once",
    [runs, recovered.attemptsMade],
    [6, 1],
  );

  step('7. binding "http-stream" refuses an executor that cannot stream');
  proxy.rewriteRejoin = false;
  proxy.hideStreaming = true;
  said.length = 0;
  const refusing = worker("refusing", { binding: "http-stream" });
  workers.push(refusing);
  const waiting = await jobs.queue("refusing").add("transcode", {});
  await waitFor("the refusal", () =>
    said.some((entry) => entry.message.includes("progress-stream")),
  );
  show("alert", said.find((entry) => entry.level === "error")?.message);
  check(
    "the job is not failed: it waits in its claim",
    (await record("refusing", waiting.id)).state !== "failed",
  );
  checkEqual("the executor ran nothing", runs, 6);
  await refusing.close({ force: true });
  proxy.hideStreaming = false;

  step("8. A binding the worker does not know is refused at once");
  await checkRejects(
    'binding: "websocket"',
    () =>
      jobs.remoteWorker("media", {
        url,
        secret,
        binding: "websocket" as "http",
      }),
    {
      name: "ConfigError",
      message:
        /binding must be "http", "http-stream" or "sse", not "websocket"/,
    },
  );
} finally {
  release();
  for (const each of workers) {
    await each.close({ force: true });
  }
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
