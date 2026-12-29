import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

// A raw QUERY route on the adapter, beside the controllers. It works on
// every Nest version, Nest 11.1 included.
adapter.query("/stock", (req, res) => {
  res.json({ asked: req.body, inStock: true });
});

await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
