import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";
// Deployed: https://<app>.azurewebsites.net/api/jobs
const local = "http://127.0.0.1:4000/";
const url = process.env.EXECUTOR_URL ?? local;
const queue = "greetings";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const greetings = jobs.queue(queue);
const worker = jobs.remoteWorker(queue, { url, secret });

const results: string[] = [];
const done = Promise.withResolvers<void>();
worker.on("completed", (_job, result) => {
  results.push(String(result));
  if (results.length === 2) done.resolve();
});

for (const name of ["Ada", "Grace"]) {
  await greetings.add("greet", { name });
}
void worker.run();
await done.promise;
console.log(results.sort().join("\n"));

console.log(`binding: ${worker.target.remote?.binding}`);
await worker.close();
await jobs.close();
