import process from "node:process";
import { BunJobs } from "@bunnery/jobs";

// An admin program: it runs no worker, and controls them through the store.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const mail = jobs.workers.controller("mail");
const key = "billing.mail";

const [command, value] = process.argv.slice(2);
if (command === "pause") await mail.pause({ key });
if (command === "resume") await mail.resume({ key });
if (command === "concurrency")
  await mail.setConfig(key, { concurrency: Number(value) });

// Wait until every replica shows the change, then list them.
const wanted = (state: string | undefined, concurrency: number) =>
  (command !== "pause" || state === "paused") &&
  (command !== "resume" || state === "running") &&
  (command !== "concurrency" || concurrency === Number(value));
let workers = await mail.list();
while (!workers.every((one) => wanted(one.state, one.concurrency))) {
  await Bun.sleep(100);
  workers = await mail.list();
}
for (const one of workers) {
  console.log(`${one.key}: ${one.state}, concurrency ${one.concurrency}`);
}
await jobs.close();
