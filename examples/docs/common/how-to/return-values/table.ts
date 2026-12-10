import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

const Book = z.object({ id: z.string(), title: z.string() });
const Problem = z.object({ error: z.string() });

const books = new Map([["1", { id: "1", title: "Emma" }]]);
// Read from a file, and wrongly said to be a book.
const text = '{ "id": 2, "title": "Lady Susan" }';
const old = JSON.parse(text) as z.infer<typeof Book>;

// "error": a body the table refuses is not sent.
const app = new BunHttpAdapter(0, { responseValidation: "error" });

app.get(
  "/books/:id",
  returns({ 200: Book, 404: Problem }, (req) => {
    if (req.params.id === "2") return old;
    const book = books.get(req.params.id);
    if (!book) return reply(404, { error: "No such book" });
    return book;
  }),
);

app.use(((error, req, res, _next) => {
  res.status(500).json({ refused: String(error) });
}) satisfies RouterErrorMiddlewareHandler);

for (const id of ["1", "9", "2"]) {
  const response = await app.fetch(`/books/${id}`);
  const body = await response.text();
  console.log(`GET /books/${id}: ${response.status} ${body}`);
}

const info = { title: "Books", version: "1.0.0" };
const { document } = generateOpenApi(app, info);
/** The part of the document this file reads. */
type Paths = Record<string, { get: { responses: object } }>;
const paths = document.paths as Paths;
const { responses } = paths["/books/{id}"].get;
console.log("Documented:", Object.keys(responses).join(", "));
