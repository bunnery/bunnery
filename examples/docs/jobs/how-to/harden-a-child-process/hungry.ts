import { defineProcessor } from "@bunnery/jobs";

// A bug that keeps memory it never gives back.
export default defineProcessor<{ mb: number }, string>(async (job) => {
  const kept: Uint8Array[] = [];
  for (let n = 0; n < job.data.mb; n++) {
    kept.push(new Uint8Array(1024 * 1024).fill(1));
  }
  return `kept ${kept.length} MB`;
});
