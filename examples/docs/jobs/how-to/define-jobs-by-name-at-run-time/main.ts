import { JobDataValidationError } from "@bunnery/jobs";
import { z } from "zod";
import { jobs } from "./jobs";
import { usePlugin } from "./plugins";

// Found at run time: in a config file, a folder.
const audit = usePlugin({
  name: "audit",
  schema: z.object({ action: z.string().min(1) }),
  run: (data) => `audited ${data.action}`,
});
const reindex = usePlugin({
  name: "reindex",
  schema: z.object({ index: z.string() }),
  run: (data) => `reindexed ${data.index}`,
});

const worker = await jobs.start();
const done = Promise.withResolvers<void>();
let completed = 0;
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${String(result)}`);
  if (++completed === 3) done.resolve();
});

// A name from the job map, typed by it.
await jobs.now("welcome", { to: "ada@example.com" });
// The names found at run time, typed by their schemas.
await audit({ action: "sign-in" });
await reindex({ index: "orders" });
await done.promise;

// The schema checks the data where the job is added.
try {
  await audit({ action: "" });
} catch (error) {
  if (error instanceof JobDataValidationError) {
    console.log(`refused: ${error.issues[0]?.path}`);
  }
}
await jobs.close();
