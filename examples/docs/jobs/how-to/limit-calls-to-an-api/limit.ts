import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  MemoryDriver, // keeps them in memory
} from "@kingsleyweb/bun-jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };

const sms = new BunQueue<{ to: string }>("sms", options);
// The provider allows 2 messages a second.
const rate = { max: 2, duration: "1 second" };
await sms.setLimits({ rate });
for (let i = 1; i <= 6; i++)
  await sms.add("send", { to: `+44 7700 90000${i}` });

const perSecond = new Map<number, number>();
let sent = 0;
const worker = new BunQueueWorker<{ to: string }>(
  "sms",
  () => {
    const second = Math.floor(Date.now() / 1000);
    perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
    if (++sent === 6) void worker.close();
  },
  { ...options, concurrency: 5 },
);
await worker.run();

const most = Math.max(...perSecond.values());
console.log(`Sent ${sent} messages`);
console.log(`Most in one second: ${most}`);
await sms.close();
