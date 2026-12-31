import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// nginx runs on this same computer
const trustProxy = "loopback";

const adapter = new BunHttpAdapter(0, { trustProxy });
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
