import { BunHttpAdapter, reply, returns, variants } from "@bunnery/common";
import { z } from "zod";

const Book = z.object({ id: z.string(), title: z.string() });
const Sales = z.object({ book: z.string(), sold: z.number() });
const Admin = Book.extend({ cost: z.number() });

const app = new BunHttpAdapter(0, { responseValidation: "error" });

// headers: the 201 declares a location, so the reply gives it.
app.post(
  "/books",
  returns(
    {
      201: {
        headers: z.object({ location: z.string() }),
        content: { "application/json": Book },
      },
    },
    () => {
      const book = { id: "2", title: "Persuasion" };
      const location = `/books/${book.id}`;
      return reply(201, book, { headers: { location } });
    },
  ),
);

// type: the 200 is JSON or CSV, and the caller chooses.
app.get(
  "/sales",
  returns(
    {
      200: {
        content: {
          "application/json": Sales,
          "text/csv": z.string(),
        },
      },
    },
    (req) => {
      if (req.accepts(["json", "csv"]) === "csv") {
        const csv = "book,sold\nEmma,12";
        return reply(200, csv, { type: "text/csv" });
      }
      return { book: "Emma", sold: 12 };
    },
  ),
);

// variant: the 200 is one of two whole answers.
app.get(
  "/books/:id",
  returns(
    {
      200: variants({
        admin: { content: { "application/json": Admin } },
        reader: { content: { "application/json": Book } },
      }),
    },
    (req) => {
      const book = { id: req.params.id, title: "Emma" };
      if (req.get("x-role") === "admin") {
        const full = { ...book, cost: 4 };
        return reply(200, full, { variant: "admin" });
      }
      return reply(200, book, { variant: "reader" });
    },
  ),
);

const made = await app.fetch("/books", { method: "POST" });
console.log(made.status, made.headers.get("location"));

const csv = await app.fetch("/sales", {
  headers: { accept: "text/csv" },
});
console.log(csv.headers.get("content-type"));
console.log(await csv.text());
const sales = await app.fetch("/sales");
console.log(await sales.text());

const admin = await app.fetch("/books/1", {
  headers: { "x-role": "admin" },
});
console.log(await admin.text());
const reader = await app.fetch("/books/1");
console.log(await reader.text());
