import { BunRunner } from "@bunnery/jobs";

const runner = new BunRunner<{ month: string }, string>({
  id: "monthly-report",
  namespace: "my-app",
  file: new URL("./report.ts", import.meta.url),
  // One run at a time; a trigger while busy waits its turn.
  runMode: "single",
  queueRuns: true,
});

// Resolves once all three runs have finished.
const allDone = Promise.withResolvers<void>();
let finished = 0;
runner.on("finished", (run, result) => {
  console.log(`Finished (${run.source}): ${result}`);
  if (++finished === 3) allDone.resolve();
});
await runner.start();

// What a button or an API route would call.
async function ask(month: string, force = false) {
  const answer = await runner.trigger({ args: { month }, force });
  if (answer.outcome === "skipped") {
    return `skipped, ${answer.reason}`;
  }
  return answer.outcome;
}

console.log(`November: ${await ask("2026-11")}`);
console.log(`December: ${await ask("2026-12")}`);

await runner.pause();
console.log(`While paused: ${await ask("2027-01")}`);
console.log(`Forced: ${await ask("2027-01", true)}`);
await runner.resume();

await allDone.promise;
await runner.stop();
