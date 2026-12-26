import { BunHttpAdapter, validate } from "@bunnery/common";
import { sse } from "@bunnery/common/sse";
import { z } from "zod";

const TOKEN = "demo-token-not-a-real-secret";

const OrderEvents = sse({
  status: z.object({ step: z.string() }),
  delivered: null,
});
const Problem = z.object({ error: z.string() });
const watchOrder = validate(
  { params: z.object({ id: z.string() }) },
  {
    responses: {
      200: { content: { "text/event-stream": OrderEvents } },
      401: Problem,
    },
  },
);

const steps = ["paid", "packed", "shipped"];

export const app = new BunHttpAdapter();

app.get("/orders/:id/events", watchOrder, async (req, res) => {
  if (req.get("authorization") !== `Bearer ${TOKEN}`) {
    res.status(401).json({ error: "Sign in first" });
    return;
  }
  const stream = res.sse({ contract: OrderEvents, retry: 100 });
  // The event to start from: 0, or the one after the
  // Last-Event-ID a reconnecting client sends.
  const from = Number(stream.lastEventId ?? 0);
  // A first connection drops after two events, as a
  // flaky mobile network would.
  const until = from === 0 ? 2 : steps.length;
  for (let index = from; index < until; index++) {
    const id = String(index + 1);
    const data = { step: steps[index] ?? "" };
    await stream.send({ id, event: "status", data });
  }
  if (until === steps.length) {
    await stream.send({ id: "4", event: "delivered" });
  }
  stream.close();
});
