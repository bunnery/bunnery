import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
} from "@kingsleyweb/bun-jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

const reports = new BunQueue("reports", options);
const repeat = { every: "1 second", limit: 3 };
await reports.add("heartbeat", {}, { repeat });

const third = Promise.withResolvers<void>();
let runs = 0;
const worker = new BunQueueWorker(
  "reports",
  () => {
    runs++;
    console.log(`Run ${runs} of the heartbeat job`);
    if (runs === 3) third.resolve();
  },
  options,
);
void worker.run();

await third.promise;
await Bun.sleep(1500); // longer than the interval
const [series] = await reports.listRepeatables();
console.log(`Runs: ${series?.count}`);
console.log(`Next run: ${series?.nextRunAt}`);

await worker.close();
await reports.close();
