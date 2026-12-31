import process from "node:process";
import { defineProcessor } from "@bunnery/jobs";

// Runs inside a fresh container, one per attempt. Here it
// checks what a hostile script could reach from there.
export default defineProcessor<{ script: string }, string>(async (job) => {
  await job.log(`running ${job.data.script}`);
  const secret = process.env.DATABASE_URL ?? "none";
  const network = await fetch("https://example.com").then(
    () => "reachable",
    () => "unreachable",
  );
  return `secret: ${secret}, network: ${network}`;
});
