import { BunHttpAdapter, validate } from "@bunnery/common";
import { docsRouter, generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

const NewTodo = z.object({ title: z.string().min(1) });
const Todo = z.object({ id: z.number(), title: z.string() });

const app = new BunHttpAdapter();
const todos: z.infer<typeof Todo>[] = [];

app
  .get("/todos", (_req, res) => {
    res.json(todos);
  })
  .describe({ summary: "List the to-dos", responses: { 200: z.array(Todo) } });

app
  .post(
    "/todos",
    validate({ body: NewTodo }, { responses: { 201: Todo } }),
    (req, res) => {
      const todo = { id: todos.length + 1, ...req.body };
      todos.push(todo);
      res.status(201).json(todo);
    },
  )
  .describe({ summary: "Add a to-do" });

app.use(
  "/docs",
  docsRouter({
    openapi: () =>
      generateOpenApi(app, { title: "To-do API", version: "1.0.0" }).document,
    // Was "scalar", loaded from a CDN. Now served by this app.
    viewer: { openapi: "self-hosted" },
  }),
);

await app.listen(3000);
console.log(`Docs at ${app.url}/docs`);
