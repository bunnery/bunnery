import { BunRouter } from "@bunnery/common";

export interface Book {
  id: number;
  title: string;
  author: string;
}

export const books: Book[] = [
  { id: 1, title: "Emma", author: "Jane Austen" },
  { id: 2, title: "Persuasion", author: "Jane Austen" },
  { id: 3, title: "Middlemarch", author: "George Eliot" },
];

// Routes that are the same in every version.
export const shared = new BunRouter();

shared.get("/books/:id", (req, res) => {
  const id = Number(req.params.id);
  const book = books.find((b) => b.id === id);
  if (book) return res.json(book);
  return res.status(404).json({ error: "No such book" });
});
