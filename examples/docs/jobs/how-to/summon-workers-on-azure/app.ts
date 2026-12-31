import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { acaJob } from "@bunnery/jobs/providers/azure";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// One execution of the Container Apps job per summon. The
// token comes from AZURE_CLIENT_SECRET, a federated token
// file, or the managed identity this runs with.
const containerApps = acaJob({
  subscription: "00000000-0000-0000-0000-000000000000",
  resourceGroup: "jobs",
  job: "jobs-worker",
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: containerApps,
      maxWorkers: 2,
      budget: { perHour: 20, perDay: 100 },
    },
  },
});

jobs.summonController("emails").on("summon", (event) => {
  console.log(`Summon: ${event.outcome}`);
});

const emails = jobs.queue("emails");
await emails.add("welcome", { to: "ada@example.com" });
console.log("Added a job");
