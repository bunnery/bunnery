import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// 5 requests a minute per client, every path counted, before NestJS
// routes the request. A real app allows far more: 3000 a minute, say.
const adapter = new BunHttpAdapter(0, {
  throttle: { limit: 5, window: "1m" },
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
