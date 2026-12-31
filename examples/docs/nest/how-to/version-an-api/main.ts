import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { VersioningType } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.enableVersioning({ type: VersioningType.URI });
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
