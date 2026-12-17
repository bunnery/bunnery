import "reflect-metadata";
import type { RouterMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// The sites whose pages may connect.
const pages = ["http://localhost:3000"];

const ownPages: RouterMiddlewareHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin === null || pages.includes(origin)) next();
  else res.status(403).send("Not from this site");
};

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.use(ownPages);
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
