import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { localCompute } from "@bunnery/jobs/provider";

// A secret of the app's own: no worker is given it.
process.env.API_KEY = "replace-me-not-a-real-key";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  logger: (event) => {
    if (event.level === "error") console.error(event.message);
  },
  summon: {
    thumbnails: {
      summoner: localCompute({
        entry: new URL("./worker.ts", import.meta.url),
        maxUnits: 2, // at most two child processes at once
        env: { REGION: "eu" }, // what they get beyond the basics
        output: { file: "units.log" }, // their stdout and stderr
      }),
      maxWorkers: 2,
      jobsPerWorker: 5, // one worker per five waiting jobs
    },
  },
});

// What each job answers: worker.ts returns it.
interface Seen {
  pid: number;
  region: string;
  apiKey: "present" | "absent";
}
const thumbnails = jobs.queue<{ i: number }, Seen>("thumbnails");
await thumbnails.addBulk(
  Array.from({ length: 10 }, (_, i) => ({ name: "thumb", data: { i } })),
);

while ((await thumbnails.count("completed")) < 10) {
  await Bun.sleep(200);
}
const done = await thumbnails.list("completed");
const pids = new Set(done.map((job) => job.returnValue?.pid));
const seen = done[0]?.returnValue;
console.log(`Completed: ${done.length}, by ${pids.size} processes`);
console.log(`REGION: ${seen?.region}, API_KEY: ${seen?.apiKey}`);

while ((await thumbnails.listWorkers()).length > 0) {
  await Bun.sleep(200);
}
console.log("Workers running: 0");
await jobs.close();
