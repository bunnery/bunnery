import "reflect-metadata";
import { liveInvalidation } from "@bunnery/common/live";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
// The live channel clients listen on, before listen(). Check who may listen
// in authorize; here anyone may.
app.use(
  liveInvalidation(adapter.getInstance(), {
    authorize: (_req, _res, next) => next(),
  }),
);
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
