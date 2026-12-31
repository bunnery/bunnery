import process from "node:process";
import { BunJobs, runSummoned, summonedFromArgs } from "@bunnery/jobs";

// Read once at start.
const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// What the summon passed on the command line.
const summon = summonedFromArgs();

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
});

interface Email {
  to: string;
}

const worker = jobs.worker<Email>(
  "emails",
  async (job) => {
    await Bun.sleep(200); // pretend to send it
    console.log(`Sent to ${job.data.to}`);
  },
  { summon },
);

// Exits with 0 once the queue has been empty for 30 s.
await runSummoned(worker, { summon });
