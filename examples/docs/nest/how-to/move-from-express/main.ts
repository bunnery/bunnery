import "reflect-metadata";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// The settings Express has by default.
const adapter = new BunHttpAdapter(0, {
  request: { parseBody: { maxContentLength: "100kb" } },
  etag: "weak",
});

const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.enableShutdownHooks();

const port = Number(Bun.env.PORT ?? 3000);
await app.listen(port, "0.0.0.0");
console.log(`Listening on port ${port}`);
