import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

// Each attempt in a child process of its own.
const images = new BunQueue<{ file: string }>("images", options);
const resizer = new BunQueueWorker<{ file: string }, string>(
  "images",
  new URL("./resize.ts", import.meta.url),
  { ...options, target: "child-process" },
);
const resized = Promise.withResolvers<string>();
resizer.on("completed", (_job, result) => resized.resolve(result));

// The same, for a processor with a bug, which is killed.
const loops = new BunQueue("loops", options);
const looper = new BunQueueWorker(
  "loops",
  new URL("./runaway.ts", import.meta.url),
  { ...options, target: { kind: "child-process", closeTimeout: 500 } },
);
const stopped = Promise.withResolvers<void>();
looper.on("dead", () => stopped.resolve());

// This program's own thread stays free meanwhile.
let ticks = 0;
const timer = setInterval(() => ticks++, 100);

await images.add("resize", { file: "cat.jpg" });
const spin = await loops.add("spin", {}, { timeout: 300 });
void resizer.run();
void looper.run();

console.log(await resized.promise);
await stopped.promise;
clearInterval(timer);
const dead = await spin.refresh();
console.log(`Runaway stopped: ${dead?.failedReason?.name}`);
console.log(`Main thread kept running: ${ticks > 0}`);

await Promise.all([resizer.close(), looper.close()]);
await Promise.all([images.close(), loops.close()]);
await driver.close();
