import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const media = jobs.queue<{ file: string }>("media");

// Sends each attempt to the executor, and keeps the rest:
// the claim, the lock, retries and the result.
const worker = jobs.remoteWorker("media", {
  url: "http://127.0.0.1:4000/",
  secret,
});
let settled = 0;
const settle = () => {
  if (++settled === 2) void worker.close();
};
worker.on("completed", settle);
worker.on("dead", settle);

const resize = await media.add("resize", { file: "cat.jpg" });
const other = await media.add("transcode", { file: "cat.mov" });
await worker.run();

for (const job of [resize, other]) {
  const ended = await job.refresh();
  const why = ended?.returnValue ?? ended?.failedReason?.name;
  console.log(`${job.name}: ${ended?.state}, ${String(why)}`);
}
await jobs.close();
