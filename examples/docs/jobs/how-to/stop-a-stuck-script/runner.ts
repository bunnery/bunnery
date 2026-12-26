import { BunRunner } from "@bunnery/jobs";

const runner = new BunRunner({
  id: "import-orders",
  namespace: "my-app",
  file: new URL("./slow.ts", import.meta.url),
  timeout: 2_000, // a run may take two seconds
  closeTimeout: 1_000, // then has a second to stop
  killTimeout: 1_000, // then a second after SIGTERM
});

runner.on("killed", (_run, reason) => {
  console.log(`Killed: ${reason}`);
});
runner.on("timeout", () => console.log("Timed out"));

await runner.start();

// 1. Stopped by hand, as an operator's button would.
const first = await runner.trigger();
if (first.outcome !== "started") throw new Error("busy");
await Bun.sleep(300);
// Resolves once the script has really ended.
await runner.kill(first.runId, { reason: "stopped by ada" });

// 2. Stopped by its time limit.
const timedOut = new Promise<void>((resolve) => {
  runner.once("timeout", () => resolve());
});
await runner.trigger();
await timedOut;

const runs = await runner.history(2);
console.log(`History: ${runs.map((r) => r.status).join(", ")}`);
await runner.stop();
