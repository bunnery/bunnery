import { BunRunner, createDriver } from "@bunnery/jobs";

// Every server sharing this store runs each time once.
const driver = createDriver({
  type: "sql",
  url: "sqlite://jobs.db",
});

// Bree: { name: "report", interval: "1h", ... }
const runner = new BunRunner<{ team: string }, string>({
  id: "report",
  namespace: "my-app",
  file: new URL("./task.ts", import.meta.url),
  executionMode: "worker-thread", // as Bree ran it
  schedule: 60 * 60_000, // Bree: interval "1h"
  timeout: 60_000, // Bree: closeWorkerAfterMs
  args: { team: "ops" }, // Bree: worker.workerData
  driver,
});

async function finished(result: string) {
  console.log(`Finished: ${result}`);
  await runner.stop();
  const [last] = await runner.history();
  console.log(`History: ${last?.status}`);
  await driver.close();
}
runner.on("finished", (_run, result) => void finished(result));

await runner.start();
// Bree: bree.run("report"), a run now.
const started = await runner.trigger();
console.log(`Run now: ${started.outcome}`);
