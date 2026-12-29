import type { LogEvent } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { httpsExecute } from "@bunnery/jobs/providers/https";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

const secret = "replace-me-with-32-random-characters";
const token = "gateway-token-not-a-real-one";

const executor = createRemoteExecutor({
  secret,
  handlers: { resize: async (job) => `${job.id} resized` },
});

// Stands in for the gateway. It takes one token at a time,
// and today it is not the worker's.
let accepted = "a-newer-token-not-a-real-one";
const gateway = Bun.serve({
  port: 4000,
  async fetch(request) {
    const sent = request.headers.get("authorization");
    if (sent !== `Bearer ${accepted}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    return await executor(request);
  },
});

// Prints what the workers log as errors: the alerts.
let alerted = Promise.withResolvers<void>();
function logger(event: LogEvent) {
  if (event.level !== "error") return;
  console.log(`alert: ${event.message}`);
  alerted.resolve();
}

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
  logger,
});
const media = jobs.queue("media");

// 1. Through the gateway, with a token it no longer takes.
const worker = jobs.remoteWorker("media", {
  provider: httpsExecute({
    url: "http://127.0.0.1:4000/jobs",
    headers: { authorization: `Bearer ${token}` },
  }),
  secret,
});
const done = Promise.withResolvers<void>();
worker.on("completed", () => done.resolve());

await media.add("resize", {}, { jobId: "photo-a" });
void worker.run();
await alerted.promise;
const held = await media.getJob("photo-a");
console.log(`held: ${held?.state}, attempt ${held?.attemptsMade}`);

// 2. The gateway takes the worker's token again.
accepted = token;
await done.promise;
const ended = await media.getJob("photo-a");
console.log(`then: ${ended?.state}, attempt ${ended?.attemptsMade}`);
await worker.close();

// 3. For comparison: the token is right, the secret is not.
alerted = Promise.withResolvers<void>();
const mismatched = jobs.remoteWorker("media", {
  provider: httpsExecute({
    url: "http://127.0.0.1:4000/jobs",
    headers: { authorization: `Bearer ${token}` },
  }),
  secret: "not-the-executors-secret-at-all-xx",
});
await media.add("resize", {}, { jobId: "photo-b" });
void mismatched.run();
await alerted.promise;
// Its job is held in its claim: stop without waiting.
await mismatched.close({ force: true });

await jobs.close();
await gateway.stop(true);
