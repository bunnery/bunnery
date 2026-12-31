import "reflect-metadata";
import type { BunRequest, BunResponse } from "@bunnery/nest";
import type { User } from "./user.interface";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { findUser } from "./sessions.service";

/** Runs before each connection opens: refuse it, or say whose it is. */
function onUpgrade(req: BunRequest, res: BunResponse) {
  const user = findUser(req.cookies?.sid);
  if (!user) {
    res.status(401).send("Sign in first");
    return;
  }
  return { custom: user };
}

const adapter = new BunHttpAdapter<User>(0, { websocket: { onUpgrade } });
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(adapter.webSocketAdapter);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
