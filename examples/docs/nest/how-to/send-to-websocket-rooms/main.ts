import "reflect-metadata";
import type { BunRequest } from "@bunnery/nest";
import type { Seat } from "./room.interface";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

/** Puts each connection in the room its address names. */
function onUpgrade(req: BunRequest) {
  const query = new URLSearchParams(req.search);
  const room = query.get("room") ?? "lobby";
  return { custom: { room } };
}

const adapter = new BunHttpAdapter<Seat>(0, {
  websocket: { onUpgrade },
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
