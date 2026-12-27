import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { SlowRequestFilter } from "./slow-request.filter";

const adapter = new BunHttpAdapter(2000); // ms for each request
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.useGlobalFilters(new SlowRequestFilter());
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
