import { app, cache } from "./app";
import { tagHeader } from "./purge";

async function read() {
  const answer = await app.fetch("/posts/7");
  const state = answer.headers.get("x-cache");
  const tags = answer.headers.get(tagHeader);
  console.log(`${state}: ${await answer.text()}`);
  console.log(`  ${tagHeader}: ${tags}`);
}

await read();
await read();
await app.fetch("/posts/7", { method: "POST" });
await read();
await cache.close();
