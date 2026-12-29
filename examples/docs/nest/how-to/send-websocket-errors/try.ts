import { z } from "zod";

/** The event the gateway sends back: its name and payload. */
const Reply = z.object({ data: z.array(z.json()) });

const socket = new WebSocket("ws://localhost:3000/rooms");
await new Promise((resolve) => (socket.onopen = resolve));

/** Sends one event, and prints the event that comes back. */
async function send(event: string, data?: string) {
  const answer = new Promise<string>((resolve) => {
    socket.onmessage = (message) => resolve(String(message.data));
  });
  const packet = { type: 2, namespace: "/", data: [event, data] };
  socket.send(JSON.stringify(packet));
  const reply = Reply.parse(JSON.parse(await answer));
  console.log(`${event}:`, JSON.stringify(reply.data));
}

await send("join", "cellar");
await send("join", "attic");
await send("crash");
await send("join", "lobby"); // the connection is still open
socket.close();
