import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { renderJob } from "@bunnery/jobs/providers/render";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// One one-off job per summon, on your service's last build.
// The key is read from RENDER_API_KEY.
const render = renderJob({
  service: "srv-replace-me-with-your-service-id",
  command: "bun worker.ts",
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: render,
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
