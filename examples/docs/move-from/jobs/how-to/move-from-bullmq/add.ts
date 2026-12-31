import { emails } from "./queue";

// BullMQ: new Worker(..., { limiter: { max, duration } })
await emails.setLimits({
  rate: { max: 10, duration: "1 second" },
});

// BullMQ: queue.add(name, data, opts), the same shape.
const welcome = {
  jobId: "welcome:ada",
  attempts: 3,
  backoff: { type: "exponential", delay: 1000 },
  removeOnComplete: { count: 1000 },
} as const;
const ada = { to: "ada@example.com" };
await emails.add("welcome", ada, welcome);
// The same jobId again: nothing new is added.
const again = await emails.add("welcome", ada, welcome);
console.log(`Second add was added: ${again.wasAdded}`);

// BullMQ: repeat: { pattern: "0 8 * * *", tz }
await emails.add(
  "digest",
  { to: "team@example.com" },
  {
    repeat: {
      cron: "0 8 * * *",
      tz: "Europe/London",
      key: "daily-digest",
    },
  },
);

const waiting = await emails.count("waiting");
const series = await emails.listRepeatables();
console.log(`Waiting: ${waiting}, series: ${series.length}`);
await emails.close();
