import "reflect-metadata";
import type { NestApplication } from "@nestjs/core";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create<NestApplication>(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.setBaseViewsDir(join(import.meta.dir, "views"));
app.setViewEngine("ejs");
adapter.setLocal("siteName", "Corner Shop"); // on every page
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
