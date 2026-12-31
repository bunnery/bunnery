import { BunJobs } from "@bunnery/jobs";

// Another service, the same database, its own namespace.
const jobs = new BunJobs({
  namespace: "billing",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const emails = jobs.queue<{ to: string }>("emails");

console.log(`billing: ${await emails.count("waiting")} waiting`);

// The same queue name and the same job id as the shop's.
await emails.add("receipt", { to: "ada@example.com" }, { jobId: "welcome-42" });

const done = Promise.withResolvers<void>();
const worker = jobs.worker<{ to: string }>(
  "emails",
  async (job) => {
    console.log(`billing ran ${job.id}: ${job.name}`);
    done.resolve();
  },
  { pollInterval: 50 },
);
void worker.run();

await done.promise;
await worker.close();
console.log(`queues: ${(await jobs.listQueues()).join(", ")}`);
await jobs.close();
