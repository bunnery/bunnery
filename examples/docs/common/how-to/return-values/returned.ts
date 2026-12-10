import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, createLogger, returns } from "@bunnery/common";

const logger = createLogger({
  sink: (event) => console.log(event.level, event.message),
});
const app = new BunHttpAdapter(1000, { logger });

const books = new Map([["1", { id: "1", title: "Emma" }]]);
// Stands in for a database, which answers later.
const findBook = (id: string) => Promise.resolve(books.get(id));

// An object is sent as JSON.
app.get(
  "/hello",
  returns(() => ({ hello: "world" })),
);

// An async handler's value is sent once it resolves.
// A returned Error goes to the error handler.
app.get(
  "/books/:id",
  returns(async (req) => {
    const book = await findBook(req.params.id);
    return book ?? new Error(`No book ${req.params.id}`);
  }),
);

// A string is sent as text.
app.get(
  "/text",
  returns(() => "Plain text"),
);

// The status the handler set is kept.
app.post(
  "/books",
  returns((req, res) => {
    res.status(201);
    return { id: "2", title: "Persuasion" };
  }),
);

// A Response is sent as it is.
app.get(
  "/teapot",
  returns(() => new Response("I am a teapot", { status: 418 })),
);

// `return res.json(…)` returns res, which sends nothing more.
app.get(
  "/once",
  returns((req, res) => res.json({ sent: "once" })),
);

// A value returned after the handler responded is not sent.
app.get(
  "/late",
  returns((req, res) => {
    res.json({ sent: "first" });
    return { sent: "second" };
  }),
);

// This app's only error is a missing book.
app.use(((error, req, res, _next) => {
  res.status(404).json({ error: String(error) });
}) satisfies RouterErrorMiddlewareHandler);

const tries = [
  ["GET", "/hello"],
  ["GET", "/books/1"],
  ["GET", "/books/9"],
  ["GET", "/text"],
  ["POST", "/books"],
  ["GET", "/teapot"],
  ["GET", "/once"],
  ["GET", "/late"],
];
for (const [method, path] of tries) {
  const response = await app.fetch(path, { method });
  const body = await response.text();
  console.log(`${method} ${path}: ${response.status} ${body}`);
}
