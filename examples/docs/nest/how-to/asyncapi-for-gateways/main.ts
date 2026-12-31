import "reflect-metadata";
import { docsRouter } from "@bunnery/common/lib/docs";
import { BunHttpAdapter, gatewayAsyncApi } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useWebSocketAdapter(adapter.webSocketAdapter);

const about = { title: "Chat", version: "1.0.0" };
adapter.use(
  "/docs",
  docsRouter({
    asyncapi: () => gatewayAsyncApi(app, about).document,
    viewer: { asyncapi: "asyncapi" },
  }),
);

await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
