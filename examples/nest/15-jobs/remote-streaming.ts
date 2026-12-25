/**
 * A remote executor on a Nest application that streams, asserted: a
 * @bunnery/jobs remote worker reaches `BunRemoteExecutorModule` over a real
 * socket, gets each job's progress and log lines while the handler runs, and
 * re-attaches to a stream cut on the way.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-streaming.ts
 * ```
 *
 * Nothing on the Nest side changes for streaming: the module mounts
 * `createRemoteExecutor()`, which answers an invoke that asks for a stream
 * with server-sent events, and the adapter sends that answer as it is
 * written. The worker's `binding` decides: unset, it streams when the
 * executor can and a probe finds the frames arriving live. The re-attach,
 * `GET <path>?stream=<invoke id>` with `Last-Event-ID`, reaches the same
 * mount.
 *
 * A worker in front of the stream applies `@CurrentJob()`'s
 * `updateProgress` and `log` calls as they happen, so a long job shows its
 * progress in the jobs UI before it ends.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { RemoteJob } from "@bunnery/jobs/remote";
import process from "node:process";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/nest";
import { BunRemoteExecutorModule, RemoteHandler } from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/** The executor's secret, shared with the worker: at least 32 bytes. */
const SECRET = "example-secret-0123456789abcdefghij";

/** Opened by the example to let a waiting job finish. */
let release: () => void = () => {};
/** How many times the handler ran, so a re-attach is provably not a re-run. */
let runs = 0;

@Injectable()
class Handlers {
  /** Reports progress and a log line, then waits to be released. */
  @RemoteHandler("render")
  async render(job: RemoteJob<{ frames: number }>) {
    runs += 1;
    await job.updateProgress(10);
    await job.log(`rendering ${job.data.frames} frames`);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await job.updateProgress(100);
    return { frames: job.data.frames };
  }
}

@Module({
  imports: [
    BunRemoteExecutorModule.forRoot({
      path: "/executor",
      secret: SECRET,
      name: "nest-renderer",
    }),
  ],
  providers: [Handlers],
})
class AppModule {}

title("A Nest executor that streams");

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: false,
  abortOnError: false,
});
await app.listen(0, "127.0.0.1");
const port = (app.getHttpServer() as { port: number }).port;

// A proxy in front of the application, which can cut the next stream after
// its third frame, as a dropped connection would.
let cutNext = false;
const rejoins: { lastEventId: string | null; status: number }[] = [];
const proxy = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request, server) {
    server.timeout(request, 0);
    const url = new URL(request.url);
    url.host = `127.0.0.1:${port}`;
    const response = await fetch(url, {
      method: request.method,
      headers: request.headers,
      body: request.method === "POST" ? await request.arrayBuffer() : undefined,
    });
    if (request.method === "GET" && url.searchParams.has("stream")) {
      rejoins.push({
        lastEventId: request.headers.get("last-event-id"),
        status: response.status,
      });
    }
    const streamed = response.headers
      .get("content-type")
      ?.startsWith("text/event-stream");
    if (!cutNext || !streamed || request.method !== "POST") {
      return response;
    }
    cutNext = false;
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
            if (event.includes("data:") && ++passed >= 3) {
              await reader.cancel();
              controller.close();
              return;
            }
          }
        },
      }),
      { status: response.status, headers: response.headers },
    );
  },
});

const jobs = new BunJobs({
  namespace: "nest-streaming",
  driver: new MemoryDriver(),
});
const worker = jobs.remoteWorker(
  "renders",
  {
    url: `http://127.0.0.1:${proxy.port}/executor`,
    secret: SECRET,
    transportRetry: { attempts: 3, maxDelay: 50 },
  },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();
const queue = jobs.queue("renders");

/** A job's stored record. */
async function record(id: string) {
  return (await queue.getJob(id))!;
}

try {
  step("1. Progress and the log line arrive while the Nest handler runs");
  const live = await queue.add("render", { frames: 240 });
  await waitFor("progress 10 while it runs", async () => {
    return (await record(live.id)).progress === 10;
  });
  await waitFor("the log line while it runs", async () => {
    return (await queue.getJobLogs(live.id)).logs.includes(
      "rendering 240 frames",
    );
  });
  checkEqual("still running", (await record(live.id)).state, "active");
  checkEqual(
    "the worker streams from the Nest executor",
    [worker.target.remote?.binding, worker.target.remote?.name],
    ["http-stream", "nest-renderer"],
  );
  release();
  await waitFor("completed", async () => {
    return (await record(live.id)).state === "completed";
  });
  checkEqual("its result", (await record(live.id)).returnValue, {
    frames: 240,
  });

  step("2. A stream cut on the way is re-attached through the same mount");
  cutNext = true;
  const cut = await queue.add("render", { frames: 24 });
  await waitFor("the handler to start", () => runs === 2);
  await waitFor("the re-attach", () => rejoins.length > 0);
  show("re-attach", rejoins[0]);
  release();
  await waitFor("completed", async () => {
    return (await record(cut.id)).state === "completed";
  });
  checkEqual(
    "re-attached after frame 3, answered by the Nest mount",
    rejoins[0],
    { lastEventId: "3", status: 200 },
  );
  const done = await record(cut.id);
  check(
    "one run, one attempt, its whole result",
    runs === 2 && done.attemptsMade === 1 && done.progress === 100,
    { runs, done },
  );
} finally {
  release();
  await worker.close({ force: true });
  await jobs.close();
  await proxy.stop(true);
  await app.close();
}

summary();
process.exit(process.exitCode ?? 0);
