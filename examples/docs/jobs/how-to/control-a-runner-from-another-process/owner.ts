import type { Args } from "./cleanup";
import process from "node:process";
import { BunRunner } from "@bunnery/jobs";

// The program that owns the runner: it runs its schedule.
const runner = new BunRunner<Args, string>({
  id: "nightly-cleanup",
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
  file: new URL("./cleanup.ts", import.meta.url),
  executionMode: "in-process",
  schedule: "0 2 * * *",
  args: { days: 90 },
  control: true,
});
runner.on("paused", () => console.log("owner: paused"));
runner.on("resumed", () => console.log("owner: resumed"));
runner.on("finished", (_run, result) => console.log(`owner: ${result}`));

process.once("SIGTERM", () => void runner.stop());
await runner.start();
console.log("Owner running nightly-cleanup");
