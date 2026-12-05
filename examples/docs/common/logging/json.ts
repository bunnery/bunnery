import {
  BunHttpAdapter,
  consoleSink,
  createLogger,
} from "@kingsleyweb/bun-common";

const logger = createLogger({
  name: "shop",
  level: "info",
  sink: consoleSink({ format: "json" }),
  // A fixed clock, so that what you see matches this page.
  // Leave it out in your own app.
  time: () => Date.parse("2026-01-01T09:00:00Z"),
});

const app = new BunHttpAdapter(0, { logger });

app.get("/orders/:id", (req, res) => {
  const log = logger.child({ order: req.params.id });
  log.info("Order viewed");
  log.debug("Not written: below the level");
  res.json({ id: req.params.id });
});

logger.info("Starting", { version: "1.0.0" });
await app.fetch("/orders/42");
