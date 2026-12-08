import { BunHttpAdapter, validate } from "@kingsleyweb/bun-common";
import { z } from "zod";

const NewTodo = z.object({ title: z.string().min(1) });
const Todo = z.object({
  id: z.number(),
  title: z.string(),
  done: z.boolean(),
});
const NotFound = z.object({ error: z.string() });

const todos: z.infer<typeof Todo>[] = [
  { id: 1, title: "Buy bread", done: false },
];

export const app = new BunHttpAdapter();

app.get(
  "/todos/:id",
  validate(
    { params: z.object({ id: z.coerce.number() }) },
    { responses: { 200: Todo, 404: NotFound } },
  ),
  (req, res) => {
    const todo = todos.find((one) => one.id === req.params.id);
    if (!todo) {
      res.status(404).json({ error: "No such to-do" });
      return;
    }
    res.json(todo);
  },
);

app.post(
  "/todos",
  validate({ body: NewTodo }, { responses: { 201: Todo } }),
  (req, res) => {
    const todo = {
      id: todos.length + 1,
      title: req.body.title,
      done: false,
    };
    todos.push(todo);
    res.status(201).json(todo);
  },
);
