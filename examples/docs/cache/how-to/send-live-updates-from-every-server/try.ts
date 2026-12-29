import { z } from "zod";

const Invalidate = z.object({ tags: z.array(z.string()) });

// A browser on the server at 4000 follows user 42.
const stream = await fetch("http://localhost:4000/__live/sse?tag=user:42");
if (!stream.body) throw new Error("no stream");
const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();

async function nextInvalidation() {
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("the stream ended");
    text += value;
    const event = /event: invalidate\nid: .*\ndata: (.*)\n/.exec(text);
    const data = event?.[1];
    if (data) return Invalidate.parse(JSON.parse(data)).tags;
  }
}
const heard = nextInvalidation();
await Bun.sleep(200); // until the stream is open

// Someone renames the user through the server at 3000.
const rename = await fetch("http://localhost:3000/users/42", {
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "Ada Lovelace" }),
});
console.log(`Renamed on 3000: ${rename.status}`);
console.log(`The browser on 4000 heard: ${(await heard).join(", ")}`);
await reader.cancel();
