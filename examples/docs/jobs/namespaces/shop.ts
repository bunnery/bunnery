import { BunJobs } from "@bunnery/jobs";

// The shop's own name for its jobs, on the shared database.
const jobs = new BunJobs({
  namespace: "shop",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const emails = jobs.queue<{ to: string }>("emails");

// The same id twice is one job: adding it again does nothing.
await emails.add("welcome", { to: "ada@example.com" }, { jobId: "welcome-42" });

const waiting = await emails.count("waiting");
console.log(`shop: ${waiting} waiting in emails`);
await jobs.close();
