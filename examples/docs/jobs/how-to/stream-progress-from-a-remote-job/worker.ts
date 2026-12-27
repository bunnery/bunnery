import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
// A stream of frames, or "http": one answer at the end.
const binding = process.env.BINDING === "http" ? "http" : "http-stream";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", {
  url: "http://127.0.0.1:4000/",
  secret,
  binding,
});

// The outcome carries the last value again: print it once.
let last = "";
worker.on("progress", (_job, progress) => {
  const value = String(progress);
  if (value !== last) console.log(`heard ${value}%`);
  last = value;
});
const done = Promise.withResolvers<void>();
worker.on("completed", () => done.resolve());

const job = await media.add("transcode", {});
void worker.run();
await done.promise;
await worker.close();

const ended = await job.refresh();
const { logs } = await media.getJobLogs(job.id);
console.log(`result: ${String(ended?.returnValue)}`);
console.log(`progress: ${String(ended?.progress)}`);
console.log(`log: ${logs.join(", ")}`);
console.log(`binding: ${worker.target.remote?.binding}`);
await jobs.close();
