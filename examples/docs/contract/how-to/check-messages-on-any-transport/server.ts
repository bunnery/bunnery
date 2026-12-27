import { ContractError, createReceiver, createSender } from "@bunnery/contract";
import { z } from "zod";
import { stock } from "./transport";

// Built once, used for every datagram.
const receive = createReceiver(stock, "inbound");
const check = createSender(stock, "outbound");
const Tagged = z.object({ id: z.string().min(1).max(40) });
const shelf = new Map([
  ["rye", 4],
  ["sourdough", 0],
]);

// One datagram: its id, and its message checked by the contract.
async function read(value: unknown) {
  const id = Tagged.safeParse(value).data?.id;
  return { id, asked: await receive(value) };
}

const decoder = new TextDecoder();
function parse(bytes: Uint8Array) {
  try {
    return read(JSON.parse(decoder.decode(bytes)));
  } catch {
    // Text that is not JSON: the receiver refuses it.
    return read(null);
  }
}

await Bun.udpSocket({
  hostname: "127.0.0.1",
  port: 3000,
  socket: {
    async data(socket, bytes, port, address) {
      const answer = (frame: object) =>
        socket.send(JSON.stringify(frame), port, address);
      const { id, asked } = await parse(bytes);

      // Parse what arrives.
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
