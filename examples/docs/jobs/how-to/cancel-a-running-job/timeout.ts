import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

// One store in memory, shared by the queue and worker.
const options = {
  namespace: "my-app",
  driver: new MemoryDriver(),
};
const exports = new BunQueue<{ rows: number }>("exports", options);

// Give each attempt 200 milliseconds at most.
const job = await exports.add("export", { rows: 1000 }, { timeout: 200 });

const worker = new BunQueueWorker<{ rows: number }>(
  "exports",
  async (current, ctx) => {
    for (let row = 1; row <= current.data.rows; row++) {
      // Stop as soon as the time is up.
      ctx.signal.throwIfAborted();
      await Bun.sleep(10); // pretend to write a row
      await current.updateProgress(row);
    }
  },
  options,
);
worker.on("dead", () => void worker.close());
await worker.run();

const ended = await job.refresh();
console.log(`State: ${ended?.state}`);
console.log(`Reason: ${ended?.failedReason?.name}`);
const rows = Number(ended?.progress);
console.log(`Stopped early: ${rows < 1000}`);
await exports.close();
await options.driver.close();
