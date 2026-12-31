import { jobs } from "./jobs";

// One worker runs every kind of job defined.
const worker = await jobs.start();
const ran = new Promise<void>((done) => {
  worker.once("completed", () => done());
});

// Now.
await jobs.now("sendWelcome", { to: "ada@example.com" });

// In five minutes.
await jobs
  .run("sendWelcome", { to: "grace@example.com" })
  .in("5 minutes")
  .start();

// Every day at three in the morning.
await jobs.schedule("cleanUp").every("0 3 * * *").start();

await ran;
const queue = jobs.queue("jobs");
console.log(`Later: ${await queue.count("delayed")}`);
const [daily] = await queue.listRepeatables();
console.log(`Every day: ${daily?.name}`);
await jobs.close();
