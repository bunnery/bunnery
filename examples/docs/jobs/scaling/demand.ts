import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

for (let i = 1; i <= 5; i++) {
  const to = `user${i}@example.com`;
  await emails.add("welcome", { to });
}

const counts = await emails.getDemand();
console.log(`Could start now: ${counts.demand}`);
console.log(`Not finished yet: ${counts.outstanding}`);
console.log(`Workers running: ${counts.workers}`);

await emails.close();
