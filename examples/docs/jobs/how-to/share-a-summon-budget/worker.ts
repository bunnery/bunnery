import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";

// Started with one queue, or several for a shared unit.
const summon = summonedFromArgs();
const queues = summon?.queues ?? ["renders"];

const jobs = new BunJobs({
  namespace: summon?.namespace ?? "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
// One worker per queue, all in this one process.
const workers = queues.map((queue) =>
  jobs.worker(
    queue,
    async () => {
      await Bun.sleep(100); // pretend to render
      return queue;
    },
    { summon },
  ),
);

// Exits once every queue has been empty for a second.
await runSummoned(workers, { idleFor: 1000, idleCheckInterval: 250 });
