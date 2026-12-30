import process from "node:process";
import { BunJobs, DriverError } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "shop",
  // A file in a folder nobody has made yet: like a database that is down.
  driver: { type: "sql", url: Bun.env.JOBS_DB ?? "./data/jobs.sqlite" },
  logger: () => {},
});
jobs.define<{ to: string }>("sendEmail", (job) => `sent to ${job.data.to}`);

async function start() {
  try {
    // Resolves the worker once it is connected and its queue made.
    return await jobs.start({ pollInterval: 10 });
  } catch (error) {
    if (!(error instanceof DriverError)) throw error;
    console.error(`Cannot start: ${error.driver} failed in ${error.operation}`);
    // A supervisor (systemd, Docker, Kubernetes) starts it again.
    process.exit(1);
  }
}

const worker = await start();
console.log("Worker ready");

const done = Promise.withResolvers<string>();
worker.on("completed", (_job, result) => done.resolve(String(result)));
await jobs.now("sendEmail", { to: "customer@example.com" });
console.log(`The job: ${await done.promise}`);
await jobs.close();
