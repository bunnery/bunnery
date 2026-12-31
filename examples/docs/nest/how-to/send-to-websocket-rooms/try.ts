import { z } from "zod";

const base = "ws://localhost:3000/lobby";

/** A packet the gateway sends: its event name and its text. */
const Packet = z.object({ data: z.tuple([z.string(), z.string()]) });

/** Joins a room, and prints what the connection hears. */
async function join(who: string, room: string) {
  const socket = new WebSocket(`${base}?room=${room}`);
  socket.addEventListener("message", (message) => {
    const [, text] = Packet.parse(JSON.parse(String(message.data))).data;
    console.log(`${who} (${room}) hears: ${text}`);
  });
  await new Promise((opened) => {
    socket.addEventListener("open", opened);
  });
  return socket;
}

const pause = () => Bun.sleep(100);

const ada = await join("ada", "kitchen");
const bob = await join("bob", "kitchen");
const cleo = await join("cleo", "garden");

const say = {
  type: 2, // an event
  namespace: "/lobby",
  data: ["say", "Dinner!"],
};
ada.send(JSON.stringify(say));
await pause();

// From outside the gateway: an ordinary HTTP request.
const rain = { room: "garden", text: "Rain at four" };
await fetch("http://localhost:3000/announcements", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(rain),
});
await pause();

for (const socket of [ada, bob, cleo]) socket.close();
