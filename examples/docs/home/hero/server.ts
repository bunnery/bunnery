import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const NewTodo = z.object({
  title: z.string().min(1),
  due: z.coerce.date(),
});
const checkTodo = validate({ body: NewTodo });

const app = new BunHttpAdapter();

app.post("/lists/:list/todos", checkTodo, (req, res) => {
  // req.params is { list: string }
  // req.body is { title: string; due: Date }
  const todo = { list: req.params.list, ...req.body };
  res.status(201).json(todo);
});

await app.listen(3000);
