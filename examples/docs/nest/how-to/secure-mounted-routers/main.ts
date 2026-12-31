import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { reportsRouter } from "./reports.router";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
// After create(), so the router sits behind SecurityModule's middleware.
adapter.use("/reports", reportsRouter());
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
