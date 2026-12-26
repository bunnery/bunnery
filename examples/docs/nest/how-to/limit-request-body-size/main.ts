import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const parseBody = { maxContentLength: "16kb" };

const adapter = new BunHttpAdapter(0, { request: { parseBody } });
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
