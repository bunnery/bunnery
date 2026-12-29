import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// The same rule: it signs with the first, accepts any.
const secrets = (process.env.WORKER_SECRETS ?? "").split(",");
const url = process.env.EXECUTOR_URL ?? "http://127.0.0.1:4000/";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", { url, secret: secrets });

const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  done.resolve();
});

await media.add("resize", {}, { jobId: `signed-with-${secrets.length}` });
void worker.run();
await done.promise;
await worker.close();
await jobs.close();
