import { stdout } from "node:process";
import { z } from "zod";
import { app } from "./server";

// Print each piece of a body as it arrives.
const report = await app.fetch("/report");
const pieces = report.body?.pipeThrough(new TextDecoderStream());
for await (const piece of pieces ?? []) stdout.write(piece);

// Read NDJSON line by line, checking each one.
const Order = z.object({ id: z.number(), loaf: z.string() });
const answer = await app.fetch("/orders");
console.log(answer.headers.get("content-type"));
const received: string[] = [];
let rest = "";
const decoder = new TextDecoderStream();
for await (const piece of answer.body?.pipeThrough(decoder) ?? []) {
  const parts = (rest + piece).split("\n");
  rest = parts.pop() ?? "";
  for (const line of parts) {
    const order = Order.parse(JSON.parse(line));
    received.push(`order ${order.id}: ${order.loaf}`);
  }
}
console.log(received.join("\n"));

// A client that reads one line, then leaves.
const partial = await app.fetch("/orders");
const reader = partial.body?.getReader();
await reader?.read();
await reader?.cancel();
await Bun.sleep(100);
