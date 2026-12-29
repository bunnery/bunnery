import { upkeep } from "./upkeep";

// One run now, rather than waiting for the night.
const job = await upkeep.add("refresh", {});
let done = await upkeep.getJob(job.id);
while (done?.state !== "completed") {
  await Bun.sleep(100);
  done = await upkeep.getJob(job.id);
}
const report = done.returnValue;
for (const feed of report?.feeds ?? []) {
  const copy = feed.ok ? "a new copy" : "the last good copy";
  console.log(`${feed.id}: ${feed.entries} ranges, ${copy}`);
}
console.log(`Analytics rows rolled up: ${report?.rolledUp}`);
await upkeep.close();
