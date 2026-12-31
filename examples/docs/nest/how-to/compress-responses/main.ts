import "reflect-metadata";
import { compression } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const app = await NestFactory.create(AppModule, new BunHttpAdapter(0), {
  logger: ["error", "warn"],
});
app.use(compression());
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
