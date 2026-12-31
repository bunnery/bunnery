import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { httpsExecute } from "@bunnery/jobs/providers/https";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const token = process.env.GATEWAY_TOKEN ?? "gateway-token-not-a-real-one";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");

// Every request to the executor carries the gateway's token.
const worker = jobs.remoteWorker("media", {
  provider: httpsExecute({
    url: "http://127.0.0.1:4000/jobs",
    headers: { authorization: `Bearer ${token}` },
  }),
  secret,
});

let completed = 0;
const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  if (++completed === 2) done.resolve();
});

await media.add("resize", {}, { jobId: "photo-a" });
await media.add("resize", {}, { jobId: "photo-b" });
void worker.run();
await done.promise;

console.log(`binding: ${worker.target.remote?.binding}`);
await worker.close();
await jobs.close();
