import { z } from "zod";

/** The gateway's answer: an event name and its text. */
const Answer = z.object({ data: z.array(z.string()) });

const base = "ws://localhost:3000/ws";

/** Connects to path, asks for the latest, prints the answer. */
async function latest(path: string, named = path) {
  const socket = new WebSocket(`${base}${path}`);
  const opened = await new Promise<boolean>((resolve) => {
    socket.onopen = () => resolve(true);
    socket.onerror = () => resolve(false);
  });
  if (!opened) {
    console.log(`${path}: refused`);
    return;
  }
  const reply = new Promise<string>((resolve) => {
    socket.onmessage = (message) => resolve(String(message.data));
  });
  const packet = { type: 2, namespace: named, data: ["latest"] };
  socket.send(JSON.stringify(packet));
  const { data } = Answer.parse(JSON.parse(await reply));
  const label = named === path ? path : `${path} naming ${named}`;
  console.log(`${label}:`, JSON.stringify(data));
  socket.close();
}

await latest("/news");
await latest("/scores");
await latest("/weather");
// The connection's path decides, not the packet's namespace.
await latest("/news", "/scores");

// The upgrade to a path no gateway serves is answered 404.
const answer = await fetch("http://localhost:3000/ws/weather", {
  headers: {
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  },
});
console.log("upgrade to /ws/weather:", answer.status);
