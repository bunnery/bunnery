import { BunJobs } from "@bunnery/jobs";
import { localCompute } from "@bunnery/jobs/provider";

const media = ["renders", "thumbs", "previews"];

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  logger: () => {}, // this page prints what it needs
  summon: [
    {
      queues: media,
      summoner: localCompute({
        entry: new URL("./worker.ts", import.meta.url),
        output: "ignore",
      }),
      // One worker process for all three queues.
      group: {
        name: "media-batch",
        unit: "shared",
        budget: { perHour: 2, perDay: 10 },
      },
    },
  ],
});

// One controller serves the whole group.
let started = 0;
const first = Promise.withResolvers<void>();
jobs.summonController("renders").on("summon", (event) => {
  if (event.outcome !== "started") return;
  started++;
  first.resolve();
});

for (const queue of media) {
  await jobs.queue(queue).add("work", {});
}

// Wait until no job is left, and the worker has left too.
const left = async () => {
  let total = 0;
  for (const queue of media) {
    const queued = jobs.queue(queue);
    total += await queued.count("waiting");
    total += await queued.count("active");
    total += (await queued.listWorkers()).length;
  }
  return total;
};
await first.promise;
while ((await left()) > 0) {
  await Bun.sleep(200);
}
for (const queue of media) {
  const done = await jobs.queue(queue).count("completed");
  console.log(`${queue}: ${done} completed`);
}
console.log(`worker processes started: ${started}`);
await jobs.close();
