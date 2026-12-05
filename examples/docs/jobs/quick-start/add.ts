import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue<{ to: string }>("emails", {
  namespace: "my-app",
  driver: { type: "file", root: "./jobs-data" },
});

const job = await emails.add("welcome", {
  to: "ada@example.com",
});
console.log(`Added a ${job.name} job. It is ${job.state}.`);

await emails.close();
