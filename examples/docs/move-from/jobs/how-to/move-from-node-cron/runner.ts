import { BunRunner, createDriver } from "@bunnery/jobs";

// Every server sharing this store runs each time once.
const driver = createDriver({
  type: "sql",
  url: "sqlite://jobs.db",
});

// node-cron: cron.schedule("* * * * * *", sendDigest)
const runner = new BunRunner<{ team: string }, string>({
  id: "digest",
  namespace: "my-app",
  file: new URL("./digest.ts", import.meta.url),
  schedule: "* * * * * *", // every second, for this demo
  executionMode: "in-process", // as node-cron ran it
  args: { team: "ops" },
  timeout: 30_000, // a stuck run is stopped
  driver,
});

let runs = 0;
runner.on("finished", (_run, result) => {
  console.log(`Run ${++runs}: ${result}`);
  if (runs === 3) void stop();
});

async function stop() {
  await runner.stop();
  const history = await runner.history();
  console.log(`History: ${history.length} runs`);
  await driver.close();
}

await runner.start();
