import { BunQueueWorker } from "@bunnery/jobs";
import { exports, options } from "./queue";

await exports.add("export", { rows: 6000 }, { jobId: "export-7" });

const worker = new BunQueueWorker<{ rows: number }>(
  "exports",
  async (job, ctx) => {
    console.log(`Started ${job.id}`);
    for (let row = 1; row <= job.data.rows; row++) {
      // A cancel aborts this signal at the next heartbeat.
      if (ctx.signal.aborted) {
        console.log(`${job.id} stopped at row ${row}`);
        return;
      }
      await Bun.sleep(10); // pretend to write a row
    }
  },
  // Renew the lock every second, so a cancel is seen
  // within a second. The default is every 10 seconds.
  { ...options, lockDuration: 3000 },
);
await worker.run();
