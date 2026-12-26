import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter(0, {
  request: {
    parseBody: { maxContentLength: "16kb" },
    deferBody: true,
  },
});
const app = await NestFactory.create(AppModule, adapter, {
  bodyParser: false,
  logger: ["error", "warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
