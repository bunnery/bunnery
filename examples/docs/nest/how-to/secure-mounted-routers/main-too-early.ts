import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { reportsRouter } from "./reports.router";

const adapter = new BunHttpAdapter();
// Too early: SecurityModule's middleware is not installed yet.
adapter.use("/reports", reportsRouter());
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
