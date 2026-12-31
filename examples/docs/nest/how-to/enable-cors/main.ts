import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.enableCors({
  origin: ["https://shop.example.com"],
  credentials: true, // let the browser send cookies
  methods: ["GET", "POST"],
  maxAge: 600, // remember a preflight for ten minutes
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
