import process from "node:process";
import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
} from "@kingsleyweb/bun-jobs";

// One store, shared by the queue and the worker.
const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

interface Photo {
  size: number;
}
const photos = new BunQueue<Photo>("photos", options);
await photos.add("resize", { size: 100 });
await photos.add("resize", { size: 200 });
await photos.add("resize", { size: 300 }, { priority: -1 });

const worker = new BunQueueWorker<Photo, string>(
  "photos",
  async (job, ctx) => {
    await ctx.log(`attempt ${ctx.attempt}`);
    await Bun.sleep(100); // pretend to resize
    return `resized to ${job.data.size}px`;
  },
  { ...options, concurrency: 1 },
);

worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${result}`);
});

// Stop when the queue is empty, or when the host asks.
worker.on("drained", () => void worker.close());
process.on("SIGTERM", () => void worker.close());

await worker.run(); // returns once the worker is closed
await photos.close();
console.log("Worker closed");
