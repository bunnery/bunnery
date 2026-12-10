import { createClient } from "@bunnery/client";
import type { RoutesOf } from "@bunnery/common";
import { BunHttpAdapter, defineRoutes, reply, returns } from "@bunnery/common";

const books = new Map([["1", { id: "1", title: "Emma" }]]);

export const routes = defineRoutes("/books", (r) => ({
  getBook: r.get(
    "/:id",
    returns((req) => {
      const book = books.get(req.params.id);
      if (!book) return reply(404, { error: "No such book" });
      return book;
    }),
  ),
  removeBook: r.delete(
    "/:id",
    returns((req) => {
      books.delete(req.params.id);
      return reply(204);
    }),
  ),
}));

const app = new BunHttpAdapter();
app.use(routes.mount, routes.router);

// A typed client that reads every status from the handlers.
const api = createClient<RoutesOf<typeof routes>>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
});

const found = await api.get("/books/:id", { params: { id: "1" } });
if (found.ok) console.log(found.status, found.data.title);

const missing = await api.get("/books/:id", {
  params: { id: "9" },
});
if (!missing.ok && missing.status === 404) {
  console.log(missing.status, missing.error.error);
}

const removed = await api.delete("/books/:id", {
  params: { id: "1" },
});
console.log(removed.status, removed.ok);
