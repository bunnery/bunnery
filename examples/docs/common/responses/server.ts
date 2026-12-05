import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.get("/text", (req, res) => {
  res.send("Plain text");
});

app.get("/json", (req, res) => {
  res.json({ ok: true });
});

app.post("/books", (req, res) => {
  res.status(201);
  res.set("Location", "/books/7");
  res.json({ id: 7 });
});

app.get("/old", (req, res) => {
  res.redirect(301, "/new");
});

app.get("/theme", (req, res) => {
  res.cookie("theme", "dark", { httpOnly: true });
  res.send("Cookie set");
});

app.get("/notes", async (req, res) => {
  const root = import.meta.dir;
  await res.sendFile("notes.txt", { root });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
