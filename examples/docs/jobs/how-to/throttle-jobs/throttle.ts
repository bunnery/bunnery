import { BunQueue, MemoryDriver } from "@bunnery/jobs";

const options = {
  namespace: "my-app",
  driver: new MemoryDriver(),
};
const emails = new BunQueue<{ user: string }>("emails", options);

// One digest per user per window. In an app, "1 hour".
async function sendDigest(user: string) {
  return await emails.add(
    "digest",
    { user },
    { throttle: { id: `digest:${user}`, ttl: "1 second" } },
  );
}

const first = await sendDigest("ada");
const second = await sendDigest("ada");
const grace = await sendDigest("grace");
console.log(`First add for ada: ${first.wasAdded}`);
console.log(`Second add for ada: ${second.wasAdded}`);
console.log(`Same job: ${second.id === first.id}`);
console.log(`First add for grace: ${grace.wasAdded}`);

await Bun.sleep(1100); // the window closes
const later = await sendDigest("ada");
console.log(`After the window: ${later.wasAdded}`);

console.log(`Waiting: ${await emails.count("waiting")}`);
await emails.close();
await options.driver.close();
