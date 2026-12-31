import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import type { JsonValue } from "@bunnery/common/contract";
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

/** The member `key` of a JSON object; `undefined` for anything else. */
function member(
  value: JsonValue | undefined,
  key: string,
): JsonValue | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value[key]
    : undefined;
}

const info = { title: "Shop", version: "1.0.0" };
const { document } = generateOpenApi(app, info);
const item = member(member(document.paths, "/items/{id}"), "get");
const responses = member(item, "responses");
const statuses =
  typeof responses === "object" && responses !== null
    ? Object.keys(responses)
    : [];
console.log("Statuses:", statuses.join(", "));
const ok = member(
  member(member(responses, "200"), "content"),
  "application/json",
);
const discriminator = member(member(ok, "schema"), "discriminator");
console.log("Discriminator:", JSON.stringify(discriminator));
