import { BunRouter, validate } from "@bunnery/common";
import { z } from "zod";
import { books } from "./shared";

// The new version: books two to a page.
export const v2 = new BunRouter();

const PAGE_SIZE = 2;
const Page = z.object({
  page: z.coerce.number().int().min(1).default(1),
});

v2.get("/books", validate({ query: Page }), (req, res) => {
  const { page } = req.query;
  const start = (page - 1) * PAGE_SIZE;
  const items = books.slice(start, start + PAGE_SIZE);
  const more = start + PAGE_SIZE < books.length;
  res.json({ items, next: more ? page + 1 : null });
});
