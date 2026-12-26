import { createCache, memoryDriver } from "@bunnery/cache";

const cache = createCache({ driver: memoryDriver() });
const sessions = cache.namespace("sessions");

await sessions.set("abc", { user: "ada" }, { ttl: 60_000 });
console.log(JSON.stringify(await sessions.get("abc")));
console.log(await sessions.has("abc"));

await sessions.delete("abc");
console.log(await sessions.get("abc"));

await sessions.set("expires", "soon", { ttl: 100 });
await Bun.sleep(150);
console.log(await sessions.get("expires"));

await cache.close();
