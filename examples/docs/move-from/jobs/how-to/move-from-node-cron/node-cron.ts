import cron from "node-cron";

async function sendDigest(team: string) {
  await Bun.sleep(50); // pretend to send the digest
  return `digest sent to ${team}`;
}

// The app before the move: node-cron in the app's own process.
const task = cron.schedule("0 3 * * *", () => sendDigest("ops"), {
  name: "digest",
  timezone: "Europe/London",
  noOverlap: true, // skip a run while the last one is going
  distributed: true, // one instance per fire, by its coordinator
});

task.on("execution:finished", (ctx) => {
  console.log(ctx.execution?.result);
});
