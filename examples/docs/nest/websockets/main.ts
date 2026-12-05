import "reflect-metadata";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
