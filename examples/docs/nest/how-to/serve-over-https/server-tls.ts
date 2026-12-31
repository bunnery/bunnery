import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// Bun's own TLS options: Bun.file() for the files, and any option
// Bun.serve takes.
const tls = {
  cert: Bun.file("certs/localhost.pem"),
  key: Bun.file("certs/localhost.key"),
};

const adapter = new BunHttpAdapter(0, { server: { tls } });
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
