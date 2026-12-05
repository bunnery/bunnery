import { BunRunner } from "@kingsleyweb/bun-jobs";

const runner = new BunRunner<{ days: number }, string>({
  id: "cleanup",
  namespace: "my-app",
  file: new URL("./cleanup.ts", import.meta.url),
  schedule: "0 3 * * *", // every day at 3:00 in the morning
  args: { days: 30 },
});

runner.on("finished", (run, result) => {
  console.log(`Run finished in ${run.mode}: ${result}`);
  void runner.stop();
});

await runner.start();
const answer = await runner.trigger({ args: { days: 7 } });
console.log(`Triggered by hand: ${answer.outcome}`);
