import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const books = [
  { title: "Emma", author: "Jane Austen", year: 1815 },
  { title: "Persuasion", author: "Jane Austen", year: 1817 },
  { title: "Middlemarch", author: "George Eliot", year: 1871 },
];

// A search with more fields than a URL comfortably holds.
const Search = z.object({
  authors: z.array(z.string()).min(1).max(50),
  from: z.number().int().optional(),
  to: z.number().int().optional(),
});

export const app = new BunHttpAdapter();

// The browser app on another origin may send QUERY too:
// CORS leaves it out unless you list it.
app.enableCors({
  origin: ["https://shop.example.com"],
  methods: "GET,HEAD,POST,QUERY",
});

app.query("/books", validate({ body: Search }), (req, res) => {
  const { authors, from = 0, to = 9999 } = req.body;
  const found = books.filter(
    (book) =>
      authors.includes(book.author) && book.year >= from && book.year <= to,
  );
  res.json(found.map((book) => book.title));
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
