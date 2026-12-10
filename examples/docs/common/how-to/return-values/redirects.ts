import { BunHttpAdapter, reply, returns } from "@bunnery/common";
import { z } from "zod";

const Book = z.object({ id: z.string(), title: z.string() });

const app = new BunHttpAdapter();

// A redirect: 302 unless you name 301, 303, 307 or 308.
app.get(
  "/old-books/:id",
  returns((req) => {
    const location = `/books/${req.params.id}`;
    return reply.redirect(location, 301);
  }),
);

// 304 has no body: declare it to type it.
app.get(
  "/books/:id",
  returns({ 200: Book, 304: null }, (req) => {
    const etag = '"v1"';
    if (req.get("if-none-match") === etag) {
      return reply(304, null, { headers: { etag } });
    }
    const book = { id: req.params.id, title: "Emma" };
    return reply(200, book, { headers: { etag } });
  }),
);

// 204 has no body either.
app.delete(
  "/books/:id",
  returns(() => reply(204)),
);

const tries: [string, string, Record<string, string>][] = [
  ["GET", "/old-books/1", {}],
  ["HEAD", "/old-books/1", {}],
  ["GET", "/books/1", {}],
  ["GET", "/books/1", { "if-none-match": '"v1"' }],
  ["DELETE", "/books/1", {}],
];
for (const [method, path, headers] of tries) {
  const response = await app.fetch(path, { method, headers });
  console.log(`${method} ${path}: ${response.status}`);
  const location = response.headers.get("location");
  if (location) console.log(`  location: ${location}`);
  const body = await response.text();
  if (body) console.log(`  body: ${body}`);
}
