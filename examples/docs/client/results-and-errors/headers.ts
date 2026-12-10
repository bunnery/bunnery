import { createClient } from "@bunnery/client";
import type { RoutesOf } from "@bunnery/common";
import { BunRouter, defineRoutes, reply, returns } from "@bunnery/common";
import { z } from "zod";

const Todo = z.object({ id: z.number(), title: z.string() });
const Count = z.object({ open: z.number() });

const routes = defineRoutes("/todos", (r) => ({
  addTodo: r.post(
    "/",
    returns(
      {
        201: {
          headers: z.object({ location: z.string() }),
          content: { "application/json": Todo },
        },
      },
      () => {
        const todo = { id: 2, title: "Water the plants" };
        const location = `/todos/${todo.id}`;
        return reply(201, todo, { headers: { location } });
      },
    ),
  ),
  countTodos: r.get(
    "/count",
    returns(
      {
        200: {
          content: {
            "application/json": Count,
            "text/plain": z.string(),
          },
        },
      },
      (req) => {
        if (req.accepts(["json", "text"]) === "text") {
          return reply(200, "2 open", { type: "text/plain" });
        }
        return { open: 2 };
      },
    ),
  ),
}));

const app = new BunRouter();
app.use(routes.mount, routes.router);
const api = createClient<RoutesOf<typeof routes>>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
});

// Headers: the ones the 201 declares are typed.
const made = await api.post("/todos/");
if (made.ok) {
  console.log(made.status, made.headers.location);
  console.log(made.headers["content-type"]);
}

// accept: one media type, and the body typed as its.
const text = await api.get("/todos/count", {
  accept: "text/plain",
});
if (text.ok) console.log(text.data.toUpperCase());
const json = await api.get("/todos/count", {
  accept: "application/json",
});
if (json.ok) console.log(json.data.open + 1);
