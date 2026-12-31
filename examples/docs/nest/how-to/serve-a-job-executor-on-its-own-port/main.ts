import "reflect-metadata";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { BunHttpAdapter } from "@bunnery/nest";
import { BunRemoteExecutorHost } from "@bunnery/nest/jobs";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const app = await NestFactory.create(AppModule, new BunHttpAdapter(), {
  logger: ["error", "warn"],
});
app.enableShutdownHooks();
await app.listen(3000);

// The executor on an internal port of its own.
const executor = serveHttp(app.get(BunRemoteExecutorHost).executor(), {
  port: 7000,
  hostname: "127.0.0.1",
  path: "/jobs",
});

console.log(`API on ${await app.getUrl()}`);
console.log(`Executor on ${executor.url}`);
