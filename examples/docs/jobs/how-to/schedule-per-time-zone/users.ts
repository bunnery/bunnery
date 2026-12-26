import { BunQueue, MemoryDriver } from "@bunnery/jobs";

const driver = new MemoryDriver();
const digests = new BunQueue<{ user: string }>("digests", {
  namespace: "my-app",
  driver,
});

// One series per user, at 9am where that user is.
async function scheduleDigest(user: string, timeZone: string) {
  await digests.add(
    "morning-digest",
    { user },
    { repeat: { cron: "0 9 * * *", tz: timeZone, key: `digest:${user}` } },
  );
}

// When a user leaves, their series goes with them, and so
// does the digest already scheduled.
async function stopDigest(user: string) {
  await digests.removeRepeatable(`digest:${user}`);
}

// When a user moves: remove, then add in the new zone.
async function moveUser(user: string, timeZone: string) {
  await stopDigest(user);
  await scheduleDigest(user, timeZone);
}

// Print each user's next digest, on their own clock.
async function show(label: string) {
  console.log(label);
  for (const series of await digests.listRepeatables()) {
    const at = new Intl.DateTimeFormat("en-GB", {
      timeZone: series.tz ?? "UTC",
      hour: "2-digit",
      minute: "2-digit",
    }).format(series.nextRunAt ?? 0);
    console.log(`  ${series.key}: ${at} in ${series.tz}`);
  }
  const waiting = await digests.list("delayed");
  console.log(`  Digests scheduled: ${waiting.length}`);
}

await scheduleDigest("ada", "Europe/London");
await scheduleDigest("grace", "America/New_York");
await scheduleDigest("alan", "Asia/Tokyo");
await show("Three users:");

await moveUser("grace", "Europe/Berlin");
await stopDigest("alan");
await show("Grace moved, Alan left:");

await digests.close();
await driver.close();
