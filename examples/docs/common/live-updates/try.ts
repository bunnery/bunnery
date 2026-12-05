import { readSse } from "@kingsleyweb/bun-common/sse";

const site = "http://127.0.0.1:3000";
const stop = new AbortController();

const stream = await fetch(`${site}/scores`, {
  signal: stop.signal,
});
console.log("Stream:", stream.headers.get("content-type"));

let seen = 0;
for await (const item of readSse(stream.body!)) {
  if (item.kind !== "event") continue;
  console.log(`Event ${item.event}: ${item.data}`);
  seen += 1;
  if (seen === 3) break;
  const goal = await fetch(`${site}/goal`, { method: "POST" });
  console.log("Goal posted:", await goal.text());
}

stop.abort();
