import { Keyv } from "keyv";

const sessions = new Keyv({ namespace: "sessions" }); // in memory

await sessions.set("abc", { user: "ada" }, 60_000);
console.log(JSON.stringify(await sessions.get("abc")));
console.log(await sessions.has("abc"));

await sessions.delete("abc");
console.log(await sessions.get("abc"));

await sessions.set("expires", "soon", 100);
await Bun.sleep(150);
console.log(await sessions.get("expires"));

await sessions.disconnect();
