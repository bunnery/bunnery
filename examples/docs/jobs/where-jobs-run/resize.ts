import process from "node:process";
import { defineProcessor } from "@bunnery/jobs";

// Runs in a process of its own, one per attempt.
export default defineProcessor<{ file: string }, string>(async (job) => {
  await Bun.sleep(50); // pretend to resize the image
  const mode = process.env.BUN_JOBS_MODE;
  return `${job.data.file} resized in a ${mode}`;
});
