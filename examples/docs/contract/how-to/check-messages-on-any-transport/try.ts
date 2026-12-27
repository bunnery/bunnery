import { ContractError, createReceiver, createSender } from "@bunnery/contract";
import { stock } from "./transport";

const ask = createSender(stock, "inbound");
const read = createReceiver(stock, "outbound");

// Each answer settles the request with the same id.
interface Frame {
  id: string;
  type: string;
  issues?: unknown;
}
const decoder = new TextDecoder();
const waiting = new Map<string, (frame: Frame) => void>();
const client = await Bun.udpSocket({
  socket: {
    data(_socket, bytes) {
      const text = decoder.decode(bytes);
      const frame = JSON.parse(text) as Frame;
      waiting.get(frame.id)?.(frame);
    },
  },
});

function send(id: string, message: object) {
  const frame = JSON.stringify({ id, ...message });
  const answer = new Promise<Frame>((resolve) => {
    waiting.set(id, resolve);
  });
  client.send(frame, 3000, "127.0.0.1");
  return answer;
}

async function show(id: string, frame: Frame) {
  if (frame.type === "error") {
    const issues = JSON.stringify(frame.issues);
    console.log(id, "refused:", issues);
    return;
  }
  const reply = await read(frame);
  if (reply instanceof ContractError) {
    console.log(id, "bad answer");
  } else {
    const { item, left } = reply.payload;
    console.log(id, `${item}: ${left} left`);
  }
}

// 1. Checked before it goes, then answered.
const good = await ask({
  type: "stock.ask",
  payload: { item: "rye" },
});
if (!(good instanceof ContractError)) {
  await show("a1", await send("a1", good));
}

// 2. Refused here: nothing is sent.
const empty = await ask({
  type: "stock.ask",
  payload: { item: "" },
});
if (empty instanceof ContractError) {
  console.log("a2 not sent:", empty.issues[0]?.message);
}

// 3. Sent without a check: the server refuses it.
const raw = { type: "stock.order", payload: {} };
await show("a3", await send("a3", raw));

client.close();
