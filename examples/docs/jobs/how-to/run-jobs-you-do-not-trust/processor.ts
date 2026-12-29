import { defineProcessor } from "@bunnery/jobs";

// Runs inside the container: someone else's script, with nothing of yours.
export default defineProcessor<{ script: string }>(async (job) => {
  const run = Bun.spawn(["bun", "-e", job.data.script], { stdout: "pipe" });
  return await new Response(run.stdout).text();
});
