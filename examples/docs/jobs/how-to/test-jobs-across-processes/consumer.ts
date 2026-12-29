import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// Runs the jobs until it is told to stop: the worker's side.
const jobs = new BunJobs({
  namespace: "orders",
  driver: { type: "sql", url: `sqlite://${process.env.JOBS_DB}` },
});
const worker = jobs.worker<{ order: number }, number>(
  "orders",
  async () => {
    await Bun.sleep(5);
    return process.pid;
  },
  { concurrency: 4, pollInterval: 25 },
);
process.once("SIGTERM", () => void jobs.close().then(() => process.exit(0)));
void worker.run();
console.log("ready");
