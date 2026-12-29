import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
  // Required: a signed body is checked over its exact bytes.
  rawBody: true,
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
