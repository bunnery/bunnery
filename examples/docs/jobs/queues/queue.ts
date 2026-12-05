import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue<{ to: string }>("emails", {
  namespace: "my-app",
  driver: { type: "memory" }, // starts empty on every run
});

// Runs as soon as a worker is free.
const now = await emails.add("welcome", {
  to: "ada@example.com",
});

// Runs no sooner than an hour from now.
const later = await emails.add(
  "reminder",
  { to: "ada@example.com" },
  { delay: 60 * 60 * 1000 },
);

// Runs before the others: lower numbers go first.
const urgent = await emails.add(
  "login-code",
  { to: "grace@example.com" },
  { priority: -10 },
);

for (const job of [now, later, urgent])
  console.log(`${job.name}: ${job.state}`);

console.log(await emails.count());
await emails.close();
