import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

// ?tag=a is one string, ?tag=a&tag=b a list: accept both.
const oneOrMany = z
  .union([z.string(), z.array(z.string())])
  .transform((tag) => (Array.isArray(tag) ? tag : [tag]));

// Every query value arrives as text: coerce turns it into a number.
const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  sort: z.enum(["price", "name"]).default("name"),
  tag: oneOrMany.optional(),
});

// Header names are written in lower case here.
const ApiHeaders = z.object({
  "x-api-version": z.enum(["1", "2"]),
});

const listProducts = validate(
  { query: ListQuery, headers: ApiHeaders },
  { onFailure: "respond" },
);

const app = new BunHttpAdapter();

app.get("/products", listProducts, (req, res) => {
  const { page, sort, tag } = req.query;
  const version = req.valid.headers["x-api-version"];
  res.json({ page, sort, tag, version });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
