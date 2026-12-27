import { ContractError, createReceiver, createSender } from "@bunnery/contract";
import { stock } from "./transport";

// Built once, used for every datagram.
const receive = createReceiver(stock, "inbound");
const check = createSender(stock, "outbound");
const shelf = new Map([
  ["rye", 4],
  ["sourdough", 0],
]);

const decoder = new TextDecoder();

// A datagram that is not a JSON object reads as {}.
function read(bytes: Uint8Array): Record<string, unknown> {
  try {
    const text = decoder.decode(bytes);
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null) {
      return value as Record<string, unknown>;
    }
  } catch {}
  return {};
}

await Bun.udpSocket({
  hostname: "127.0.0.1",
  port: 3000,
  socket: {
    async data(socket, bytes, port, address) {
      const answer = (frame: object) =>
        socket.send(JSON.stringify(frame), port, address);
      const { id, ...message } = read(bytes);

      // Parse what arrives.
      const asked = await receive(message);
      if (asked instanceof ContractError) {
        answer({ id, type: "error", issues: asked.issues });
        return;
      }

      // Check what goes back.
      const item = asked.payload.item;
      const left = shelf.get(item) ?? 0;
      const reply = await check({
        type: "stock.left",
        payload: { item, left },
      });
      if (reply instanceof ContractError) {
        answer({ id, type: "error", issues: [] });
        return;
      }
      answer({ id, ...reply });
    },
  },
});

console.log("Listening on udp://127.0.0.1:3000");
