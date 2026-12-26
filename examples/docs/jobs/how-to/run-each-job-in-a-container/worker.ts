import process from "node:process";
import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

// The worker has a secret. The containers never see it.
process.env.DATABASE_URL ??= "postgres://user:password@db/app";

const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;
const scripts = new BunQueue<{ script: string }>("scripts", options);

const worker = new BunQueueWorker<{ script: string }, string>(
  "scripts",
  new URL("./processors.ts", import.meta.url),
  {
    ...options,
    target: {
      kind: "container",
      image: "my-jobs",
      processor: "/app/processors.ts", // its path in the image
      limits: { memory: "256m", cpus: 1, pids: 128, tmpfs: "64m" },
    },
  },
);
worker.on("completed", (job, result) => {
  console.log(`${job.data.script}: ${result}`);
  void worker.close();
});

await scripts.add("run", { script: "user-upload.ts" });
await worker.run(); // checks Docker can isolate, first
await scripts.close();
