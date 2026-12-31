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
      maxWorkers: 1,
      // Two workers an hour, and ten a day, for the three together.
      group: { name: "media", budget: { perHour: 2, perDay: 10 } },
    },
  ],
});

const outcomes = new Map<string, string>();
for (const queue of media) {
  jobs.summonController(queue).on("summon", (event) => {
    if (event.outcome === "started" || event.outcome === "budget-exhausted") {
      outcomes.set(queue, event.outcome);
    }
  });
}

for (const queue of media) {
  await jobs.queue(queue).add("work", {});
  await Bun.sleep(300); // one queue after another
}

// Wait until each queue has had its answer, and the two
// workers have finished and left.
const busy = async () => {
  let total = 0;
  for (const queue of ["renders", "thumbs"]) {
    const queued = jobs.queue(queue);
    total += 1 - (await queued.count("completed"));
    total += (await queued.listWorkers()).length;
  }
  return total;
};
while (outcomes.size < 3 || (await busy()) > 0) {
  await Bun.sleep(200);
}
for (const queue of media) {
  const waiting = await jobs.queue(queue).count("waiting");
  console.log(`${queue}: ${outcomes.get(queue)}, ${waiting} waiting`);
}
const { group } = await jobs.summonController("previews").status();
const used = group?.budget;
console.log(`media: ${used?.hour} of ${used?.perHour} this hour`);
await jobs.close();
