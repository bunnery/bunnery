import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
const reminders = new BunQueue<{ to: string }>("reminders", options);

// 24 hours from now, in milliseconds.
const day = 24 * 60 * 60 * 1000;
const later = { delay: day };
const ada = await reminders.add("remind", { to: "ada" }, later);

// At 9:00 next Monday, on this computer's clock.
const monday = new Date();
const daysToMonday = (8 - monday.getDay()) % 7 || 7;
monday.setDate(monday.getDate() + daysToMonday);
monday.setHours(9, 0, 0, 0);
const at = { runAt: monday };
const lin = await reminders.add("remind", { to: "lin" }, at);

console.log(`ada: ${ada.state}, lin: ${lin.state}`);

// Ada asks for the reminder sooner.
const moved = await ada.reschedule("in 30 minutes");
const runAt = moved?.runAt ?? 0;
const minutes = Math.round((runAt - Date.now()) / 60_000);
console.log(`ada now runs in ${minutes} minutes`);

const worker = new BunQueueWorker<{ to: string }>(
  "reminders",
  (job) => console.log(`Reminded ${job.data.to}`),
  options,
);
// Stop once one reminder is sent: this is a demo.
worker.on("completed", () => void worker.close());
const running = worker.run();

// Lin acts first: send hers now. Ada cancels hers.
await lin.promote();
await ada.remove();

await running;
const delayed = await reminders.count("delayed");
console.log(`Still delayed: ${delayed}`);
await reminders.close();
