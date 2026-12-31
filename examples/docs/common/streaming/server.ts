import type { BunResponse } from "@bunnery/common";
import { BunHttpAdapter, chunks, validate } from "@bunnery/common";
import { z } from "zod";

export const app = new BunHttpAdapter();

// 1. Write pieces as they are ready, and wait when the
// reader falls behind.
async function report(res: BunResponse) {
  for (const oven of ["oven 1", "oven 2", "oven 3"]) {
    await Bun.sleep(50); // the work for one piece
    if (!res.write(`${oven}: ok\n`)) {
      // The client is behind: wait until it catches up.
      await new Promise<void>((go) => res.once("drain", go));
    }
  }
  await res.end("all ovens checked\n");
}

app.get("/report", (_req, res) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  // Not awaited: the handler returns and the stream flows.
  report(res).catch(() => res.end());
});

// 2. NDJSON, one JSON value per line, from a generator.
const Order = z.object({ id: z.number(), loaf: z.string() });
const loaves = ["rye", "spelt", "sourdough", "brioche"];

async function* orders() {
  let made = 0;
  try {
    for (const [index, loaf] of loaves.entries()) {
      await Bun.sleep(20); // the work for one order
      made++;
      yield `${JSON.stringify({ id: index + 1, loaf })}\n`;
    }
  } finally {
    // Runs when the last line is sent, or the client leaves.
    console.log(`orders stream closed after ${made}`);
  }
}

// chunks() documents each line's schema and checks it.
const ndjson = "application/x-ndjson";
const each = chunks(Order, { framing: "ndjson" });
const content = { [ndjson]: each };
const lines = validate({}, { responses: { 200: { content } } });

app.get("/orders", lines, (_req, res) => {
  res.type(ndjson).send(orders());
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
