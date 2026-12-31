import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const placeholder = "replace-me-with-32-random-characters";
const secret = process.env.EXECUTOR_SECRET ?? placeholder;
// Or tcp://127.0.0.1:4000 for the executor's tcp binding.
const http = "http://127.0.0.1:4000/bun-jobs";
const url = process.env.EXECUTOR_URL ?? http;

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const texts = jobs.queue("texts");
const worker = jobs.remoteWorker("texts", { url, secret });

const done = Promise.withResolvers<void>();
worker.on("completed", () => done.resolve());

const text = "one two three\nfour five";
const job = await texts.add("count-words", { text });
void worker.run();
await done.promise;
await worker.close();

const ended = await job.refresh();
const { logs } = await texts.getJobLogs(job.id);
console.log(`result: ${JSON.stringify(ended?.returnValue)}`);
console.log(`progress: ${String(ended?.progress)}`);
console.log(`log: ${logs.join(", ")}`);
console.log(`binding: ${worker.target.remote?.binding}`);
await jobs.close();
