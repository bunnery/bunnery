import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const tls = {
  cert: Bun.file("certs/localhost.pem"),
  key: Bun.file("certs/localhost.key"),
};

const adapter = new BunHttpAdapter(0, { server: { tls } });
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log("Listening on https://localhost:3000");
