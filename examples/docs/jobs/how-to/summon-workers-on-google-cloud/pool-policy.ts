import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { cloudRunWorkerPool } from "@bunnery/jobs/providers/google";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

// Each summon raises the pool's instance count, up to 10;
// once both queues are idle, the count goes back to 0.
const pool = cloudRunWorkerPool({
  project: "my-project",
  region: "europe-west1",
  workerPool: "jobs-pool",
  maxInstances: 10,
});

// One pool serves both queues: a shared unit of the
// "media" group.
export const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
  summon: [
    {
      queues: ["emails", "images"],
      group: { name: "media", unit: "shared" },
      summoner: pool,
      budget: { perHour: 20, perDay: 100 },
    },
  ],
});
