import { BunHttpAdapter, validate } from "@bunnery/common";
import { docsRouter, generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

const app = new BunHttpAdapter();

const Product = z.object({ id: z.string(), price: z.number() });

app.get(
  "/products/:id",
  validate(
    { params: z.object({ id: z.string() }) },
    { responses: { 200: Product } },
  ),
  (req, res) => res.json({ id: req.params.id, price: 250 }),
);

// Made once, after every route is registered.
const { document } = generateOpenApi(app, {
  title: "Shop API",
  version: "1.0.0",
});

app.use(
  "/docs",
  docsRouter({
    openapi: document,
    viewer: { openapi: "swagger-ui" },
  }),
);

await app.listen(3000);
console.log(`Docs on ${app.url}/docs`);
