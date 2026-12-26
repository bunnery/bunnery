import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";

// Started by the app when the queue has work, with its
// queue and an id on the command line.
const summon = summonedFromArgs();

const jobs = new BunJobs({
  namespace: summon?.namespace ?? "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  logger: (event) => {
    if (event.level === "error") console.error(event.message);
  },
});
const worker = jobs.worker<{ to: string }>(
  summon?.queue ?? "emails",
  async (job) => {
    await Bun.sleep(100); // pretend to send the email
    await job.log(`sent to ${job.data.to}`);
  },
  { summon },
);

// Runs until the queue has been empty for a second, then
// exits. The defaults are 30 seconds, checked every 5.
await runSummoned(worker, { idleFor: 1000, idleCheckInterval: 250 });
