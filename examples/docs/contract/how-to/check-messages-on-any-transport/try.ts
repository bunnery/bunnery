import { ContractError, createReceiver, createSender } from "@bunnery/contract";
import { z } from "zod";
import { stock } from "./transport";

const ask = createSender(stock, "inbound");
const read = createReceiver(stock, "outbound");

// What can come back: the server's refusal, or a reply.
const Tagged = z.object({ id: z.string() });
const Issue = z.object({
  target: z.string(),
  message: z.string(),
  path: z.string(),
});
const Refusal = z.object({
  type: z.literal("error"),
  issues: z.array(Issue),
});
async function check(value: unknown) {
  const refusal = Refusal.safeParse(value);
  return refusal.success ? refusal.data : read(value);
}
type Answer = Awaited<ReturnType<typeof check>>;

// Each answer settles the request with the same id.
const decoder = new TextDecoder();
const waiting = new Map<string, (answer: Answer) => void>();
async function settle(value: unknown) {
  const tagged = Tagged.safeParse(value);
  if (tagged.success) {
    waiting.get(tagged.data.id)?.(await check(value));
  }
}
const client = await Bun.udpSocket({
  socket: {
    data(_socket, bytes) {
      void settle(JSON.parse(decoder.decode(bytes)));
    },
  },
});

function send(id: string, message: object) {
  const frame = JSON.stringify({ id, ...message });
  const answer = new Promise<Answer>((resolve) => {
    waiting.set(id, resolve);
  });
  client.send(frame, 3000, "127.0.0.1");
  return answer;
}

function show(id: string, answer: Answer) {
  if (answer instanceof ContractError) {
    console.log(id, "bad answer");
  } else if (answer.type === "error") {
    const issues = JSON.stringify(answer.issues);
    console.log(id, "refused:", issues);
  } else {
    const { item, left } = answer.payload;
    console.log(id, `${item}: ${left} left`);
  }
}

// 1. Checked before it goes, then answered.
const good = await ask({
  type: "stock.ask",
  payload: { item: "rye" },
});
if (!(good instanceof ContractError)) {
  show("a1", await send("a1", good));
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
show("a3", await send("a3", raw));

client.close();
