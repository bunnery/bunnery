import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { flyMachines } from "@bunnery/jobs/providers/fly";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// Wakes one of the stopped Machines FLY_WORKERS lists,
// per summon. The token is read from FLY_API_TOKEN.
const machines = (process.env.FLY_WORKERS ?? "").split(",");

const app = "my-app-workers";
const pool = flyMachines({ app, machines });

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: pool,
      maxWorkers: 3,
      budget: { perHour: 30, perDay: 200 },
    },
  },
});

jobs.summonController("emails").on("summon", (event) => {
  console.log(`Summon: ${event.outcome}`);
});

const emails = jobs.queue("emails");
await emails.add("welcome", { to: "ada@example.com" });
console.log("Added a job");
