import process from "node:process";
import { defineProcessor } from "@bunnery/jobs";

const names = ["REGION", "NODE_ENV", "PAYMENTS_KEY"];

// Runs in a child process of its own, one per attempt.
export default defineProcessor<{ report: string }, string>(async (job) => {
  if (job.name === "noisy") {
    // A bug that prints far more than anyone reads.
    for (let n = 1; n <= 1000; n++) console.log(`line ${n}`);
  }
  const seen = names.map((name) => `${name}=${process.env[name] ?? "(unset)"}`);
  return `${job.data.report}: ${seen.join(" ")}`;
});
