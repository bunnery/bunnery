import type { SseMessage, SseWriter } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";

// Every event so far. A real app keeps the last few
// hundred, in memory or in a store.
const log: SseMessage[] = [];
const open = new Set<SseWriter>();

function bake(item: string) {
  const event: SseMessage = {
    id: String(log.length + 1),
    event: "baked",
    data: { item },
  };
  log.push(event);
  for (const stream of open) void stream.send(event);
}

const app = new BunHttpAdapter();

app.get("/oven", (_req, res) => {
  const stream = res.sse({
    // Reconnect one second after a drop.
    retry: 1000,
    // The browser says the last id it saw; send the rest.
    resume: (lastId) => {
      const seen = Number(lastId);
      if (!(seen >= 0 && seen <= log.length)) return "gap";
      return log.slice(seen);
    },
  });
  open.add(stream);
  stream.onClose(() => open.delete(stream));
});

app.post("/oven", (req, res) => {
  bake(String(req.query.item));
  return res.status(204).end();
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
