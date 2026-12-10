import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

const Book = z.object({ kind: z.literal("book"), title: z.string() });
const Film = z.object({ kind: z.literal("film"), minutes: z.number() });
const Item = z.discriminatedUnion("kind", [Book, Film]);
const Missing = z.object({ error: z.string() });

const app = new BunHttpAdapter();

app.get(
  "/items/:id",
  returns({ 200: Item, 404: Missing }, (req) => {
    if (req.params.id === "1") {
      return { kind: "book" as const, title: "Emma" };
    }
    return reply(404, { error: "No such item" });
  }),
);

/** The parts of the document this file reads. */
interface Answer {
  content: Record<string, { schema: { discriminator?: object } }>;
}
type Paths = Record<string, { get: { responses: Record<string, Answer> } }>;

const info = { title: "Shop", version: "1.0.0" };
const paths = generateOpenApi(app, info).document.paths as Paths;
const { responses } = paths["/items/{id}"].get;
console.log("Statuses:", Object.keys(responses).join(", "));
const { schema } = responses["200"].content["application/json"];
console.log("Discriminator:", JSON.stringify(schema.discriminator));
