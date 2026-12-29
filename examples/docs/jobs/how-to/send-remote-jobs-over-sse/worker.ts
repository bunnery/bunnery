import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");

// Sessions over an event stream and signed POSTs.
const worker = jobs.remoteWorker("media", {
  url: "http://127.0.0.1:4000/",
  binding: "sse",
  secret,
});

const results: string[] = [];
const done = Promise.withResolvers<void>();
worker.on("completed", (_job, result) => {
  results.push(String(result));
  if (results.length === 3) done.resolve();
});

for (const file of ["a.jpg", "b.jpg", "c.jpg"]) {
  await media.add("resize", { file });
}
void worker.run();
await done.promise;
console.log(results.sort().join("\n"));

const { binding, sessions } = worker.target.remote ?? {};
console.log(`binding: ${binding}, open: ${sessions?.open}`);
await worker.close();
await jobs.close();
