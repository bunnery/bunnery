import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

const nightly = jobs.runner<{ customers: string[] }, number>({
  id: "nightly-invoices",
  file: new URL("./nightly.ts", import.meta.url),
  schedule: { cron: "0 2 * * *", tz: "Europe/London" },
  args: {
    customers: ["ada@example.com", "grace@example.com"],
  },
});

// Resolves with the next run's result.
function nextResult() {
  return new Promise<number>((resolve) => {
    nightly.once("finished", (_run, added) => resolve(added));
  });
}

await nightly.start();

// Run it now rather than wait for 2:00.
let result = nextResult();
await nightly.trigger();
console.log(`Jobs added: ${await result}`);

// Again, as a second trigger the same night would.
result = nextResult();
await nightly.trigger();
console.log(`Jobs added the second time: ${await result}`);

// Wait for the worker to send both.
const invoices = jobs.queue("invoices");
while ((await invoices.count("completed")) < 2) {
  await Bun.sleep(100);
}
console.log("Both invoices sent");
await jobs.close();
