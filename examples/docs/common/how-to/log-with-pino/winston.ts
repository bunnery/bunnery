import { BunHttpAdapter, requestId } from "@bunnery/common";
import winston from "winston";

const logger = winston.createLogger({
  format: winston.format.json(),
  transports: [new winston.transports.Console()],
});

const app = new BunHttpAdapter(0, {
  logger,
  trustProxy: "loopback",
});
app.use(requestId());

app.get("/orders/:id", (req, res) => {
  req.log.info("Order viewed", { order: req.params.id });
  res.json({ id: req.params.id });
});

const answer = await app.fetch("/orders/42", {
  headers: { "x-request-id": "edge-7f3a" },
  remoteAddress: "127.0.0.1",
});
console.log("x-request-id:", answer.headers.get("x-request-id"));
