import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { ecsRunTask } from "@bunnery/jobs/providers/aws";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// One Fargate task per summon, from your task definition.
const fargate = ecsRunTask({
  region: "eu-west-1",
  cluster: "jobs",
  taskDefinition: "jobs-worker",
  container: "worker",
  subnets: ["subnet-0abc1234"],
  securityGroups: ["sg-0abc1234"],
  stopTimeout: 60_000, // the task definition's, in ms
});

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: {
    emails: {
      summoner: fargate,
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
