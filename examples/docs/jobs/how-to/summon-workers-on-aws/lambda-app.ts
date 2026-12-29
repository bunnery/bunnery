import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { lambdaInvoke } from "@bunnery/jobs/providers/aws";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// One asynchronous invocation per summon.
const lambda = lambdaInvoke({
  region: "eu-west-1",
  functionName: "jobs-worker",
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: lambda,
      maxWorkers: 2,
      budget: { perHour: 20, perDay: 100 },
    },
  },
});

const emails = jobs.queue("emails");
await emails.add("welcome", { to: "ada@example.com" });
console.log("Added a job");
