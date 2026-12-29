import process from "node:process";
import { BunJobs, lookupSummon, runSummoned } from "@bunnery/jobs";

const local = "postgres://127.0.0.1/app";
const url = process.env.DATABASE_URL ?? local;

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url },
});

// The pool's arguments carry no attempt id: the instance
// looks its attempt up. Undefined: it runs unsummoned.
const summon = await lookupSummon(jobs);

interface Email {
  to: string;
}
interface Image {
  path: string;
}

const emails = jobs.worker<Email>(
  "emails",
  async (job) => {
    await Bun.sleep(200); // pretend to send it
    console.log(`Sent to ${job.data.to}`);
  },
  { summon },
);
const images = jobs.worker<Image>(
  "images",
  async (job) => {
    await Bun.sleep(200); // pretend to resize it
    console.log(`Resized ${job.data.path}`);
  },
  { summon },
);

// Runs until Cloud Run stops the instance, which it does
// with SIGTERM and 10 s to finish.
await runSummoned([emails, images], {
  summon,
  mode: "until-stopped",
  grace: 10_000,
});
