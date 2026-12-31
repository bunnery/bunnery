import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { invokeApi } from "./provider";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const key = process.env.GATEWAY_TOKEN ?? "gateway-token-not-a-real-one";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", {
  provider: invokeApi({ fn: "media", key }),
  secret,
});

const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  done.resolve();
});

await media.add("resize", {}, { jobId: "photo-c" });
void worker.run();
await done.promise;

const { endpoint, remote } = worker.target;
console.log(`endpoint: ${endpoint}, binding: ${remote?.binding}`);
await worker.close();
await jobs.close();
