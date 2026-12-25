import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { BunQueueWorker, MemoryDriver } from "../../../lib/index";

/**
 * A worker in a process of its own, for a test to kill: runs the processor
 * in `argv[2]` on a container target (the image in `argv[3]`, the worker key
 * in `argv[4]`) with two spares, prints `READY` once both are started and
 * waiting, then waits for ever.
 */
const [processor, image, key] = process.argv.slice(2) as [
  string,
  string,
  string,
];
const worker = new BunQueueWorker("pooled", processor, {
  namespace: `i2proc${Math.random().toString(36).slice(2, 8)}`,
  driver: new MemoryDriver(),
  key,
  logger: noopLogger,
  pollInterval: 10,
  concurrency: 2,
  target: { kind: "container", image, pull: "never", spares: 2 },
});
void worker.run();
while (worker.target.container?.pool?.idle !== 2) {
  await Bun.sleep(20);
}
// eslint-disable-next-line no-console -- the test reads it
console.log("READY");
await new Promise(() => {});
