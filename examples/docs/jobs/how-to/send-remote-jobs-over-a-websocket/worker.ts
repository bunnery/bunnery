import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { defineComputeProvider } from "@bunnery/jobs/provider";
import type { DuplexSession, TransportClose } from "@bunnery/jobs/provider";
import { inbox } from "./inbox";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Opens one WebSocket to the executor, as a session.
async function open(url: string): Promise<DuplexSession> {
  const ws = new WebSocket(url);
  const inbound = inbox();
  const closed = Promise.withResolvers<TransportClose>();
  ws.addEventListener("message", (event) => {
    inbound.push(encoder.encode(String(event.data)));
  });
  ws.addEventListener("close", (event) => {
    inbound.end();
    closed.resolve({ clean: event.wasClean, code: event.code });
  });
  const opened = Promise.withResolvers<void>();
  ws.addEventListener("open", () => opened.resolve());
  ws.addEventListener("error", () => opened.reject());
  await opened.promise;
  return {
    label: url,
    send: async (frame) => ws.send(decoder.decode(frame)),
    frames: inbound.frames(),
    closed: closed.promise,
    close: async () => ws.close(1000),
    bufferedBytes: () => ws.bufferedAmount,
  };
}

// The worker carries its jobs through this provider.
const overWebSocket = defineComputeProvider<object>({
  name: "my-websocket",
  version: "1.0.0",
  kind: "websocket",
  apiVersion: { core: "0.1", execute: "0.2" },
  execute: () => ({
    capabilities: {
      binding: "websocket",
      shape: "session",
      direction: "forward",
      streaming: true,
      duplex: true,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: 1_048_576,
      maxMessageBytes: 1_048_576, // the executor's own limits

      encoding: "text",
      confidential: true, // wss: on a real network
      resumable: false,
      maxDurationMs: 300_000,
    },
    open: async (ctx) => await open(ctx.endpoint.url),
  }),
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", {
  provider: overWebSocket({}),
  url: "http://127.0.0.1:4000/",
  secret,
});
let completed = 0;
const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  if (++completed === 3) done.resolve();
});

for (const id of ["a", "b", "c"]) {
  await media.add("resize", {}, { jobId: `photo-${id}` });
}
void worker.run();
await done.promise;

const { binding, sessions } = worker.target.remote ?? {};
console.log(`binding: ${binding}, open: ${sessions?.open}`);
await worker.close();
await jobs.close();
