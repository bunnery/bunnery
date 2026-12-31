import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const Todo = z.object({ id: z.number(), title: z.string() });
const todos = [{ id: 1, title: "Buy bread" }];

const listTodos = validate({}, { responses: { 200: z.array(Todo) } });

export const app = new BunHttpAdapter();

app.get("/todos", listTodos, (_req, res) => {
  res.json(todos);
});
