import { readSse } from "@bunnery/common/sse";

// Two copies of the app, as a load balancer would have.
const first = "http://localhost:3000/news";
const second = "http://localhost:4000/news";

// A visitor connected to the second copy.
const answer = await fetch(second);
const events = readSse(answer.body!);

// News posted to the first copy.
await Bun.sleep(200);
await fetch(first, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "Rye is back" }),
});

for await (const item of events) {
  if (item.kind !== "event") continue;
  console.log(`port 4000 got: ${item.event} ${item.data}`);
  break;
}
