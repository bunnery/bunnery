import { readSse } from "@bunnery/common/sse";
import { z } from "zod";

const url = "http://localhost:3000/prices";

/** Opens the stream; next() waits for the next event. */
async function listen(name: string, lastEventId = "") {
  const headers: Record<string, string> = {};
  if (lastEventId) headers["last-event-id"] = lastEventId;
  const response = await fetch(url, { headers });
  const events = readSse(response.body!)[Symbol.asyncIterator]();
  let lastId = "";
  return {
    async next() {
      for (;;) {
        const { value, done } = await events.next();
        if (done) return;
        if (value.kind !== "event") continue;
        lastId = value.id;
        console.log(`${name} got ${value.event} ${value.data}`);
        return;
      }
    },
    lastId: () => lastId,
    leave: () => events.return?.(),
  };
}

/** What a price change answers. */
const Sent = z.object({ listeners: z.number() });

/** Sets the price; the answer says how many listeners heard it. */
async function setPrice(price: number) {
  const answer = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ price }),
  });
  return Sent.parse(await answer.json());
}

const ada = await listen("ada");
await ada.next();
const bo = await listen("bo");
await bo.next();

const sent = await setPrice(101);
console.log(`101 reached ${sent.listeners} listeners`);
await ada.next();
await bo.next();

// ada's connection drops, and the price changes twice.
await ada.leave();
await setPrice(102);
await setPrice(103);

// ada comes back with the id of the last event it read.
const back = await listen("ada again", ada.lastId());
await back.next();
await back.next();

await back.leave();
await bo.leave();
