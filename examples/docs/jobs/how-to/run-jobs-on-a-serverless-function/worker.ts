import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";
// Plain http is allowed only to this computer.
const url = process.env.EXECUTOR_URL ?? "http://127.0.0.1:3000/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const images = jobs.queue("images");

// Claims jobs here; runs each attempt at the URL.
const worker = jobs.remoteWorker("images", { url, secret });
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${JSON.stringify(result)}`);
  void worker.close(); // this demo stops after one
});

await images.add("thumbnail", { width: 320 }, { attempts: 3 });
await worker.run();
await jobs.close();
