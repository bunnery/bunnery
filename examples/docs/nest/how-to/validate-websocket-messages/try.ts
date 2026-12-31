import { z } from "zod";

/** One packet the gateway sends: its type, and the event or ack. */
const Packet = z.object({
  type: z.number(),
  data: z.array(z.json()),
});

const socket = new WebSocket("ws://localhost:3000/chat");
await new Promise((resolve) => (socket.onopen = resolve));

/** Sends "say" with an id, and prints the next two packets. */
async function say(id: number, text: string) {
  const replies: string[] = [];
  const done = new Promise<void>((resolve) => {
    socket.onmessage = (message) => {
      const { type, data } = Packet.parse(JSON.parse(String(message.data)));
      replies.push(`${type === 3 ? "ack" : "event"} ${JSON.stringify(data)}`);
      if (type === 3 || data[0] === "exception") resolve();
    };
  });
  const packet = { type: 2, namespace: "/", id, data: ["say", { text }] };
  socket.send(JSON.stringify(packet));
  await done;
  console.log(`say ${JSON.stringify(text)}:`);
  for (const reply of replies) console.log(`  ${reply}`);
}

await say(1, "Lunch is ready");
await say(2, "");
socket.close();
