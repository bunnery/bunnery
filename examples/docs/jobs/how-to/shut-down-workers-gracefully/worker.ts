import process from "node:process";
import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
const images = new BunQueue<{ n: number }>("images", options);
for (let n = 1; n <= 6; n++) await images.add("resize", { n });

const worker = new BunQueueWorker<{ n: number }>(
  "images",
  async (job, ctx) => {
    for (let step = 0; step < 6; step++) {
      ctx.signal.throwIfAborted(); // stop early if forced
      await Bun.sleep(50); // pretend to resize
    }
    return job.data.n;
  },
  { ...options, concurrency: 2 },
);

let finished = 0;
worker.on("completed", () => finished++);

// The first signal finishes the jobs in progress.
// A second one stops them part-way.
let closing: Promise<void> | undefined;
function stop(signal: string) {
  if (closing) {
    console.log(`${signal} again: stopping now`);
    void worker.close({ force: true });
    return;
  }
  console.log(`${signal}: finishing the jobs in progress`);
  closing = worker.close({ timeout: 8_000 }); // under the grace
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

// Play the host: ask the worker to stop once two jobs
// are under way, and ask twice with --twice.
let started = 0;
worker.on("active", () => {
  if (++started !== 2) return;
  process.kill(process.pid, "SIGTERM");
  if (process.argv.includes("--twice")) {
    setTimeout(() => process.kill(process.pid, "SIGTERM"), 100);
  }
});

await worker.run(); // runs until the worker is asked to stop
await closing; // ends when the jobs in progress are done
const left = await images.count("waiting");
console.log(`Finished ${finished}, ${left} left waiting`);
await images.close();
