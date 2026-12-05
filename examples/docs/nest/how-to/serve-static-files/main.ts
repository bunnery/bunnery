import "reflect-metadata";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { join } from "node:path";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
// Every file in ./public, under /static.
adapter.useStaticAssets(join(import.meta.dir, "public"), {
  prefix: "/static",
  maxAge: "1h",
});

const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
