import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";
import type { LoggerLike } from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
const task = new URL("./task.ts", import.meta.url);
// Prints the worker's warnings without times or ids.
const logger: LoggerLike = (event) => {
  if (event.level === "warn") console.log(event.message);
};

const reports = new BunQueue<{ report: string }>("reports", options);
const worker = new BunQueueWorker<{ report: string }, string>("reports", task, {
  ...options,
  logger,
  target: {
    kind: "child-process",
    spawn: {
      passEnv: ["REGION"], // copied from this process
      env: { NODE_ENV: "production" }, // set here
      stdout: "pipe",
      maxBuffer: 64, // bytes of output, at most
    },
  },
});
let ended = 0;
const allEnded = Promise.withResolvers<void>();
const end = () => ++ended === 2 && allEnded.resolve();
worker.on("completed", (_job, result) => {
  console.log(result);
  end();
});
worker.on("dead", (job, error) => {
  console.log(`${job.name}: ${error.name}`);
  end();
});

await reports.add("daily", { report: "daily" });
await reports.add("noisy", { report: "noisy" });
void worker.run();

await allEnded.promise;
await worker.close();
await reports.close();
await driver.close();
