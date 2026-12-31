import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const port = Number(Bun.env.PORT ?? 3000);

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.enableShutdownHooks(); // docker stop sends SIGTERM
await app.listen(port, "0.0.0.0"); // reachable from outside
console.log(`Listening on port ${port}`);
