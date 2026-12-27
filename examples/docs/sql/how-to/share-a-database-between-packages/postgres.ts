import process from "node:process";
import { createCache, postgresDriver } from "@bunnery/cache";
import { BunJobs } from "@bunnery/jobs";
import { postgresStore } from "@bunnery/security/store";

// The same three on one Postgres database.
const url = process.env.DATABASE_URL ?? "";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url, syncSchema: true },
});
const cache = createCache({
  driver: postgresDriver({ url, syncSchema: true }),
});
const security = postgresStore({ url, syncSchema: true });

// Use each once, so each makes its tables. The job id
// keeps a second run from adding a second job.
const emails = jobs.queue<{ to: string }>("emails");
const to = "ada@example.com";
const jobId = "welcome-ada";
await emails.add("welcome", { to }, { jobId });
await cache.set("greeting", "hello", { ttl: 60_000 });
const before = await security.get("service", "checkout");
const owner = { owner: "ada" };
const revision = before?.revision ?? null;
await security.put("service", "checkout", owner, revision);

const service = await security.get("service", "checkout");
const waiting = await emails.count("waiting");
console.log(`Emails waiting: ${waiting}`);
const greeting = String(await cache.get("greeting"));
console.log(`Cached: ${greeting}`);
const doc = JSON.stringify(service?.doc) ?? "none";
console.log(`Service: ${doc}`);

await jobs.close();
await cache.close();
await security.close();
