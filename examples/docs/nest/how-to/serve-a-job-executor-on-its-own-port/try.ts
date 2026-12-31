import { BunJobs, MemoryDriver } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "try", driver: new MemoryDriver() });
const worker = jobs.remoteWorker("media", {
  url: "http://127.0.0.1:7000/jobs",
  secret: Bun.env.EXECUTOR_SECRET!,
});
void worker.run();

const queue = jobs.queue("media");
const job = await queue.add("resize", { width: 640 });
await Bun.sleep(1000); // the executor runs it
console.log("job:", JSON.stringify((await queue.getJob(job.id))?.returnValue));

// The public port does not answer the executor's protocol.
const outside = await fetch("http://127.0.0.1:3000/jobs/readyz");
console.log("public /jobs/readyz:", outside.status);

await jobs.close();
