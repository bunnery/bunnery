import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "redis", url: "redis://127.0.0.1:6379" },
});

// Added here, run there: the executor's handler for "echo" runs it.
await jobs.queue("reports").add("echo", { month: "2026-12" });

// The executor's address and the secret it was started with.
const worker = jobs.remoteWorker("reports", {
  url: "http://127.0.0.1:8080/bun-jobs",
  secret: Bun.env.EXECUTOR_SECRET!,
  binding: "http-stream",
});

// Takes the queue's jobs until it is closed.
await worker.run();
