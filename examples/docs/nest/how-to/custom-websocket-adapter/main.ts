import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { AuditedAdapter } from "./audited.adapter";

const httpAdapter = new BunHttpAdapter();
// The HTTP server hands WebSocket traffic to the adapter active on its
// router, and NestJS drives the one useWebSocketAdapter() gets: keep them
// the same instance, installed before listen().
httpAdapter.webSocketAdapter = new AuditedAdapter({ httpAdapter });

const app = await NestFactory.create(AppModule, httpAdapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(httpAdapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
