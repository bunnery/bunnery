import "reflect-metadata";
import { BunRouter, validate } from "@bunnery/common";
import { BunHttpAdapter, ValidationExceptionFilter } from "@bunnery/nest";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import { z } from "zod";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
app.setGlobalPrefix("api");
// A refused validate() answers 400 with its issues, not Nest's 500.
app.useGlobalFilters(new ValidationExceptionFilter(app.get(HttpAdapterHost)));

// A raw route: req.params is typed from the path, { id: string }.
adapter.get("/raw/orders/:id", (req, res) => {
  res.json({ id: req.params.id, from: "a raw route" });
});

// A validator just before the handler types req.query: { page: number }.
const Page = z.object({ page: z.coerce.number().int().min(1) });
adapter.get("/raw/orders", validate({ query: Page }), (req, res) => {
  res.json({ page: req.query.page });
});

// A whole router, mounted under a prefix.
const health = new BunRouter();
health.get("/live", (_req, res) => res.json({ live: true }));
adapter.use("/health", health);

await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
