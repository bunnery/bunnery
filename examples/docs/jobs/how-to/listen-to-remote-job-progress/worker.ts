import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
// A stream of frames, or "http": one answer at the end.
const binding = process.env.BINDING === "http" ? "http" : "http-stream";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
  publishEvents: true, // so a feed hears the job's events
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", {
  url: "http://127.0.0.1:4000/",
  secret,
  binding,
});

// 1. The worker's own event, in the process that runs it.
const byWorker: string[] = [];
worker.on("progress", (_job, progress) => {
  byWorker.push(String(progress));
});

// 2. The feed a dashboard follows, from any process
// that reaches the same store.
const feed = await jobs.notifier({ queues: ["media"] });
const byFeed: string[] = [];
const finished = Promise.withResolvers<void>();
const reading = (async () => {
  for await (const event of feed) {
    if (event.kind !== "queue") continue;
    if (event.type === "progress") {
      byFeed.push(String(event.payload.progress));
    }
    if (event.type === "completed") finished.resolve();
  }
})();

await media.add("transcode", {});
void worker.run();
await finished.promise;
await worker.close();
await feed.close();
await reading;

console.log(`worker heard: ${byWorker.join(", ")}`);
console.log(`feed heard: ${byFeed.join(", ")}`);
console.log(`binding: ${worker.target.remote?.binding}`);
await jobs.close();
