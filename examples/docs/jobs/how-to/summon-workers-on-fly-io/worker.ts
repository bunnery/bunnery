import process from "node:process";
import { BunJobs, runSummoned } from "@bunnery/jobs";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
});

interface Email {
  to: string;
}

const worker = jobs.worker<Email>("emails", async (job) => {
  await Bun.sleep(200); // pretend to send it
  console.log(`Sent to ${job.data.to}`);
});

// A woken Machine gets no summon arguments: its command
// was fixed when you created it. So the grace is set here,
// to match the Machine's kill_timeout.
await runSummoned(worker, {
  mode: "exit-on-idle",
  grace: 60_000,
});
