import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { ExecutorModule } from "./executor.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(ExecutorModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(4000);
console.log(`Executor on ${await app.getUrl()}/jobs`);
