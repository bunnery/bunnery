import { BunJobs, createDriver } from "@bunnery/jobs";

// One store, shared by your app and an admin program.
const driver = createDriver({ type: "memory" });
const app = new BunJobs({ namespace: "my-app", driver });
const admin = new BunJobs({ namespace: "my-app", driver });

// The app's code says three attempts.
const emails = app.queue("emails", { defaultJobOptions: { attempts: 3 } });
await emails.add("send", { to: "ada@example.com" }, { jobId: "a" });
await emails.add("send", { to: "bo@example.com" }, { jobId: "b", attempts: 2 });

// The admin raises it to five, with a longer backoff, while the app runs.
const settings = admin.queue("emails");
const saved = await settings.setJobDefaults({
  attempts: 5,
  backoff: { type: "exponential", delay: 2_000 },
});
console.log(`saved: attempts ${saved.effective.attempts}`);

// The app picks it up within a second, for the jobs it adds next.
await Bun.sleep(saved.propagationMs + 100);
const next = await emails.add("send", { to: "cy@example.com" }, { jobId: "c" });
console.log(`a new job: attempts ${next.opts.attempts}`);

// The jobs already waiting: count first, then rewrite them.
const plan = await settings.applyJobDefaults({ seq: saved.seq, dryRun: true });
console.log(
  `dry run: ${plan.rewritten} to rewrite, ${plan.unchanged} already right`,
);
let cursor: string | null = null;
do {
  const page = await settings.applyJobDefaults({ seq: saved.seq, cursor });
  cursor = page.next;
} while (cursor !== null);

for (const job of await emails.list("waiting")) {
  const backoff = JSON.stringify(job.opts.backoff);
  console.log(`${job.id}: attempts ${job.opts.attempts}, backoff ${backoff}`);
}
await app.close();
await admin.close();
