import "reflect-metadata";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter(10_000, {
  request: { parseBody: { maxContentLength: "16kb" } },
  etag: true,
});

const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
