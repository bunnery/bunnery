import { z } from "zod";

/** Any value JSON can carry. */
const Json = z.json();
type JsonValue = z.output<typeof Json>;

/** One packet the gateway sends back. */
const Packet = z.object({
  type: z.number(),
  id: z.number().optional(),
  data: z.array(Json),
});

const socket = new WebSocket("ws://localhost:3000/notes");
await new Promise((resolve) => (socket.onopen = resolve));

const acks = new Map<number, (data: JsonValue) => void>();
let onEvent: (data: JsonValue[]) => void = () => {};

socket.addEventListener("message", (message) => {
  const packet = Packet.parse(JSON.parse(String(message.data)));
  if (packet.type === 3 && packet.id !== undefined) {
    acks.get(packet.id)?.(packet.data[0] ?? null); // an ack
  } else {
    onEvent(packet.data); // an event
  }
});

let nextId = 1;
/** Sends an event with an id, and waits for its ack. */
async function ask(event: string, data?: JsonValue) {
  const id = nextId++;
  const packet = { type: 2, namespace: "/", id, data: [event, data] };
  const answer = new Promise<JsonValue>((resolve) => acks.set(id, resolve));
  socket.send(JSON.stringify(packet));
  console.log(`${event}:`, JSON.stringify(await answer));
}

await ask("add", "Buy milk");
await ask("add", "Call Ada");
await ask("count");
await ask("first");
await ask("save");

// Without an id, the gateway's answer is an event.
const event = new Promise((resolve) => (onEvent = resolve));
const list = { type: 2, namespace: "/", data: ["list"] };
socket.send(JSON.stringify(list));
console.log("event:", JSON.stringify(await event));
socket.close();
