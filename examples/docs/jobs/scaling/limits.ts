import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

// Shared by every worker, in every program.
await emails.setLimits({
  concurrency: 20, // jobs running at once, in total
  rate: { max: 100, duration: "1 minute" },
});

console.log(await emails.getLimits());
await emails.close();
