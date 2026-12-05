import { BunHttpAdapter, BunRouter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.get("/", (req, res) => {
  res.send("Home page");
});

app.get("/books/:id", (req, res) => {
  res.send(`Book number ${req.params.id}`);
});

app.get("/search", (req, res) => {
  res.json(req.query);
});

app.get("/files/*path", (req, res) => {
  res.json(req.params.path);
});

const admin = new BunRouter();
admin.get("/stats", (req, res) => {
  res.send("Admin stats");
});
app.use("/admin", admin);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
