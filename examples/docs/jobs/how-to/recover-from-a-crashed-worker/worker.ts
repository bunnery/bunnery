import process from "node:process";
import { BunQueueWorker } from "@bunnery/jobs";

const worker = new BunQueueWorker<{ file: string }>(
  "imports",
  async (job) => {
    console.log(`Started ${job.id}, stalledCount ${job.stalledCount}`);
    await Bun.sleep(1_000); // pretend to import the file
    console.log(`Finished ${job.id}`);
  },
  {
    namespace: "my-app",
    driver: { type: "sql", url: "sqlite://jobs.db" },
    lockDuration: 2_000, // a claim lapses 2 s after its last renewal
    stalledInterval: 500, // look for lapsed claims twice a second
  },
);
worker.on("stalled", (ids) => console.log(`Recovered ${ids.join(", ")}`));

process.on("SIGTERM", () => void worker.close());
await worker.run();
