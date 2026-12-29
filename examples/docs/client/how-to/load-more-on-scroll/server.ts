import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

export const app = new BunHttpAdapter();

const titles = ["Emma", "Persuasion", "Middlemarch", "Villette"];
const books = [...titles, "Shirley", "Cranford", "Belinda"];
const PAGE = 3;

// ?after=<index> starts after that book; next is null at the end.
const Query = z.object({
  after: z.coerce.number().int().min(0).optional(),
});
app.get("/books", validate({ query: Query }), (req, res) => {
  const start = req.query.after ?? 0;
  const items = books.slice(start, start + PAGE);
  const end = start + items.length;
  console.log(`server: page from ${start}`);
  res.json({ items, next: end < books.length ? end : null });
});
