import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue<{ order: number }>("emails", {
  namespace: "my-app",
  driver: { type: "memory" },
});

// The checkout page was submitted twice.
for (let click = 1; click <= 2; click++) {
  const job = await emails.add(
    "receipt",
    { order: 1001 },
    { jobId: "receipt-1001" },
  );
  console.log(`Click ${click}: added ${job.wasAdded}`);
}

const waiting = await emails.count("waiting");
console.log(`Jobs waiting: ${waiting}`);
await emails.close();
