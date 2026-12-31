import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

const list = await api.get("/books", {
  query: { author: "Jane Austen" },
});
if (list.ok) console.log("Books:", list.data.length);

const book = await api.get("/books/:isbn", {
  params: { isbn: "9780141439518" },
});
if (book.ok) console.log(book.data.title, book.data.year);

const missing = await api.get("/books/:isbn", {
  params: { isbn: "0000000000" },
});
if (missing.status === 404) {
  console.log("404:", missing.error.title);
}
