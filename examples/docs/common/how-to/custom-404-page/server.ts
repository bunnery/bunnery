import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter();

const notFoundPage = `<!doctype html>
<title>Page not found</title>
<h1>We could not find that page</h1>
<p><a href="/">Back to the shop</a></p>`;

const errorPage = `<!doctype html>
<title>Something went wrong</title>
<h1>Something went wrong on our side</h1>`;

app.get("/", (req, res) => {
  res.send("Welcome to the shop");
});

app.get("/broken", () => {
  throw new Error("database password is hunter2");
});

app.setNotFoundHandler((req, res) => {
  res.status(404);
  if (req.path.startsWith("/api/")) {
    res.json({ error: "not_found", path: req.path });
  } else {
    res.type("html").send(notFoundPage);
  }
});

app.setErrorHandler((err, req, res) => {
  console.error(`${req.method} ${req.path} failed:`, err);
  res.status(500).type("html").send(errorPage);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
