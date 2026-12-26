import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const httpsOptions = {
  cert: await Bun.file("certs/localhost.pem").text(),
  key: await Bun.file("certs/localhost.key").text(),
};

const app = await NestFactory.create(AppModule, new BunHttpAdapter(0), {
  httpsOptions,
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
