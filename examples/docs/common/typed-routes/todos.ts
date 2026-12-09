import { defineRoutes, validate } from "@bunnery/common";
import { z } from "zod";

const Todo = z.object({
  id: z.number(),
  title: z.string(),
  due: z.iso.date().optional(),
});
const Missing = z.object({ error: z.string() });

const list = [{ id: 1, title: "Buy bread" }];

export const todos = defineRoutes("/todos", (r) => ({
  listTodos: r.get(
    "/",
    validate({
      query: z.object({
        limit: z.coerce.number().int().min(1).default(10),
      }),
    }),
    (req, res) => {
      // req.query is { limit: number }
      res.json(list.slice(0, req.query.limit));
    },
  ),

  getTodo: r.get(
    "/:id",
    validate(
      { params: z.object({ id: z.coerce.number().int() }) },
      {
        onFailure: "respond",
        responses: { 200: Todo, 404: Missing },
      },
    ),
    (req, res) => {
      // req.params is { id: number }
      const todo = list.find((one) => one.id === req.params.id);
      if (!todo) return res.status(404).json({ error: "No such todo" });
      res.json(todo);
    },
  ),

  addTodo: r.post(
    "/",
    validate(
      {
        headers: z.object({ "x-user": z.string().min(1) }),
        body: z.object({
          title: z.string().min(1),
          due: z.iso.date().optional(),
        }),
      },
      { responses: { 201: Todo } },
    ),
    (req, res) => {
      // req.body is { title: string; due?: string }
      // req.valid.headers is { "x-user": string }
      const todo = { id: list.length + 1, ...req.body };
      list.push(todo);
      console.log(`${req.valid.headers["x-user"]} added a todo`);
      res.status(201).json(todo);
    },
  ),
}));
