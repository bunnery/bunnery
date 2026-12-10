import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { z } from "zod";

const Book = z.object({ kind: z.literal("book"), title: z.string() });
const Film = z.object({ kind: z.literal("film"), minutes: z.number() });
const Counts = z.object({ books: z.number(), films: z.number() });

export const shop = new BunHttpAdapter();

// One status, two media types: JSON or CSV.
shop.get(
  "/counts",
  returns(
    {
      200: {
        content: {
          "application/json": Counts,
          "text/csv": z.string(),
        },
      },
    },
    (req) => {
      if (req.accepts(["json", "csv"]) === "csv") {
        const csv = "books,films\n1,1";
        return reply(200, csv, { type: "text/csv" });
      }
      return { books: 1, films: 1 };
    },
  ),
);

// One status, two kinds of body, told apart by "kind".
const Item = z.discriminatedUnion("kind", [Book, Film]);
shop.get(
  "/items/:id",
  returns({ 200: Item }, (req) => {
    if (req.params.id === "1") {
      return { kind: "book" as const, title: "Emma" };
    }
    return { kind: "film" as const, minutes: 98 };
  }),
);
