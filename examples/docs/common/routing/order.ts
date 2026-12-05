import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.get("/books/new", (req, res) => {
  res.send("A form for a new book");
});

app.get("/books/:id", (req, res) => {
  res.send(`Book number ${req.params.id}`);
});

await app.listen(3000);
