import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const mail = jobs.queue("mail");

// Runs the jobs added so far on a worker with this key, then
// closes it, so each worker here takes its own share.
async function runOn(key: string, ids: string[]) {
  await mail.addBulk(
    ids.map((jobId) => ({ name: "send", data: {}, opts: { jobId } })),
  );
  const worker = jobs.worker("mail", async () => "sent", { key });
  const done = Promise.withResolvers<void>();
  let left = ids.length;
  worker.on("completed", () => {
    if (--left === 0) done.resolve();
  });
  void worker.run();
  await done.promise;
  await worker.close();
}

const started = Date.now();
await runOn("mail.server-a", ["ok-1", "ok-2"]);
const between = Date.now();
await runOn("mail.server-b", ["ok-3", "ok-4", "ok-5"]);

// Who ran one job: its worker's key, id, host and process.
const job = await mail.getJob("ok-1");
console.log(`ok-1 ran on ${job?.processedBy?.key}`);

// Every job one worker finished.
const byB = await mail.list("completed", { workerKey: "mail.server-b" });
console.log(`server-b ran: ${byB.map((done) => done.id).join(", ")}`);

// What one worker finished in a time range.
const early = await mail.list("completed", {
  workerKey: ["mail.server-a", "mail.server-b"],
  finishedTo: between,
});
console.log(`finished before b started: ${early.length}`);

// Of the jobs added this hour, how many are in each state now.
const added = await mail.countAdded({ from: started, to: Date.now() + 1 });
console.log(`added: ${added.completed} completed, ${added.waiting} waiting`);
await jobs.close();
