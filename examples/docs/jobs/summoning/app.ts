import { BunJobs } from "@bunnery/jobs";
import { localCompute } from "@bunnery/jobs/provider";

// No worker runs here. The app summons one when needed.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  // Print only errors, to keep this page's output short.
  logger: (event) => {
    if (event.level === "error") console.error(event.message);
  },
  summon: {
    emails: {
      // A child process on this machine, running worker.ts.
      summoner: localCompute({
        entry: new URL("./worker.ts", import.meta.url),
        maxUnits: 1,
      }),
      maxWorkers: 1,
    },
  },
});

const controller = jobs.summonController("emails");
controller.on("summon", (event) => {
  if (event.outcome === "started") console.log("Summoned a worker");
});

const emails = jobs.queue<{ to: string }>("emails");
for (const to of ["ada", "grace", "alan"]) {
  await emails.add("welcome", { to: `${to}@example.com` });
}

// Wait until the summoned worker has sent all three.
while ((await emails.count("completed")) < 3) {
  await Bun.sleep(200);
}
console.log(`Sent: ${await emails.count("completed")}`);

// The worker leaves once the queue has been idle a while.
while ((await emails.listWorkers()).length > 0) {
  await Bun.sleep(200);
}
console.log("Workers running: 0");
await jobs.close();
