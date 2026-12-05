import type { RouterErrorMiddlewareHandler } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const app = new BunHttpAdapter();
const books = new Map([["1", "Dune"]]);

app.get("/books/:id", (req, res) => {
  const book = books.get(req.params.id);
  if (!book) throw new HttpError(404, "No such book");
  res.json({ book });
});

app.get("/crash", async () => {
  await Bun.sleep(10);
  throw new Error("database password is hunter2");
});

// Four parameters: this is an error handler.
app.use(((error, req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Something went wrong" });
}) satisfies RouterErrorMiddlewareHandler);

app.setNotFoundHandler((req, res) => {
  res.status(404).json({ error: `Nothing at ${req.path}` });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
