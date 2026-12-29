import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { cloudRunJob } from "@bunnery/jobs/providers/google";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// One execution of the Cloud Run job per summon. The token
// comes from GOOGLE_APPLICATION_CREDENTIALS, or from the
// metadata server when this runs on Google Cloud.
const cloudRun = cloudRunJob({
  project: "my-project",
  region: "europe-west1",
  job: "jobs-worker",
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: cloudRun,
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
