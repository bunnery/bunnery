import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter(0, {
  websocket: {
    // At most 2 messages of one client are handled at once; the rest wait,
    // in order, and the client is not read meanwhile.
    maxConcurrentMessages: 2,
    // A client with more than 16 MB of replies it has not read is cut off.
    maxSendBufferSize: 16 * 1024 * 1024,
  },
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
