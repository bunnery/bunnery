import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue("media");
const worker = jobs.remoteWorker("media", {
  url: "https://localhost:4000/",
  secret,
  tls: {
    ca: await Bun.file("ca.crt").text(), // trusts the executor's certificate
    cert: await Bun.file("worker.crt").text(), // and shows its own
    key: await Bun.file("worker.key").text(),
  },
});

const done = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  done.resolve();
});

await media.add("resize", {}, { jobId: "photo-a" });
void worker.run();
await done.promise;
await worker.close();
await jobs.close();
