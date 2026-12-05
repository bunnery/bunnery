import { BunHttpAdapter, validate } from "@kingsleyweb/bun-common";
import { docsRouter, generateOpenApi } from "@kingsleyweb/bun-common/lib/docs";
import { z } from "zod";

const NewTodo = z.object({
  title: z.string().min(1),
  done: z.boolean().default(false),
});
const Todo = z.object({
  id: z.number(),
  title: z.string(),
  done: z.boolean(),
});

const app = new BunHttpAdapter();
const todos: z.infer<typeof Todo>[] = [];

app
  .get("/todos", (req, res) => {
    res.json(todos);
  })
  .describe({
    summary: "List the to-dos",
    tags: ["To-dos"],
    responses: { 200: z.array(Todo) },
  });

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
  .describe({ summary: "Add a to-do", tags: ["To-dos"] });

const info = { title: "To-do API", version: "1.0.0" };

app.use(
  "/docs",
  docsRouter({
    openapi: () => generateOpenApi(app, info).document,
    viewer: { openapi: "scalar" },
  }),
);

await app.listen(3000);
console.log(`Docs at ${app.url}/docs`);
