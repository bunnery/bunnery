import type { FetchInit } from "@bunnery/common";
import { app } from "./server";

const encoder = new TextEncoder();

// A body that says so when something reads it. With
// highWaterMark 0, nothing is pulled until it is read.
function watchedBody(text: string) {
  return new ReadableStream(
    {
      pull(controller) {
        console.log("  (body read)");
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}

async function post(label: string, init: FetchInit) {
  const answer = await app.fetch("/notes", {
    method: "POST",
    ...init,
  });
  const text = (await answer.text()).trim();
  console.log(label, answer.status, text);
}

const note = '{"text":"Buy flour"}';
const type = "application/json";

// 1. From a banned address.
await post("banned:", {
  remoteAddress: "203.0.113.9",
  headers: { "content-type": type },
  body: watchedBody(note),
});

// 2. Says it is 5 MB.
await post("too large:", {
  remoteAddress: "198.51.100.4",
  headers: {
    "content-type": type,
    "content-length": "5000000",
  },
  body: watchedBody(note),
});

// 3. Anyone else.
await post("accepted:", {
  remoteAddress: "198.51.100.4",
  headers: { "content-type": type },
  body: watchedBody(note),
});
