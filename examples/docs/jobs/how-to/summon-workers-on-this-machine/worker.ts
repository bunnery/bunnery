import process from "node:process";
import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";

// Started by app.ts, with its queue and an id on the command line.
const summon = summonedFromArgs();

const jobs = new BunJobs({
  namespace: summon?.namespace ?? "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const worker = jobs.worker<{ i: number }>(
  summon?.queue ?? "thumbnails",
  async () => {
    await Bun.sleep(200); // pretend to make a thumbnail
    return {
      pid: process.pid,
      region: process.env.REGION ?? "unset",
      apiKey: process.env.API_KEY === undefined ? "absent" : "present",
    } as const;
  },
  { summon },
);

// Exits once the queue has been empty for a second.
await runSummoned(worker, { idleFor: 1000, idleCheckInterval: 250 });
