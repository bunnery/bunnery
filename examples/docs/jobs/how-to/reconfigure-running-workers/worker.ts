import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// One replica of the billing service's mail worker.
const jobs = new BunJobs({
  namespace: "my-app",
  service: "billing",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const worker = jobs.worker("mail", async () => "sent", { concurrency: 2 });
process.once("SIGTERM", () => void jobs.close().then(() => process.exit(0)));
void worker.run();
await Bun.write("worker.pid", String(process.pid));
console.log(`Worker ${worker.key} running`);
