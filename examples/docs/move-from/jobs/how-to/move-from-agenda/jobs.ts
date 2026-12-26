import { BunJobs } from "@bunnery/jobs";

interface Email {
  to: string;
}

// Agenda's backend becomes a driver. Leaving MongoDB,
// this one is a SQLite file. To stay on MongoDB:
// driver: { type: "mongodb", url: process.env.MONGO_URL }
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  processEvery: "30 seconds", // Agenda: processEvery
});

// Agenda: agenda.define(name, fn, { concurrency })
const sent = Promise.withResolvers<void>();
jobs.define<Email>(
  "sendEmail",
  async (job) => {
    console.log(`Sent to ${job.data.to}`); // job.attrs.data
    sent.resolve();
  },
  { concurrency: 5 },
);
await jobs.start();

// Agenda: agenda.every("1 hour", name, data)
await jobs
  .schedule<Email>("sendEmail")
  .every("1 hour")
  .withData({ to: "team@example.com" })
  .unique("hourly-email")
  .start();

// Agenda: agenda.schedule("in 5 minutes", name, data)
await jobs
  .run<Email>("sendEmail", { to: "admin@example.com" })
  .in("5 minutes")
  .start();

// Agenda: agenda.now(name, data)
await jobs.now<Email>("sendEmail", { to: "support@example.com" });

// Agenda: agenda.create(name, data) ... draft.save()
await jobs
  .create<Email>("sendEmail", { to: "ops@example.com" })
  .unique("ops-email") // an id, not a query
  .priority(-1) // lower runs first
  .schedule("in 10 minutes")
  .save();

await sent.promise;
const queue = jobs.queue("jobs");
const later = await queue.count("delayed");
const series = await queue.listRepeatables();
console.log(`Later: ${later}, repeating: ${series.length}`);
await jobs.close();
