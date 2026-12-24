import {
  BunHttpAdapter,
  consoleSink,
  createLogger,
  requestId,
} from "@bunnery/common";

const logger = createLogger({
  name: "shop",
  sink: consoleSink(),
  // A fixed clock, so that what you see matches this page.
  // Leave it out in your own app.
  time: () => Date.parse("2026-01-01T09:00:00Z"),
});

// Believe the id a proxy on this machine sends; anyone else gets a new one.
const app = new BunHttpAdapter(0, { logger, trustProxy: "loopback" });
app.use(requestId());

app.get("/orders/:id", (req, res) => {
  req.log.info("Order viewed", { order: req.params.id });
  res.json({ id: req.params.id });
});

const response = await app.fetch("/orders/42", {
  headers: { "x-request-id": "edge-7f3a" },
  remoteAddress: "127.0.0.1",
});
console.log("x-request-id:", response.headers.get("x-request-id"));
