import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter(0, {
  closeDrainTimeout: 10_000,
});
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
  return503OnClosing: true,
});
app.enableShutdownHooks();
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
